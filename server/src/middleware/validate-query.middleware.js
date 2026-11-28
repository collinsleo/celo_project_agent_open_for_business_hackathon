const ApiError = require("../utils/api-error");

function validateQuery(schema) {
  return (req, res, next) => {
    const { error, value } = schema.validate(req.query, {
      abortEarly: false,
      convert: true,
      stripUnknown: { objects: true }
    });

    if (error) {
      const details = error.details.map((detail) => ({
        field: detail.path.join("."),
        message: detail.message
      }));
      return next(
        new ApiError(400, "VALIDATION_ERROR", "Request validation failed", details)
      );
    }

    req.validatedQuery = value;
    return next();
  };
}

module.exports = validateQuery;
