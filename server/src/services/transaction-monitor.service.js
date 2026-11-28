
const {
  Interface,
  formatEther,
  formatUnits
} = require("ethers");

const {
  celoProvider,
  CELO_CHAIN_ID
} = require("../config/celo.config");

const Wallet = require("../models/wallet.models");
const Transaction = require("../models/transaction.modals");
const MonitoringState = require("../models/monitoring-state.models");

// USDT contract on Celo Mainnet
const USDT_CONTRACT_ADDRESS =
  "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e";

// ERC-20 Transfer event definition
const USDT_INTERFACE = new Interface([
  "event Transfer(address indexed from, address indexed to, uint256 value)"
]);

const TRANSFER_TOPIC = USDT_INTERFACE.getEvent("Transfer").topicHash;

const MONITORING_KEY = "celo-mainnet";

const POLLING_INTERVAL = 5000;

let isRunning = false;
let pollingTimer = null;
let isProcessing = false;
let usdtDecimals = null;


// Get or initialize the monitoring checkpoint

async function getMonitoringState() {
  let state = await MonitoringState.findOne({
    key: MONITORING_KEY
  });

  if (state) {
    return state;
  }

  const currentBlock = await celoProvider.getBlockNumber();

  try {
    state = await MonitoringState.findOneAndUpdate(
      { key: MONITORING_KEY },
      {
        $setOnInsert: {
          key: MONITORING_KEY,
          network: "celo",
          chainId: CELO_CHAIN_ID,
          lastProcessedBlock: currentBlock
        }
      },
      {
        new: true,
        upsert: true,
        setDefaultsOnInsert: true
      }
    );

    console.log(
      `Transaction monitor initialized at block ${currentBlock}`
    );

    return state;
  } catch (error) {
    // Another process may have created the checkpoint first.
    if (error.code === 11000) {
      state = await MonitoringState.findOne({
        key: MONITORING_KEY
      });

      if (state) {
        return state;
      }
    }

    throw error;
  }
}



// Load all active ZeekPay wallets
async function getMonitoredWallets() {
  const wallets = await Wallet.find({
    network: "celo",
    status: "active"
  }).select("_id user address");

  const walletMap = new Map();

  for (const wallet of wallets) {
    walletMap.set(wallet.address.toLowerCase(), wallet);
  }

  return walletMap;
}


// Save a transaction for a particular ZeekPay wallet
async function saveWalletActivity({
  wallet,
  transactionHash,
  logIndex = null,
  asset,
  tokenAddress = null,
  from,
  to,
  rawAmount,
  amount,
  decimals,
  direction,
  blockNumber,
  blockHash,
  blockTimestamp
}) {
  const eventId = [
    "celo",
    CELO_CHAIN_ID,
    transactionHash.toLowerCase(),
    logIndex === null ? "native" : logIndex,
    wallet._id.toString()
  ].join(":");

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
      from,
      to,
      rawAmount: rawAmount.toString(),
      amount,
      decimals,
      direction,
      blockNumber,
      blockHash,
      blockTimestamp,
      confirmations: 1,
      status: "pending"
    });

    console.log(
      `${asset} ${direction} transaction detected: ${amount}`
    );
  } catch (error) {
    // Duplicate records are expected if a block is scanned again.
    if (error.code === 11000) {
      return;
    }

    throw error;
  }
}


// Record an incoming or outgoing transaction
async function recordTransfer({
  from,
  to,
  transferData,
  walletMap
}) {
  const normalizedFrom = from.toLowerCase();
  const normalizedTo = to.toLowerCase();

  const senderWallet = walletMap.get(normalizedFrom);
  const receiverWallet = walletMap.get(normalizedTo);

  // Nothing to record if neither address belongs to ZeekPay.
  if (!senderWallet && !receiverWallet) {
    return;
  }

  // Record outgoing activity.
  if (senderWallet) {
    await saveWalletActivity({
      wallet: senderWallet,
      ...transferData,
      direction: "outgoing",
      from: normalizedFrom,
      to: normalizedTo
    });
  }

  // Record incoming activity.
  if (receiverWallet && receiverWallet._id.toString() !== senderWallet?._id.toString()) {
    await saveWalletActivity({
      wallet: receiverWallet,
      ...transferData,
      direction: "incoming",
      from: normalizedFrom,
      to: normalizedTo
    });
  }
}


