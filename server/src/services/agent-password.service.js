
const bcrypt = require("bcryptjs");
const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");

const User = require("../models/user.models");
const Transfer = require("../models/transfer.modals");
const Swap = require("../models/swap.models");
const TextileSwap = require("../models/textile-swap.models");
const AgentApprovalAuthorization = require("../models/agent-approval-authorization.models");
const ApiError = require("../utils/api-error");

// Configuration
const BCRYPT_ROUNDS = 12;
const MAX_FAILED_ATTEMPTS = 5;
const PASSWORD_LOCKOUT_MS = 15 * 60 * 1000;
const CHAT_SESSION_MS = 10 * 60 * 1000;
const APPROVAL_AUTHORIZATION_MS = 2 * 60 * 1000;

const JWT_ISSUER = "zeekpay-agent-api";
const JWT_AUDIENCE = "zeekpay-agent-chat";

const USER_SELECT =
  "+agentPasswordHash +agentPasswordFailedAttempts +agentPasswordLockedUntil +agentPasswordVersion";

const APPROVAL_KINDS = new Set([
  "transfer",
  "swap-approval",
  "swap-execute",
  "textile-approval",
  "textile-execute"
]);

// -----------------------------------------------------------------------------
// General validation and utility functions
// -----------------------------------------------------------------------------

function validateUserId(userId) {
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    throw new ApiError(
      400,
      "INVALID_USER_ID",
      "A valid user ID is required."
    );
  }
}

function validateResourceId(resourceId) {
  if (!mongoose.Types.ObjectId.isValid(resourceId)) {
    throw new ApiError(
      400,
      "INVALID_APPROVAL_RESOURCE",
      "A valid transaction draft ID is required."
    );
  }
}

function validatePasswordStrength(password) {
  if (
    typeof password !== "string" ||
    password.length < 12 ||
    password.length > 72 ||
    Buffer.byteLength(password, "utf8") > 72
  ) {
    throw new ApiError(
      400,
      "WEAK_AGENT_PASSWORD",
      "Agent Password must be 12 to 72 characters."
    );
  }

  if (
    !/[a-z]/.test(password) ||
    !/[A-Z]/.test(password) ||
    !/\d/.test(password) ||
    !/[^A-Za-z0-9]/.test(password)
  ) {
    throw new ApiError(
      400,
      "WEAK_AGENT_PASSWORD",
      "Use uppercase and lowercase letters, a number, and a symbol."
    );
  }
}

function hashValue(value) {
  return crypto
    .createHash("sha256")
    .update(value)
    .digest("hex");
}

function canonicalize(value) {
  if (value === undefined) return null;

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }

  if (value && typeof value === "object") {
    return Object.keys(value)
      .sort()
      .reduce((result, key) => {
        result[key] = canonicalize(value[key]);
        return result;
      }, {});
  }

  return value;
}

function stableFingerprint(value) {
  return hashValue(JSON.stringify(canonicalize(value)));
}

function normalizedId(value) {
  return value?._id?.toString?.() || value?.toString?.() || null;
}

