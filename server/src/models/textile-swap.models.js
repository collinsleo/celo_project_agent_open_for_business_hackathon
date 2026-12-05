const mongoose = require("mongoose");

const textileSwapSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    wallet: { type: mongoose.Schema.Types.ObjectId, ref: "Wallet", required: true },
    network: { type: String, enum: ["celo"], default: "celo", required: true },
    chainId: { type: Number, enum: [42220], default: 42220, required: true },
    tokenIn: { type: String, enum: ["cNGN", "USDT"], required: true },
    tokenOut: { type: String, enum: ["cNGN", "USDT"], required: true },
    tokenInAddress: { type: String, required: true, lowercase: true },
    tokenOutAddress: { type: String, required: true, lowercase: true },
    tokenInDecimals: { type: Number, enum: [6], required: true },
    tokenOutDecimals: { type: Number, enum: [6], required: true },
    amountIn: { type: String, required: true },
    amountInRaw: { type: String, required: true },
    buyAmountRaw: { type: String, required: true },
    feeAmountRaw: { type: String, required: true },
    takerPaysRaw: { type: String, required: true },
    rfqId: { type: String, required: true, unique: true },
    claimToken: { type: String, required: true, select: false },
    takerAddress: { type: String, required: true, lowercase: true },
    reactorAddress: { type: String, required: true, lowercase: true },
    spenderAddress: { type: String, required: true, lowercase: true },
    quoteData: { type: mongoose.Schema.Types.Mixed, required: true, select: false },
    transactionData: { type: mongoose.Schema.Types.Mixed, required: true, select: false },
    expiresAt: { type: Date, required: true },
    orderDeadline: { type: Date, required: true },
    latestOrderDeadline: { type: Date, required: true },
    status: {
      type: String,
      enum: ["quoted", "approval_pending", "executing", "pending", "confirmed", "failed", "expired"],
      default: "quoted",
      index: true
    },
    textileStatus: { type: String, default: "quoted" },
    approvalStatus: {
      type: String,
      enum: ["required", "submitting", "pending", "confirmed", "not_required", "failed"],
      default: "required"
    },
    approvalResetStatus: {
      type: String,
      enum: ["not_required", "required", "submitting", "pending", "confirmed", "failed"],
      default: "not_required"
    },
    approvalStage: { type: String, enum: ["reset", "approve"], default: null },
    approvalTransactionHash: { type: String, default: null, lowercase: true },
    approvalResetTransactionHash: { type: String, default: null, lowercase: true },
    approvalFailureReason: { type: String, default: null },
    transactionHash: { type: String, default: null, lowercase: true },
    submitStatus: { type: String, enum: ["not_submitted", "submitted", "failed"], default: "not_submitted" },
    confirmedBlockNumber: { type: Number, default: null },
    confirmedAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
    failureReason: { type: String, default: null }
  },
  { timestamps: true }
);

textileSwapSchema.index({ user: 1, createdAt: -1 });
textileSwapSchema.index({ wallet: 1, status: 1 });
textileSwapSchema.index({ transactionHash: 1 }, { sparse: true });

module.exports = mongoose.model("TextileSwap", textileSwapSchema);