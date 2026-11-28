const test = require("node:test");
const assert = require("node:assert/strict");
const User = require("../src/models/user.models");
const {
  updateUsernameSchema,
  usernameAvailabilityQuerySchema
} = require("../src/validators/username.validators");

test("username validation accepts and lowercases a valid username", () => {
  const { error, value } = updateUsernameSchema.validate({
    username: "  Zeek_Pay9  "
  });

  assert.equal(error, undefined);
  assert.equal(value.username, "zeek_pay9");
  assert.equal(
    usernameAvailabilityQuerySchema.validate({ username: "Zeek_Pay9" }).value.username,
    "zeek_pay9"
  );
});

test("username validation rejects invalid characters and lengths", () => {
  for (const username of ["ab", "username with spaces", "bad-name", "x".repeat(21)]) {
    assert.ok(updateUsernameSchema.validate({ username }).error, username);
  }
});

test("username has an optional, case-insensitive unique partial index", () => {
  const usernamePath = User.schema.path("username");
  const usernameIndex = User.schema.indexes().find(
    ([, options]) => options.name === "username_case_insensitive_unique"
  );

  assert.notEqual(usernamePath.isRequired, true);
  assert.ok(usernameIndex);
  assert.equal(usernameIndex[1].unique, true);
  assert.deepEqual(usernameIndex[1].partialFilterExpression, {
    username: { $type: "string" }
  });
  assert.deepEqual(usernameIndex[1].collation, { locale: "en", strength: 2 });
});
