
const Transaction = require("../models/transaction.modals");
const ApiError = require("../utils/api-error");

async function getUserTransactions(userId, query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(query.limit) || 20));

  const skip = (page - 1) * limit;

  const filter = { user: userId };

  // Optional asset filter: CELO or USDT
  if (query.asset) {
    const asset = query.asset.toUpperCase();

    if (!["CELO", "USDT"].includes(asset)) {
      throw new ApiError(
        400,
        "INVALID_ASSET",
        "Asset must be CELO or USDT"
      );
    }

    filter.asset = asset;
  }

  // Optional direction filter
  if (query.direction) {
    const direction = query.direction.toLowerCase();

    if (!["incoming", "outgoing"].includes(direction)) {
      throw new ApiError(
        400,
        "INVALID_DIRECTION",
        "Direction must be incoming or outgoing"
      );
    }

    filter.direction = direction;
  }

  const [transactions, total] = await Promise.all([
    Transaction.find(filter)
      .sort({ blockNumber: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),

    Transaction.countDocuments(filter)
  ]);

  return {
    transactions,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

module.exports = {
  getUserTransactions
};
