
const mongoose = require("mongoose");

const erc8004RegistrationSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true
    },

    walletAddress: {
      type: String,
      required: true,
      lowercase: true
    },

    chainId: {
      type: Number,
      default: 42220,
      required: true
    },

    registryAddress: {
      type: String,
      required: true
    },

    agentURI: {
      type: String,
      required: true
    },

    agentId: {
      type: String,
      default: null
    },

    transactionHash: {
      type: String,
      default: null
    },

    status: {
      type: String,
      enum: ["pending", "confirmed", "failed"],
      default: "pending"
    }
  },
  { timestamps: true }
);

erc8004RegistrationSchema.index(
  { user: 1, chainId: 1 },
  { unique: true }
);

module.exports = mongoose.model(
  "ERC8004Registration",
  erc8004RegistrationSchema
);