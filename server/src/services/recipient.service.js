
const User = require("../models/user.models");
const Wallet = require("../models/wallet.models");
const ApiError = require("../utils/api-error");

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function searchRecipients(userId, search) {
  if (!search || typeof search !== "string" || search.trim().length < 2) {
    throw new ApiError(
      400,
      "INVALID_SEARCH",
      "Enter at least 2 characters to search"
    );
  }

  const searchTerm = search.trim();
  if (searchTerm.length > 100) {
    throw new ApiError(
      400,
      "INVALID_SEARCH",
      "Search must be 100 characters or fewer"
    );
  }
  const searchPattern = escapeRegex(searchTerm);

  // Find matching users without returning sensitive account data.
  const users = await User.find({
    _id: { $ne: userId },
    $or: [
      { username: { $regex: searchPattern, $options: "i" } },
      { email: { $regex: searchPattern, $options: "i" } }
    ]
  })
    .select("_id username email")
    .limit(10)
    .lean();

  if (!users.length) {
    return [];
  }

  const userIds = users.map(user => user._id);

  const wallets = await Wallet.find({
    user: { $in: userIds },
    network: "celo",
    chainId: 42220,
    status: "active"
  })
    .select("user address")
    .lean();

  const walletMap = new Map(
    wallets.map(wallet => [
      wallet.user.toString(),
      wallet.address
    ])
  );

  return users
    .filter(user => walletMap.has(user._id.toString()))
    .map(user => ({
      userId: user._id,
      username: user.username || null,
      email: user.email,
      walletAddress: walletMap.get(user._id.toString())
    }));
}

module.exports = {
  searchRecipients
};
