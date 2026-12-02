
const {
  Contract,
  parseUnits,
  formatUnits,
  formatEther,
  isAddress,
  getAddress,
  keccak256,
  isHexString,
} = require("ethers");


const Wallet = require("../models/wallet.models");
const Transfer = require("../models/transfer.modals");
const ApiError = require("../utils/api-error");
const {
  getWalletSigner
} = require("./wallet.service");

const {
  celoProvider,
  CELO_CHAIN_ID
} = require("../config/celo.config");

const USDT_CONTRACT_ADDRESS =
  "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e";

// ERC-8021 attribution suffix for the Agents Open for Business event.
// Appended to every Celo Mainnet transaction in this application.
const CELO_ATTRIBUTION_SUFFIX =
  "0x63656c6f5f613865336462326238653061110080218021802180218021802180218021";

function appendAttributionSuffix(data) {
  if (!data || data === "0x") {
    return CELO_ATTRIBUTION_SUFFIX;
  }
  return `${data}${CELO_ATTRIBUTION_SUFFIX.slice(2)}`;
}

const USDT_ABI = [
  "function balanceOf(address account) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function transfer(address to, uint256 amount) returns (bool)"
];

const transferExpiryMinutes = 10;

// Validate the amount before converting it to blockchain units.
function validateAmount(amount, decimals) {
  if (
    typeof amount !== "string" ||
    !/^\d+(\.\d+)?$/.test(amount.trim())
  ) {
    throw new ApiError(
      400,
      "INVALID_AMOUNT",
      "Enter a valid positive amount"
    );
  }

  let rawAmount;

  try {
    rawAmount = parseUnits(amount.trim(), decimals);
  } catch (error) {
    throw new ApiError(
      400,
      "INVALID_AMOUNT",
      `Amount cannot have more than ${decimals} decimal places`
    );
  }

  if (rawAmount <= 0n) {
    throw new ApiError(
      400,
      "INVALID_AMOUNT",
      "Amount must be greater than zero"
    );
  }

  return rawAmount;
}

// Resolve the recipient address.
// For internal transfers, the address comes from the recipient's ZeekPay wallet.
async function resolveRecipient({
  recipientType,
  recipientAddress,
  recipientUserId,
  senderUserId
}) {
  if (!["external", "internal"].includes(recipientType)) {
    throw new ApiError(
      400,
      "INVALID_RECIPIENT_TYPE",
      "Recipient type must be external or internal"
    );
  }

  if (recipientType === "internal") {
    if (!recipientUserId) {
      throw new ApiError(
        400,
        "RECIPIENT_REQUIRED",
        "Select a ZeekPay recipient"
      );
    }

    if (recipientUserId.toString() === senderUserId.toString()) {
      throw new ApiError(
        400,
        "SELF_TRANSFER",
        "You cannot transfer funds to yourself"
      );
    }

    const recipientWallet = await Wallet.findOne({
      user: recipientUserId,
      network: "celo",
      chainId: CELO_CHAIN_ID,
      status: "active"
    });

    if (!recipientWallet) {
      throw new ApiError(
        404,
        "RECIPIENT_WALLET_NOT_FOUND",
        "Recipient does not have an active ZeekPay wallet"
      );
    }

    return {
      address: getAddress(recipientWallet.address),
      recipientUser: recipientUserId
    };
  }

  if (!recipientAddress || !isAddress(recipientAddress)) {
    throw new ApiError(
      400,
      "INVALID_RECIPIENT_ADDRESS",
      "Enter a valid Celo wallet address"
    );
  }

  return {
    address: getAddress(recipientAddress),
    recipientUser: null
  };
}

// Estimate network fee without decrypting the private key.
async function estimateTransferFee({
  asset,
  senderAddress,
  recipientAddress,
  rawAmount
}) {
  let estimatedGas;

  if (asset === "CELO") {
    estimatedGas = await celoProvider.estimateGas({
      from: senderAddress,
      to: recipientAddress,
      value: rawAmount,
      data: CELO_ATTRIBUTION_SUFFIX
    });
  } else {
    const usdtContract = new Contract(
      USDT_CONTRACT_ADDRESS,
      USDT_ABI,
      celoProvider
    );

    const transaction =
      await usdtContract.transfer.populateTransaction(
        recipientAddress,
        rawAmount
      );

    estimatedGas = await celoProvider.estimateGas({
      ...transaction,
      from: senderAddress,
      data: appendAttributionSuffix(transaction.data)
    });
  }

  // Add a 20% gas safety margin.
  const gasLimit = (estimatedGas * 120n) / 100n;

  const feeData = await celoProvider.getFeeData();

  const gasPrice =
    feeData.maxFeePerGas ?? feeData.gasPrice;

  if (!gasPrice) {
    throw new ApiError(
      503,
      "GAS_PRICE_UNAVAILABLE",
      "Unable to retrieve Celo network gas price"
    );
  }

  const estimatedFeeWei = gasLimit * gasPrice;

  return {
    gasLimit,
    gasPrice,
    estimatedFeeWei,
    estimatedFeeCelo: formatEther(estimatedFeeWei)
  };
}

