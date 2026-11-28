const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const User = require("../src/models/user.models");

test("authenticated username routes validate availability and update the current user", async (t) => {
  const previousSecret = process.env.JWT_SECRET;
  const previousEncryptionKey = process.env.WALLET_ENCRYPTION_KEY;
  const secret = "username-route-test-secret-long-enough";
  process.env.JWT_SECRET = secret;
  process.env.WALLET_ENCRYPTION_KEY = "00".repeat(32);
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
    if (previousEncryptionKey === undefined) delete process.env.WALLET_ENCRYPTION_KEY;
    else process.env.WALLET_ENCRYPTION_KEY = previousEncryptionKey;
  });

  const userId = "64a1f0a1f0a1f0a1f0a1f0a1";
  const currentUser = {
    id: userId,
    _id: userId,
    fullName: "Example User",
    email: "example@example.com",
    accountType: "individual",
    role: "user",
    isEmailVerified: false,
    status: "active"
  };
  let availabilityFilter;
  let savedUpdate;
  const availabilityQuery = {
    collation() {
      return this;
    },
    select() {
      return this;
    },
    lean: async () => null
  };

  t.mock.method(User, "findById", async () => currentUser);
  t.mock.method(User, "findOne", (query) => {
    availabilityFilter = query;
    return availabilityQuery;
  });
  t.mock.method(User, "findByIdAndUpdate", async (id, update) => {
    assert.equal(id, userId);
    savedUpdate = update;
    return { ...currentUser, username: update.$set.username };
  });

  const app = require("../src/app");
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const baseUrl = `http://127.0.0.1:${server.address().port}/api/users`;
  const token = jwt.sign({}, secret, {
    algorithm: "HS256",
    subject: userId,
    issuer: "zeekpay-agent-api",
    expiresIn: "1h"
  });

  const unauthenticated = await fetch(
    `${baseUrl}/username/availability?username=alice`
  );
  assert.equal(unauthenticated.status, 401);

  const availabilityResponse = await fetch(
    `${baseUrl}/username/availability?username=Alice_22`,
    { headers: { authorization: `Bearer ${token}` } }
  );
  const availabilityBody = await availabilityResponse.json();
  assert.equal(availabilityResponse.status, 200);
  assert.equal(availabilityBody.data.available, true);
  assert.equal(availabilityBody.data.username, "alice_22");
  assert.deepEqual(availabilityFilter._id, { $ne: userId });

  const updateResponse = await fetch(`${baseUrl}/me/username`, {
    method: "PATCH",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json"
    },
    body: JSON.stringify({ username: "New_Name" })
  });
  const updateBody = await updateResponse.json();
  assert.equal(updateResponse.status, 200);
  assert.equal(savedUpdate.$set.username, "new_name");
  assert.equal(updateBody.data.user.username, "new_name");
});
