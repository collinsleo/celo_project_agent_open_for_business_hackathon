
const mongoose = require("mongoose");

const transactionSchema = new mongoose.Schema(
  {
    // The ZeekPay user who owns this transaction record
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true
    },

    // The ZeekPay wallet involved
    wallet: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Wallet",
      required: true
    },

    // Unique identifier for this wallet's blockchain activity
    eventId: {
      type: String,
      required: true,
      unique: true
    },

    transactionHash: {
      type: String,
      required: true,
      lowercase: true
    },

    // Used for identifying individual token transfer events
    logIndex: {
      type: Number,
      default: null
    },

    network: {
      type: String,
      required: true,
      default: "celo"
    },

    chainId: {
      type: Number,
      required: true,
      default: 42220
    },

    asset: {
      type: String,
      enum: ["CELO", "USDT", "cNGN"],
      required: true
    },

    tokenAddress: {
      type: String,
      lowercase: true,
      default: null
    },

    from: {
      type: String,
      required: true,
      lowercase: true
    },

    to: {
      type: String,
      required: true,
      lowercase: true
    },

    // Human-readable amount, e.g. "25.5"
    amount: {
      type: String,
      required: true
    },

    // Original blockchain amount before decimal formatting
    rawAmount: {
      type: String,
      required: true
    },

    decimals: {
      type: Number,
      required: true
    },

    direction: {
      type: String,
      enum: ["incoming", "outgoing"],
      required: true
    },

    blockNumber: {
      type: Number,
      required: true
    },

    blockHash: {
      type: String,
      required: true,
      lowercase: true
    },

    blockTimestamp: {
      type: Date,
      required: true
    },

    confirmations: {
      type: Number,
      default: 0
    },

    status: {
      type: String,
      enum: ["pending", "confirmed", "failed", "reorged"],
      default: "pending"
    },

    confirmedAt: {
      type: Date,
      default: null
    }
  },
  {
    timestamps: true
  }
);

// Efficient transaction history queries
transactionSchema.index({ user: 1, createdAt: -1 });
transactionSchema.index({ wallet: 1, blockNumber: -1 });

const Transaction = mongoose.model(
  "Transaction",
  transactionSchema
);

module.exports = Transaction;
