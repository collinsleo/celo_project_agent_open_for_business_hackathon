
const mongoose = require("mongoose");

const monitoringStateSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true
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

    lastProcessedBlock: {
      type: Number,
      required: true,
      default: 0
    }
  },
  {
    timestamps: true
  }
);

const MonitoringState = mongoose.model(
  "MonitoringState",
  monitoringStateSchema
);

module.exports = MonitoringState;
