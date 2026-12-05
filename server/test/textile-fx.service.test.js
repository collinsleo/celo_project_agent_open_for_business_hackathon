const test = require("node:test");
const assert = require("node:assert/strict");
const { Interface } = require("ethers");

const previousEncryptionKey = process.env.WALLET_ENCRYPTION_KEY;
process.env.WALLET_ENCRYPTION_KEY = "2".repeat(64);
const {
  ASSETS,
  REACTOR_ADDRESS,
  validateFirmQuote,
  createTextileSwapService
} = require("../src/services/textile-swap.service");
const { createTextileFxApi } = require("../src/services/textile-fx-api.service");
const User = require("../src/models/user.models");
if (previousEncryptionKey === undefined) delete process.env.WALLET_ENCRYPTION_KEY;
else process.env.WALLET_ENCRYPTION_KEY = previousEncryptionKey;

const USER_ID = "507f1f77bcf86cd799439011";
const WALLET_ID = "607f1f77bcf86cd799439011";
const WALLET_ADDRESS = "0x1111111111111111111111111111111111111111";
const APPROVE_INTERFACE = new Interface([
  "function approve(address spender,uint256 amount) returns (bool)"
]);

function makeFirmQuote({ tokenIn = "cNGN", amountRaw = "1000000", now = new Date() } = {}) {
  const expiresAt = new Date(now.getTime() + 60_000).toISOString();
  const orderDeadline = new Date(now.getTime() + 65_000).toISOString();
  const latestOrderDeadline = new Date(now.getTime() + 70_000).toISOString();
  const tokenAddress = ASSETS[tokenIn].address;
  return {
    rfqId: "rfq_abcd1234",
    claimToken: "rfqc_0123456789",
    status: "quoted",
    quote: {
      sellAmount: amountRaw,
      buyAmount: "900000",
      feeAmount: "10",
      takerPays: amountRaw,
      rateRay: "900000000000000000000000000",
      expiresAt,
      orderDeadline,
      latestOrderDeadline,
      reactor: REACTOR_ADDRESS,
      taker: WALLET_ADDRESS
    },
    transactions: {
      approval: {
        to: tokenAddress,
        data: APPROVE_INTERFACE.encodeFunctionData("approve", [REACTOR_ADDRESS, BigInt(amountRaw)]),
        value: "0",
        chainId: 42220
      },
      swap: {
        to: REACTOR_ADDRESS,
        data: "0x12345678",
        value: "0",
        chainId: 42220
      }
    }
  };
}

function makeModel() {
  function matches(record, filter = {}) {
    return Object.entries(filter).every(([key, condition]) => {
      const value = record[key];
      if (condition && typeof condition === "object" && !Array.isArray(condition) &&
          Object.keys(condition).some((operator) => operator.startsWith("$"))) {
        if (condition.$in && !condition.$in.includes(value)) return false;
        if (condition.$nin && condition.$nin.includes(value)) return false;
        if (condition.$ne !== undefined && value === condition.$ne) return false;
        if (condition.$gt !== undefined && !(new Date(value).getTime() > new Date(condition.$gt).getTime())) return false;
        return true;
      }
      return String(value) === String(condition);
    });
  }

  class MemoryTextileSwap {
    static records = [];

    constructor(fields) {
      Object.assign(this, fields);
      this._id = "707f1f77bcf86cd799439011";
      this.createdAt = new Date();
      this.transactionHash ??= null;
      this.approvalStatus ??= "required";
      this.approvalResetStatus ??= "not_required";
      this.status ??= "quoted";
    }

    async save() {
      MemoryTextileSwap.records.push(this);
    }

    static findOne(filter = {}) {
      return {
        select() { return this; },
        then(resolve, reject) {
          return Promise.resolve(MemoryTextileSwap.records.find((record) => matches(record, filter)) || null).then(resolve, reject);
        }
      };
    }

    static findById(id) {
      return {
        select() { return this; },
        then(resolve, reject) {
          return Promise.resolve(MemoryTextileSwap.records.find((record) => String(record._id) === String(id)) || null).then(resolve, reject);
        }
      };
    }

    static async findOneAndUpdate(filter, update) {
      const record = MemoryTextileSwap.records.find((item) => matches(item, filter));
      if (!record) return null;
      Object.assign(record, update.$set);
      return record;
    }

    static async updateOne(filter, update) {
      const record = MemoryTextileSwap.records.find((item) => matches(item, filter));
      if (!record) return { matchedCount: 0, modifiedCount: 0 };
      Object.assign(record, update.$set);
      return { matchedCount: 1, modifiedCount: 1 };
    }

    static find() {
      return {
        sort() { return this; },
        limit() { return this; },
        select() { return this; },
        then(resolve, reject) { return Promise.resolve(MemoryTextileSwap.records).then(resolve, reject); }
      };
    }
  }
  return MemoryTextileSwap;
}

