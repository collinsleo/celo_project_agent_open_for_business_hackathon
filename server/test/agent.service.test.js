const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const User = require("../src/models/user.models");
const AgentConversation = require("../src/models/agent-conversation.models");
const {
  createAgentService,
  createToolExecutor,
  runAssistantTurn
} = require("../src/services/agent.service");

const userId = "64a1f0a1f0a1f0a1f0a1f0a1";
const otherUserId = "64a1f0a1f0a1f0a1f0a2";
const transactionHash = `0x${"a".repeat(64)}`;

test("account tools return only the authenticated user's read-only data", async () => {
  const requestedUserIds = [];
  const executeTool = createToolExecutor({
    findActiveWallet: async (id) => {
      requestedUserIds.push(id);
      return { address: "0x1234", network: "celo", privateKey: "never-return-this" };
    },
    getWalletBalances: async () => ({
      network: "celo",
      assets: {
        celo: { symbol: "CELO", balance: "12.5", rawBalance: "12500000000000000000" },
        usdt: { symbol: "USDT", balance: "4.25", rawBalance: "4250000" }
      },
      privateKey: "never-return-this"
    }),
    getUserTransactions: async (id, query) => {
      requestedUserIds.push(id);
      assert.deepEqual(query, { page: 1, limit: 3 });
      return {
        transactions: [{
          transactionHash,
          asset: "CELO",
          amount: "1",
          direction: "outgoing",
          status: "confirmed",
          createdAt: "2026-01-01T00:00:00.000Z",
          privateKey: "never-return-this"
        }]
      };
    },
    getUserTransactionStatus: async (id, hash) => {
      requestedUserIds.push(id);
      assert.equal(hash, transactionHash);
      return { transactionHash: hash, status: "confirmed", privateKey: "never-return-this" };
    },
    getAccountProfile: (user) => ({
      fullName: user.fullName,
      username: user.username,
      accountType: user.accountType,
      businessName: user.businessName,
      email: user.email,
      privateKey: "never-return-this"
    })
  });
  const user = {
    id: userId,
    fullName: "Alex Example",
    username: "alex",
    accountType: "personal",
    email: "private@example.test"
  };

  const balances = await executeTool("get_balances", {}, user);
  const address = await executeTool("get_wallet_address", {}, user);
  const recent = await executeTool("get_recent_transactions", { limit: 3 }, user);
  const status = await executeTool("get_transaction_status", { transactionHash }, user);
  const profile = await executeTool("get_account_profile", {}, user);

  assert.equal(balances.assets.celo.balance, "12.5");
  assert.equal(balances.assets.usdt.balance, "4.25");
  assert.deepEqual(address, { address: "0x1234", network: "celo" });
  assert.equal(recent.transactions.length, 1);
  assert.equal(recent.transactions[0].transactionHash, transactionHash);
  assert.equal(status.status, "confirmed");
  assert.deepEqual(profile, {
    fullName: "Alex Example",
    username: "alex",
    accountType: "personal",
    businessName: null
  });
  assert.equal(JSON.stringify({ balances, address, recent, status, profile }).includes("privateKey"), false);
  assert.equal(JSON.stringify(profile).includes("private@example.test"), false);
  assert.deepEqual(requestedUserIds, [userId, userId, userId, userId]);
});

test("Gemini function calls receive results and produce a natural response", async () => {
  const requests = [];
  const client = {
    interactions: {
      create: async (request) => {
        requests.push(request);
        if (requests.length === 1) {
          return {
            steps: [{
              type: "function_call",
              name: "get_balances",
              arguments: {},
              id: "call-balance"
            }]
          };
        }
        return {
          steps: [{
            type: "model_output",
            content: [{ type: "text", text: "You have 12.5 CELO and 4.25 USDT." }]
          }]
        };
      }
    }
  };
  const reply = await runAssistantTurn({
    user: { id: userId },
    history: [],
    message: "What are my balances?",
    client,
    executeTool: async () => ({ assets: { celo: { balance: "12.5" }, usdt: { balance: "4.25" } } })
  });

  assert.equal(reply, "You have 12.5 CELO and 4.25 USDT.");
  assert.deepEqual(requests[0].tools.map((tool) => tool.name), [
    "get_balances",
    "get_wallet_address",
    "get_recent_transactions",
    "get_transaction_status",
    "get_account_profile"
  ]);
  assert.equal(requests[1].input[1].type, "function_call");
  assert.equal(requests[1].input[2].type, "function_result");
  assert.equal(requests[1].input[2].call_id, "call-balance");
  assert.deepEqual(requests[1].input[2].result, [{
    type: "text",
    text: JSON.stringify({ assets: { celo: { balance: "12.5" }, usdt: { balance: "4.25" } } })
  }]);
  assert.equal(requests[0].tools.some((tool) => /transfer|approve|swap|execute/i.test(tool.name)), false);
});

