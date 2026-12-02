const { Interface, formatEther, formatUnits } = require("ethers");
const { celoProvider, CELO_CHAIN_ID } = require("../config/celo.config");
const Wallet = require("../models/wallet.models");
const Transfer = require("../models/transfer.modals");
const Swap = require("../models/swap.models");
const Transaction = require("../models/transaction.modals");
const MonitoringState = require("../models/monitoring-state.models");
const { reconcileSwapApprovalTransaction } = require("./swap-approval.service");
const { reconcileSwapTransaction } = require("./swap-execution.service");

const MONITORING_KEY = "celo-mainnet";
const USDT_ADDRESS = "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e";
const USDT_INTERFACE = new Interface([
  "event Transfer(address indexed from,address indexed to,uint256 value)"
]);
const TRANSFER_TOPIC = USDT_INTERFACE.getEvent("Transfer").topicHash;

let pollingTimer = null;
let isRunning = false;
let isProcessing = false;
let usdtDecimals = 6;

async function getMonitoringState() {
  let state = await MonitoringState.findOne({ key: MONITORING_KEY });
  if (state) return state;
  const currentBlock = await celoProvider.getBlockNumber();
  try {
    return await MonitoringState.findOneAndUpdate(
      { key: MONITORING_KEY },
      { $setOnInsert: {
        key: MONITORING_KEY,
        network: "celo",
        chainId: CELO_CHAIN_ID,
        lastProcessedBlock: currentBlock
      } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error.code === 11000) {
      return MonitoringState.findOne({ key: MONITORING_KEY });
    }
    throw error;
  }
}

async function getWalletMap() {
  const wallets = await Wallet.find({ network: "celo", status: "active" })
    .select("_id user address");
  const map = new Map();
  for (const wallet of wallets) map.set(wallet.address.toLowerCase(), wallet);
  return map;
}

async function saveWalletActivity({ wallet, transactionHash, logIndex, asset,
  tokenAddress, from, to, rawAmount, amount, decimals, direction, block }) {
  const eventId = ["celo", CELO_CHAIN_ID, transactionHash.toLowerCase(),
    logIndex === null ? "native" : logIndex, wallet._id.toString()].join(":");
  try {
    await Transaction.create({
      user: wallet.user,
      wallet: wallet._id,
      eventId,
      transactionHash,
      logIndex,
      network: "celo",
      chainId: CELO_CHAIN_ID,
      asset,
      tokenAddress,
      from: from.toLowerCase(),
      to: to.toLowerCase(),
      rawAmount: rawAmount.toString(),
      amount,
      decimals,
      direction,
      blockNumber: block.number,
      blockHash: block.hash,
      blockTimestamp: new Date(block.timestamp * 1000),
      confirmations: 1,
      status: "pending"
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
}

async function recordTransfer({ from, to, walletMap, transferData, block }) {
  const sender = walletMap.get(from.toLowerCase());
  const receiver = walletMap.get(to.toLowerCase());
  if (!sender && !receiver) return;
  if (sender) {
    await saveWalletActivity({
      wallet: sender,
      ...transferData,
      direction: "outgoing",
      from,
      to,
      block
    });
  }
  if (receiver && receiver._id.toString() !== sender?._id.toString()) {
    await saveWalletActivity({
      wallet: receiver,
      ...transferData,
      direction: "incoming",
      from,
      to,
      block
    });
  }
}

async function processBlock(blockNumber) {
  const blockTag = `0x${blockNumber.toString(16)}`;
  const rawBlock = await celoProvider.send("eth_getBlockByNumber", [blockTag, true]);
  if (!rawBlock) throw new Error(`Unable to retrieve block ${blockNumber}`);
  const block = {
    number: Number(BigInt(rawBlock.number)),
    hash: rawBlock.hash,
    timestamp: Number(BigInt(rawBlock.timestamp))
  };
  const walletMap = await getWalletMap();

  for (const tx of rawBlock.transactions || []) {
    const value = BigInt(tx.value || "0x0");
    if (!tx.hash || !tx.from || !tx.to || value === 0n) continue;
    const from = tx.from.toLowerCase();
    const to = tx.to.toLowerCase();
    if (!walletMap.has(from) && !walletMap.has(to)) continue;
    const receipt = await celoProvider.getTransactionReceipt(tx.hash);
    if (!receipt || receipt.status !== 1) continue;
    await recordTransfer({
      from,
      to,
      walletMap,
      block,
      transferData: {
        transactionHash: tx.hash,
        asset: "CELO",
        rawAmount: value,
        amount: formatEther(value),
        decimals: 18
      }
    });
  }

  const logs = await celoProvider.getLogs({
    address: USDT_ADDRESS,
    fromBlock: blockNumber,
    toBlock: blockNumber,
    topics: [TRANSFER_TOPIC]
  });
  for (const log of logs) {
    const parsed = USDT_INTERFACE.parseLog(log);
    if (!parsed) continue;
    await recordTransfer({
      from: parsed.args.from,
      to: parsed.args.to,
      walletMap,
      block,
      transferData: {
        transactionHash: log.transactionHash,
        logIndex: log.index,
        asset: "USDT",
        tokenAddress: USDT_ADDRESS,
        rawAmount: parsed.args.value,
        amount: formatUnits(parsed.args.value, usdtDecimals),
        decimals: usdtDecimals
      }
    });
  }
  await MonitoringState.updateOne(
    { key: MONITORING_KEY },
    { $set: { lastProcessedBlock: blockNumber } }
  );
}

async function reconcilePendingTransfers() {
  const transfers = await Transfer.find({
    status: "pending",
    transactionHash: { $ne: null }
  }).select("_id transactionHash status");
  for (const transfer of transfers) {
    try {
      const receipt = await celoProvider.getTransactionReceipt(transfer.transactionHash);
      if (!receipt) continue;
      await Transfer.updateOne(
        { _id: transfer._id, status: "pending" },
        { $set: receipt.status === 0
          ? { status: "failed", failureReason: "The transaction reverted", failedAt: new Date() }
          : { status: "confirmed", confirmedBlockNumber: Number(receipt.blockNumber), confirmedAt: new Date() }
        }
      );
    } catch (error) {
      console.error("Transfer monitor reconciliation failed", {
        transferId: transfer._id.toString(),
        error: error.message
      });
    }
  }
}

async function reconcilePendingSwaps() {
  const swaps = await Swap.find({
    status: { $in: ["approval_pending", "pending", "executing"] }
  }).select("_id status");
  for (const swap of swaps) {
    try {
      if (swap.status === "approval_pending") {
        await reconcileSwapApprovalTransaction(swap._id);
      } else {
        await reconcileSwapTransaction(swap._id);
      }
    } catch (error) {
      console.error("Swap monitor reconciliation failed", {
        swapId: swap._id.toString(),
        error: error.message
      });
    }
  }
}

async function monitorTransactions() {
  if (isProcessing) return;
  isProcessing = true;
  try {
    const network = await celoProvider.getNetwork();
    if (Number(network.chainId) === CELO_CHAIN_ID) {
      const state = await getMonitoringState();
      const currentBlock = await celoProvider.getBlockNumber();
      for (let blockNumber = state.lastProcessedBlock + 1; blockNumber <= currentBlock; blockNumber++) {
        await processBlock(blockNumber);
      }
    }
    await reconcilePendingTransfers();
    await reconcilePendingSwaps();
  } finally {
    isProcessing = false;
  }
}

async function startTransactionMonitor() {
  if (isRunning) return;
  const network = await celoProvider.getNetwork();
  if (Number(network.chainId) !== CELO_CHAIN_ID) {
    throw new Error("Transaction monitor connected to the wrong network");
  }
  usdtDecimals = 6;
  isRunning = true;
  await getMonitoringState();
  if (!pollingTimer) {
    pollingTimer = setInterval(() => {
      monitorTransactions().catch((error) =>
        console.error("Transaction monitoring error:", error.message)
      );
    }, 5000);
  }
  await monitorTransactions();
}

function stopTransactionMonitor() {
  if (pollingTimer) {
    clearInterval(pollingTimer);
    pollingTimer = null;
  }
  isRunning = false;
}

module.exports = {
  startTransactionMonitor,
  stopTransactionMonitor,
  monitorTransactions,
  processBlock
};
