const { Contract, formatEther, isAddress } = require("ethers");

const Swap = require("../models/swap.models");
const Wallet = require("../models/wallet.models");
const ApiError = require("../utils/api-error");
const {
  celoProvider,
  CELO_CHAIN_ID
} = require("../config/celo.config");
const { checkSwapAllowance } = require("./swap-approval.service");

const ROUTER_ADDRESS = "0x5615CDAb10dc425a742d643d949a7F474C01abc4";

const ASSET_ADDRESSES = {
  CELO: "0x471EcE3750Da237f93B8E339c536989b8978a438",
  USDT: "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e"
};

const ERC20_APPROVE_ABI = [
  "function approve(address spender, uint256 amount) returns (bool)"
];

const CELO_ATTRIBUTION_SUFFIX =
  "0x63656c6f5f613865336462326238653061110080218021802180218021802180218021";

function isAllowanceResetEnabled() {
  const setting = String(
    process.env.SWAP_ALLOWANCE_RESET_ENABLED ?? "true"
  ).toLowerCase();
  return !["false", "0", "off"].includes(setting);
}

function appendAttributionSuffix(data) {
  if (!data || data === "0x") {
    return CELO_ATTRIBUTION_SUFFIX;
  }

  return `${data}${CELO_ATTRIBUTION_SUFFIX.slice(2)}`;
}

function getErrorMessage(error) {
  return error.shortMessage || error.reason || error.message || String(error);
}

