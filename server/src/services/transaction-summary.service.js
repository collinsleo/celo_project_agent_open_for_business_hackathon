const TransactionSummary = require("../models/transaction-summary.models");

async function upsertTransactionSummary(values) {
  if (!values?.eventId || !values?.user || !values?.wallet || !values?.operationType) {
    throw new Error("Transaction summary requires eventId, user, wallet and operationType");
  }

  const $set = {
    eventId: values.eventId,
    user: values.user,
    wallet: values.wallet,
    operationType: values.operationType,
    direction: values.direction,
    asset: values.asset,
    tokenAddress: values.tokenAddress || null,
    amount: values.amount,
    rawAmount: values.rawAmount,
    decimals: values.decimals,
    transactionHash: values.transactionHash || null,
    network: values.network || "celo",
    chainId: values.chainId || 42220,
    status: values.status,
    sourceModel: values.sourceModel,
    sourceId: values.sourceId?.toString?.() || String(values.sourceId),
    senderAddress: values.senderAddress || null,
    recipientAddress: values.recipientAddress || null,
    blockNumber: values.blockNumber ?? null,
    blockHash: values.blockHash || null,
    occurredAt: values.occurredAt,
    confirmedAt: values.confirmedAt || null,
    failureReason: values.failureReason || null
  };

  await TransactionSummary.updateOne(
    { eventId: values.eventId },
    { $set },
    { upsert: true, setDefaultsOnInsert: true }
  );
}

async function removeTransactionSummary(eventId) {
  await TransactionSummary.deleteOne({ eventId });
}

module.exports = {
  upsertTransactionSummary,
  removeTransactionSummary
};
