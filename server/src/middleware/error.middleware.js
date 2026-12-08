function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  
  if (error.code === 11000) {
    const field = Object.keys(
      error.keyPattern || error.keyValue || {}
    )[0];

    const isUsernameDuplicate =
      field === "username" ||
      Boolean(error.keyValue?.username) ||
      error.message?.includes("username_case_insensitive_unique");

    console.error("[DUPLICATE_RESOURCE]", {
      field: field || "unknown",
      index: error.message?.match(/index: ([^\s]+)/)?.[1] || "unknown",
      keyPattern: error.keyPattern,
      keyValue: error.keyValue
    });

    if (isUsernameDuplicate) {
      return res.status(409).json({
        success: false,
        error: {
          code: "USERNAME_TAKEN",
          field: "username",
          message: "That username is already taken"
        }
      });
    }

    if (field === "email") {
      return res.status(409).json({
        success: false,
        error: {
          code: "EMAIL_ALREADY_EXISTS",
          field: "email",
          message: "An account with this email already exists"
        }
      });
    }

    if (field === "businessName") {
      return res.status(409).json({
        success: false,
        error: {
          code: "BUSINESS_NAME_TAKEN",
          field: "businessName",
          message: "This business name is already registered"
        }
      });
    }

    return res.status(409).json({
      success: false,
      error: {
        code: "DUPLICATE_RESOURCE",
        field: field || "unknown",
        message: "A resource with this value already exists"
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
