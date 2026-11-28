
const mongoose = require("mongoose");

const walletSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true
    },

    address: {
      type: String,
      required: true,
      unique: true,
      lowercase: true
    },

    encryptedPrivateKey: {
      type: String,
      required: true,
      select: false
    },

    iv: {
      type: String,
      required: true,
      select: false
    },

    authTag: {
      type: String,
      required: true,
      select: false
    },

    network: {
      type: String,
      default: "celo"
    },

    chainId: {
      type: Number,
      default: 42220
    },

    walletType: {
      type: String,
      default: "platform"
    },

    status: {
      type: String,
      enum: ["active", "suspended"],
      default: "active"
    }
  },
  { timestamps: true }
);

module.exports = mongoose.model("Wallet", walletSchema);
