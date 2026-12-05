
const Transaction = require("../models/transaction.modals");
const Transfer = require("../models/transfer.modals");
const Swap = require("../models/swap.models");
const TextileSwap = require("../models/textile-swap.models");
const Wallet = require("../models/wallet.models");
const ApiError = require("../utils/api-error");

const ASSET_FILTERS = {
  CELO: "CELO",
  USDT: "USDT",
  CNGN: "cNGN"
};

const TRANSACTION_HASH_REGEX = /^0x[a-fA-F0-9]{64}$/;

// Normalize and validate the asset filter.
function getAssetFilter(asset) {
  if (!asset) return null;

  const normalizedAsset = ASSET_FILTERS[String(asset).toUpperCase()];

  if (!normalizedAsset) {
    throw new ApiError(
      400,
      "INVALID_ASSET",
      "Asset must be CELO, USDT, or cNGN"
    );
  }

  return normalizedAsset;
}

// Normalize and validate the direction filter.
function getDirectionFilter(direction) {
  if (!direction) return null;

  const normalizedDirection = String(direction).toLowerCase();

  if (!["incoming", "outgoing"].includes(normalizedDirection)) {
    throw new ApiError(
      400,
      "INVALID_DIRECTION",
      "Direction must be incoming or outgoing"
    );
  }

  return normalizedDirection;
}

function normalizeHash(hash) {
  return typeof hash === "string" ? hash.toLowerCase() : null;
}

function matchesAsset(record, asset) {
  if (!asset) return true;

  return (
    record.tokenIn === asset ||
    record.tokenOut === asset ||
    record.asset === asset
  );
}

function getSortTime(record) {
  return new Date(
    record.blockTimestamp ||
    record.confirmedAt ||
    record.executionStartedAt ||
    record.createdAt ||
    0
  ).getTime();
}

// Convert a normal transfer into a common history format.
function formatTransfer(transfer, walletAddress) {
  return {
    _id: transfer._id,
    type: "transfer",
    transactionHash: normalizeHash(transfer.transactionHash),
    network: transfer.network,
    chainId: transfer.chainId,
    asset: transfer.asset,
    from: walletAddress,
    to: transfer.recipientAddress,
    amount: transfer.amount,
    direction: "outgoing",
    status: transfer.status,
    failureReason: transfer.failureReason,
    blockNumber: transfer.blockNumber,
    blockTimestamp:
      transfer.confirmedAt ||
      transfer.executionStartedAt ||
      transfer.approvedAt ||
      transfer.createdAt,
    confirmedAt: transfer.confirmedAt,
    createdAt: transfer.createdAt
  };
}

// Convert a normal swap into a common history format.
function formatSwap(swap, walletAddress) {
  return {
    _id: swap._id,
    type: "swap",
    transactionHash: normalizeHash(swap.transactionHash),
    network: swap.network,
    chainId: swap.chainId,
    asset: `${swap.tokenIn} → ${swap.tokenOut}`,
    tokenIn: swap.tokenIn,
    tokenOut: swap.tokenOut,
    amount: swap.amountIn,
    amountOut: swap.actualAmountOut || null,
    from: walletAddress,
    to: swap.poolAddress,
    direction: "outgoing",
    status: swap.status,
    failureReason: swap.failureReason,
    blockNumber: swap.confirmedBlockNumber,
    blockTimestamp:
      swap.confirmedAt ||
      swap.executionStartedAt ||
      swap.createdAt,
    confirmedAt: swap.confirmedAt,
    createdAt: swap.createdAt
  };
}

// Convert a Textile FX swap into a common history format.
function formatTextileSwap(swap, walletAddress) {
  return {
    _id: swap._id,
    type: "textile_fx_swap",
    transactionHash: normalizeHash(swap.transactionHash),
    network: swap.network,
    chainId: swap.chainId,
    asset: `${swap.tokenIn} → ${swap.tokenOut}`,
    tokenIn: swap.tokenIn,
    tokenOut: swap.tokenOut,
    amount: swap.amountIn,
    from: walletAddress,
    to: swap.reactorAddress,
    direction: "outgoing",
    status: swap.status,
    textileStatus: swap.textileStatus,
    failureReason: swap.failureReason,
    blockNumber: swap.confirmedBlockNumber,
    blockTimestamp:
      swap.confirmedAt ||
      swap.createdAt,
    confirmedAt: swap.confirmedAt,
    createdAt: swap.createdAt
  };
}