function makeService({
  tokenBalance = 10_000_000n,
  tokenAllowance = 0n,
  firmQuote,
  previewData,
  apiOverrides = {},
  onBroadcast = async () => {},
  signerOverrides = {}
} = {}) {
  const calls = { preview: [], firm: [], broadcasts: 0, signer: 0, broadcastTransactions: [] };
  const Model = makeModel();
  let allowanceValue = tokenAllowance;
  let receipt = null;
  const api = {
    preview: async (request) => {
      calls.preview.push(request);
      return { data: previewData || { status: "preview", sellAmount: request.sellAmount, buyAmount: "900000", feeAmount: "10" } };
    },
    requestFirm: async (request) => {
      calls.firm.push(request);
      return { data: firmQuote || makeFirmQuote({ tokenIn: request.sellToken.toLowerCase() === ASSETS.cNGN.address ? "cNGN" : "USDT", amountRaw: request.sellAmount }) };
    },
    getStatus: async () => ({ data: { status: "submitted" } }),
    submit: async () => ({ data: { status: "submitted" } }),
    ...apiOverrides
  };
  const service = createTextileSwapService({
    Model,
    WalletModel: {
      findOne: async () => ({
        _id: WALLET_ID,
        user: USER_ID,
        address: WALLET_ADDRESS,
        network: "celo",
        chainId: 42220,
        walletType: "platform",
        status: "active"
      })
    },
    provider: {
      getNetwork: async () => ({ chainId: 42220n }),
      getBalance: async () => 10n ** 18n,
      estimateGas: async () => 100_000n,
      getFeeData: async () => ({ gasPrice: 1n, maxFeePerGas: null }),
      broadcastTransaction: async (signed) => {
        calls.broadcasts += 1;
        calls.broadcastTransactions.push(signed);
        await onBroadcast(signed, { setAllowance: (value) => { allowanceValue = value; }, setReceipt: (value) => { receipt = value; } });
        return { hash: "0x" + "1".repeat(64) };
      },
      waitForTransaction: async () => receipt || { status: 1, blockNumber: 123 },
      getTransactionReceipt: async () => receipt
    },
    createTokenContract: () => ({
      decimals: async () => 6,
      balanceOf: async () => tokenBalance,
      allowance: async () => allowanceValue
    }),
    getSigner: async () => {
      calls.signer += 1;
      return {
        address: WALLET_ADDRESS,
        populateTransaction: async (transaction) => transaction,
        signTransaction: async () => `0x${String(calls.signer).padStart(2, "0")}`,
        ...signerOverrides
      };
    },
    api
  });
  return { service, calls, Model };
}

test("firm Textile quotes support both Celo conversion directions", async () => {
  for (const [tokenIn, tokenOut] of [["cNGN", "USDT"], ["USDT", "cNGN"]]) {
    const { service, calls, Model } = makeService();
    const result = await service.requestQuote({ userId: USER_ID, tokenIn, tokenOut, amountIn: "1" });
    assert.equal(result.status, "quoted");
    assert.equal(result.review.tokenIn, tokenIn);
    assert.equal(result.review.tokenOut, tokenOut);
    assert.equal(result.review.takerPays, "1");
    assert.equal(calls.firm[0].chainId, 42220);
    assert.equal(calls.firm[0].sellToken, ASSETS[tokenIn].address);
    assert.equal(calls.firm[0].buyToken, ASSETS[tokenOut].address);
    assert.equal(calls.firm[0].sellAmount, "1000000");
    assert.equal(calls.firm[0].taker, WALLET_ADDRESS);
    assert.equal(Model.records.length, 1);
    assert.equal(result.quote.claimToken, undefined);
    assert.equal(result.quote.transactionData, undefined);
  }
});

test("preview returns provider price without creating a firm quote", async () => {
  const { service, calls, Model } = makeService();
  const result = await service.preview({ userId: USER_ID, tokenIn: "cNGN", tokenOut: "USDT", amountIn: "1" });
  assert.equal(result.status, "preview");
  assert.equal(result.buyAmount, "0.9");
  assert.equal(result.balance, "10");
  assert.equal(calls.preview[0].sellAmount, "1000000");
  assert.equal(Model.records.length, 0);
});

test("no_quote is a normal result and is not stored as an executable quote", async () => {
  const { service, Model } = makeService({
    apiOverrides: { requestFirm: async () => ({ data: { status: "no_quote", reason: "no_makers_online" } }) }
  });
  const result = await service.requestQuote({ userId: USER_ID, tokenIn: "USDT", tokenOut: "cNGN", amountIn: "1" });
  assert.deepEqual(result, { status: "no_quote", reason: "no_makers_online", availableSellAmount: null, retryAfterMs: null });
  assert.equal(Model.records.length, 0);
});

