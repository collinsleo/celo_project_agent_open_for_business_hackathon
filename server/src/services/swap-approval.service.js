const mongoose = require("mongoose");
const { Contract, Interface, getAddress, isAddress } = require("ethers");

const Swap = require("../models/swap.models");
const Wallet = require("../models/wallet.models");
const ApiError = require("../utils/api-error");
const { celoProvider, CELO_CHAIN_ID } = require("../config/celo.config");

const ROUTER_ADDRESS = "0x5615CDAb10dc425a742d643d949a7F474C01abc4";
const ASSET_ADDRESSES = {
  CELO: "0x471EcE3750Da237f93B8E339c536989b8978a438",
  USDT: "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e"
};
const ERC20_ABI = [
  "function allowance(address owner,address spender) view returns (uint256)",
  "function balanceOf(address account) view returns (uint256)"
];

async function checkSwapAllowance({ userId, swapId }) {
  if (!mongoose.Types.ObjectId.isValid(swapId)) {
    throw new ApiError(400, "INVALID_SWAP_ID", "A valid swap ID is required");
  }

  const swap = await Swap.findOne({ _id: swapId, user: userId });
  if (!swap) throw new ApiError(404, "SWAP_NOT_FOUND", "Swap not found");

  if (swap.status === "pending" || swap.status === "executing") {
    throw new ApiError(409, "SWAP_EXECUTION_PENDING", "The swap transaction is already executing or pending");
  }
  if (!["prepared", "approval_pending"].includes(swap.status)) {
    throw new ApiError(409, "SWAP_NOT_ALLOWANCE_READY", "The swap is not available for an allowance check");
  }

  const expiresAt = new Date(swap.expiresAt).getTime();
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    throw new ApiError(410, "SWAP_EXPIRED", "The swap quote has expired. Prepare a new swap quote.");
  }

  const wallet = await Wallet.findOne({
    _id: swap.wallet,
    user: userId,
    status: "active",
    network: "celo",
    chainId: CELO_CHAIN_ID
  });
  if (!wallet) throw new ApiError(404, "SWAP_WALLET_NOT_FOUND", "The active Celo swap wallet was not found");

  const tokenAddress = ASSET_ADDRESSES[swap.tokenIn];
  if (
    !tokenAddress ||
    typeof swap.tokenInAddress !== "string" ||
    swap.tokenInAddress.toLowerCase() !== tokenAddress.toLowerCase()
  ) {
    throw new ApiError(400, "INVALID_SWAP_TOKEN", "Swap input token is not a supported canonical Celo asset");
  }

  if (typeof swap.amountInRaw !== "string" || !/^\d+$/.test(swap.amountInRaw) || BigInt(swap.amountInRaw) <= 0n) {
    throw new ApiError(400, "INVALID_SWAP_AMOUNT", "The saved swap input amount is invalid");
  }

  const network = await celoProvider.getNetwork();
  if (Number(network.chainId) !== CELO_CHAIN_ID) {
    throw new ApiError(503, "WRONG_NETWORK", "Allowance checks require Celo Mainnet");
  }

  const token = new Contract(tokenAddress, ERC20_ABI, celoProvider);
  let currentAllowance;
  let ownerAddress;
  try {
    ownerAddress = getAddress(wallet.address);
  } catch (_) {
    throw new ApiError(400, "INVALID_WALLET_ADDRESS", "The swap wallet address is invalid");
  }
  currentAllowance = await token.allowance(ownerAddress, ROUTER_ADDRESS);

  const requiredAllowanceRaw = BigInt(swap.amountInRaw);
  const allowanceSufficient = currentAllowance >= requiredAllowanceRaw;

  // If the blockchain already has sufficient allowance,
  // synchronize the MongoDB approval state.
  if (
    allowanceSufficient &&
    swap.status === "prepared" &&
    swap.approvalStatus === "required"
  ) {
    await Swap.updateOne(
      {
        _id: swap._id,
        user: userId,
        status: "prepared",
        approvalStatus: "required",
        expiresAt: { $gt: new Date() }
      },
      {
        $set: {
          approvalStatus: "approved",
          approvalConfirmedAt: new Date()
        }
      }
    );
  }

  // Reload the record so the response reflects its actual saved state.
  const updatedSwap = await Swap.findOne({
    _id: swap._id,
    user: userId
  });
  return {
    swapId: swap._id.toString(),
    tokenIn: swap.tokenIn,
    tokenInAddress: tokenAddress,
    routerAddress: ROUTER_ADDRESS,
    currentAllowanceRaw: currentAllowance.toString(),
    requiredAllowanceRaw: requiredAllowanceRaw.toString(),
    approvalRequired: !allowanceSufficient,
    allowanceSufficient,
    swapStatus: updatedSwap.status,
    approvalStatus: updatedSwap.approvalStatus,
    approvalResetStatus: updatedSwap.approvalResetStatus,
    transactionHash: updatedSwap.transactionHash || null
  };
}

