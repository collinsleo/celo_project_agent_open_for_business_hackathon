const mongoose = require("mongoose");
const {
  Contract,
  formatEther,
  formatUnits,
  getAddress,
  isAddress,
  keccak256,
  Interface
} = require("ethers");

const Swap = require("../models/swap.models");
const Wallet = require("../models/wallet.models");
const ApiError = require("../utils/api-error");
const { celoProvider, CELO_CHAIN_ID } = require("../config/celo.config");
const { getWalletSigner } = require("./wallet.service");
const { checkSwapAllowance } = require("./swap-approval.service");

const ROUTER_ADDRESS = "0x5615CDAb10dc425a742d643d949a7F474C01abc4";
const ASSETS = {
  CELO: "0x471EcE3750Da237f93B8E339c536989b8978a438",
  USDT: "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e"
};
const ERC20_ABI = [
  "function allowance(address owner,address spender) view returns (uint256)",
  "function balanceOf(address account) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "event Transfer(address indexed from,address indexed to,uint256 value)"
];
const ROUTER_ABI = [
  "function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)"
];
const ATTRIBUTION_SUFFIX =
  "0x63656c6f5f613865336462326238653061110080218021802180218021802180218021";

function appendAttribution(data) {
  if (!data || data === "0x") return ATTRIBUTION_SUFFIX;
  return `${data}${ATTRIBUTION_SUFFIX.slice(2)}`;
}

function errorMessage(error) {
  return error.shortMessage || error.reason || error.message || String(error);
}

function validRaw(value) {
  return typeof value === "string" && /^\d+$/.test(value) && BigInt(value) > 0n;
}

async function reconcileSwapTransaction(swapId) {
  const swap = await Swap.findById(swapId);
  if (!swap || !swap.transactionHash) return { status: swap?.status || "not_found" };
  if (["confirmed", "failed", "expired"].includes(swap.status)) {
    return { status: swap.status };
  }

  const receipt = await celoProvider.getTransactionReceipt(swap.transactionHash);
  if (!receipt) return { status: "pending" };

  if (receipt.status === 0) {
    await Swap.updateOne(
      { _id: swap._id, status: { $in: ["executing", "pending"] } },
      {
        $set: {
          status: "failed",
          failureStage: "broadcast",
          failureReason: "The swap transaction reverted",
          failedAt: new Date()
        }
      }
    );
    return { status: "failed" };
  }

  let actualAmountOut = null;
  try {
    const tokenAddress = ASSETS[swap.tokenOut];
    const wallet = await Wallet.findById(swap.wallet).select("address");
    const recipient = wallet?.address;
    const iface = new Interface(ERC20_ABI);
    for (const log of receipt.logs || []) {
      if (log.address?.toLowerCase() !== tokenAddress.toLowerCase()) continue;
      const parsed = iface.parseLog(log);
      if (parsed?.name !== "Transfer") continue;
      if (!recipient || parsed.args.to?.toLowerCase() !== recipient.toLowerCase()) continue;
      actualAmountOut = parsed.args.value.toString();
      break;
    }
  } catch (_) {}

  const effectiveGasPrice = receipt.gasPrice || receipt.effectiveGasPrice || 0n;
  const gasUsed = receipt.gasUsed?.toString?.() || null;
  const actualFee = gasUsed && effectiveGasPrice
    ? (BigInt(gasUsed) * BigInt(effectiveGasPrice)).toString()
    : null;

  await Swap.updateOne(
    { _id: swap._id, status: { $nin: ["confirmed", "failed", "expired"] } },
    {
      $set: {
        status: "confirmed",
        confirmedBlockNumber: Number(receipt.blockNumber),
        actualAmountOut,
        actualGasUsed: gasUsed,
        actualGasFee: actualFee ? formatEther(BigInt(actualFee)) : null,
        confirmedAt: new Date(),
        failureStage: null,
        failureReason: null
      }
    }
  );
  return { status: "confirmed" };
}

