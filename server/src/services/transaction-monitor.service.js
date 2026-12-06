const { Interface, formatEther, formatUnits } = require("ethers");
const { celoProvider, CELO_CHAIN_ID } = require("../config/celo.config");
const Wallet = require("../models/wallet.models");
const Transfer = require("../models/transfer.modals");
const Swap = require("../models/swap.models");
const Transaction = require("../models/transaction.modals");
const MonitoringState = require("../models/monitoring-state.models");
const { reconcileSwapApprovalTransaction } = require("./swap-approval.service");
const { reconcileSwapTransaction } = require("./swap-execution.service");
const { textileSwapService } = require("./textile-swap.service");
const { upsertTransactionSummary } = require("./transaction-summary.service");

const MAX_BLOCKS_PER_CYCLE = 25;
const MONITORING_KEY = "celo-mainnet";
const USDT_ADDRESS = "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e";
const CNGN_ADDRESS = "0xf6829d7393dae24509eb1e52ee8e572e2e271a4f";
const USDT_INTERFACE = new Interface([
  "event Transfer(address indexed from,address indexed to,uint256 value)"
]);
const TRANSFER_TOPIC = USDT_INTERFACE.getEvent("Transfer").topicHash;

let pollingTimer = null;
let isRunning = false;
let isProcessing = false;
let usdtDecimals = 6;
const DEFAULT_BACKFILL_BLOCKS = 5000;
const DEFAULT_CONFIRMATIONS = 3;

function getBackfillBlocks() {
  const value = Number(process.env.CELO_MONITOR_BACKFILL_BLOCKS);
  if (Number.isInteger(value) && value >= 0) return value;
  return DEFAULT_BACKFILL_BLOCKS;
}

function getRequiredConfirmations() {
  const value = Number(process.env.CELO_MONITOR_CONFIRMATIONS);
  if (Number.isInteger(value) && value >= 1) return value;
  return DEFAULT_CONFIRMATIONS;
}

