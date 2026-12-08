const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/user.models");
const ApiError = require("../utils/api-error");

const BCRYPT_ROUNDS = 12;
const JWT_ISSUER = "zeekpay-agent-api";

function toPublicUser(user) {
  return {
    id: user.id,
    fullName: user.fullName,
    username: user.username || null,
    email: user.email,
    accountType: user.accountType,
    businessName: user.businessName,
    role: user.role,
    isEmailVerified: user.isEmailVerified,
    status: user.status,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt
  };
}

function isDuplicateUsernameError(error) {
  return error.code === 11000 && (
    error.keyPattern?.username ||
    error.keyValue?.username ||
    error.message?.includes("username_case_insensitive_unique")
  );
}

async function checkUsernameAvailability(userId, username) {
  const existingUser = await User.findOne({
    username,
    _id: { $ne: userId }
  })
    .collation({ locale: "en", strength: 2 })
    .select("_id")
    .lean();

  return {
    username,
    available: !existingUser
  };
}

async function updateUsername(userId, username) {
  try {
    const user = await User.findByIdAndUpdate(
      userId,
      { $set: { username } },
      { new: true, runValidators: true }
    );

    if (!user) {
      throw new ApiError(404, "USER_NOT_FOUND", "User account was not found");
    }

    return { user: toPublicUser(user) };
  } catch (error) {
    if (isDuplicateUsernameError(error)) {
      throw new ApiError(409, "USERNAME_TAKEN", "That username is already taken");
    }
    throw error;
  }
}

function createToken(user) {
  return jwt.sign({}, process.env.JWT_SECRET, {
    algorithm: "HS256",
    subject: user.id,
    issuer: JWT_ISSUER,
    expiresIn: process.env.JWT_EXPIRES_IN
  });
}

async function register(input) {
  const businessName = input.accountType === "individual"
  ? null : input.businessName;

  console.log(input, input.accountType,businessName);
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
  const user = await User.create({
    fullName: input.fullName,
    email: input.email,
    passwordHash,
    accountType: input.accountType,
    businessName
  });

  

  return {
    user: toPublicUser(user),
    token: createToken(user)
  };
}

async function login({ email, password }) {
  const user = await User.findOne({ email }).select("+passwordHash");
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new ApiError(401, "INVALID_CREDENTIALS", "Invalid email or password");
  }

  if (user.status !== "active") {
    throw new ApiError(403, "ACCOUNT_UNAVAILABLE", "This account is unavailable");
  }

  return {
    user: toPublicUser(user),
    token: createToken(user)
  };
}

function getProfile(user) {
  return toPublicUser(user);
}

module.exports = {
  register,
  login,
  getProfile,
  checkUsernameAvailability,
  updateUsername
};
