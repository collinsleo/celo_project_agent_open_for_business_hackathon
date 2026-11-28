
const mongoose = require("mongoose");

const transferSchema = new mongoose.Schema(
  {
    // User who initiated the transfer
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true
    },

    // Sender's ZeekPay wallet
    wallet: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Wallet",
      required: true
    },

    // Recipient details
    recipientType: {
      type: String,
      enum: ["external", "internal"],
      required: true
    },

    recipientUser: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null
    },

    recipientAddress: {
      type: String,
      required: true,
      lowercase: true
    },

    // Asset being transferred
    asset: {
      type: String,
      enum: ["CELO", "USDT"],
      required: true
    },

    tokenAddress: {
      type: String,
      default: null,
      lowercase: true
    },

    decimals: {
      type: Number,
      required: true
    },

    // Amount stored as strings to preserve precision
    amount: {
      type: String,
      required: true
    },

    rawAmount: {
      type: String,
      required: true
    },

    // Network information
    network: {
      type: String,
      default: "celo"
    },

    chainId: {
      type: Number,
      default: 42220
    },

    // Estimated network fee (paid in CELO)
    gasLimit: {
      type: String,
      default: null
    },

    gasPriceWei: {
      type: String,
      default: null
    },

    estimatedFeeWei: {
      type: String,
      default: null
    },

    estimatedFeeCelo: {
      type: String,
      default: null
    },

    // Transfer lifecycle
    status: {
      type: String,
      enum: [
        "prepared",
        "executing",
        "pending",
        "confirmed",
        "failed",
        "expired",
        "cancelled"
      ],
      default: "prepared",
      index: true
    },

    // Approval and execution timestamps
    approvedAt: {
      type: Date,
      default: null
    },

    executionStartedAt: {
      type: Date,
      default: null
    },

    expiresAt: {
      type: Date,
      required: true
    },

    // Blockchain result
    transactionHash: {
      type: String,
      default: null,
      lowercase: true
    },

    blockNumber: {
      type: Number,
      default: null
    },

    confirmedAt: {
      type: Date,
      default: null
    },

    failureReason: {
      type: String,
      default: null
    }
  },
  {
    timestamps: true
  }
);

// Efficient transfer history queries
transferSchema.index({
  user: 1,
  createdAt: -1
});

transferSchema.index({
  wallet: 1,
  createdAt: -1
});

module.exports = mongoose.model("Transfer", transferSchema);