// Detect native CELO transfers in a block
async function monitorCeloTransfers(block, walletMap) {
  const transactions = block.transactions;

  for (const tx of transactions) {
    if (!tx.to || tx.value === 0n) {
      continue;
    }

    const from = tx.from.toLowerCase();
    const to = tx.to.toLowerCase();

    // Ignore transactions that don't involve ZeekPay wallets.
    if (!walletMap.has(from) && !walletMap.has(to)) {
      continue;
    }

    // Check that the transaction succeeded.
    const receipt = await celoProvider.getTransactionReceipt(tx.hash);

    if (!receipt || receipt.status !== 1) {
      continue;
    }

    await recordTransfer({
      from,
      to,
      walletMap,
      transferData: {
        transactionHash: tx.hash,
        asset: "CELO",
        rawAmount: tx.value.toString(),
        amount: formatEther(tx.value),
        decimals: 18,
        blockNumber: block.number,
        blockHash: block.hash,
        blockTimestamp: new Date(block.timestamp * 1000)
      }
    });
  }
}


// Detect USDT transfers using the contract's Transfer events
async function monitorUsdtTransfers(block, walletMap) {
  const logs = await celoProvider.getLogs({
    address: USDT_CONTRACT_ADDRESS,
    fromBlock: block.number,
    toBlock: block.number,
    topics: [TRANSFER_TOPIC]
  });

  for (const log of logs) {
    const parsedLog = USDT_INTERFACE.parseLog(log);

    if (!parsedLog) {
      continue;
    }

    const from = parsedLog.args.from;
    const to = parsedLog.args.to;
    const rawAmount = parsedLog.args.value;

    await recordTransfer({
      from,
      to,
      walletMap,
      transferData: {
        transactionHash: log.transactionHash,
        logIndex: log.index,
        asset: "USDT",
        tokenAddress: USDT_CONTRACT_ADDRESS,
        rawAmount: rawAmount.toString(),
        amount: formatUnits(rawAmount, usdtDecimals),
        decimals: usdtDecimals,
        blockNumber: block.number,
        blockHash: block.hash,
        blockTimestamp: new Date(block.timestamp * 1000)
      }
    });
  }
}


// Process one blockchain block
async function processBlock(blockNumber) {
  const block = await celoProvider.getBlock(blockNumber, true);

  if (!block) {
    throw new Error(`Unable to retrieve block ${blockNumber}`);
  }

  const walletMap = await getMonitoredWallets();

  await monitorCeloTransfers(block, walletMap);
  await monitorUsdtTransfers(block, walletMap);

  // Save checkpoint only after the entire block was processed.
  await MonitoringState.updateOne(
    { key: MONITORING_KEY },
    { $set: { lastProcessedBlock: blockNumber } }
  );

  // console.log(`Processed Celo block ${blockNumber}`);
}


// Check for new blocks
async function monitorNewBlocks() {
  if (isProcessing) return;

  isProcessing = true;

  try {
    const state = await getMonitoringState();
    const currentBlock = await celoProvider.getBlockNumber();

    for (
      let blockNumber = state.lastProcessedBlock + 1;
      blockNumber <= currentBlock;
      blockNumber++
    ) {
      await processBlock(blockNumber);
    }
  } catch (error) {
    console.error("Transaction monitoring error:", error.message);
  } finally {
    isProcessing = false;
  }
}


// Start the background monitor
async function startTransactionMonitor() {
  if (isRunning) return;

  try {
    const network = await celoProvider.getNetwork();

    if (Number(network.chainId) !== CELO_CHAIN_ID) {
      throw new Error("Transaction monitor connected to the wrong network");
    }

    // Read USDT decimals once when the monitor starts.
    const usdtContract = new (require("ethers").Contract)(
      USDT_CONTRACT_ADDRESS,
      ["function decimals() view returns (uint8)"],
      celoProvider
    );

    usdtDecimals = Number(await usdtContract.decimals());

    await getMonitoringState();

    isRunning = true;

    console.log("Celo transaction monitor started");

    pollingTimer = setInterval(
      monitorNewBlocks,
      POLLING_INTERVAL
    );

    monitorNewBlocks();
  } catch (error) {
    isRunning = false;
    console.error(
      "Unable to start transaction monitor:",
      error.message
    );

    throw error;
  }
}


// Stop the background monitor
function stopTransactionMonitor() {
  if (pollingTimer) {
    clearInterval(pollingTimer);
    pollingTimer = null;
  }

  isRunning = false;

  console.log("Celo transaction monitor stopped");
}



module.exports = {
  startTransactionMonitor,
  stopTransactionMonitor,
  monitorNewBlocks
};