// Prepare a transfer without broadcasting it.
async function prepareTransfer(userId, payload) {
  const {
    asset,
    amount,
    recipientType = "external",
    recipientAddress,
    recipientUserId
  } = payload;

  if (!["CELO", "USDT"].includes(asset)) {
    throw new ApiError(
      400,
      "UNSUPPORTED_ASSET",
      "Only CELO and USDT transfers are supported"
    );
  }

  // Confirm the provider is connected to Celo Mainnet.
  const network = await celoProvider.getNetwork();

  if (Number(network.chainId) !== CELO_CHAIN_ID) {
    throw new ApiError(
      503,
      "WRONG_NETWORK",
      "ZeekPay is not connected to Celo Mainnet"
    );
  }

  // Retrieve the sender's active wallet.
  const senderWallet = await Wallet.findOne({
    user: userId,
    network: "celo",
    chainId: CELO_CHAIN_ID,
    status: "active"
  });

  if (!senderWallet) {
    throw new ApiError(
      404,
      "WALLET_NOT_FOUND",
      "You do not have an active ZeekPay wallet"
    );
  }

  // Resolve recipient.
  const recipient = await resolveRecipient({
    recipientType,
    recipientAddress,
    recipientUserId,
    senderUserId: userId
  });

  if (
    senderWallet.address.toLowerCase() ===
    recipient.address.toLowerCase()
  ) {
    throw new ApiError(
      400,
      "INVALID_RECIPIENT",
      "Sender and recipient addresses cannot be the same"
    );
  }

  const senderAddress = getAddress(senderWallet.address);

  let decimals;
  let rawAmount;
  let tokenAddress = null;

  // Determine asset decimals and validate amount.
  if (asset === "CELO") {
    decimals = 18;
  } else {
    const usdtContract = new Contract(
      USDT_CONTRACT_ADDRESS,
      USDT_ABI,
      celoProvider
    );

    decimals = Number(await usdtContract.decimals());
    tokenAddress = USDT_CONTRACT_ADDRESS;
  }

  rawAmount = validateAmount(amount, decimals);

  // Check sender balances.
  const celoBalance = await celoProvider.getBalance(
    senderAddress
  );

  if (asset === "USDT") {
    const usdtContract = new Contract(
      USDT_CONTRACT_ADDRESS,
      USDT_ABI,
      celoProvider
    );

    const usdtBalance = await usdtContract.balanceOf(
      senderAddress
    );

    if (usdtBalance < rawAmount) {
      throw new ApiError(
        400,
        "INSUFFICIENT_USDT",
        "Your USDT balance is insufficient"
      );
    }
  }

  // Estimate gas before saving the prepared transfer.
  const fee = await estimateTransferFee({
    asset,
    senderAddress,
    recipientAddress: recipient.address,
    rawAmount
  });

  // CELO is needed for gas, even when transferring USDT.
  const requiredCelo =
    fee.estimatedFeeWei +
    (asset === "CELO" ? rawAmount : 0n);

  if (celoBalance < requiredCelo) {
    throw new ApiError(
      400,
      "INSUFFICIENT_CELO_FOR_TRANSFER",
      asset === "CELO"
        ? "Insufficient CELO to cover the transfer amount and network fee"
        : "Insufficient CELO to cover the network fee"
    );
  }

  const expiresAt = new Date(
    Date.now() + transferExpiryMinutes * 60 * 1000
  );

  // Save the prepared transfer.
  const transfer = await Transfer.create({
    user: userId,
    wallet: senderWallet._id,

    recipientType: recipientType,
    recipientUser: recipient.recipientUser,
    recipientAddress: recipient.address,

    asset,
    tokenAddress,
    decimals,

    amount: formatUnits(rawAmount, decimals),
    rawAmount: rawAmount.toString(),

    network: "celo",
    chainId: CELO_CHAIN_ID,

    gasLimit: fee.gasLimit.toString(),
    gasPriceWei: fee.gasPrice.toString(),
    estimatedFeeWei: fee.estimatedFeeWei.toString(),
    estimatedFeeCelo: fee.estimatedFeeCelo,

    status: "prepared",
    expiresAt
  });

  return {
    transfer: {
      id: transfer._id,
      asset: transfer.asset,
      amount: transfer.amount,

      recipient: {
        type: transfer.recipientType,
        address: transfer.recipientAddress
      },

      network: transfer.network,
      chainId: transfer.chainId,

      fee: {
        asset: "CELO",
        estimatedAmount: transfer.estimatedFeeCelo
      },

      status: transfer.status,
      expiresAt: transfer.expiresAt
    }
  };
}


