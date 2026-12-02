const mongoose = require("mongoose");

const swapSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    wallet: { type: mongoose.Schema.Types.ObjectId, ref: "Wallet", required: true },
    network: { type: String, enum: ["celo"], default: "celo", required: true },
    chainId: { type: Number, default: 42220, required: true },
    tokenIn: { type: String, enum: ["CELO", "USDT"], required: true },
    tokenOut: { type: String, enum: ["CELO", "USDT"], required: true },
    tokenInAddress: { type: String, required: true },
    tokenOutAddress: { type: String, required: true },
    tokenInDecimals: { type: Number, required: true },
    tokenOutDecimals: { type: Number, required: true },
    amountIn: { type: String, required: true },
    quotedAmountOut: { type: String, required: true },
    minAmountOut: { type: String, required: true },
    amountInRaw: { type: String, required: true },
    quotedAmountOutRaw: { type: String, required: true },
    minAmountOutRaw: { type: String, required: true },
    poolAddress: { type: String, required: true },
    feeTier: { type: Number, required: true },
    slippageBps: { type: Number, required: true },
    gasEstimate: { type: String, default: null },
    quoteBlockNumber: { type: Number, required: true },
    quotedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    status: {
      type: String,
      enum: ["prepared", "approval_pending", "executing", "pending", "confirmed", "failed", "expired"],
      default: "prepared",
      index: true
    },
    approvalStatus: {
      type: String,
      enum: ["not_required", "required", "pending", "submitting", "reset_pending", "reset_confirmed", "exact_pending", "confirmed", "failed", "approved"],
      default: "required"
    },
    approvalTransactionHash: { type: String, default: null, lowercase: true },
    approvalAmountRaw: { type: String, default: null },
    approvalConfirmedAt: { type: Date, default: null },
    approvalFailureReason: { type: String, default: null },
    approvalResetStatus: {
      type: String,
      enum: ["not_required", "required", "pending", "submitting", "confirmed", "failed"],
      default: "not_required"
    },
    approvalResetAmountRaw: { type: String, default: null },
    approvalResetSubmittedAt: { type: Date, default: null },
    approvalResetConfirmedAt: { type: Date, default: null },
    approvalResetFailureReason: { type: String, default: null },
    approvalResetTransactionHash: { type: String, default: null, lowercase: true },
    approvalResetAmountRaw: { type: String, default: null },
    approvalResetTransactionHash: { type: String, default: null, lowercase: true },
    approvalResetSubmittedAt: { type: Date, default: null },
    approvalResetConfirmedAt: { type: Date, default: null },
    approvalResetFailureReason: { type: String, default: null },
    exactApprovalTransactionHash: { type: String, default: null, lowercase: true },
    exactApprovalConfirmedAt: { type: Date, default: null },
    resetTransactionHash: { type: String, default: null, lowercase: true },
    resetConfirmedAt: { type: Date, default: null },
    transactionHash: { type: String, default: null, lowercase: true },
    confirmedBlockNumber: { type: Number, default: null },
    actualAmountOut: { type: String, default: null },
    actualGasUsed: { type: String, default: null },
    actualGasFee: { type: String, default: null },
    failureStage: { type: String, default: null },
    failureReason: { type: String, default: null },
    executionStartedAt: { type: Date, default: null },
    confirmedAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
    expiredAt: { type: Date, default: null }
  },
  { timestamps: true }
);

swapSchema.index({ user: 1, createdAt: -1 });
swapSchema.index({ wallet: 1, status: 1 });
swapSchema.index({ transactionHash: 1 }, { sparse: true });
swapSchema.index({ approvalTransactionHash: 1 }, { sparse: true });
swapSchema.index({ approvalResetTransactionHash: 1 }, { sparse: true });
swapSchema.index({ resetTransactionHash: 1 }, { sparse: true });
swapSchema.index({ exactApprovalTransactionHash: 1 }, { sparse: true });

module.exports = mongoose.model("Swap", swapSchema);
