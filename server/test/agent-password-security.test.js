const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const User = require("../src/models/user.models");
const {
  createAgentPasswordService
} = require("../src/services/agent-password.service");

const USER_ID = "507f1f77bcf86cd799439011";
const OTHER_USER_ID = "507f1f77bcf86cd799439012";
const TRANSFER_ID = "607f1f77bcf86cd799439011";
const HASH = "0x" + "a".repeat(64);
const PASSWORD = "CorrectHorseBattery!42";

function createHarness() {
  let currentTime = new Date();
  const users = new Map([
    [USER_ID, {
      _id: USER_ID,
      id: USER_ID,
      status: "active",
      agentPasswordHash: null,
      agentPasswordFailedAttempts: 0,
      agentPasswordLockedUntil: null,
      agentPasswordVersion: 0
    }],
    [OTHER_USER_ID, {
      _id: OTHER_USER_ID,
      id: OTHER_USER_ID,
      status: "active",
      agentPasswordHash: "hash:other-password!42",
      agentPasswordFailedAttempts: 0,
      agentPasswordLockedUntil: null,
      agentPasswordVersion: 1
    }]
  ]);
  const draft = {
    _id: TRANSFER_ID,
    user: USER_ID,
    wallet: "707f1f77bcf86cd799439011",
    recipientType: "external",
    recipientUser: null,
    recipientAddress: "0x0000000000000000000000000000000000000003",
    asset: "USDT",
    tokenAddress: "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e",
    decimals: 6,
    amount: "10",
    rawAmount: "10000000",
    network: "celo",
    chainId: 42220,
    gasLimit: "65000",
    gasPriceWei: "1000000000",
    estimatedFeeWei: "65000000000000",
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    status: "prepared"
  };
  const authorizations = [];

  function query(value) {
    return {
      select() { return this; },
      lean() { return Promise.resolve(value ? { ...value } : null); },
      then(resolve, reject) { return Promise.resolve(value ? { ...value } : null).then(resolve, reject); }
    };
  }

  const UserModel = {
    findById(id) { return query(users.get(String(id))); },
    async findOneAndUpdate(filter, update) {
      const user = users.get(String(filter._id));
      if (!user || user.agentPasswordHash) return null;
      Object.assign(user, update.$set || {});
      for (const [key, increment] of Object.entries(update.$inc || {})) user[key] = (user[key] || 0) + increment;
      return { ...user };
    },
    async updateOne(filter, update) {
      const user = users.get(String(filter._id));
      if (!user) return { matchedCount: 0, modifiedCount: 0 };
      if (filter.agentPasswordHash !== undefined && user.agentPasswordHash !== filter.agentPasswordHash) {
        return { matchedCount: 0, modifiedCount: 0 };
      }
      if (filter.agentPasswordVersion !== undefined && user.agentPasswordVersion !== filter.agentPasswordVersion) {
        return { matchedCount: 0, modifiedCount: 0 };
      }
      Object.assign(user, update.$set || {});
      for (const [key, increment] of Object.entries(update.$inc || {})) user[key] = (user[key] || 0) + increment;
      return { matchedCount: 1, modifiedCount: 1 };
    }
  };

  function matches(record, filter) {
    return Object.entries(filter).every(([key, condition]) => {
      const value = record[key];
      if (condition && typeof condition === "object" && !Array.isArray(condition) &&
          Object.keys(condition).some((entry) => entry.startsWith("$"))) {
        if (condition.$gt !== undefined && !(new Date(value).getTime() > new Date(condition.$gt).getTime())) return false;
        if (condition.$in && !condition.$in.includes(value)) return false;
        if (condition.$ne !== undefined && value === condition.$ne) return false;
        return true;
      }
      return String(value) === String(condition);
    });
  }

  const AuthorizationModel = {
    async create(record) {
      const stored = { ...record, _id: String(authorizations.length + 1) };
      authorizations.push(stored);
      return stored;
    },
    async findOneAndUpdate(filter, update) {
      const record = authorizations.find((item) => matches(item, filter));
      if (!record) return null;
      Object.assign(record, update.$set || {});
      return record;
    }
  };
  const TransferModel = {
    findOne(filter) {
      const record = matches(draft, filter) ? draft : null;
      return { lean: () => Promise.resolve(record ? { ...record } : null) };
    }
  };
  const EmptyModel = { findOne: () => ({ select() { return this; }, lean: async () => null }) };

  const service = createAgentPasswordService({
    UserModel,
    AuthorizationModel,
    TransferModel,
    SwapModel: EmptyModel,
    TextileSwapModel: EmptyModel,
    now: () => new Date(currentTime),
    hashPassword: async (password) => `hash:${password}`,
    comparePassword: async (password, hash) => hash === `hash:${password}`
  });

  return {
    service,
    users,
    draft,
    authorizations,
    advanceTime(milliseconds) { currentTime = new Date(currentTime.getTime() + milliseconds); },
    setTime(date) { currentTime = new Date(date); }
  };
}

