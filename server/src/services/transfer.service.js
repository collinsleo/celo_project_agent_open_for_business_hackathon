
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
const { upsertTransactionSummary } = require("./transaction-summary.service");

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
      recipientUser: recipientUserId,
      recipientWalletId: recipientWallet._id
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

  await upsertTransactionSummary({
    eventId: `zeekpay:transfer:${transfer._id}:sender`,
    user: transfer.user,
    wallet: transfer.wallet,
    operationType: "transfer",
    direction: "outgoing",
    asset: transfer.asset,
    tokenAddress: transfer.tokenAddress,
    amount: transfer.amount,
    rawAmount: transfer.rawAmount,
    decimals: transfer.decimals,
    transactionHash: null,
    network: transfer.network,
    chainId: transfer.chainId,
    status: "prepared",
    sourceModel: "Transfer",
    sourceId: transfer._id,
    senderAddress: senderWallet.address,
    recipientAddress: transfer.recipientAddress,
    occurredAt: transfer.createdAt || new Date()
  });

  if (transfer.recipientUser) {
    await upsertTransactionSummary({
      eventId: `zeekpay:transfer:${transfer._id}:recipient`,
      user: transfer.recipientUser,
      wallet: recipient.recipientWalletId,
      operationType: "transfer",
      direction: "incoming",
      asset: transfer.asset,
      tokenAddress: transfer.tokenAddress,
      amount: transfer.amount,
      rawAmount: transfer.rawAmount,
      decimals: transfer.decimals,
      transactionHash: null,
      network: transfer.network,
      chainId: transfer.chainId,
      status: "prepared",
      sourceModel: "Transfer",
      sourceId: transfer._id,
      senderAddress: senderWallet.address,
      recipientAddress: transfer.recipientAddress,
      occurredAt: transfer.createdAt || new Date()
    });
  }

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

  if (!mongoose.Types.ObjectId.isValid(transferId)) {
    throw new ApiError(
      400,
      "INVALID_TRANSFER_ID",
      "Invalid transfer ID"
    );
  }

  const network = await celoProvider.getNetwork();

  if (Number(network.chainId) !== CELO_CHAIN_ID) {
    throw new ApiError(
      503,
      "WRONG_NETWORK",
      "ZeekPay is not connected to Celo Mainnet"
    );
  }

  // Only the owner can claim their own unexpired prepared transfer.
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
    { returnDocument: "after" }
  );

  if (!transfer) {
    throw new ApiError(
      409,
      "TRANSFER_NOT_APPROVABLE",
      "Transfer is expired, already approved, or unavailable"
    );
  }

  let broadcastAttempted = false;

  try {
    // Retrieve the sender's wallet.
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

    // For internal transfers, retrieve the recipient wallet again.
    // The `recipient` variable from prepareTransfer is not available here.
    let recipientWallet = null;

    if (transfer.recipientType === "internal") {
      if (!transfer.recipientUser) {
        throw new ApiError(
          400,
          "RECIPIENT_REQUIRED",
          "The internal transfer has no recipient account"
        );
      }

      recipientWallet = await Wallet.findOne({
        user: transfer.recipientUser,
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

      // Do not silently redirect a previously prepared payment if
      // the recipient's active wallet address has changed.
      if (
        recipientWallet.address.toLowerCase() !==
        transfer.recipientAddress.toLowerCase()
      ) {
        throw new ApiError(
          409,
          "RECIPIENT_WALLET_CHANGED",
          "The recipient wallet has changed. Prepare the transfer again."
        );
      }
    }

    if (!isAddress(transfer.recipientAddress)) {
      throw new ApiError(
        400,
        "INVALID_RECIPIENT_ADDRESS",
        "The saved recipient address is invalid"
      );
    }

    const recipientAddress = getAddress(transfer.recipientAddress);
    const senderAddress = getAddress(senderWallet.address);

    if (senderAddress.toLowerCase() === recipientAddress.toLowerCase()) {
      throw new ApiError(
        400,
        "INVALID_RECIPIENT",
        "Sender and recipient addresses cannot be the same"
      );
    }

    const rawAmount = BigInt(transfer.rawAmount);

    if (rawAmount <= 0n) {
      throw new ApiError(
        400,
        "INVALID_TRANSFER_AMOUNT",
        "Transfer amount must be positive"
      );
    }

    // Revalidate the asset configuration and current balance.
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

      const usdtBalance = await usdtContract.balanceOf(senderAddress);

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

    const celoBalance = await celoProvider.getBalance(senderAddress);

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

    // Obtain the signer only after all validation succeeds.
    const signer = await getWalletSigner(userId, celoProvider);

    if (
      signer.address.toLowerCase() !== senderAddress.toLowerCase()
    ) {
      throw new ApiError(
        500,
        "SIGNER_MISMATCH",
        "Signing wallet does not match transfer wallet"
      );
    }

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

    const populatedTransaction =
      await signer.populateTransaction(transactionRequest);

    const signedTransaction =
      await signer.signTransaction(populatedTransaction);

    const transactionHash = keccak256(signedTransaction).toLowerCase();

    // Save the signed transaction hash while status remains executing.
    // The monitor must also reconcile executing records with a hash.
    const hashUpdate = await Transfer.updateOne(
      {
        _id: transfer._id,
        user: userId,
        status: "executing"
      },
      {
        $set: {
          transactionHash,
          gasLimit: fee.gasLimit.toString(),
          gasPriceWei: fee.gasPrice.toString(),
          estimatedFeeWei: fee.estimatedFeeWei.toString(),
          estimatedFeeCelo: fee.estimatedFeeCelo
        }
      }
    );

    if (hashUpdate.modifiedCount !== 1) {
      throw new ApiError(
        409,
        "TRANSFER_STATE_CHANGED",
        "Unable to secure the signed transfer before broadcasting"
      );
    }

    // From this point onward, a network error may be ambiguous:
    // the node may have accepted the transaction even if the response
    // does not reach us. Preserve executing + hash for reconciliation.
    broadcastAttempted = true;

    const transactionResponse =
      await celoProvider.broadcastTransaction(signedTransaction);

    if (
      transactionResponse.hash.toLowerCase() !== transactionHash
    ) {
      throw new Error("Broadcast transaction hash did not match signed transaction hash");
    }

    // Only mark pending after the node accepts the broadcast.
    const pendingUpdate = await Transfer.updateOne(
      {
        _id: transfer._id,
        user: userId,
        status: "executing",
        transactionHash
      },
      {
        $set: {
          status: "pending"
        }
      }
    );

    if (pendingUpdate.modifiedCount !== 1) {
      // The hash is still saved. The monitor can recover this record.
      console.error(
        "Transfer broadcast succeeded but pending status update did not match:",
        transfer._id.toString()
      );
    }

    // Summary records are secondary to the blockchain broadcast.
    // A summary failure must not make a successful broadcast look failed.
    try {
      await upsertTransactionSummary({
        eventId: `zeekpay:transfer:${transfer._id}:sender`,
        user: transfer.user,
        wallet: transfer.wallet,
        operationType: "transfer",
        direction: "outgoing",
        asset: transfer.asset,
        tokenAddress: transfer.tokenAddress,
        amount: transfer.amount,
        rawAmount: transfer.rawAmount,
        decimals: transfer.decimals,
        transactionHash,
        network: transfer.network,
        chainId: transfer.chainId,
        status: "pending",
        sourceModel: "Transfer",
        sourceId: transfer._id,
        senderAddress: senderWallet.address,
        recipientAddress,
        occurredAt: transfer.createdAt || new Date()
      });

      if (recipientWallet) {
        await upsertTransactionSummary({
          eventId: `zeekpay:transfer:${transfer._id}:recipient`,
          user: transfer.recipientUser,
          wallet: recipientWallet._id,
          operationType: "transfer",
          direction: "incoming",
          asset: transfer.asset,
          tokenAddress: transfer.tokenAddress,
          amount: transfer.amount,
          rawAmount: transfer.rawAmount,
          decimals: transfer.decimals,
          transactionHash,
          network: transfer.network,
          chainId: transfer.chainId,
          status: "pending",
          sourceModel: "Transfer",
          sourceId: transfer._id,
          senderAddress: senderWallet.address,
          recipientAddress,
          occurredAt: transfer.createdAt || new Date()
        });
      }
    } catch (summaryError) {
      console.error(
        "Transfer was broadcast, but transaction summary update failed:",
        summaryError
      );
    }

    return {
      transferId: transfer._id,
      asset: transfer.asset,
      amount: transfer.amount,
      recipientAddress,
      transactionHash,
      network: "celo",
      status: "pending",
      message: "Transaction broadcast successfully. Waiting for blockchain confirmation."
    };
  } catch (error) {
    // Before broadcast was attempted, failure is definite.
    // After broadcast was attempted, preserve the hash and executing
    // state because the transaction may already be on-chain.
    if (!broadcastAttempted) {
      await Transfer.updateOne(
        {
          _id: transfer._id,
          user: userId,
          status: "executing"
        },
        {
          $set: {
            status: "failed",
            failureReason: String(error.message).slice(0, 500)
          }
        }
      );
    }

    throw error;
  }
}



module.exports = {
  prepareTransfer,
  approveAndExecuteTransfer
};

