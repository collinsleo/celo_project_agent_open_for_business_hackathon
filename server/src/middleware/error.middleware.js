function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  if (error.code === 11000) {
    const field = Object.keys(error.keyPattern || {})[0];
    if (
      field === "username" ||
      error.keyValue?.username ||
      error.message?.includes("username_case_insensitive_unique")
    ) {
      return res.status(409).json({
        success: false,
        error: {
          code: "USERNAME_TAKEN",
          message: "That username is already taken"
        }
      });
    }
    return res.status(409).json({
      success: false,
      error: {
        code: "DUPLICATE_RESOURCE",
        message: field === "email" ? "An account with this email already exists" : "Resource already exists"
      }
    });
  }

  if (error.name === "CastError") {
    return res.status(400).json({
      success: false,
      error: {
        code: "INVALID_IDENTIFIER",
        message: "Invalid resource identifier"
      }
    });
  }

  const statusCode = error.statusCode || 500;
  if (statusCode >= 500) {
    console.error(error);
  }

  const response = {
    success: false,
    error: {
      code: error.code || "INTERNAL_SERVER_ERROR",
      message: statusCode >= 500 ? "Internal server error" : error.message
    }
  };

  if (statusCode < 500 && error.details) {
    response.error.details = error.details;
  }

  return res.status(statusCode).json(response);
}

module.exports = errorHandler;