test("Agent Password creation requires confirmation and stores only a hash", async () => {
  const { service, users } = createHarness();
  await assert.rejects(
    service.createPassword(USER_ID, { password: PASSWORD, confirmPassword: "different" }),
    (error) => error.code === "AGENT_PASSWORD_MISMATCH"
  );
  await assert.rejects(
    service.createPassword(USER_ID, { password: "weak", confirmPassword: "weak" }),
    (error) => error.code === "WEAK_AGENT_PASSWORD"
  );
  const result = await service.createPassword(USER_ID, { password: PASSWORD, confirmPassword: PASSWORD });
  assert.deepEqual(result, { hasAgentPassword: true });
  assert.equal(users.get(USER_ID).agentPasswordHash, `hash:${PASSWORD}`);
  assert.equal(JSON.stringify(result).includes(PASSWORD), false);
  assert.deepEqual(await service.getPasswordStatus(USER_ID), { hasAgentPassword: true });
});

test("incorrect passwords are rejected and repeated failures lock verification", async () => {
  const { service, users } = createHarness();
  await service.createPassword(USER_ID, { password: PASSWORD, confirmPassword: PASSWORD });
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await assert.rejects(service.verifyPassword(USER_ID, "IncorrectPassword!"), (error) => error.code === "INCORRECT_AGENT_PASSWORD");
  }
  await assert.rejects(service.verifyPassword(USER_ID, "IncorrectPassword!"), (error) => error.code === "AGENT_PASSWORD_LOCKED");
  assert.ok(users.get(USER_ID).agentPasswordLockedUntil instanceof Date);
  await assert.rejects(service.verifyPassword(USER_ID, PASSWORD), (error) => error.code === "AGENT_PASSWORD_LOCKED");
});

test("changing the Agent Password verifies the current one and revokes older sessions", async () => {
  const { service, users } = createHarness();
  await service.createPassword(USER_ID, { password: PASSWORD, confirmPassword: PASSWORD });
  const session = await service.unlockChat(USER_ID, PASSWORD);
  await assert.rejects(
    service.changePassword(USER_ID, { currentPassword: "wrong", newPassword: "NewSecureHorse!53", confirmPassword: "NewSecureHorse!53" }),
    (error) => error.code === "INCORRECT_AGENT_PASSWORD"
  );
  const newPassword = "NewSecureHorse!53";
  await service.changePassword(USER_ID, { currentPassword: PASSWORD, newPassword, confirmPassword: newPassword });
  assert.equal(users.get(USER_ID).agentPasswordHash, `hash:${newPassword}`);
  await assert.rejects(service.refreshChatSession(USER_ID, session.chatSessionToken), (error) => error.code === "AGENT_CHAT_LOCKED");
});

test("chat unlock token is user-scoped, renews while active, and expires after ten minutes", async () => {
  const { service, advanceTime } = createHarness();
  await service.createPassword(USER_ID, { password: PASSWORD, confirmPassword: PASSWORD });
  const session = await service.unlockChat(USER_ID, PASSWORD);
  const payload = jwt.decode(session.chatSessionToken);
  assert.equal(payload.sub, USER_ID);
  assert.equal(payload.scope, "agent-chat");
  assert.equal(payload.exp - payload.iat, 600);
  const refreshed = await service.refreshChatSession(USER_ID, session.chatSessionToken);
  assert.equal(jwt.decode(refreshed.chatSessionToken).sub, USER_ID);
  await assert.rejects(service.refreshChatSession(OTHER_USER_ID, session.chatSessionToken), (error) => error.code === "AGENT_CHAT_LOCKED");
  advanceTime(10 * 60 * 1000 + 1000);
  await assert.rejects(service.refreshChatSession(USER_ID, session.chatSessionToken), (error) => error.code === "AGENT_CHAT_LOCKED");
});

