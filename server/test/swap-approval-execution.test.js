const test = require("node:test");
const assert = require("node:assert/strict");
const { Interface, keccak256 } = require("ethers");

const previousEncryptionKey = process.env.WALLET_ENCRYPTION_KEY;
process.env.WALLET_ENCRYPTION_KEY = "1".repeat(64);

const Swap = require("../src/models/swap.models");
const Wallet = require("../src/models/wallet.models");
const walletService = require("../src/services/wallet.service");
const swapApprovalService = require("../src/services/swap-approval.service");
const { celoProvider } = require("../src/config/celo.config");
const { executeSwapApproval } = require("../src/services/swap-approval-execution.service");

if (previousEncryptionKey === undefined) {
  delete process.env.WALLET_ENCRYPTION_KEY;
} else {
  process.env.WALLET_ENCRYPTION_KEY = previousEncryptionKey;
}

const USER_ID = "507f1f77bcf86cd799439011";
const SWAP_ID = "607f1f77bcf86cd799439011";
const WALLET_ID = "707f1f77bcf86cd799439011";
const TOKEN_ADDRESS = "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e";
const WALLET_ADDRESS = "0x1111111111111111111111111111111111111111";
const ROUTER_ADDRESS = "0x5615CDAb10dc425a742d643d949a7F474C01abc4";
const APPROVE_INTERFACE = new Interface([
  "function approve(address spender, uint256 amount) returns (bool)"
]);

function makeSwapState() {
  return {
    _id: SWAP_ID,
    user: USER_ID,
    wallet: WALLET_ID,
    network: "celo",
    chainId: 42220,
    tokenIn: "USDT",
    tokenInAddress: TOKEN_ADDRESS,
    amountInRaw: "1000",
    status: "prepared",
    approvalStatus: "not_checked",
    approvalResetStatus: "not_required",
    expiresAt: new Date(Date.now() + 60_000)
  };
}

function makeQuery(getState) {
  const query = {
    select() {
      return Promise.resolve({ ...getState() });
    },
    then(resolve, reject) {
      return Promise.resolve(getState()).then(resolve, reject);
    }
  };
  return query;
}

test("reset and exact approval are separate confirmed transactions", async (t) => {
  let state = makeSwapState();
  let allowanceRaw = "25";
  let broadcastCount = 0;
  const rawTransactions = ["0x1234", "0x5678"];
  const signedHashes = rawTransactions.map((raw) => keccak256(raw).toLowerCase());
  const approvalAmounts = [];

  t.mock.method(Swap, "findOne", () => makeQuery(() => state));
  t.mock.method(Swap, "findOneAndUpdate", async (_filter, update) => {
    state = { ...state, ...update.$set };
    return { ...state };
  });
  t.mock.method(Swap, "updateOne", async (filter, update) => {
    if (
      filter.approvalStatus === "confirmed" &&
      state.approvalStatus !== "confirmed"
    ) {
      return { matchedCount: 0, modifiedCount: 0 };
    }
    if (
      filter.approvalStatus?.$ne === "confirmed" &&
      state.approvalStatus === "confirmed"
    ) {
      return { matchedCount: 0, modifiedCount: 0 };
    }
    state = { ...state, ...update.$set };
    return { matchedCount: 1, modifiedCount: 1 };
  });
  t.mock.method(Wallet, "findOne", async () => ({
    _id: WALLET_ID,
    user: USER_ID,
    address: WALLET_ADDRESS,
    network: "celo",
    chainId: 42220,
    status: "active"
  }));
  t.mock.method(swapApprovalService, "checkSwapAllowance", async () => ({
    currentAllowanceRaw: allowanceRaw,
    requiredAllowanceRaw: state.amountInRaw
  }));
  t.mock.method(
    swapApprovalService,
    "reconcileSwapApprovalTransaction",
    async () => {
      if (state.approvalResetStatus === "pending") {
        state = {
          ...state,
          status: "approval_pending",
          approvalResetStatus: "confirmed",
          approvalResetConfirmedAt: new Date(),
          approvalStatus: "required"
        };
        return { status: state.status };
      } else {
        state = {
          ...state,
          status: "prepared",
          approvalStatus: "confirmed",
          approvalConfirmedAt: new Date()
        };
        return { status: state.status };
      }
    }
  );
  t.mock.method(walletService, "getWalletSigner", async () => ({
    address: WALLET_ADDRESS,
    populateTransaction: async (request) => {
      const callData = request.data.slice(0, 138);
      const parsed = APPROVE_INTERFACE.parseTransaction({
        data: callData
      });
      assert.equal(parsed.args[0].toLowerCase(), ROUTER_ADDRESS.toLowerCase());
      approvalAmounts.push(parsed.args[1].toString());
      return request;
    },
    signTransaction: async () => rawTransactions[broadcastCount]
  }));
  t.mock.method(celoProvider, "getNetwork", async () => ({
    chainId: 42220n
  }));
  t.mock.method(celoProvider, "estimateGas", async () => 100_000n);
  t.mock.method(celoProvider, "getFeeData", async () => ({
    maxFeePerGas: null,
    gasPrice: 1n
  }));
  t.mock.method(celoProvider, "getBalance", async () => 1_000_000_000n);
  t.mock.method(celoProvider, "broadcastTransaction", async () => {
    const expectedHash = signedHashes[broadcastCount];
    const storedHash = broadcastCount === 0
      ? state.approvalResetTransactionHash
      : state.approvalTransactionHash;
    assert.equal(storedHash, expectedHash);
    assert.equal(
      broadcastCount === 0
        ? state.approvalResetStatus
        : state.approvalStatus,
      "pending"
    );
    broadcastCount += 1;
    return { hash: expectedHash };
  });
  t.mock.method(celoProvider, "waitForTransaction", async () => ({
    status: 1
  }));

  const reset = await executeSwapApproval({
    userId: USER_ID,
    swapId: SWAP_ID,
    stage: "reset",
    confirmed: true
  });

  assert.equal(reset.approvalAmountRaw, "0");
  assert.equal(reset.approvalResetStatus, "confirmed");
  assert.equal(state.approvalResetTransactionHash, signedHashes[0]);
  assert.equal(state.status, "approval_pending");

  allowanceRaw = "0";
  const approval = await executeSwapApproval({
    userId: USER_ID,
    swapId: SWAP_ID,
    stage: "approve",
    confirmed: true
  });

  assert.equal(approval.approvalAmountRaw, "1000");
  assert.equal(approval.approvalStatus, "confirmed");
  assert.equal(state.approvalTransactionHash, signedHashes[1]);
  assert.equal(state.status, "prepared");
  assert.deepEqual(approvalAmounts, ["0", "1000"]);
  assert.equal(broadcastCount, 2);
});

