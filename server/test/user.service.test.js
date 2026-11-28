const test = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const User = require("../src/models/user.models");
const userService = require("../src/services/user.service");

test("registration remains username-free and login works for accounts without one", async (t) => {
  const previousSecret = process.env.JWT_SECRET;
  const previousExpiry = process.env.JWT_EXPIRES_IN;
  process.env.JWT_SECRET = "test-secret-that-is-long-enough-for-signing";
  process.env.JWT_EXPIRES_IN = "1h";
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
    if (previousExpiry === undefined) delete process.env.JWT_EXPIRES_IN;
    else process.env.JWT_EXPIRES_IN = previousExpiry;
  });

  const password = "secure test password";
  const storedUser = {
    id: "user-without-username",
    fullName: "Example User",
    email: "example@example.com",
    passwordHash: await bcrypt.hash(password, 4),
    accountType: "individual",
    role: "user",
    isEmailVerified: false,
    status: "active"
  };
  let registrationDocument;
  t.mock.method(User, "create", async (document) => {
    registrationDocument = document;
    return { ...storedUser, ...document };
  });

  const registered = await userService.register({
    fullName: "Example User",
    email: "example@example.com",
    password,
    accountType: "individual"
  });

  assert.equal(Object.hasOwn(registrationDocument, "username"), false);
  assert.equal(registered.user.username, null);
  assert.equal(typeof registered.token, "string");

  t.mock.method(User, "findOne", () => ({
    select: async () => storedUser
  }));
  const loggedIn = await userService.login({
    email: "example@example.com",
    password
  });

  assert.equal(loggedIn.user.id, storedUser.id);
  assert.equal(loggedIn.user.username, null);
});

test("availability excludes the authenticated user's own username", async (t) => {
  let filter;
  let collation;
  let existingUser = null;
  const query = {
    collation(value) {
      collation = value;
      return this;
    },
    select() {
      return this;
    },
    lean: async () => existingUser
  };
  t.mock.method(User, "findOne", (queryFilter) => {
    filter = queryFilter;
    return query;
  });

  const result = await userService.checkUsernameAvailability("current-user", "user_name");

  assert.deepEqual(filter, {
    username: "user_name",
    _id: { $ne: "current-user" }
  });
  assert.deepEqual(collation, { locale: "en", strength: 2 });
  assert.equal(result.available, true);

  existingUser = { _id: "other-user" };
  const unavailable = await userService.checkUsernameAvailability(
    "current-user",
    "user_name"
  );
  assert.equal(unavailable.available, false);
});

test("users can set or update usernames and duplicate-key races return a conflict", async (t) => {
  const user = {
    id: "current-user",
    fullName: "Example User",
    username: "new_name",
    email: "example@example.com",
    accountType: "individual",
    role: "user",
    isEmailVerified: false,
    status: "active"
  };
  let update;
  let options;
  let duplicateUsername = false;
  t.mock.method(User, "findByIdAndUpdate", async (id, value, settings) => {
    if (duplicateUsername) {
      const error = new Error("duplicate username");
      error.code = 11000;
      error.keyPattern = { username: 1 };
      throw error;
    }
    assert.equal(id, "current-user");
    update = value;
    options = settings;
    return user;
  });

  const result = await userService.updateUsername("current-user", "new_name");
  assert.equal(result.user.username, "new_name");
  assert.deepEqual(update, { $set: { username: "new_name" } });
  assert.equal(options.runValidators, true);

  user.username = "renamed_name";
  const updated = await userService.updateUsername("current-user", "renamed_name");
  assert.equal(updated.user.username, "renamed_name");
  duplicateUsername = true;

  await assert.rejects(
    userService.updateUsername("current-user", "taken_name"),
    (error) => error.statusCode === 409 && error.code === "USERNAME_TAKEN"
  );
});