test("follow-up turns include bounded conversation history", async () => {
  let request;
  const reply = await runAssistantTurn({
    user: { id: userId },
    history: [
      { role: "user", text: "What is my wallet address?" },
      { role: "assistant", text: "Your wallet address is 0x1234." }
    ],
    message: "Can you repeat it?",
    client: {
      interactions: {
        create: async (value) => {
          request = value;
          return {
            steps: [{ type: "model_output", content: [{ type: "text", text: "Your address is 0x1234." }] }]
          };
        }
      }
    },
    executeTool: async () => ({})
  });

  assert.equal(reply, "Your address is 0x1234.");
  assert.deepEqual(request.input.map((step) => step.type), ["user_input", "model_output", "user_input"]);
  assert.match(request.input[0].content[0].text, /wallet address/);
  assert.match(request.input[1].content[0].text, /0x1234/);
  assert.equal(request.input[2].content[0].text, "Can you repeat it?");
});

test("oversized tool results are not forwarded to Gemini", async () => {
  let finalRequest;
  let requestCount = 0;
  await runAssistantTurn({
    user: { id: userId },
    history: [],
    message: "Check my account",
    client: {
      interactions: {
        create: async (request) => {
          requestCount += 1;
          if (requestCount === 1) {
            return {
              steps: [{ type: "function_call", name: "get_balances", arguments: {}, id: "call-large" }]
            };
          }
          finalRequest = request;
          return { steps: [{ type: "model_output", content: [{ type: "text", text: "Unavailable." }] }] };
        }
      }
    },
    executeTool: async () => ({ largeField: "x".repeat(9000) })
  });

  assert.equal(finalRequest.input[2].result[0].text.includes("TOOL_RESULT_UNAVAILABLE"), true);
  assert.equal(finalRequest.input[2].result[0].text.includes("largeField"), false);
});

test("invalid and unknown tool arguments are rejected without account lookups", async () => {
  let lookupCount = 0;
  const executeTool = createToolExecutor({
    findActiveWallet: async () => {
      lookupCount += 1;
      return { address: "0x1234", network: "celo" };
    }
  });

  const excessiveLimit = await executeTool("get_recent_transactions", { limit: 6 }, { id: userId });
  const injectedUser = await executeTool("get_wallet_address", { userId: otherUserId }, { id: userId });
  const invalidHash = await executeTool("get_transaction_status", { transactionHash: "not-a-hash" }, { id: userId });
  const unknownTool = await executeTool("run_code", {}, { id: userId });

  assert.equal(excessiveLimit.error.code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(injectedUser.error.code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(invalidHash.error.code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(unknownTool.error.code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(lookupCount, 0);
});

test("agent routes require authentication and scope conversation reads to req.user", async (t) => {
  const previousSecret = process.env.JWT_SECRET;
  const previousEncryptionKey = process.env.WALLET_ENCRYPTION_KEY;
  const secret = "agent-route-test-secret-long-enough";
  process.env.JWT_SECRET = secret;
  process.env.WALLET_ENCRYPTION_KEY = "00".repeat(32);
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
    if (previousEncryptionKey === undefined) delete process.env.WALLET_ENCRYPTION_KEY;
    else process.env.WALLET_ENCRYPTION_KEY = previousEncryptionKey;
  });

  let conversationFilter;
  t.mock.method(User, "findById", async () => ({ id: userId, status: "active" }));
  t.mock.method(AgentConversation, "findOne", (filter) => {
    conversationFilter = filter;
    return { sort() { return this; }, lean: async () => null };
  });

  const app = require("../src/app");
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const baseUrl = `http://127.0.0.1:${server.address().port}/api/agent`;
  const conversationId = "64a1f0a1f0a1f0a1f0a1f0a3";
  const unauthorized = await fetch(`${baseUrl}/conversations/${conversationId}`);
  assert.equal(unauthorized.status, 401);

  const token = jwt.sign({}, secret, {
    algorithm: "HS256",
    subject: userId,
    issuer: "zeekpay-agent-api",
    expiresIn: "1h"
  });
  const response = await fetch(`${baseUrl}/conversations/${conversationId}`, {
    headers: { authorization: `Bearer ${token}` }
  });
  const body = await response.json();

  assert.equal(response.status, 404);
  assert.equal(body.error.code, "CONVERSATION_NOT_FOUND");
  assert.equal(conversationFilter._id, conversationId);
  assert.equal(conversationFilter.user, userId);

  const identityInjection = await fetch(`${baseUrl}/chat`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json"
    },
    body: JSON.stringify({ message: "Show balances", userId: otherUserId })
  });
  assert.equal(identityInjection.status, 400);
});

