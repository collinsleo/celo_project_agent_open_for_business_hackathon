const Joi = require("joi");

const usernameSchema = Joi.string()
  .trim()
  .lowercase()
  .pattern(/^[a-z0-9_]+$/)
  .min(3)
  .max(20)
  .required()
  .messages({
    "string.pattern.base": "Username can contain only letters, numbers, and underscores",
    "string.min": "Username must be at least 3 characters",
    "string.max": "Username must be 20 characters or fewer"
  });

const updateUsernameSchema = Joi.object({
  username: usernameSchema
});

const usernameAvailabilityQuerySchema = Joi.object({
  username: usernameSchema
});

module.exports = {
  updateUsernameSchema,
  usernameAvailabilityQuerySchema
};