function expiryMillis(value) {
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function assertPreparedRecord(record, label, now) {
  if (
    !record ||
    !["prepared", "approval_pending", "quoted"].includes(record.status) ||
    expiryMillis(record.expiresAt) <= now().getTime()
  ) {
    throw new ApiError(
      409,
      "APPROVAL_DRAFT_UNAVAILABLE",
      `The ${label} is no longer available for approval.`
    );
  }
}

function getJwtSecret() {
  if (!process.env.JWT_SECRET) {
    throw new ApiError(
      503,
      "SESSION_NOT_CONFIGURED",
      "Authentication is not configured."
    );
  }

  return process.env.JWT_SECRET;
}

// -----------------------------------------------------------------------------
// Approval transaction snapshot
// -----------------------------------------------------------------------------
// This function creates a consistent representation of the exact transaction
// details being authorized. The same snapshot is checked when authorization
// is consumed.

async function loadApprovalSnapshot({
  userId,
  kind,
  resourceId,
  stage,
  TransferModel,
  SwapModel,
  TextileSwapModel,
  now
}) {
  validateUserId(userId);
  validateResourceId(resourceId);

  if (!APPROVAL_KINDS.has(kind)) {
    throw new ApiError(
      400,
      "INVALID_APPROVAL_KIND",
      "This transaction approval type is not supported."
    );
  }

  // ---------------------------------------------------------------------------
  // Standard wallet transfer
  // ---------------------------------------------------------------------------

  if (kind === "transfer") {
    const record = await TransferModel.findOne({
      _id: resourceId,
      user: userId
    }).lean();

    assertPreparedRecord(record, "transfer", now);

    if (
      record.status !== "prepared" ||
      record.network !== "celo" ||
      record.chainId !== 42220
    ) {
      throw new ApiError(
        409,
        "APPROVAL_DRAFT_UNAVAILABLE",
        "The transfer is no longer available for approval."
      );
    }

    return {
      kind,
      id: normalizedId(record._id),
      user: normalizedId(record.user),
      wallet: normalizedId(record.wallet),

      recipientType: record.recipientType,
      recipientUser: normalizedId(record.recipientUser),
      recipientAddress: record.recipientAddress,

      asset: record.asset,
      tokenAddress: record.tokenAddress,
      decimals: record.decimals,
      amount: record.amount,
      rawAmount: record.rawAmount,

      network: record.network,
      chainId: record.chainId,

      gasLimit: record.gasLimit,
      gasPriceWei: record.gasPriceWei,
      estimatedFeeWei: record.estimatedFeeWei,

      expiresAt: record.expiresAt,
      status: record.status
    };
  }

  // ---------------------------------------------------------------------------
  // Uniswap swap approval and execution
  // ---------------------------------------------------------------------------

  if (kind === "swap-approval" || kind === "swap-execute") {
    const record = await SwapModel.findOne({
      _id: resourceId,
      user: userId
    }).lean();

    assertPreparedRecord(record, "swap", now);

    if (
      record.network !== "celo" ||
      record.chainId !== 42220 ||
      (kind === "swap-execute" && record.status !== "prepared")
    ) {
      throw new ApiError(
        409,
        "APPROVAL_DRAFT_UNAVAILABLE",
        "The swap is no longer available for approval."
      );
    }

    if (
      kind === "swap-approval" &&
      !["reset", "approve"].includes(stage)
    ) {
      throw new ApiError(
        400,
        "INVALID_APPROVAL_STAGE",
        "A valid swap approval stage is required."
      );
    }

    return {
      kind,
      id: normalizedId(record._id),
      user: normalizedId(record.user),
      wallet: normalizedId(record.wallet),

      tokenIn: record.tokenIn,
      tokenOut: record.tokenOut,

      tokenInAddress: record.tokenInAddress,
      tokenOutAddress: record.tokenOutAddress,

      tokenInDecimals: record.tokenInDecimals,
      tokenOutDecimals: record.tokenOutDecimals,

      amountInRaw: record.amountInRaw,
      quotedAmountOutRaw: record.quotedAmountOutRaw,
      minAmountOutRaw: record.minAmountOutRaw,

      poolAddress: record.poolAddress,
      feeTier: record.feeTier,
      slippageBps: record.slippageBps,

      approvalStage: kind === "swap-approval" ? stage : null,

      network: record.network,
      chainId: record.chainId,

      expiresAt: record.expiresAt,
      status: record.status,

      approvalStatus: record.approvalStatus,
      approvalResetStatus: record.approvalResetStatus
    };
  }

  // ---------------------------------------------------------------------------
  // Textile FX approval and execution
  // ---------------------------------------------------------------------------

  const record = await TextileSwapModel.findOne({
    _id: resourceId,
    user: userId
  })
    .select("+transactionData")
    .lean();

  assertPreparedRecord(record, "Textile quote", now);

  if (
    record.network !== "celo" ||
    record.chainId !== 42220 ||
    (kind === "textile-execute" && record.status !== "quoted")
  ) {
    throw new ApiError(
      409,
      "APPROVAL_DRAFT_UNAVAILABLE",
      "The Textile quote is no longer available for approval."
    );
  }

  if (
    kind === "textile-approval" &&
    !["reset", "approve"].includes(stage)
  ) {
    throw new ApiError(
      400,
      "INVALID_APPROVAL_STAGE",
      "A valid Textile approval stage is required."
    );
  }

  return {
    kind,
    id: normalizedId(record._id),
    user: normalizedId(record.user),
    wallet: normalizedId(record.wallet),

    tokenIn: record.tokenIn,
    tokenOut: record.tokenOut,

    tokenInAddress: record.tokenInAddress,
    tokenOutAddress: record.tokenOutAddress,

    tokenInDecimals: record.tokenInDecimals,
    tokenOutDecimals: record.tokenOutDecimals,

    amountInRaw: record.amountInRaw,
    buyAmountRaw: record.buyAmountRaw,
    feeAmountRaw: record.feeAmountRaw,
    takerPaysRaw: record.takerPaysRaw,

    takerAddress: record.takerAddress,
    reactorAddress: record.reactorAddress,
    spenderAddress: record.spenderAddress,

    approvalStage: kind === "textile-approval" ? stage : null,

    transaction:
      kind === "textile-execute"
        ? record.transactionData?.swap
        : record.transactionData?.approval,

    network: record.network,
    chainId: record.chainId,

    expiresAt: record.expiresAt,
    orderDeadline: record.orderDeadline,
    latestOrderDeadline: record.latestOrderDeadline,

    status: record.status,
    approvalStatus: record.approvalStatus,
    approvalResetStatus: record.approvalResetStatus
  };
}

// -----------------------------------------------------------------------------
// Main Agent Password service
// -----------------------------------------------------------------------------

function createAgentPasswordService({
  UserModel = User,
  AuthorizationModel = AgentApprovalAuthorization,
  TransferModel = Transfer,
  SwapModel = Swap,
  TextileSwapModel = TextileSwap,
  now = () => new Date(),
  hashPassword = (password) => bcrypt.hash(password, BCRYPT_ROUNDS),
  comparePassword = bcrypt.compare
} = {}) {

  // ---------------------------------------------------------------------------
  // Load authenticated user and password fields
  // ---------------------------------------------------------------------------

  async function getUserForPassword(userId) {
    validateUserId(userId);

    const user = await UserModel.findById(userId).select(USER_SELECT);

    if (!user || user.status !== "active") {
      throw new ApiError(
        404,
        "USER_NOT_FOUND",
        "User account was not found."
      );
    }

    return user;
  }

  // ---------------------------------------------------------------------------
  // Check whether Agent Password has been configured
  // ---------------------------------------------------------------------------

  async function getPasswordStatus(userId) {
    const user = await getUserForPassword(userId);

    return {
      hasAgentPassword: Boolean(user.agentPasswordHash)
    };
  }

  // ---------------------------------------------------------------------------
  // Create Agent Password
  // ---------------------------------------------------------------------------

  async function createPassword(userId, { password, confirmPassword }) {
    if (password !== confirmPassword) {
      throw new ApiError(
        400,
        "AGENT_PASSWORD_MISMATCH",
        "Agent Password confirmation does not match."
      );
    }

    validatePasswordStrength(password);

    const user = await getUserForPassword(userId);

    if (user.agentPasswordHash) {
      throw new ApiError(
        409,
        "AGENT_PASSWORD_ALREADY_SET",
        "An Agent Password already exists. Verify the current password to change it."
      );
    }

    const passwordHash = await hashPassword(password);

    const updated = await UserModel.findOneAndUpdate(
      {
        _id: userId,
        status: "active",
        $or: [
          { agentPasswordHash: null },
          { agentPasswordHash: { $exists: false } }
        ]
      },
      {
        $set: {
          agentPasswordHash: passwordHash,
          agentPasswordFailedAttempts: 0,
          agentPasswordLockedUntil: null
        },
        $inc: {
          agentPasswordVersion: 1
        }
      },
      { new: true }
    );

    if (!updated) {
      throw new ApiError(
        409,
        "AGENT_PASSWORD_ALREADY_SET",
        "An Agent Password already exists. Verify the current password to change it."
      );
    }

    return {
      hasAgentPassword: true
    };
  }

  // ---------------------------------------------------------------------------
  // Verify Agent Password
  // ---------------------------------------------------------------------------

  async function verifyPassword(userId, password) {
    const user = await getUserForPassword(userId);

    if (!user.agentPasswordHash) {
      throw new ApiError(
        409,
        "AGENT_PASSWORD_NOT_SET",
        "Create an Agent Password in Settings before unlocking the Agent."
      );
    }

    const currentTime = now();
    const lockedUntil = user.agentPasswordLockedUntil
      ? new Date(user.agentPasswordLockedUntil)
      : null;

    if (lockedUntil && lockedUntil.getTime() > currentTime.getTime()) {
      throw new ApiError(
        429,
        "AGENT_PASSWORD_LOCKED",
        "Too many incorrect attempts. Try again after the temporary lock expires."
      );
    }

    const valid =
      typeof password === "string" &&
      Buffer.byteLength(password, "utf8") <= 72 &&
      await comparePassword(password, user.agentPasswordHash);

    if (!valid) {
      const lockExpiry = new Date(
        currentTime.getTime() + PASSWORD_LOCKOUT_MS
      );

      // Atomic increment: concurrent incorrect attempts cannot overwrite
      // each other's failed-attempt count.
      const updatedUser = await UserModel.findOneAndUpdate(
        {
          _id: userId,
          status: "active",
          agentPasswordHash: user.agentPasswordHash,
          $or: [
            { agentPasswordLockedUntil: null },
            { agentPasswordLockedUntil: { $exists: false } },
            { agentPasswordLockedUntil: { $lte: currentTime } }
          ]
        },
        [
          {
            $set: {
              agentPasswordFailedAttempts: {
                $add: [
                  { $ifNull: ["$agentPasswordFailedAttempts", 0] },
                  1
                ]
              }
            }
          },
          {
            $set: {
              agentPasswordLockedUntil: {
                $cond: [
                  {
                    $gte: [
                      "$agentPasswordFailedAttempts",
                      MAX_FAILED_ATTEMPTS
                    ]
                  },
                  lockExpiry,
                  null
                ]
              },
              agentPasswordFailedAttempts: {
                $cond: [
                  {
                    $gte: [
                      "$agentPasswordFailedAttempts",
                      MAX_FAILED_ATTEMPTS
                    ]
                  },
                  0,
                  "$agentPasswordFailedAttempts"
                ]
              }
            }
          }
        ],
        { new: true }
      );

      if (
        !updatedUser ||
        updatedUser.agentPasswordLockedUntil
      ) {
        throw new ApiError(
          429,
          "AGENT_PASSWORD_LOCKED",
          "Too many incorrect attempts. Try again after the temporary lock expires."
        );
      }

      throw new ApiError(
        401,
        "INCORRECT_AGENT_PASSWORD",
        "The Agent Password is incorrect."
      );
    }

    // Clear previous failures after successful verification.
    if (
      Number(user.agentPasswordFailedAttempts || 0) !== 0 ||
      user.agentPasswordLockedUntil
    ) {
      await UserModel.updateOne(
        {
          _id: userId,
          agentPasswordHash: user.agentPasswordHash
        },
        {
          $set: {
            agentPasswordFailedAttempts: 0,
            agentPasswordLockedUntil: null
          }
        }
      );
    }

    return user;
  }

  // ---------------------------------------------------------------------------
  // Change Agent Password
  // ---------------------------------------------------------------------------

  async function changePassword(
    userId,
    { currentPassword, newPassword, confirmPassword }
  ) {
    if (newPassword !== confirmPassword) {
      throw new ApiError(
        400,
        "AGENT_PASSWORD_MISMATCH",
        "Agent Password confirmation does not match."
      );
    }

    validatePasswordStrength(newPassword);

    const user = await verifyPassword(userId, currentPassword);

    if (await comparePassword(newPassword, user.agentPasswordHash)) {
      throw new ApiError(
        400,
        "AGENT_PASSWORD_UNCHANGED",
        "Choose a different Agent Password."
      );
    }

    const passwordHash = await hashPassword(newPassword);

    const update = await UserModel.updateOne(
      {
        _id: userId,
        status: "active",
        agentPasswordHash: user.agentPasswordHash,
        agentPasswordVersion: user.agentPasswordVersion || 0
      },
      {
        $set: {
          agentPasswordHash: passwordHash,
          agentPasswordFailedAttempts: 0,
          agentPasswordLockedUntil: null
        },
        $inc: {
          agentPasswordVersion: 1
        }
      }
    );

    if ((update.modifiedCount ?? 0) !== 1) {
      throw new ApiError(
        409,
        "AGENT_PASSWORD_CHANGED",
        "The Agent Password changed in another request. Try again."
      );
    }

    return {
      hasAgentPassword: true
    };
  }

  // ---------------------------------------------------------------------------
  // Create a short-lived Agent chat session
  // ---------------------------------------------------------------------------

  function signChatSession(userId, passwordVersion) {
    const secret = getJwtSecret();

    return jwt.sign(
      {
        scope: "agent-chat",
        passwordVersion,
        iat: Math.floor(now().getTime() / 1000)
      },
      secret,
      {
        algorithm: "HS256",
        subject: userId.toString(),
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
        expiresIn: "10m"
      }
    );
  }

  // ---------------------------------------------------------------------------
  // Unlock Agent chat
  // ---------------------------------------------------------------------------

  async function unlockChat(userId, password) {
    const user = await verifyPassword(userId, password);

    const version = Number(user.agentPasswordVersion || 0);

    return {
      chatSessionToken: signChatSession(user._id, version),
      expiresInSeconds: CHAT_SESSION_MS / 1000
    };
  }

  // ---------------------------------------------------------------------------
  // Refresh Agent chat session
  // ---------------------------------------------------------------------------

  async function refreshChatSession(userId, token) {
    let payload;

    try {
      const secret = getJwtSecret();

      payload = jwt.verify(token, secret, {
        algorithms: ["HS256"],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
        clockTimestamp: Math.floor(now().getTime() / 1000)
      });
    } catch (error) {
      if (error instanceof ApiError && error.statusCode === 503) {
        throw error;
      }

      throw new ApiError(
        423,
        "AGENT_CHAT_LOCKED",
        "Unlock the Agent with your Agent Password to continue."
      );
    }

    if (
      payload.scope !== "agent-chat" ||
      payload.sub !== userId.toString()
    ) {
      throw new ApiError(
        423,
        "AGENT_CHAT_LOCKED",
        "Unlock the Agent with your Agent Password to continue."
      );
    }

    const user = await getUserForPassword(userId);

    const version = Number(user.agentPasswordVersion || 0);

    if (
      !user.agentPasswordHash ||
      version !== Number(payload.passwordVersion)
    ) {
      throw new ApiError(
        423,
        "AGENT_CHAT_LOCKED",
        "Unlock the Agent with your Agent Password to continue."
      );
    }

    return {
      chatSessionToken: signChatSession(user._id, version),
      expiresInSeconds: CHAT_SESSION_MS / 1000
    };
  }

  // ---------------------------------------------------------------------------
  // Authorize a transaction after fresh Agent Password verification
  // ---------------------------------------------------------------------------

  async function authorizeApproval({
    userId,
    password,
    kind,
    resourceId,
    stage
  }) {
    const user = await verifyPassword(userId, password);

    const snapshot = await loadApprovalSnapshot({
      userId,
      kind,
      resourceId,
      stage,
      TransferModel,
      SwapModel,
      TextileSwapModel,
      now
    });

    // Generate a cryptographically secure, single-use token.
    const token = crypto.randomBytes(32).toString("base64url");

    const expiresAt = new Date(
      now().getTime() + APPROVAL_AUTHORIZATION_MS
    );

    await AuthorizationModel.create({
      user: userId,
      kind,
      resourceId,
      stage: stage || null,
      tokenHash: hashValue(token),
      detailsFingerprint: stableFingerprint(snapshot),
      passwordVersion: Number(user.agentPasswordVersion || 0),
      expiresAt
    });

    return {
      authorizationToken: token,
      expiresAt
    };
  }

  // ---------------------------------------------------------------------------
  // Consume transaction authorization exactly once
  // ---------------------------------------------------------------------------

  async function consumeApprovalAuthorization({
    userId,
    kind,
    resourceId,
    stage,
    token
  }) {
    validateUserId(userId);

    if (
      typeof token !== "string" ||
      token.length < 32 ||
      token.length > 128
    ) {
      throw new ApiError(
        403,
        "APPROVAL_AUTHORIZATION_INVALID",
        "Verify your Agent Password again before approving this transaction."
      );
    }

    const [user, snapshot] = await Promise.all([
      UserModel.findById(userId)
        .select("+agentPasswordVersion")
        .lean(),

      loadApprovalSnapshot({
        userId,
        kind,
        resourceId,
        stage,
        TransferModel,
        SwapModel,
        TextileSwapModel,
        now
      })
    ]);

    if (!user || user.status !== "active") {
      throw new ApiError(
        404,
        "USER_NOT_FOUND",
        "User account was not found."
      );
    }

    const currentTime = now();

    // Atomic consumption prevents the same authorization token
    // from being successfully used more than once.
    const authorization = await AuthorizationModel.findOneAndUpdate(
      {
        user: userId,
        kind,
        resourceId,
        stage: stage || null,

        tokenHash: hashValue(token),
        detailsFingerprint: stableFingerprint(snapshot),

        passwordVersion: Number(user.agentPasswordVersion || 0),

        expiresAt: { $gt: currentTime },
        consumedAt: null
      },
      {
        $set: {
          consumedAt: currentTime
        }
      },
      {
        new: true
      }
    );

    if (!authorization) {
      throw new ApiError(
        403,
        "APPROVAL_AUTHORIZATION_INVALID",
        "This approval authorization is expired, reused, or no longer matches the transaction details."
      );
    }

    return true;
  }

  // ---------------------------------------------------------------------------
  // Public service methods
  // ---------------------------------------------------------------------------

  return {
    getPasswordStatus,
    createPassword,
    changePassword,
    verifyPassword,
    unlockChat,
    refreshChatSession,
    authorizeApproval,
    consumeApprovalAuthorization
  };
}

// -----------------------------------------------------------------------------
// Default service instance
// -----------------------------------------------------------------------------

const agentPasswordService = createAgentPasswordService();

module.exports = {
  CHAT_SESSION_MS,
  APPROVAL_AUTHORIZATION_MS,
  validatePasswordStrength,
  stableFingerprint,
  createAgentPasswordService,
  agentPasswordService
};
