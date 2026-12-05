const mongoose = require("mongoose");

const authorizationSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    kind: {
      type: String,
      enum: ["transfer", "swap-approval", "swap-execute", "textile-approval", "textile-execute"],
      required: true
    },
    resourceId: { type: mongoose.Schema.Types.ObjectId, required: true },
    stage: { type: String, default: null },
    tokenHash: { type: String, required: true, select: false },
    detailsFingerprint: { type: String, required: true, select: false },
    passwordVersion: { type: Number, required: true },
    expiresAt: { type: Date, required: true },
    consumedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

authorizationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
authorizationSchema.index({ user: 1, resourceId: 1, createdAt: -1 });

module.exports = mongoose.model("AgentApprovalAuthorization", authorizationSchema);