test("approval authorization is short-lived, detail-bound, and single-use", async () => {
  const { service, draft, authorizations, advanceTime } = createHarness();
  await service.createPassword(USER_ID, { password: PASSWORD, confirmPassword: PASSWORD });
  const issued = await service.authorizeApproval({
    userId: USER_ID,
    password: PASSWORD,
    kind: "transfer",
    resourceId: TRANSFER_ID
  });
  assert.equal(issued.expiresAt.getTime() - Date.now() <= 2 * 60 * 1000, true);
  assert.notEqual(authorizations[0].tokenHash, issued.authorizationToken);
  assert.equal(JSON.stringify(issued).includes(PASSWORD), false);

  await service.consumeApprovalAuthorization({
    userId: USER_ID,
    kind: "transfer",
    resourceId: TRANSFER_ID,
    token: issued.authorizationToken
  });
  await assert.rejects(
    service.consumeApprovalAuthorization({ userId: USER_ID, kind: "transfer", resourceId: TRANSFER_ID, token: issued.authorizationToken }),
    (error) => error.code === "APPROVAL_AUTHORIZATION_INVALID"
  );

  const second = await service.authorizeApproval({ userId: USER_ID, password: PASSWORD, kind: "transfer", resourceId: TRANSFER_ID });
  draft.rawAmount = "20000000";
  await assert.rejects(
    service.consumeApprovalAuthorization({ userId: USER_ID, kind: "transfer", resourceId: TRANSFER_ID, token: second.authorizationToken }),
    (error) => error.code === "APPROVAL_AUTHORIZATION_INVALID"
  );

  draft.rawAmount = "10000000";
  const third = await service.authorizeApproval({ userId: USER_ID, password: PASSWORD, kind: "transfer", resourceId: TRANSFER_ID });
  advanceTime(2 * 60 * 1000 + 1000);
  await assert.rejects(
    service.consumeApprovalAuthorization({ userId: USER_ID, kind: "transfer", resourceId: TRANSFER_ID, token: third.authorizationToken }),
    (error) => error.code === "APPROVAL_AUTHORIZATION_INVALID"
  );
});

test("another user's transaction cannot consume a password authorization", async () => {
  const { service } = createHarness();
  await service.createPassword(USER_ID, { password: PASSWORD, confirmPassword: PASSWORD });
  const issued = await service.authorizeApproval({ userId: USER_ID, password: PASSWORD, kind: "transfer", resourceId: TRANSFER_ID });
  await assert.rejects(
    service.consumeApprovalAuthorization({ userId: OTHER_USER_ID, kind: "transfer", resourceId: TRANSFER_ID, token: issued.authorizationToken }),
    (error) => error.code === "APPROVAL_DRAFT_UNAVAILABLE"
  );
});

test("locked chat and direct financial approval requests fail at the HTTP boundary", async (t) => {
  const previousSecret = process.env.JWT_SECRET;
  const previousEncryptionKey = process.env.WALLET_ENCRYPTION_KEY;
  const secret = "agent-password-route-test-secret-long";
  process.env.JWT_SECRET = secret;
  process.env.WALLET_ENCRYPTION_KEY = "00".repeat(32);
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
    if (previousEncryptionKey === undefined) delete process.env.WALLET_ENCRYPTION_KEY;
    else process.env.WALLET_ENCRYPTION_KEY = previousEncryptionKey;
  });
  t.mock.method(User, "findById", async () => ({ id: USER_ID, status: "active" }));

  const app = require("../src/app");
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;
  const token = jwt.sign({}, secret, {
    algorithm: "HS256",
    subject: USER_ID,
    issuer: "zeekpay-agent-api",
    expiresIn: "1h"
  });
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };

  const lockedChat = await fetch(`${baseUrl}/agent/chat`, {
    method: "POST",
    headers,
    body: JSON.stringify({ message: "hello" })
  });
  assert.equal(lockedChat.status, 423);
  assert.equal((await lockedChat.json()).error.code, "AGENT_CHAT_LOCKED");

  const approvals = [
    [`${baseUrl}/transfers/${TRANSFER_ID}/approve`, {}],
    [`${baseUrl}/swaps/${TRANSFER_ID}/approval/execute`, { stage: "approve", confirmed: true }],
    [`${baseUrl}/swaps/${TRANSFER_ID}/execute`, { confirmed: true }],
    [`${baseUrl}/textile-fx/quotes/${TRANSFER_ID}/approval/execute`, { stage: "approve", confirmed: true }],
    [`${baseUrl}/textile-fx/quotes/${TRANSFER_ID}/execute`, { confirmed: true }]
  ];
  for (const [url, body] of approvals) {
    const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error.code, "APPROVAL_AUTHORIZATION_INVALID");
  }
});