// Build the combined transaction history.
async function getUserTransactions(userId, query = {}) {
  if (!userId) {
    throw new ApiError(401, "UNAUTHORIZED", "User authentication required");
  }

  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(query.limit) || 20));
  const skip = (page - 1) * limit;

  const asset = getAssetFilter(query.asset);
  const direction = getDirectionFilter(query.direction);

  const transactionFilter = { user: userId };

  if (asset) {
    transactionFilter.asset = asset;
  }

  if (direction) {
    transactionFilter.direction = direction;
  }

  const transferFilter = { user: userId };

  if (asset) {
    transferFilter.asset = asset;
  }

  // Transfers are always outgoing from the user's wallet.
  const shouldFetchTransfers = direction !== "incoming";

  const [
    onChainTransactions,
    transfers,
    swaps,
    textileSwaps,
    wallet
  ] = await Promise.all([
    Transaction.find(transactionFilter).lean(),

    shouldFetchTransfers
      ? Transfer.find(transferFilter).lean()
      : Promise.resolve([]),

    direction === "incoming"
      ? Promise.resolve([])
      : Swap.find({ user: userId }).lean(),

    direction === "incoming"
      ? Promise.resolve([])
      : TextileSwap.find({ user: userId }).lean(),

    Wallet.findOne({
      user: userId,
      network: "celo",
      status: "active"
    })
      .select("address")
      .lean()
  ]);

  const walletAddress = wallet?.address || null;

  // Format business-level transactions.
  const businessTransactions = [
    ...transfers.map((item) => formatTransfer(item, walletAddress)),

    ...swaps
      .filter((item) => matchesAsset(item, asset))
      .map((item) => formatSwap(item, walletAddress)),

    ...textileSwaps
      .filter((item) => matchesAsset(item, asset))
      .map((item) => formatTextileSwap(item, walletAddress))
  ];

  // Keep one business-level record for each transaction hash.
  const businessHashes = new Set();

  const uniqueBusinessTransactions = [];

  for (const item of businessTransactions) {
    const hash = item.transactionHash;

    if (hash && businessHashes.has(hash)) {
      continue;
    }

    if (hash) {
      businessHashes.add(hash);
    }

    uniqueBusinessTransactions.push(item);
  }

  // Keep individual on-chain events unless a business record
  // already represents their transaction hash.
  const uniqueOnChainTransactions = onChainTransactions
    .filter((item) => {
      const hash = normalizeHash(item.transactionHash);

      return !hash || !businessHashes.has(hash);
    })
    .map((item) => ({
      ...item,
      type: "wallet_activity",
      transactionHash: normalizeHash(item.transactionHash),
      direction: item.direction
    }));

  const combined = [
    ...uniqueBusinessTransactions,
    ...uniqueOnChainTransactions
  ];

  // Newest activity first.
  combined.sort((a, b) => getSortTime(b) - getSortTime(a));

  const total = combined.length;
  const transactions = combined.slice(skip, skip + limit);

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

// Find one transaction belonging to the authenticated user.
async function getUserTransactionStatus(userId, transactionHash) {
  if (!userId) {
    throw new ApiError(401, "UNAUTHORIZED", "User authentication required");
  }

  if (
    typeof transactionHash !== "string" ||
    !TRANSACTION_HASH_REGEX.test(transactionHash)
  ) {
    throw new ApiError(
      400,
      "INVALID_TRANSACTION_HASH",
      "A valid transaction hash is required"
    );
  }

  const normalizedHash = normalizeHash(transactionHash);

  const [
    transfer,
    swap,
    textileSwap,
    transaction
  ] = await Promise.all([
    Transfer.findOne({
      user: userId,
      transactionHash: normalizedHash
    }).lean(),

    Swap.findOne({
      user: userId,
      transactionHash: normalizedHash
    }).lean(),

    TextileSwap.findOne({
      user: userId,
      transactionHash: normalizedHash
    }).lean(),

    Transaction.findOne({
      user: userId,
      transactionHash: normalizedHash
    }).lean()
  ]);

  // Prefer the business record over its on-chain event record.
  const record = transfer || swap || textileSwap || transaction;

  if (!record) {
    return null;
  }

  let type = "wallet_activity";
  let asset = record.asset || null;
  let amount = record.amount || null;
  let amountOut = null;

  if (transfer) {
    type = "transfer";
  } else if (swap) {
    type = "swap";
    asset = `${swap.tokenIn} → ${swap.tokenOut}`;
    amount = swap.amountIn;
    amountOut = swap.actualAmountOut || null;
  } else if (textileSwap) {
    type = "textile_fx_swap";
    asset = `${textileSwap.tokenIn} → ${textileSwap.tokenOut}`;
    amount = textileSwap.amountIn;
  }

  return {
    transactionHash: normalizedHash,
    type,
    asset,
    amount,
    amountOut,
    status: record.status,
    failureReason:
      typeof record.failureReason === "string"
        ? record.failureReason.slice(0, 300)
        : null,
    blockNumber:
      record.blockNumber ||
      record.confirmedBlockNumber ||
      null,
    createdAt: record.createdAt || null,
    confirmedAt: record.confirmedAt || null
  };
}

module.exports = {
  getUserTransactions,
  getUserTransactionStatus
};
