const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const User = require("../models/user.models");
const ApiError = require("../utils/api-error");

const JWT_ISSUER = "zeekpay-agent-api";

async function authenticate(req, res, next) {
  const authorization = req.get("authorization");
  const match = authorization && authorization.match(/^Bearer\s+(\S+)$/i);

  if (!match) {
    return next(new ApiError(401, "AUTHENTICATION_REQUIRED", "Authentication required"));
  }

  let payload;
  try {
    payload = jwt.verify(match[1], process.env.JWT_SECRET, {
      algorithms: ["HS256"],
      issuer: JWT_ISSUER
    });
    

  } catch (error) {
    const expired = error.name === "TokenExpiredError";
    return next(
      new ApiError(
        401,
        expired ? "TOKEN_EXPIRED" : "INVALID_TOKEN",
        expired ? "Authentication token has expired" : "Invalid authentication token"
      )
    );
  }

  if (
    typeof payload === "string" ||
    typeof payload.sub !== "string" ||
    !mongoose.isValidObjectId(payload.sub)
  ) {
    return next(new ApiError(401, "INVALID_TOKEN", "Invalid authentication token"));
  }

  const user = await User.findById(payload.sub);
  if (!user || user.status !== "active") {
    return next(new ApiError(401, "INVALID_TOKEN", "Invalid authentication token"));
  }

  req.user = user;
  return next();
}

module.exports = authenticate;
