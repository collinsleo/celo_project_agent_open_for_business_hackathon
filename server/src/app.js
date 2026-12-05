const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const ApiError = require("./utils/api-error");
const errorHandler = require("./middleware/error.middleware");
const sendSuccess = require("./utils/api-response");
const router = require("./routes/index")


const app = express();

// Security middleware
app.use(helmet());

// Allow frontend communication
app.use(cors({ exposedHeaders: ["X-Agent-Chat-Session"] }));

// Parse incoming JSON requests
app.use(express.json({ limit: "10kb" }));

// Log incoming HTTP requests
app.use(morgan("dev"));

// Health check route
app.get("/api/health", (req, res) => {
  sendSuccess(res, {
    message: "ZeekPay Agent API is running",
    data: { environment: process.env.NODE_ENV || "development" }
  });
});

app.use("/api", router);

app.use((req, res, next) => {
  next(new ApiError(404, "NOT_FOUND", "Route not found"));
});

app.use(errorHandler);

module.exports = app;