async function getMonitoringState() {
  let state = await MonitoringState.findOne({ key: MONITORING_KEY });
  if (state) return state;
  const currentBlock = await celoProvider.getBlockNumber();
  const backfillStart = Math.max(0, currentBlock - getBackfillBlocks());
  try {
    return await MonitoringState.findOneAndUpdate(
      { key: MONITORING_KEY },
      { $setOnInsert: {
        key: MONITORING_KEY,
        network: "celo",
        chainId: CELO_CHAIN_ID,
        lastProcessedBlock: backfillStart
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
  const wallets = await Wallet.find({
    network: "celo",
    status: "active"
  }).select("_id user address network chainId status");

  // console.log("[MONITOR WALLET MAP]", {
  //   totalWallets: wallets.length,
  //   wallets: wallets.map(wallet => ({
  //     address: wallet.address,
  //     network: wallet.network,
  //     chainId: wallet.chainId,
  //     status: wallet.status
  //   }))
  // });

  const map = new Map();

  for (const wallet of wallets) {
    map.set(wallet.address.toLowerCase(), wallet);
  }

  return map;
}

async function saveWalletActivity({ wallet, transactionHash, logIndex, asset,
  tokenAddress, from, to, rawAmount, amount, decimals, direction, block }) {
  const eventId = ["celo", CELO_CHAIN_ID, transactionHash.toLowerCase(),
    logIndex == null ? "native" : logIndex, wallet._id.toString()].join(":");
  try {
    // console.log("[WALLET ACTIVITY SAVE]", {
    //   user: wallet.user,
    //   wallet: wallet._id,
    //   transactionHash,
    //   asset,
    //   direction,
    //   amount,
    //   rawAmount,
    //   decimals,
    //   blockNumber: block.number,
    //   blockHash: block.hash
    // });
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
      status: "pending",
      confirmedAt: null
    });

    console.log("[TRANSACTION SAVED]", {
      id: savedTransaction._id,
      user: savedTransaction.user,
      direction: savedTransaction.direction,
      hash: savedTransaction.transactionHash
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
  }

  // Always attempt to create or update the summary.
  await upsertTransactionSummary({
    eventId,
    user: wallet.user,
    wallet: wallet._id,
    operationType: direction === "incoming"
      ? "wallet_activity"
      : "transfer",
    direction,
    asset,
    tokenAddress: tokenAddress || null,
    amount,
    rawAmount: rawAmount.toString(),
    decimals,
    transactionHash: transactionHash.toLowerCase(),
    network: "celo",
    chainId: CELO_CHAIN_ID,
    status: "pending",
    sourceModel: "Transaction",
    sourceId: wallet._id,
    senderAddress: from,
    recipientAddress: to,
    blockNumber: block.number,
    blockHash: block.hash,
    occurredAt: new Date(block.timestamp * 1000)
  });
}

async function recordTransfer({ from, to, walletMap, transferData, block }) {
  const sender = walletMap.get(from.toLowerCase());
  const receiver = walletMap.get(to.toLowerCase());

  // console.log("[RECORD TRANSFER]", {
  //   from,
  //   to,
  //   senderFound: !!sender,
  //   receiverFound: !!receiver
  // });
  if (!sender && !receiver) return;

  if (sender) {
    console.log("[SAVING SENDER ACTIVITY]");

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
    console.log("[SAVING RECEIVER ACTIVITY]", {
      receiverUser: receiver.user,
      receiverWallet: receiver._id
    });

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


async function processBlock(blockNumber, walletMap = null) {
  const blockTag = `0x${blockNumber.toString(16)}`;

  const rawBlock = await celoProvider.send(
    "eth_getBlockByNumber",
    [blockTag, true]
  );

  if (!rawBlock) {
    throw new Error(`Unable to retrieve block ${blockNumber}`);
  }

  const block = {
    number: Number(BigInt(rawBlock.number)),
    hash: rawBlock.hash,
    timestamp: Number(BigInt(rawBlock.timestamp))
  };

  const activeWallets = walletMap || await getWalletMap();

  // 1. Detect native CELO transfers.
  for (const tx of rawBlock.transactions || []) {
    const value = BigInt(tx.value || "0x0");

    if (!tx.hash || !tx.from || !tx.to || value === 0n) {
      continue;
    }

    const from = tx.from.toLowerCase();
    const to = tx.to.toLowerCase();

    if (!activeWallets.has(from) && !activeWallets.has(to)) {
      continue;
    }

    const receipt = await celoProvider.getTransactionReceipt(tx.hash);

    if (!receipt || receipt.status !== 1) {
      continue;
    }

    await recordTransfer({
      from,
      to,
      walletMap: activeWallets,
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

  // 2. Detect USDT transfers.
  const usdtLogs = await celoProvider.getLogs({
    address: USDT_ADDRESS,
    fromBlock: blockNumber,
    toBlock: blockNumber,
    topics: [TRANSFER_TOPIC]
  });

  for (const log of usdtLogs) {
    const parsed = USDT_INTERFACE.parseLog(log);

    if (!parsed) continue;

    await recordTransfer({
      from: parsed.args.from,
      to: parsed.args.to,
      walletMap: activeWallets,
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

  // 3. Detect cNGN transfers.
  const cngnLogs = await celoProvider.getLogs({
    address: CNGN_ADDRESS,
    fromBlock: blockNumber,
    toBlock: blockNumber,
    topics: [TRANSFER_TOPIC]
  });

  for (const log of cngnLogs) {
    const parsed = USDT_INTERFACE.parseLog(log);

    if (!parsed) continue;

    await recordTransfer({
      from: parsed.args.from,
      to: parsed.args.to,
      walletMap: activeWallets,
      block,
      transferData: {
        transactionHash: log.transactionHash,
        logIndex: log.index,
        asset: "cNGN",
        tokenAddress: CNGN_ADDRESS,
        rawAmount: parsed.args.value,
        amount: formatUnits(parsed.args.value, 6),
        decimals: 6
      }
    });
  }

  // 4. Save scanning progress only after this block succeeds.
  const stateUpdate = await MonitoringState.updateOne(
    {
      key: MONITORING_KEY,
      lastProcessedBlock: { $lt: blockNumber }
    },
    {
      $set: { lastProcessedBlock: blockNumber }
    }
  );

  if (
    (stateUpdate.modifiedCount ?? stateUpdate.matchedCount ?? 0) < 1
  ) {
    const state = await MonitoringState.findOne({
      key: MONITORING_KEY
    });

    if (!state || state.lastProcessedBlock < blockNumber - 1) {
      throw new Error(
        "Unable to persist the transaction monitor cursor safely"
      );
    }
  }
}


async function reconcilePendingTransfers() {
  const transfers = await Transfer.find({
    status: { $in: ["executing", "pending"] },
    transactionHash: {
      $type: "string",
      $ne: ""
    }
  });

  for (const transfer of transfers) {
    try {
      const receipt = await celoProvider.getTransactionReceipt(
        transfer.transactionHash
      );

      // console.log("[TRANSFER RECONCILE]", {
      //   transferId: transfer._id.toString(),
      //   hash: transfer.transactionHash,
      //   receiptFound: Boolean(receipt),
      //   receiptStatus: receipt?.status,
      //   receiptBlockNumber: receipt?.blockNumber
      // });

      if (!receipt) continue;

      const currentBlock = await celoProvider.getBlockNumber();

      const confirmations = Math.max(
        1,
        currentBlock - Number(receipt.blockNumber) + 1
      );

      const requiredConfirmations = getRequiredConfirmations();

      let status;

      if (receipt.status === 0) {
        status = "failed";
      } else if (
        receipt.status === 1 &&
        confirmations >= requiredConfirmations
      ) {
        status = "confirmed";
      } else if (receipt.status === 1) {
        status = "pending";
      } else {
        continue;
      }

      const now = new Date();

      const updateFields = {
        status,
        blockNumber: Number(receipt.blockNumber)
      };

      if (status === "confirmed") {
        updateFields.confirmedAt = now;
        updateFields.failureReason = null;
      } else if (status === "failed") {
        updateFields.failureReason = "The transaction reverted";
        updateFields.failedAt = now;
      } else {
        updateFields.confirmedAt = null;
        updateFields.failureReason = null;
      }

      const result = await Transfer.updateOne(
        {
          _id: transfer._id,
          status: { $in: ["executing", "pending"] }
        },
        { $set: updateFields }
      );

      // Do not update summaries if another process changed the transfer.
      if (result.matchedCount === 0) continue;

      const occurredAt = transfer.createdAt || now;

      const summaryData = {
        operationType: "transfer",
        asset: transfer.asset,
        tokenAddress: transfer.tokenAddress,
        amount: transfer.amount,
        rawAmount: transfer.rawAmount,
        decimals: transfer.decimals,
        transactionHash: transfer.transactionHash,
        network: transfer.network,
        chainId: transfer.chainId,
        status,
        sourceModel: "Transfer",
        sourceId: transfer._id,
        recipientAddress: transfer.recipientAddress,
        blockNumber: Number(receipt.blockNumber),
        occurredAt,
        confirmedAt: status === "confirmed" ? now : null,
        failureReason:
          status === "failed" ? "The transaction reverted" : null
      };

      // Sender transaction summary
      await upsertTransactionSummary({
        eventId: `zeekpay:transfer:${transfer._id}:sender`,
        user: transfer.user,
        wallet: transfer.wallet,
        direction: "outgoing",
        ...summaryData
      });

      // Recipient transaction summary
      if (transfer.recipientUser) {
        const recipientWallet = await Wallet.findOne({
          user: transfer.recipientUser,
          network: "celo",
          chainId: CELO_CHAIN_ID,
          status: "active"
        }).select("_id");

        if (recipientWallet) {
          await upsertTransactionSummary({
            eventId: `zeekpay:transfer:${transfer._id}:recipient`,
            user: transfer.recipientUser,
            wallet: recipientWallet._id,
            direction: "incoming",
            ...summaryData
          });
        }
      }

      console.log("[TRANSFER UPDATED]", {
        transferId: transfer._id.toString(),
        status,
        confirmations,
        requiredConfirmations
      });

    } catch (error) {
      console.error("Transfer monitor reconciliation failed", {
        transferId: transfer._id.toString(),
        error: error.message
      });
    }
  }
}

async function reconcilePendingWalletTransactions() {
  const currentBlock = await celoProvider.getBlockNumber();
  const requiredConfirmations = getRequiredConfirmations();
  const records = await Transaction.find({
  status: "pending"
})
  .sort({ blockNumber: 1 })
  .limit(1000);

  for (const record of records) {
    try {
      const receipt = await celoProvider.getTransactionReceipt(record.transactionHash);
      if (!receipt) continue;

      if (receipt.status === 0) {
        await Transaction.updateOne(
          { _id: record._id, status: { $ne: "reorged" } },
          { $set: { status: "failed", confirmations: 1 } }
        );
        await upsertTransactionSummary({
          eventId: record.eventId,
          user: record.user,
          wallet: record.wallet,
          operationType: "wallet_activity",
          direction: record.direction,
          asset: record.asset,
          tokenAddress: record.tokenAddress || null,
          amount: record.amount,
          rawAmount: record.rawAmount,
          decimals: record.decimals,
          transactionHash: record.transactionHash,
          network: record.network,
          chainId: record.chainId,
          status: "failed",
          sourceModel: "Transaction",
          sourceId: record.wallet,
          senderAddress: record.from,
          recipientAddress: record.to,
          blockNumber: record.blockNumber,
          blockHash: record.blockHash,
          occurredAt: record.blockTimestamp,
          confirmedAt: null,
          failureReason: "The blockchain transaction reverted"
        });
        continue;
      }

      const confirmations = Math.max(1, currentBlock - Number(receipt.blockNumber) + 1);
      if (confirmations >= requiredConfirmations) {
        await Transaction.updateOne(
          { _id: record._id, status: { $ne: "reorged" } },
          { $set: { status: "confirmed", confirmations, confirmedAt: new Date() } }
        );
        await upsertTransactionSummary({
          eventId: record.eventId,
          user: record.user,
          wallet: record.wallet,
          operationType: "wallet_activity",
          direction: record.direction,
          asset: record.asset,
          tokenAddress: record.tokenAddress || null,
          amount: record.amount,
          rawAmount: record.rawAmount,
          decimals: record.decimals,
          transactionHash: record.transactionHash,
          network: record.network,
          chainId: record.chainId,
          status: "confirmed",
          sourceModel: "Transaction",
          sourceId: record.wallet,
          senderAddress: record.from,
          recipientAddress: record.to,
          blockNumber: record.blockNumber,
          blockHash: record.blockHash,
          occurredAt: record.blockTimestamp,
          confirmedAt: new Date()
        });
      } else {
        await Transaction.updateOne(
          { _id: record._id, status: { $ne: "reorged" } },
          { $set: { status: "pending", confirmations } }
        );
      }
    } catch (error) {
      console.error("Wallet transaction reconciliation failed", {
        transactionHash: record.transactionHash,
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

async function reconcilePendingTextileSwaps() {
  await textileSwapService.reconcilePending();
}


async function monitorTransactions() {
  if (isProcessing) return;

  isProcessing = true;

  try {
    const network = await celoProvider.getNetwork();

    if (Number(network.chainId) !== CELO_CHAIN_ID) {
      throw new Error("Transaction monitor connected to the wrong network");
    }

    // 1. Reconcile normal transfers.
    try {
      await reconcilePendingTransfers();
    } catch (error) {
      console.error("[MONITOR] Transfer reconciliation failed:", error.message);
    }

    // 2. Reconcile wallet transactions.
    try {
      await reconcilePendingWalletTransactions();
    } catch (error) {
      console.error("[MONITOR] Wallet reconciliation failed:", error.message);
    }

    // 3. Reconcile swaps.
    try {
      await reconcilePendingSwaps();
    } catch (error) {
      console.error("[MONITOR] Swap reconciliation failed:", error.message);
    }

    // 4. Reconcile Textile FX swaps.
    try {
      await reconcilePendingTextileSwaps();
    } catch (error) {
      console.error("[MONITOR] Textile reconciliation failed:", error.message);
    }

    // 5. Process a limited number of new blocks.
    try {
      const state = await getMonitoringState();
      const currentBlock = await celoProvider.getBlockNumber();

      const startBlock = state.lastProcessedBlock + 1;

      const endBlock = Math.min(
        currentBlock,
        state.lastProcessedBlock + MAX_BLOCKS_PER_CYCLE
      );

      if (startBlock <= currentBlock) {
        // console.log("[MONITOR] Scanning blocks", {
        //   startBlock,
        //   endBlock,
        //   currentBlock,
        //   blocksInBatch: endBlock - startBlock + 1,
        //   blocksRemaining: currentBlock - endBlock
        // });

      //  console.log("[MONITOR] About to load wallet map");

        const walletMap = await getWalletMap();

        // console.log("[MONITOR] Wallet map loaded", {
        //   totalWallets: walletMap.size,
        //   addresses: [...walletMap.keys()]
        // });

        for (
          let blockNumber = startBlock;
          blockNumber <= endBlock;
          blockNumber++
        ) {
          await processBlock(blockNumber, walletMap);
        }
      } else {
        console.log("[MONITOR] Block scanner is up to date");
      }

    } catch (error) {
      console.error("[MONITOR] Block scanning failed:", error.message);
    }

  } catch (error) {
    console.error("[MONITOR] Monitoring cycle failed:", error.message);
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