async function prepareSwapApproval({ userId, swapId }) {
  const allowance = await checkSwapAllowance({ userId, swapId });
  const swap = await Swap.findOne({
    _id: allowance.swapId,
    user: userId
  });

  if (!swap) {
    throw new ApiError(404, "SWAP_NOT_FOUND", "Swap not found");
  }

  if (
    swap.approvalStatus === "pending" ||
    swap.approvalStatus === "submitting" ||
    swap.approvalResetStatus === "pending" ||
    swap.approvalResetStatus === "submitting"
  ) {
    throw new ApiError(
      409,
      "SWAP_APPROVAL_PENDING",
      "An approval transaction is already being processed"
    );
  }

  if (!allowance.approvalRequired) {
    return {
      approvalRequired: false,
      swapId: allowance.swapId,
      tokenIn: allowance.tokenIn,
      approvalStage: null,
      approvalAmountRaw: allowance.requiredAllowanceRaw,
      routerAddress: allowance.routerAddress,
      gasEstimate: null,
      gasLimit: null,
      estimatedFeeWei: null,
      estimatedFeeCELO: null,
      celoBalanceWei: null,
      sufficientCeloForGas: null,
      message: "Current allowance is sufficient; no approval transaction is needed."
    };
  }

  const currentAllowance = BigInt(allowance.currentAllowanceRaw);
  const requiredAllowance = BigInt(allowance.requiredAllowanceRaw);
  const approvalStage = currentAllowance > 0n ? "reset" : "approve";
  if (
    approvalStage === "reset" &&
    swap.approvalResetStatus === "confirmed"
  ) {
    throw new ApiError(
      409,
      "ALLOWANCE_RESET_ALREADY_CONFIRMED",
      "The allowance changed after its reset was confirmed. Prepare a new swap quote before retrying approval."
    );
  }
  if (approvalStage === "reset" && !isAllowanceResetEnabled()) {
    throw new ApiError(
      409,
      "ALLOWANCE_RESET_DISABLED",
      "The current token allowance must be reset, but allowance reset is disabled"
    );
  }

  const wallet = await Wallet.findOne({
    _id: swap.wallet,
    user: userId
  });

  if (!wallet) {
    throw new ApiError(
      404,
      "SWAP_WALLET_NOT_FOUND",
      "The wallet associated with this swap was not found"
    );
  }

  if (wallet.status !== "active") {
    throw new ApiError(
      403,
      "WALLET_INACTIVE",
      "The wallet associated with this swap is not active"
    );
  }

  if (wallet.network !== "celo" || wallet.chainId !== CELO_CHAIN_ID) {
    throw new ApiError(
      400,
      "UNSUPPORTED_WALLET_NETWORK",
      "The wallet associated with this swap is not configured for Celo Mainnet"
    );
  }

  if (swap.network !== "celo" || swap.chainId !== CELO_CHAIN_ID) {
    throw new ApiError(
      400,
      "UNSUPPORTED_NETWORK",
      "Swap is not configured for Celo Mainnet"
    );
  }

  if (typeof wallet.address !== "string" || !isAddress(wallet.address)) {
    throw new ApiError(
      500,
      "INVALID_WALLET_ADDRESS",
      "The wallet associated with this swap has an invalid address"
    );
  }

  const tokenAddress = ASSET_ADDRESSES[swap.tokenIn];
  if (
    !tokenAddress ||
    typeof swap.tokenInAddress !== "string" ||
    swap.tokenInAddress.toLowerCase() !== tokenAddress.toLowerCase()
  ) {
    throw new ApiError(
      400,
      "INVALID_SWAP_TOKEN",
      "Swap input token is not a supported canonical Celo asset"
    );
  }

  if (allowance.routerAddress.toLowerCase() !== ROUTER_ADDRESS.toLowerCase()) {
    throw new ApiError(
      500,
      "INVALID_SWAP_ROUTER",
      "Allowance check returned an unexpected router address"
    );
  }

  if (
    typeof swap.amountInRaw !== "string" ||
    !/^\d+$/.test(swap.amountInRaw) ||
    BigInt(swap.amountInRaw) <= 0n ||
    BigInt(swap.amountInRaw) !== BigInt(allowance.requiredAllowanceRaw)
  ) {
    throw new ApiError(
      500,
      "INVALID_SWAP_AMOUNT",
      "The saved swap input amount is invalid"
    );
  }

  let network;
  try {
    network = await celoProvider.getNetwork();
  } catch (error) {
    throw new ApiError(
      503,
      "CELO_RPC_UNAVAILABLE",
      `Unable to connect to Celo Mainnet: ${getErrorMessage(error)}`
    );
  }

  if (Number(network.chainId) !== CELO_CHAIN_ID) {
    throw new ApiError(
      503,
      "WRONG_NETWORK",
      `Approval preparation requires Celo Mainnet (chain ID ${CELO_CHAIN_ID})`
    );
  }

  const token = new Contract(tokenAddress, ERC20_APPROVE_ABI, celoProvider);
  const approvalAmount = approvalStage === "reset" ? 0n : requiredAllowance;

  let transaction;
  try {
    transaction = await token.approve.populateTransaction(
      ROUTER_ADDRESS,
      approvalAmount
    );
  } catch (error) {
    throw new ApiError(
      503,
      "APPROVAL_TRANSACTION_PREPARATION_FAILED",
      `Unable to prepare the token approval transaction: ${getErrorMessage(error)}`
    );
  }

  transaction.data = appendAttributionSuffix(transaction.data);

  let gasEstimate;
  try {
    gasEstimate = await celoProvider.estimateGas({
      ...transaction,
      from: wallet.address,
      chainId: CELO_CHAIN_ID
    });
  } catch (error) {
    throw new ApiError(
      503,
      "APPROVAL_GAS_ESTIMATION_FAILED",
      `Unable to estimate approval transaction gas: ${getErrorMessage(error)}`
    );
  }

  const gasLimit = (gasEstimate * 120n + 99n) / 100n;

  let feeData;
  try {
    feeData = await celoProvider.getFeeData();
  } catch (error) {
    throw new ApiError(
      503,
      "GAS_PRICE_UNAVAILABLE",
      `Unable to retrieve Celo network fee data: ${getErrorMessage(error)}`
    );
  }

  const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice;
  if (gasPrice === null || gasPrice === undefined || gasPrice <= 0n) {
    throw new ApiError(
      503,
      "GAS_PRICE_UNAVAILABLE",
      "Unable to retrieve Celo network gas price"
    );
  }

  const estimatedFeeWei = gasLimit * gasPrice;

  let celoBalanceWei;
  try {
    celoBalanceWei = await celoProvider.getBalance(wallet.address);
  } catch (error) {
    throw new ApiError(
      503,
      "BALANCE_UNAVAILABLE",
      `Unable to retrieve the wallet's CELO balance: ${getErrorMessage(error)}`
    );
  }

  const expiresAt = new Date(swap.expiresAt).getTime();
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    throw new ApiError(
      410,
      "SWAP_EXPIRED",
      "The swap quote has expired. Prepare a new swap quote."
    );
  }

  return {
    approvalRequired: true,
    swapId: swap._id.toString(),
    tokenIn: swap.tokenIn,
    approvalStage,
    approvalAmountRaw: approvalAmount.toString(),
    routerAddress: ROUTER_ADDRESS,
    gasEstimate: gasEstimate.toString(),
    gasLimit: gasLimit.toString(),
    estimatedFeeWei: estimatedFeeWei.toString(),
    estimatedFeeCELO: formatEther(estimatedFeeWei),
    celoBalanceWei: celoBalanceWei.toString(),
    sufficientCeloForGas: celoBalanceWei >= estimatedFeeWei,
    resetFallbackEnabled: isAllowanceResetEnabled()
  };
}

module.exports = {
  prepareSwapApproval
};