test("approval execution requires explicit confirmation", async () => {
  await assert.rejects(
    executeSwapApproval({
      userId: USER_ID,
      swapId: SWAP_ID,
      stage: "approve",
      confirmed: false
    }),
    (error) => error.code === "APPROVAL_CONFIRMATION_REQUIRED"
  );
});

test("sufficient allowance skips signing and broadcast", async (t) => {
  const state = makeSwapState();
  state.status = "prepared";
  t.mock.method(Swap, "findOne", () => makeQuery(() => state));
  t.mock.method(Wallet, "findOne", async () => ({
    _id: WALLET_ID,
    user: USER_ID,
    address: WALLET_ADDRESS,
    network: "celo",
    chainId: 42220,
    status: "active"
  }));
  t.mock.method(Swap, "updateOne", async () => ({ modifiedCount: 1 }));
  t.mock.method(swapApprovalService, "checkSwapAllowance", async () => ({
    currentAllowanceRaw: "1000",
    requiredAllowanceRaw: "1000"
  }));
  t.mock.method(walletService, "getWalletSigner", async () => {
    throw new Error("Signer must not be accessed");
  });

  const result = await executeSwapApproval({
    userId: USER_ID,
    swapId: SWAP_ID,
    stage: "approve",
    confirmed: true
  });

  assert.equal(result.approvalRequired, false);
  assert.equal(result.allowanceSufficient, true);
});

test("nonzero allowance reset is blocked when the feature flag is disabled", async (t) => {
  const previousSetting = process.env.SWAP_ALLOWANCE_RESET_ENABLED;
  process.env.SWAP_ALLOWANCE_RESET_ENABLED = "false";
  t.after(() => {
    if (previousSetting === undefined) {
      delete process.env.SWAP_ALLOWANCE_RESET_ENABLED;
    } else {
      process.env.SWAP_ALLOWANCE_RESET_ENABLED = previousSetting;
    }
  });

  const state = makeSwapState();
  t.mock.method(Swap, "findOne", () => makeQuery(() => state));
  t.mock.method(Wallet, "findOne", async () => ({
    _id: WALLET_ID,
    user: USER_ID,
    address: WALLET_ADDRESS,
    network: "celo",
    chainId: 42220,
    status: "active"
  }));
  t.mock.method(swapApprovalService, "checkSwapAllowance", async () => ({
    currentAllowanceRaw: "25",
    requiredAllowanceRaw: "1000"
  }));
  t.mock.method(walletService, "getWalletSigner", async () => {
    throw new Error("Signer must not be accessed");
  });

  await assert.rejects(
    executeSwapApproval({
      userId: USER_ID,
      swapId: SWAP_ID,
      stage: "reset",
      confirmed: true
    }),
    (error) => error.code === "ALLOWANCE_RESET_DISABLED"
  );
});
