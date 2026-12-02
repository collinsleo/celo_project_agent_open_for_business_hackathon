const test = require("node:test");
const assert = require("node:assert/strict");

process.env.WALLET_ENCRYPTION_KEY =
  process.env.WALLET_ENCRYPTION_KEY || "11".repeat(32);

const { celoProvider } = require("../src/config/celo.config");
const Wallet = require("../src/models/wallet.models");
const Transaction = require("../src/models/transaction.modals");
const MonitoringState = require("../src/models/monitoring-state.models");
const { processBlock } = require("../src/services/transaction-monitor.service");

test("processes raw block transactions that omit nonce", async () => {
  const original = {
    send: celoProvider.send,
    getTransactionReceipt: celoProvider.getTransactionReceipt,
    getLogs: celoProvider.getLogs,
    findWallets: Wallet.find,
    createTransaction: Transaction.create,
    updateMonitoringState: MonitoringState.updateOne
  };
  const walletAddress = "0x0000000000000000000000000000000000000001";
  const wallet = {
    _id: { toString: () => "wallet-id" },
    user: "user-id",
    address: walletAddress
  };
  const savedTransactions = [];
  let fetchedBlock;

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
    celoProvider.getLogs = async () => [];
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
    assert.equal(savedTransactions.length, 1);
    assert.equal(savedTransactions[0].asset, "CELO");
    assert.equal(savedTransactions[0].rawAmount, "1000000000000000000");
    assert.equal(savedTransactions[0].amount, "1.0");
    assert.equal(savedTransactions[0].blockNumber, 100);
  } finally {
    celoProvider.send = original.send;
    celoProvider.getTransactionReceipt = original.getTransactionReceipt;
    celoProvider.getLogs = original.getLogs;
    Wallet.find = original.findWallets;
    Transaction.create = original.createTransaction;
    MonitoringState.updateOne = original.updateMonitoringState;
  }
});