test("insufficient balance blocks preview and firm quote calls", async () => {
  const { service, calls } = makeService({ tokenBalance: 999_999n });
  await assert.rejects(
    service.requestQuote({ userId: USER_ID, tokenIn: "cNGN", tokenOut: "USDT", amountIn: "1" }),
    (error) => error.code === "INSUFFICIENT_TEXTILE_BALANCE"
  );
  assert.equal(calls.firm.length, 0);
});

test("expired quotes and invalid transaction destinations are rejected", () => {
  const expired = makeFirmQuote({ now: new Date(Date.now() - 120_000) });
  assert.throws(
    () => validateFirmQuote(expired, {
      walletAddress: WALLET_ADDRESS,
      tokenIn: "cNGN",
      tokenOut: "USDT",
      amountInRaw: 1_000_000n,
      now: new Date()
    }),
    (error) => error.code === "TEXTILE_QUOTE_EXPIRED"
  );

  const invalidDestination = makeFirmQuote();
  invalidDestination.transactions.swap.to = WALLET_ADDRESS;
  assert.throws(
    () => validateFirmQuote(invalidDestination, {
      walletAddress: WALLET_ADDRESS,
      tokenIn: "cNGN",
      tokenOut: "USDT",
      amountInRaw: 1_000_000n,
      now: new Date()
    }),
    (error) => error.code === "TEXTILE_INVALID_QUOTE"
  );
});

test("approval and execution require explicit confirmation before signing or broadcasting", async () => {
  const { service, calls } = makeService();
  await assert.rejects(
    service.executeApproval({ userId: USER_ID, quoteId: "707f1f77bcf86cd799439011", stage: "approve", confirmed: false }),
    (error) => error.code === "APPROVAL_CONFIRMATION_REQUIRED"
  );
  await assert.rejects(
    service.executeSwap({ userId: USER_ID, quoteId: "707f1f77bcf86cd799439011", confirmed: false }),
    (error) => error.code === "SWAP_CONFIRMATION_REQUIRED"
  );
  assert.equal(calls.signer, 0);
  assert.equal(calls.broadcasts, 0);
});

test("invalid preview response is rejected rather than fabricated", async () => {
  const { service } = makeService({ previewData: { status: "preview", sellAmount: "1000000", buyAmount: "not-atomic-units" } });
  await assert.rejects(
    service.preview({ userId: USER_ID, tokenIn: "cNGN", tokenOut: "USDT", amountIn: "1" }),
    (error) => error.code === "TEXTILE_INVALID_QUOTE"
  );
});

test("Textile v2 client uses documented paths, live credentials, timeouts, and claim headers", async () => {
  const calls = [];
  const api = createTextileFxApi({
    getApiKey: () => "tx_live_test.secret",
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return new Response(JSON.stringify({ data: { status: "quoted" } }), {
        status: 200,
        headers: { "content-type": "application/json", "X-Request-Id": "req_1" }
      });
    }
  });

  await api.preview({ chainId: 42220, sellToken: ASSETS.cNGN.address, buyToken: ASSETS.USDT.address, sellAmount: "1000000" });
  await api.requestFirm({ chainId: 42220, sellToken: ASSETS.cNGN.address, buyToken: ASSETS.USDT.address, sellAmount: "1000000", taker: WALLET_ADDRESS });
  await api.getStatus("rfq_abcd1234", "rfqc_0123456789");
  await api.submit("rfq_abcd1234", "rfqc_0123456789", `0x${"a".repeat(64)}`);

  assert.match(calls[0].url, /\/v2\/rfq\/preview$/);
  assert.equal(calls[0].options.headers.Authorization, undefined);
  assert.equal(calls[0].options.signal.aborted, false);
  assert.match(calls[1].url, /\/v2\/rfq\/request$/);
  assert.equal(calls[1].options.headers.Authorization, "Bearer tx_live_test.secret");
  assert.equal(JSON.parse(calls[1].options.body).taker, WALLET_ADDRESS);
  assert.match(calls[2].url, /\/v2\/rfq\/rfq_abcd1234$/);
  assert.equal(calls[2].options.headers["X-Rfq-Claim"], "rfqc_0123456789");
  assert.match(calls[3].url, /\/v2\/rfq\/rfq_abcd1234\/submit$/);
  assert.equal(JSON.parse(calls[3].options.body).txHash, `0x${"a".repeat(64)}`);
});

