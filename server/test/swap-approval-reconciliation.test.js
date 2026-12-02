const test = require("node:test");
const assert = require("node:assert/strict");
const { Interface } = require("ethers");

const Swap = require("../src/models/swap.models");
const Wallet = require("../src/models/wallet.models");
const { celoProvider, CELO_CHAIN_ID } = require("../src/config/celo.config");
const {
  reconcileSwapApprovalTransaction
} = require("../src/services/swap-approval.service");

const USER_ID = "507f1f77bcf86cd799439011";
const SWAP_ID = "607f1f77bcf86cd799439011";
const WALLET_ID = "707f1f77bcf86cd799439011";
const TOKEN_ADDRESS = "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e";
const WALLET_ADDRESS = "0x1111111111111111111111111111111111111111";
const ALLOWANCE_INTERFACE = new Interface([
  "function allowance(address owner, address spender) view returns (uint256)"
]);

function makeSwap(overrides = {}) {
  return {
    _id: SWAP_ID,
    user: USER_ID,
    wallet: WALLET_ID,
    network: "celo",
    chainId: CELO_CHAIN_ID,
    tokenIn: "USDT",
    tokenInAddress: TOKEN_ADDRESS,
    amountInRaw: "1000",
    approvalResetAmountRaw: "0",
    status: "approval_pending",
    approvalResetStatus: "pending",
    approvalResetTransactionHash: `0x${"a".repeat(64)}`,
    approvalStatus: "required",
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides
  };
}

function stubReceiptAndAllowance(t, state, allowanceRaw, receiptStatus = 1) {
  t.mock.method(Swap, "findById", async () => state);
  t.mock.method(Wallet, "findOne", async () => ({
    _id: WALLET_ID,
    user: USER_ID,
    address: WALLET_ADDRESS,
    network: "celo",
    chainId: CELO_CHAIN_ID,
    status: "active"
  }));
  t.mock.method(celoProvider, "getTransactionReceipt", async () => ({
    status: receiptStatus
  }));
  t.mock.method(celoProvider, "call", async () =>
    ALLOWANCE_INTERFACE.encodeFunctionResult("allowance", [allowanceRaw])
  );
  t.mock.method(celoProvider, "getNetwork", async () => ({
    chainId: BigInt(CELO_CHAIN_ID)
  }));
  t.mock.method(Swap, "updateOne", async (_filter, update) => {
    Object.assign(state, update.$set);
    return { modifiedCount: 1 };
  });
}

test("reset receipt is accepted only after on-chain allowance reaches zero", async (t) => {
  const state = makeSwap();
  stubReceiptAndAllowance(t, state, 0n);

  const result = await reconcileSwapApprovalTransaction(SWAP_ID);

  assert.equal(result.status, "approval_pending");
  assert.equal(state.approvalResetStatus, "confirmed");
  assert.equal(state.approvalStatus, "required");
  assert.equal(state.status, "approval_pending");
});

test("successful exact approval after quote expiry cannot ready the swap", async (t) => {
  const state = makeSwap({
    approvalResetStatus: "not_required",
    approvalResetTransactionHash: undefined,
    approvalStatus: "pending",
    approvalTransactionHash: `0x${"b".repeat(64)}`,
    expiresAt: new Date(Date.now() - 1)
  });
  stubReceiptAndAllowance(t, state, 1000n);

  const result = await reconcileSwapApprovalTransaction(SWAP_ID);

  assert.equal(result.status, "expired");
  assert.equal(state.approvalStatus, "confirmed");
  assert.equal(state.status, "expired");
  assert.ok(state.expiredAt instanceof Date);
});

test("reverted reset approval fails the swap and prevents the next stage", async (t) => {
  const state = makeSwap();
  stubReceiptAndAllowance(t, state, 0n, 0);

  const result = await reconcileSwapApprovalTransaction(SWAP_ID);

  assert.equal(result.status, "failed");
  assert.equal(state.status, "failed");
  assert.equal(state.approvalResetStatus, "failed");
  assert.equal(state.approvalStatus, "required");
  assert.match(state.approvalResetFailureReason, /reverted/);
});