async function reconcileSwapApprovalTransaction(swapId) {
  if (!mongoose.Types.ObjectId.isValid(swapId)) {
    throw new ApiError(400, "INVALID_SWAP_ID", "A valid swap ID is required");
  }

  const swap = await Swap.findById(swapId);
  if (!swap) return { status: "not_found" };
  if (["confirmed", "failed", "expired"].includes(swap.status) && !["approval_pending"].includes(swap.status)) {
    return { status: swap.status };
  }

  const resetPending = swap.approvalResetStatus === "pending" || swap.approvalResetStatus === "submitting";
  const resetHash = swap.approvalResetTransactionHash || swap.resetTransactionHash;
  const exactPending = swap.approvalStatus === "pending" || swap.approvalStatus === "submitting";
  const exactHash = swap.approvalTransactionHash || swap.exactApprovalTransactionHash;
  const transactionHash = resetPending ? resetHash : (exactPending ? exactHash : null);
  if (!transactionHash) return { status: swap.status };

  const receipt = await celoProvider.getTransactionReceipt(transactionHash);
  if (!receipt) return { status: swap.status };

  if (receipt.status === 0) {
    if (resetPending) {
      await Swap.updateOne(
        { _id: swap._id, approvalResetStatus: { $in: ["pending", "submitting"] } },
        { $set: {
          status: "failed",
          approvalResetStatus: "failed",
          approvalResetFailureReason: "Allowance reset transaction reverted",
          approvalStatus: "required",
          approvalFailureReason: "Allowance reset transaction reverted",
          failedAt: new Date(),
          failureStage: "approval_reset",
          failureReason: "Allowance reset transaction reverted"
        } }
      );
    } else {
      await Swap.updateOne(
        { _id: swap._id, approvalStatus: { $in: ["pending", "submitting"] } },
        { $set: {
          status: "failed",
          approvalStatus: "failed",
          approvalFailureReason: "Exact-amount approval transaction reverted",
          failedAt: new Date(),
          failureStage: "approval",
          failureReason: "Exact-amount approval transaction reverted"
        } }
      );
    }
    return { status: "failed" };
  }

  const wallet = await Wallet.findOne({ _id: swap.wallet, user: swap.user });
  if (!wallet) return { status: swap.status };
  const tokenAddress = ASSET_ADDRESSES[swap.tokenIn];
  if (!tokenAddress) return { status: swap.status };
  const token = new Contract(tokenAddress, ERC20_ABI, celoProvider);
  const allowance = await token.allowance(wallet.address, ROUTER_ADDRESS);

  if (resetPending) {
    if (allowance !== 0n) return { status: "approval_pending" };
    await Swap.updateOne(
      { _id: swap._id, approvalResetStatus: { $in: ["pending", "submitting"] } },
      { $set: {
        approvalResetStatus: "confirmed",
        approvalResetConfirmedAt: new Date(),
        approvalStatus: "required",
        status: "approval_pending"
      } }
    );
    return { status: "approval_pending" };
  }

  if (BigInt(swap.amountInRaw) > allowance) return { status: "approval_pending" };
  if (new Date(swap.expiresAt).getTime() <= Date.now()) {
    await Swap.updateOne(
      { _id: swap._id, approvalStatus: { $in: ["pending", "submitting"] } },
      { $set: {
        approvalStatus: "confirmed",
        approvalConfirmedAt: new Date(),
        status: "expired",
        expiredAt: new Date()
      } }
    );
    return { status: "expired" };
  }

  await Swap.updateOne(
    { _id: swap._id, approvalStatus: { $in: ["pending", "submitting"] } },
    { $set: {
      approvalStatus: "confirmed",
      approvalConfirmedAt: new Date(),
      status: "prepared"
    } }
  );
  return { status: "prepared" };
}

module.exports = {
  checkSwapAllowance,
  reconcileSwapApprovalTransaction
};