async function executeSwap({ userId, swapId, confirmed }) {
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    throw new ApiError(400, "INVALID_USER_ID", "A valid user ID is required");
  }
  if (!mongoose.Types.ObjectId.isValid(swapId)) {
    throw new ApiError(400, "INVALID_SWAP_ID", "A valid swap ID is required");
  }
  if (confirmed !== true) {
    throw new ApiError(400, "SWAP_CONFIRMATION_REQUIRED", "Explicit confirmation is required before executing the swap");
  }

  const owned = await Swap.findOne({ _id: swapId, user: userId });
  if (!owned) throw new ApiError(404, "SWAP_NOT_FOUND", "Swap not found");

  if (["executing", "pending"].includes(owned.status)) {
    throw new ApiError(409, "SWAP_EXECUTION_PENDING", "The swap transaction is already executing or pending");
  }

  const allowance = await checkSwapAllowance({ userId, swapId });
  if (!allowance.allowanceSufficient) {
    throw new ApiError(409, "SWAP_ALLOWANCE_INSUFFICIENT", "The exact router allowance is insufficient");
  }

  const network = await celoProvider.getNetwork();
  if (Number(network.chainId) !== CELO_CHAIN_ID) {
    throw new ApiError(503, "WRONG_NETWORK", "Swap execution requires Celo Mainnet");
  }

  const claim = await Swap.findOneAndUpdate(
    {
      _id: swapId,
      user: userId,
      status: "prepared",
      expiresAt: { $gt: new Date() },
      network: "celo",
      chainId: CELO_CHAIN_ID,
      approvalStatus: { $in: ["not_required", "confirmed", "approved"] }
    },
    { $set: { status: "executing", executionStartedAt: new Date(), failureReason: null } },
    { returnDocument: "after" }
  );
  if (!claim) {
    throw new ApiError(409, "SWAP_NOT_EXECUTABLE", "The swap is expired, already executing, or not ready");
  }

  try {
    const wallet = await Wallet.findOne({
      _id: claim.wallet,
      user: userId,
      status: "active",
      network: "celo",
      chainId: CELO_CHAIN_ID
    });
    if (!wallet) throw new ApiError(404, "SWAP_WALLET_NOT_FOUND", "The swap wallet was not found");
    if (typeof wallet.address !== "string" || !isAddress(wallet.address)) {
      throw new ApiError(400, "INVALID_WALLET_ADDRESS", "The swap wallet address is invalid");
    }
    const recipient = getAddress(wallet.address);

    if (!validRaw(claim.amountInRaw) || !validRaw(claim.minAmountOutRaw)) {
      throw new ApiError(400, "INVALID_SAVED_SWAP_AMOUNT", "The saved swap amounts are invalid");
    }
    const tokenInAddress = ASSETS[claim.tokenIn];
    const tokenOutAddress = ASSETS[claim.tokenOut];
    if (
      !tokenInAddress ||
      !tokenOutAddress ||
      claim.tokenInAddress?.toLowerCase() !== tokenInAddress.toLowerCase() ||
      claim.tokenOutAddress?.toLowerCase() !== tokenOutAddress.toLowerCase()
    ) {
      throw new ApiError(400, "INVALID_SWAP_PAIR", "The saved swap token pair is invalid");
    }
    if (!/^\d+$/.test(claim.feeTier.toString())) {
      throw new ApiError(400, "INVALID_FEE_TIER", "The saved fee tier is invalid");
    }

    const expiresAt = new Date(claim.expiresAt).getTime();
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      throw new ApiError(410, "SWAP_EXPIRED", "The swap quote has expired");
    }

    const inputContract = new Contract(tokenInAddress, ERC20_ABI, celoProvider);
    const [inputBalance, currentAllowance, celoBalance] = await Promise.all([
      inputContract.balanceOf(recipient),
      inputContract.allowance(recipient, ROUTER_ADDRESS),
      celoProvider.getBalance(recipient)
    ]);
    const amountIn = BigInt(claim.amountInRaw);
    if (inputBalance < amountIn) throw new ApiError(400, "INSUFFICIENT_INPUT_BALANCE", "The input-token balance is insufficient");
    if (currentAllowance < amountIn) throw new ApiError(409, "SWAP_ALLOWANCE_INSUFFICIENT", "The router allowance is insufficient");

    const router = new Contract(ROUTER_ADDRESS, ROUTER_ABI, celoProvider);
    let transaction = await router.exactInputSingle.populateTransaction({
      tokenIn: tokenInAddress,
      tokenOut: tokenOutAddress,
      fee: Number(claim.feeTier),
      recipient,
      amountIn,
      amountOutMinimum: BigInt(claim.minAmountOutRaw),
      sqrtPriceLimitX96: 0
    });
    transaction.data = appendAttribution(transaction.data);
    const estimatedGas = await celoProvider.estimateGas({ ...transaction, from: recipient });
    const gasLimit = (estimatedGas * 120n) / 100n;
    const feeData = await celoProvider.getFeeData();
    const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice;
    if (!gasPrice) throw new ApiError(503, "GAS_PRICE_UNAVAILABLE", "Unable to retrieve Celo gas price");
    const estimatedFee = gasLimit * gasPrice;
    if (celoBalance < estimatedFee + (claim.tokenIn === "CELO" ? amountIn : 0n)) {
      throw new ApiError(400, "INSUFFICIENT_CELO_FOR_GAS", "Insufficient CELO to cover the swap and network fee");
    }

    const signer = await getWalletSigner(userId, celoProvider);
    if (signer.address.toLowerCase() !== recipient.toLowerCase()) {
      throw new ApiError(500, "SIGNER_MISMATCH", "Signing wallet does not match the swap wallet");
    }

    const populated = await signer.populateTransaction({
      ...transaction,
      to: ROUTER_ADDRESS,
      value: 0n,
      gasLimit,
      gasPrice,
      chainId: CELO_CHAIN_ID
    });
    const signed = await signer.signTransaction(populated);
    const transactionHash = keccak256(signed).toLowerCase();

    const hashResult = await Swap.updateOne(
      { _id: claim._id, user: userId, status: "executing" },
      { $set: { transactionHash, status: "pending" } }
    );
    if (hashResult.modifiedCount !== 1) {
      throw new ApiError(409, "SWAP_STATE_CHANGED", "Unable to persist the swap transaction hash");
    }

    try {
      const broadcast = await celoProvider.broadcastTransaction(signed);
      if (broadcast.hash.toLowerCase() !== transactionHash) {
        console.error("Swap broadcast hash differs from signed transaction hash", { swapId: swapId, transactionHash });
      }
    } catch (error) {
      try {
        await celoProvider.getTransactionReceipt(transactionHash);
        await reconcileSwapTransaction(claim._id);
      } catch (_) {}
    }

    try {
      await celoProvider.waitForTransaction(transactionHash, 1, 30000);
    } catch (_) {}
    const reconciliation = await reconcileSwapTransaction(claim._id);

    return {
      swapId: claim._id.toString(),
      transactionHash,
      status: reconciliation.status,
      network: "celo",
      chainId: CELO_CHAIN_ID,
      message: reconciliation.status === "confirmed"
        ? "Swap confirmed"
        : "Swap transaction is pending confirmation"
    };
  } catch (error) {
    await Swap.updateOne(
      { _id: claim._id, status: "executing" },
      { $set: {
        status: "failed",
        failureStage: "execution",
        failureReason: errorMessage(error).slice(0, 500),
        failedAt: new Date()
      } }
    );
    throw error;
  }
}

function errorMessage(error) {
  return error.shortMessage || error.reason || error.message || String(error);
}

module.exports = { executeSwap, reconcileSwapTransaction };