test("Textile v2 client rejects test keys for Celo and maps insufficient-funds errors", async () => {
  let fetchCount = 0;
  const testKeyApi = createTextileFxApi({
    getApiKey: () => "tx_test_not-for-celo",
    fetchImpl: async () => { fetchCount += 1; }
  });
  assert.throws(
    () => testKeyApi.requestFirm({ chainId: 42220, sellToken: ASSETS.cNGN.address, buyToken: ASSETS.USDT.address, sellAmount: "1000000", taker: WALLET_ADDRESS }),
    (error) => error.code === "TEXTILE_LIVE_KEY_REQUIRED"
  );
  assert.equal(fetchCount, 0);

  const insufficientApi = createTextileFxApi({
    getApiKey: () => "tx_live_test.secret",
    fetchImpl: async () => new Response(JSON.stringify({
      error: { code: "invalid_request", message: "insufficient", details: { reason: "insufficient_funds" } }
    }), { status: 400, headers: { "content-type": "application/json" } })
  });
  await assert.rejects(
    insufficientApi.requestFirm({ chainId: 42220, sellToken: ASSETS.cNGN.address, buyToken: ASSETS.USDT.address, sellAmount: "1000000", taker: WALLET_ADDRESS }),
    (error) => error.code === "TEXTILE_INSUFFICIENT_BALANCE"
  );
});

test("zero-reset and exact approval confirm before the swap; broadcasts are mocked", async () => {
  let receipt = null;
  const { service, calls } = makeService({
    tokenAllowance: 25n,
    onBroadcast: async (_signed, helpers) => {
      receipt = { status: 1, blockNumber: 123 };
      helpers.setReceipt(receipt);
      if (calls.broadcasts === 1) helpers.setAllowance(0n);
      if (calls.broadcasts === 2) helpers.setAllowance(1_000_000n);
    }
  });
  const created = await service.requestQuote({ userId: USER_ID, tokenIn: "cNGN", tokenOut: "USDT", amountIn: "1" });
  const quoteId = created.quote.quoteId;
  const allowance = await service.getAllowance({ userId: USER_ID, quoteId });
  assert.equal(allowance.approvalRequired, true);

  let prepared = await service.prepareApproval({ userId: USER_ID, quoteId });
  assert.equal(prepared.approvalStage, "reset");
  assert.equal(prepared.approvalAmountRaw, "0");
  let approval = await service.executeApproval({ userId: USER_ID, quoteId, stage: "reset", confirmed: true });
  assert.equal(approval.status, "confirmed");
  assert.equal(calls.broadcasts, 1);

  prepared = await service.prepareApproval({ userId: USER_ID, quoteId });
  assert.equal(prepared.approvalStage, "approve");
  assert.equal(prepared.approvalAmountRaw, "1000000");
  approval = await service.executeApproval({ userId: USER_ID, quoteId, stage: "approve", confirmed: true });
  assert.equal(approval.status, "confirmed");
  assert.equal(calls.broadcasts, 2);

  const swap = await service.executeSwap({ userId: USER_ID, quoteId, confirmed: true });
  assert.equal(swap.status, "confirmed");
  assert.equal(calls.broadcasts, 3);
  assert.equal(calls.broadcastTransactions.length, 3);
  assert.notEqual(swap.transactionHash, undefined);
});

test("quote reads are scoped to the authenticated user", async () => {
  const { service } = makeService();
  const created = await service.requestQuote({ userId: USER_ID, tokenIn: "cNGN", tokenOut: "USDT", amountIn: "1" });
  await assert.rejects(
    service.getStatus({ userId: "507f1f77bcf86cd799439012", quoteId: created.quote.quoteId }),
    (error) => error.code === "TEXTILE_QUOTE_NOT_FOUND"
  );
});

test("Textile routes require authentication and reject client-selected user identity", async (t) => {
  const previousSecret = process.env.JWT_SECRET;
  const secret = "textile-route-test-secret-long-enough";
  process.env.JWT_SECRET = secret;
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });
  t.mock.method(User, "findById", async () => ({ id: USER_ID, status: "active" }));

  const app = require("../src/app");
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const endpoint = `http://127.0.0.1:${server.address().port}/api/textile-fx/preview`;

  const unauthenticated = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tokenIn: "cNGN", tokenOut: "USDT", amountIn: "1" })
  });
  assert.equal(unauthenticated.status, 401);

  const token = require("jsonwebtoken").sign({}, secret, {
    algorithm: "HS256",
    subject: USER_ID,
    issuer: "zeekpay-agent-api",
    expiresIn: "1h"
  });
  const identityInjection = await fetch(endpoint, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json"
    },
    body: JSON.stringify({ tokenIn: "cNGN", tokenOut: "USDT", amountIn: "1", userId: "507f1f77bcf86cd799439012" })
  });
  assert.equal(identityInjection.status, 400);
});