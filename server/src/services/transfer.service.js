
const {
  Contract,
  parseUnits,
  formatUnits,
  formatEther,
  isAddress,
  getAddress
} = require("ethers");

const Wallet = require("../models/wallet.models");
const Transfer = require("../models/transfer.modals");
const ApiError = require("../utils/api-error");

const {
  celoProvider,
  CELO_CHAIN_ID
} = require("../config/celo.config");

const USDT_CONTRACT_ADDRESS =
  "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e";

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
      value: rawAmount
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
      from: senderAddress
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

module.exports = {
  prepareTransfer
};
