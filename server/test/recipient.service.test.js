const test = require("node:test");
const assert = require("node:assert/strict");
const User = require("../src/models/user.models");
const Wallet = require("../src/models/wallet.models");
const { searchRecipients } = require("../src/services/recipient.service");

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

test("recipient search finds usernames, excludes self, and handles users without usernames", async (t) => {
  const recipientWithoutUsername = {
    _id: "email-only-user",
    email: "contact@example.com"
  };
  let userQuery;
  t.mock.method(User, "find", (query) => {
    userQuery = query;
    return queryResult([recipientWithoutUsername]);
  });
  t.mock.method(Wallet, "find", () => queryResult([
    {
      user: "email-only-user",
      address: "0x633ad9469645eebbb3d0b4be26c46b980fdbb9c4"
    }
  ]));

  const results = await searchRecipients("current-user", "contact");

  assert.equal(userQuery._id.$ne, "current-user");
  assert.equal(userQuery.$or[0].username.$regex, "contact");
  assert.equal(results.length, 1);
  assert.equal(results[0].username, null);
  assert.equal(results[0].email, "contact@example.com");
});

test("recipient search treats user input as a literal search term", async (t) => {
  let userQuery;
  t.mock.method(User, "find", (query) => {
    userQuery = query;
    return queryResult([]);
  });

  await searchRecipients("current-user", "ab.*");

  assert.equal(userQuery.$or[0].username.$regex, "ab\\.\\*");
});

test("recipient search can find a registered username", async (t) => {
  let userQuery;
  t.mock.method(User, "find", (query) => {
    userQuery = query;
    return queryResult([{
      _id: "username-user",
      username: "alice_22",
      email: "alice@example.com"
    }]);
  });
  t.mock.method(Wallet, "find", () => queryResult([{
    user: "username-user",
    address: "0x633ad9469645eebbb3d0b4be26c46b980fdbb9c4"
  }]));

  const results = await searchRecipients("current-user", "alice_22");

  assert.equal(userQuery.$or[0].username.$regex, "alice_22");
  assert.equal(results[0].username, "alice_22");
});
