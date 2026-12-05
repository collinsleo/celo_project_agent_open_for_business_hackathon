const test = require("node:test");
const assert = require("node:assert/strict");
const { Interface } = require("ethers");

process.env.WALLET_ENCRYPTION_KEY =
  process.env.WALLET_ENCRYPTION_KEY || "11".repeat(32);

const { celoProvider } = require("../src/config/celo.config");
const Wallet = require("../src/models/wallet.models");
const Transaction = require("../src/models/transaction.modals");
const TransactionSummary = require("../src/models/transaction-summary.models");
const MonitoringState = require("../src/models/monitoring-state.models");
const { processBlock } = require("../src/services/transaction-monitor.service");

test("processes raw block transactions and records cNGN transfer logs", async (t) => {
  const original = {
    send: celoProvider.send,
    getTransactionReceipt: celoProvider.getTransactionReceipt,
    getLogs: celoProvider.getLogs,
    findWallets: Wallet.find,
    createTransaction: Transaction.create,
    updateMonitoringState: MonitoringState.updateOne
  };
  const walletAddress = "0x0000000000000000000000000000000000000001";
  const cngnAddress = "0xf6829d7393dae24509eb1e52ee8e572e2e271a4f";
  const transferInterface = new Interface([
    "event Transfer(address indexed from,address indexed to,uint256 value)"
  ]);
  const encodedCngnTransfer = transferInterface.encodeEventLog(
    transferInterface.getEvent("Transfer"),
    ["0x0000000000000000000000000000000000000002", walletAddress, 2_500_000n]
  );
  const wallet = {
    _id: { toString: () => "707f1f77bcf86cd799439011" },
    user: "507f1f77bcf86cd799439011",
    address: walletAddress
  };
  const savedTransactions = [];
  let fetchedBlock;
  t.mock.method(TransactionSummary, "updateOne", async () => ({ matchedCount: 1, modifiedCount: 1 }));

  try {
    celoProvider.send = async (method, params) => {
      assert.equal(method, "eth_getBlockByNumber");
      assert.deepEqual(params, ["0x64", true]);
      return {
        number: "0x64",
        hash: `0x${"a".repeat(64)}`,
        timestamp: "0x65",
        transactions: [
          {
            type: "0x7e",
            hash: `0x${"b".repeat(64)}`,
            from: "0xdeaddeaddeaddeaddeaddeaddeaddead0001",
            to: "0x4200000000000000000000000000000000000015",
            value: "0x0"
          },
          {
            hash: `0x${"c".repeat(64)}`,
            from: walletAddress,
            to: "0x0000000000000000000000000000000000000002",
            value: "0xde0b6b3a7640000"
          }
        ]
      };
    };
    celoProvider.getTransactionReceipt = async () => ({ status: 1 });
    celoProvider.getLogs = async ({ address }) => address.toLowerCase() === cngnAddress
      ? [{
          address: cngnAddress,
          transactionHash: `0x${"d".repeat(64)}`,
          index: 4,
          ...encodedCngnTransfer
        }]
      : [];
    Wallet.find = () => ({
      select: async () => [wallet]
    });
    Transaction.create = async (transaction) => {
      savedTransactions.push(transaction);
    };
    MonitoringState.updateOne = async () => {
      fetchedBlock = true;
    };

    await processBlock(100);

    assert.equal(fetchedBlock, true);
    assert.equal(savedTransactions.length, 2);
    const celoTransfer = savedTransactions.find((transaction) => transaction.asset === "CELO");
    assert.equal(celoTransfer.rawAmount, "1000000000000000000");
    assert.equal(celoTransfer.amount, "1.0");
    assert.equal(celoTransfer.blockNumber, 100);
    const cngnTransfer = savedTransactions.find((transaction) => transaction.asset === "cNGN");
    assert.equal(cngnTransfer.tokenAddress, cngnAddress);
    assert.equal(cngnTransfer.rawAmount, "2500000");
    assert.equal(cngnTransfer.amount, "2.5");
    assert.equal(cngnTransfer.decimals, 6);
  } finally {
    celoProvider.send = original.send;
    celoProvider.getTransactionReceipt = original.getTransactionReceipt;
    celoProvider.getLogs = original.getLogs;
    Wallet.find = original.findWallets;
    Transaction.create = original.createTransaction;
    MonitoringState.updateOne = original.updateMonitoringState;
  }
});
