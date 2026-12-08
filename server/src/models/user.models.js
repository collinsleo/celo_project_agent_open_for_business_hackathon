const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120
    },
    username: {
      type: String,
      lowercase: true,
      trim: true,
      default: null,
      minlength: 3,
      maxlength: 20
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254
    },
    passwordHash: {
      type: String,
      required: true,
      select: false
    },
    agentPasswordHash: {
      type: String,
      default: null,
      select: false
    },
    agentPasswordFailedAttempts: {
      type: Number,
      default: 0,
      select: false
    },
    agentPasswordLockedUntil: {
      type: Date,
      default: null,
      select: false
    },
    agentPasswordVersion: {
      type: Number,
      default: 0,
      select: false
    },
    accountType: {
      type: String,
      enum: ["individual", "business"],
      default: "individual",
      required: true
    },
    businessName: {
      type: String,
      trim: true,
      default: null,
      required: function () {
        return this.accountType === "business";
      } 
    },
    role: {
      type: String,
      enum: ["user", "admin"],
      default: "user"
    },
    isEmailVerified: {
      type: Boolean,
      default: false
    },
    status: {
      type: String,
      enum: ["active", "suspended"],
      default: "active"
    }
  },
  {
    timestamps: true
  }
);

userSchema.index(
  { username: 1 },
  {
    name: "username_case_insensitive_unique",
    unique: true,
    partialFilterExpression: { username: { $type: "string" } },
    collation: { locale: "en", strength: 2 }
  }
);

userSchema.index(
  { businessName: 1 },
  {
    unique: true,
    partialFilterExpression: {
      accountType: "business",
      businessName: { $type: "string" }
    }
  }
);
module.exports = mongoose.model("User", userSchema);