test("saved conversations provide follow-up context and remain user-owned", async () => {
  class MemoryConversation {
    static records = [];

    constructor({ user, messages }) {
      this._id = "64a1f0a1f0a1f0a1f0a1f0a4";
      this.user = user;
      this.messages = messages;
      this.updatedAt = new Date();
    }

    async save() {
      this.updatedAt = new Date();
      if (!MemoryConversation.records.includes(this)) MemoryConversation.records.push(this);
    }

    static findOne(filter) {
      const conversation = MemoryConversation.records.find((item) =>
        item._id === filter._id && item.user === filter.user
      ) || null;
      return {
        sort() { return this; },
        lean: async () => conversation,
        then(resolve, reject) { return Promise.resolve(conversation).then(resolve, reject); }
      };
    }
  }

  const prompts = [];
  const agentService = createAgentService({
    Conversation: MemoryConversation,
    createClient: () => ({
      interactions: {
        create: async ({ input }) => {
          prompts.push(input);
          return {
            steps: [{
              type: "model_output",
              content: [{ type: "text", text: prompts.length === 1 ? "Your address is 0x1234." : "It is 0x1234." }]
            }]
          };
        }
      }
    }),
    executeTool: async () => ({})
  });

  const first = await agentService.sendMessage({ id: userId }, { message: "What is my wallet address?" });
  const second = await agentService.sendMessage(
    { id: userId },
    { message: "Can you repeat it?", conversationId: first.conversationId }
  );

  assert.equal(second.messages.length, 4);
  assert.equal(prompts[1][0].content[0].text, "What is my wallet address?");
  assert.equal(prompts[1][1].content[0].text, "Your address is 0x1234.");
  assert.equal(prompts[1][2].content[0].text, "Can you repeat it?");
  await assert.rejects(
    agentService.getById(otherUserId, first.conversationId),
    (error) => error.code === "CONVERSATION_NOT_FOUND"
  );
});

test("Gemini quota exhaustion returns an actionable error", async () => {
  class MemoryConversation {
    constructor({ user, messages }) {
      this._id = "64a1f0a1f0a1f0a1f0a1f0a5";
      this.user = user;
      this.messages = messages;
    }

    async save() {}
  }

  const agentService = createAgentService({
    Conversation: MemoryConversation,
    createClient: () => ({
      interactions: {
        create: async () => {
          const error = new Error("Free tier quota exhausted");
          error.status = 429;
          throw error;
        }
      }
    })
  });

  await assert.rejects(
    agentService.sendMessage({ id: userId }, { message: "Show my balance" }),
    (error) => error.statusCode === 429 &&
      error.code === "AGENT_QUOTA_EXCEEDED" &&
      /Enable billing/.test(error.message)
  );
});