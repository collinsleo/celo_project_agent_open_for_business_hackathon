const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const User = require("../src/models/user.models");
const Wallet = require("../src/models/wallet.models");

function queryResult(rows) {
  return {
    select() {
      return this;
    },
    limit() {
      return this;
    },
    lean: async () => rows
  };
}

test("authenticated recipients search returns active Celo wallet matches", async (t) => {
  const previousSecret = process.env.JWT_SECRET;
  const previousEncryptionKey = process.env.WALLET_ENCRYPTION_KEY;
  const secret = "recipient-route-test-secret-long-enough";
  process.env.JWT_SECRET = secret;
  process.env.WALLET_ENCRYPTION_KEY = "00".repeat(32);
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
    if (previousEncryptionKey === undefined) delete process.env.WALLET_ENCRYPTION_KEY;
    else process.env.WALLET_ENCRYPTION_KEY = previousEncryptionKey;
  });

  const currentUserId = "64a1f0a1f0a1f0a1f0a1f0a1";
  const recipientId = "64a1f0a1f0a1f0a1f0a1f0a2";
  const currentUser = { id: currentUserId, status: "active" };
  const recipient = {
    _id: recipientId,
    username: "alice_22",
    fullName: "Alice",
    status: "active"
  };
  let recipientFilter;
  let walletFilter;

  t.mock.method(User, "findById", async () => currentUser);
  t.mock.method(User, "find", (query) => {
    recipientFilter = query;
    return queryResult([recipient]);
  });
  t.mock.method(Wallet, "find", (query) => {
    walletFilter = query;
    return queryResult([{
      user: recipientId,
      address: "0x633ad9469645eebbb3d0b4be26c46b980fdbb9c4"
    }]);
  });

  const app = require("../src/app");
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const baseUrl = `http://127.0.0.1:${server.address().port}/api/recipients/search`;
  const token = jwt.sign({}, secret, {
    algorithm: "HS256",
    subject: currentUserId,
    issuer: "zeekpay-agent-api",
    expiresIn: "1h"
  });

  const unauthorizedResponse = await fetch(`${baseUrl}?search=alice`);
  assert.equal(unauthorizedResponse.status, 401);

  const response = await fetch(`${baseUrl}?search=alice_22`, {
    headers: { authorization: `Bearer ${token}` }
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.success, true);
  assert.equal(body.data.length, 1);
  assert.equal(body.data[0].userId, recipientId);
  assert.equal(body.data[0].username, "alice_22");
  assert.equal(body.data[0].walletAddress, "0x633ad9469645eebbb3d0b4be26c46b980fdbb9c4");
  assert.deepEqual(recipientFilter._id, { $ne: currentUserId });
  assert.equal(recipientFilter.username.$regex, "alice_22");
  assert.deepEqual(walletFilter.user.$in, [recipientId]);
  assert.equal(walletFilter.network, "celo");
  assert.equal(walletFilter.status, "active");

  const invalidSearchResponse = await fetch(`${baseUrl}?search=a`, {
    headers: { authorization: `Bearer ${token}` }
  });
  assert.equal(invalidSearchResponse.status, 400);
});
