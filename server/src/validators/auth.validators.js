const Joi = require("joi");

const passwordSchema = Joi.string()
  .min(8)
  .max(72)
  .custom((value, helpers) => {
    if (Buffer.byteLength(value, "utf8") > 72) {
      return helpers.error("string.max");
    }
    return value;
  })
  .messages({
    "string.max": "Password must be 72 UTF-8 bytes or fewer"
  });

const registerSchema = Joi.object({
  fullName: Joi.string().trim().min(2).max(120).required(),
  email: Joi.string().trim().email().lowercase().max(254).required(),
  password: passwordSchema.required(),
  accountType: Joi.string().valid("individual", "business").default("individual"),
  businessName: Joi.when("accountType", {
    is: "business",
    then: Joi.string().trim().min(2).max(160).required(),
    otherwise: Joi.forbidden()
  })
});

const loginPasswordSchema = Joi.string()
  .min(1)
  .max(72)
  .custom((value, helpers) => {
    if (Buffer.byteLength(value, "utf8") > 72) {
      return helpers.error("string.max");
    }
    return value;
  })
  .messages({
    "string.max": "Password must be 72 UTF-8 bytes or fewer"
  });

const loginSchema = Joi.object({
  email: Joi.string().trim().email().lowercase().max(254).required(),
  password: loginPasswordSchema.required()
});

module.exports = { registerSchema, loginSchema };