async function approveAndExecuteTransfer(userId, transferId) {
  const mongoose = require("mongoose");

  // Validate transfer ID.
  if (!mongoose.Types.ObjectId.isValid(transferId)) {
    throw new ApiError(
      400,
      "INVALID_TRANSFER_ID",
      "Invalid transfer ID"
    );
  }

  // Confirm Celo Mainnet.
  const network = await celoProvider.getNetwork();

  if (Number(network.chainId) !== CELO_CHAIN_ID) {
    throw new ApiError(
      503,
      "WRONG_NETWORK",
      "ZeekPay is not connected to Celo Mainnet"
    );
  }

  // Atomically claim the transfer.
  // Only the owner can approve their own prepared transfer.
  const transfer = await Transfer.findOneAndUpdate(
    {
      _id: transferId,
      user: userId,
      status: "prepared",
      expiresAt: { $gt: new Date() },
      network: "celo",
      chainId: CELO_CHAIN_ID
    },
    {
      $set: {
        status: "executing",
        approvedAt: new Date(),
        executionStartedAt: new Date()
      }
    },
    {
      returnDocument: "after"
    }
  );

  if (!transfer) {
    throw new ApiError(
      409,
      "TRANSFER_NOT_APPROVABLE",
      "Transfer is expired, already approved, or unavailable"
    );
  }

  try {
    // Get the sender wallet.
    const senderWallet = await Wallet.findOne({
      _id: transfer.wallet,
      user: userId,
      status: "active",
      network: "celo",
      chainId: CELO_CHAIN_ID
    });

    if (!senderWallet) {
      throw new ApiError(
        404,
        "SENDER_WALLET_NOT_FOUND",
        "Active sender wallet not found"
      );
    }

    // Verify the recipient address.
    if (!isAddress(transfer.recipientAddress)) {
      throw new ApiError(
        400,
        "INVALID_RECIPIENT_ADDRESS",
        "The saved recipient address is invalid"
      );
    }

    const recipientAddress = getAddress(
      transfer.recipientAddress
    );

    const senderAddress = getAddress(senderWallet.address);

    if (senderAddress === recipientAddress) {
      throw new ApiError(
        400,
        "INVALID_RECIPIENT",
        "Sender and recipient addresses cannot be the same"
      );
    }

    // Validate stored amount.
    const rawAmount = BigInt(transfer.rawAmount);

    if (rawAmount <= 0n) {
      throw new ApiError(
        400,
        "INVALID_TRANSFER_AMOUNT",
        "Transfer amount must be positive"
      );
    }

    // Recheck asset decimals and token contract.
    if (transfer.asset === "CELO") {
      if (transfer.decimals !== 18 || transfer.tokenAddress) {
        throw new ApiError(
          400,
          "INVALID_TRANSFER_CONFIGURATION",
          "Invalid CELO transfer configuration"
        );
      }
    } else if (transfer.asset === "USDT") {
      if (
        transfer.tokenAddress?.toLowerCase() !==
        USDT_CONTRACT_ADDRESS.toLowerCase()
      ) {
        throw new ApiError(
          400,
          "INVALID_TOKEN_CONFIGURATION",
          "Unsupported USDT contract"
        );
      }

      const usdtContract = new Contract(
        USDT_CONTRACT_ADDRESS,
        USDT_ABI,
        celoProvider
      );

      const currentDecimals = Number(
        await usdtContract.decimals()
      );

      if (currentDecimals !== transfer.decimals) {
        throw new ApiError(
          400,
          "TOKEN_DECIMALS_CHANGED",
          "USDT token configuration has changed"
        );
      }

      const usdtBalance = await usdtContract.balanceOf(
        senderAddress
      );

      if (usdtBalance < rawAmount) {
        throw new ApiError(
          400,
          "INSUFFICIENT_USDT",
          "Your USDT balance is now insufficient"
        );
      }
    } else {
      throw new ApiError(
        400,
        "UNSUPPORTED_ASSET",
        "Unsupported transfer asset"
      );
    }

    // Check native CELO balance for amount and gas.
    const celoBalance = await celoProvider.getBalance(
      senderAddress
    );

    // Re-estimate gas using the current network conditions.
    const fee = await estimateTransferFee({
      asset: transfer.asset,
      senderAddress,
      recipientAddress,
      rawAmount
    });

    const requiredCelo =
      fee.estimatedFeeWei +
      (transfer.asset === "CELO" ? rawAmount : 0n);

    if (celoBalance < requiredCelo) {
      throw new ApiError(
        400,
        "INSUFFICIENT_CELO_FOR_TRANSFER",
        "Insufficient CELO for the transfer and network fee"
      );
    }

    // Obtain signer only after approval and validation.
    const signer = await getWalletSigner(
      userId,
      celoProvider
    );

    if (
      signer.address.toLowerCase() !==
      senderAddress.toLowerCase()
    ) {
      throw new ApiError(
        500,
        "SIGNER_MISMATCH",
        "Signing wallet does not match transfer wallet"
      );
    }

    // Build the transaction request without broadcasting it.
    let transactionRequest;

    if (transfer.asset === "CELO") {
      transactionRequest = {
        to: recipientAddress,
        value: rawAmount,
        data: CELO_ATTRIBUTION_SUFFIX,
        gasLimit: fee.gasLimit,
        gasPrice: fee.gasPrice,
        chainId: CELO_CHAIN_ID
      };
    } else {
      const usdtContract = new Contract(
        USDT_CONTRACT_ADDRESS,
        USDT_ABI,
        celoProvider
      );

      const data = usdtContract.interface.encodeFunctionData(
        "transfer",
        [recipientAddress, rawAmount]
      );

      transactionRequest = {
        to: USDT_CONTRACT_ADDRESS,
        data: appendAttributionSuffix(data),
        gasLimit: fee.gasLimit,
        gasPrice: fee.gasPrice,
        chainId: CELO_CHAIN_ID
      };
    }

    // Populate nonce and other required transaction fields.
    const populatedTransaction =
      await signer.populateTransaction(transactionRequest);

    // Sign locally. This does not broadcast the transaction.
    const signedTransaction =
      await signer.signTransaction(populatedTransaction);

    // Calculate the transaction hash from the signed transaction.
    const transactionHash = keccak256(signedTransaction);

    // Save the hash BEFORE broadcasting.
    // If this database operation fails, do not broadcast.
    const updateResult = await Transfer.updateOne(
      {
        _id: transfer._id,
        user: userId,
        status: "executing"
      },
      {
        $set: {
          transactionHash: transactionHash.toLowerCase(),
          status: "pending",
          gasLimit: fee.gasLimit.toString(),
          gasPriceWei: fee.gasPrice.toString(),
          estimatedFeeWei: fee.estimatedFeeWei.toString(),
          estimatedFeeCelo: fee.estimatedFeeCelo
        }
      }
    );

    if (updateResult.modifiedCount !== 1) {
      throw new ApiError(
        409,
        "TRANSFER_STATE_CHANGED",
        "Unable to secure the transfer before broadcasting"
      );
    }

    // Broadcast the exact transaction whose hash we already saved.
    const transactionResponse =
      await celoProvider.broadcastTransaction(signedTransaction);

    return {
      transferId: transfer._id,
      asset: transfer.asset,
      amount: transfer.amount,
      recipientAddress,
      transactionHash: transactionResponse.hash,
      network: "celo",
      status: "pending",
      message: "Transaction broadcast successfully. Waiting for confirmation."
    };
  } catch (error) {
    // Do not mark a transaction failed if it may already have
    // been broadcast. Preserve executing state for reconciliation.
    if (
      error.transactionHash ||
      error.code === "TIMEOUT" ||
      error.code === "NETWORK_ERROR" ||
      error.code === "SERVER_ERROR"
    ) {
      throw error;
    }

    await Transfer.updateOne(
      {
        _id: transfer._id,
        status: "executing"
      },
      {
        $set: {
          status: "failed",
          failureReason: String(error.message).slice(0, 500)
        }
      }
    );

    throw error;
  }
}


module.exports = {
  prepareTransfer,
  approveAndExecuteTransfer
};

