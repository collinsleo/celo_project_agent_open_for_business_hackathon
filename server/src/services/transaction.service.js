
const Transaction = require("../models/transaction.modals");
const Transfer = require("../models/transfer.modals");
const Swap = require("../models/swap.models");
const Wallet = require("../models/wallet.models");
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

  const transferFilter = { user: userId };
  if (query.asset) {
    transferFilter.asset = filter.asset;
  }
  if (query.direction === "incoming") {
    transferFilter._id = { $exists: false };
  }

  const [transactions, onChainTotal, transfers, wallet] = await Promise.all([
    Transaction.find(filter)
      .sort({ blockNumber: -1, createdAt: -1 })
      .limit(limit * 3)
      .lean(),
    Transaction.countDocuments(filter),
    query.direction === "incoming"
      ? Promise.resolve([])
      : Transfer.find(transferFilter)
          .sort({ createdAt: -1 })
          .limit(limit * 3)
          .lean(),
    Wallet.findOne({ user: userId, network: "celo", status: "active" })
      .select("address")
      .lean()
  ]);

  const combined = transfers.map((transfer) => ({
    _id: transfer._id,
    transactionHash: transfer.transactionHash,
    network: transfer.network,
    chainId: transfer.chainId,
    asset: transfer.asset,
    from: wallet?.address || null,
    to: transfer.recipientAddress,
    amount: transfer.amount,
    direction: "outgoing",
    blockTimestamp: transfer.confirmedAt ||
      transfer.approvedAt ||
      transfer.executionStartedAt ||
      transfer.createdAt,
    createdAt: transfer.createdAt,
    status: transfer.status,
    failureReason: transfer.failureReason
  }));

  for (const transaction of transactions) {
    const duplicateIndex = combined.findIndex(
      (item) =>
        item.transactionHash &&
        item.transactionHash.toLowerCase() ===
          transaction.transactionHash.toLowerCase()
    );

    if (duplicateIndex >= 0) {
      combined[duplicateIndex] = transaction;
    } else {
      combined.push(transaction);
    }
  }

  combined.sort((a, b) => {
    const aTime = new Date(
      a.blockTimestamp || a.createdAt || 0
    ).getTime();
    const bTime = new Date(
      b.blockTimestamp || b.createdAt || 0
    ).getTime();
    return bTime - aTime;
  });

  const pagedTransactions = combined.slice(skip, skip + limit);
  const total = combined.length > onChainTotal
    ? combined.length
    : onChainTotal;

  return {
    transactions: pagedTransactions,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function getUserTransactionStatus(userId, transactionHash) {
  const normalizedHash = transactionHash.toLowerCase();
  const [transaction, transfer, swap] = await Promise.all([
    Transaction.findOne({ user: userId, transactionHash: normalizedHash }).lean(),
    Transfer.findOne({ user: userId, transactionHash: normalizedHash }).lean(),
    Swap.findOne({ user: userId, transactionHash: normalizedHash }).lean()
  ]);
  const record = transfer || swap || transaction;

  if (!record) return null;

  return {
    transactionHash: normalizedHash,
    type: transfer ? "transfer" : swap ? "swap" : "wallet activity",
    asset: record.asset || (swap ? `${swap.tokenIn} to ${swap.tokenOut}` : null),
    amount: record.amount || (swap ? swap.amountIn : null),
    status: record.status,
    failureReason: typeof record.failureReason === "string"
      ? record.failureReason.slice(0, 300)
      : null,
    createdAt: record.createdAt || null,
    confirmedAt: record.confirmedAt || null
  };
}

module.exports = {
  getUserTransactions,
  getUserTransactionStatus
};
