const mongoose = require("mongoose");

const transactionSummarySchema = new mongoose.Schema(
  {
    eventId: { type: String, required: true, unique: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    wallet: { type: mongoose.Schema.Types.ObjectId, ref: "Wallet", required: true },
    operationType: {
      type: String,
      enum: ["wallet_activity", "transfer", "swap", "textile_fx", "token_approval"],
      required: true
    },
    direction: { type: String, enum: ["incoming", "outgoing"], required: true },
    asset: { type: String, required: true },
    tokenAddress: { type: String, default: null, lowercase: true },
    amount: { type: String, required: true },
    rawAmount: { type: String, required: true },
    decimals: { type: Number, required: true },
    transactionHash: { type: String, default: null, lowercase: true },
    network: { type: String, enum: ["celo"], default: "celo", required: true },
    chainId: { type: Number, default: 42220, required: true },
    status: {
      type: String,
      enum: ["prepared", "approval_pending", "executing", "pending", "submitted", "confirmed", "failed", "expired", "cancelled", "reorged"],
      default: "pending",
      required: true
    },
    sourceModel: { type: String, required: true },
    sourceId: { type: String, required: true },
    senderAddress: { type: String, default: null, lowercase: true },
    recipientAddress: { type: String, default: null, lowercase: true },
    blockNumber: { type: Number, default: null },
    blockHash: { type: String, default: null, lowercase: true },
    occurredAt: { type: Date, required: true },
    confirmedAt: { type: Date, default: null },
    failureReason: { type: String, default: null }
  },
  { timestamps: true }
);

transactionSummarySchema.index({ user: 1, occurredAt: -1 });
transactionSummarySchema.index({ user: 1, status: 1, occurredAt: -1 });
transactionSummarySchema.index({ transactionHash: 1, user: 1 }, { sparse: true });

module.exports = mongoose.model("TransactionSummary", transactionSummarySchema);
