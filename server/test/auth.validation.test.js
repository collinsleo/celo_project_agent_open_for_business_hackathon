const test = require("node:test");
const assert = require("node:assert/strict");
const { registerSchema, loginSchema } = require("../src/validators/auth.validators");

test("registration defaults to an individual account and normalizes email", () => {
  const { error, value } = registerSchema.validate({
    fullName: "  Alex Merchant ",
    email: "  ALEX@example.com ",
    password: "A secure password 123"
  });

  assert.equal(error, undefined);
  assert.equal(value.fullName, "Alex Merchant");
  assert.equal(value.email, "alex@example.com");
  assert.equal(value.accountType, "individual");
});

test("business registration requires a business name", () => {
  const { error } = registerSchema.validate({
    fullName: "Alex Merchant",
    email: "alex@example.com",
    password: "A secure password 123",
    accountType: "business"
  });

  assert.ok(error);
  assert.ok(error.details.some((detail) => detail.path.includes("businessName")));
});

test("registration does not accept caller-controlled roles", () => {
  const { error, value } = registerSchema.validate(
    {
      fullName: "Alex Merchant",
      email: "alex@example.com",
      password: "A secure password 123",
      role: "admin"
    },
    { stripUnknown: { objects: true } }
  );

  assert.equal(error, undefined);
  assert.equal(Object.hasOwn(value, "role"), false);
});

test("registration rejects passwords longer than bcrypt's UTF-8 byte limit", () => {
  const { error } = registerSchema.validate({
    fullName: "Alex Merchant",
    email: "alex@example.com",
    password: "é".repeat(37)
  });

  assert.ok(error);
  assert.match(error.details[0].message, /72 UTF-8 bytes/);
});

test("login normalizes email and requires a password", () => {
  const { error, value } = loginSchema.validate({
    email: "ALEX@example.com",
    password: "A secure password 123"
  });

  assert.equal(error, undefined);
  assert.equal(value.email, "alex@example.com");
});
