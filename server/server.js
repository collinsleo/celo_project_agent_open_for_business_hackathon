
const dotenv = require("dotenv");
const Joi = require("joi");

dotenv.config();

const envSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid("development", "test", "production")
    .default("development"),

  PORT: Joi.number()
    .integer()
    .min(1)
    .max(65535)
    .default(5000),

  MONGO_URI: Joi.string()
    .pattern(/^mongodb(\+srv)?:\/\/.+$/)
    .required(),

  JWT_SECRET: Joi.string()
    .min(32)
    .required(),

  JWT_EXPIRES_IN: Joi.string()
    .pattern(/^\d+[smhd]$/)
    .default("1h"),

  GEMINI_API_KEY: Joi.string()
    .trim()
    .allow("")
    .optional(),

  TEXTILE_API_KEY: Joi.string()
    .trim()
    .allow("")
    .optional(),

  CELO_MONITOR_BACKFILL_BLOCKS: Joi.number()
    .integer()
    .min(0)
    .max(100000)
    .default(5000),

  CELO_MONITOR_CONFIRMATIONS: Joi.number()
    .integer()
    .min(1)
    .max(100)
    .default(3),

  CELO_RPC_URL: Joi.string()
    .uri({ scheme: ["http", "https"] })
    .default("https://forno.celo.org"),

  WALLET_ENCRYPTION_KEY: Joi.string()
    .pattern(/^[0-9a-fA-F]{64}$/)
    .required()
}).unknown(true);

const { value: config, error } = envSchema.validate(process.env, {
  abortEarly: false,
  convert: true
});

if (error) {
  const invalidVariables = [
    ...new Set(error.details.map(detail => detail.path.join(".")))
  ];

  throw new Error(
    `Invalid environment configuration: ${invalidVariables.join(", ")}`
  );
}

// Set validated environment variables
process.env.NODE_ENV = config.NODE_ENV;
process.env.PORT = String(config.PORT);
process.env.MONGO_URI = config.MONGO_URI;
process.env.JWT_SECRET = config.JWT_SECRET;
process.env.JWT_EXPIRES_IN = config.JWT_EXPIRES_IN;
process.env.CELO_RPC_URL = config.CELO_RPC_URL;
process.env.WALLET_ENCRYPTION_KEY = config.WALLET_ENCRYPTION_KEY;
if (config.GEMINI_API_KEY) process.env.GEMINI_API_KEY = config.GEMINI_API_KEY;
if (config.TEXTILE_API_KEY) process.env.TEXTILE_API_KEY = config.TEXTILE_API_KEY;
process.env.CELO_MONITOR_BACKFILL_BLOCKS = String(config.CELO_MONITOR_BACKFILL_BLOCKS);
process.env.CELO_MONITOR_CONFIRMATIONS = String(config.CELO_MONITOR_CONFIRMATIONS);

const app = require("./src/app");
const connectDB = require("./src/config/database");

const {
  startTransactionMonitor,
  stopTransactionMonitor
} = require("./src/services/transaction-monitor.service");

const PORT = config.PORT;

let server;

async function startServer() {
  // 1. Connect to MongoDB
  await connectDB();

  console.log("MongoDB connected successfully");

  // 2. Start blockchain monitoring without blocking API availability.
  startTransactionMonitor().catch(error => {
    console.error("Unable to start transaction monitor:", error.message);
  });

  // 3. Start Express API
  server = app.listen(PORT, () => {
    console.log(`ZeekPay server running on http://localhost:${PORT}`);
  });
}


// Gracefully shut down the application
async function shutdown(signal) {
  console.log(`${signal} received. Shutting down ZeekPay...`);

  stopTransactionMonitor();

  if (server) {
    server.close(() => {
      console.log("HTTP server closed");
      process.exit(0);
    });

    return;
  }

  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

startServer().catch(error => {
  console.error("Unable to start ZeekPay:", error.message);
  stopTransactionMonitor();
  process.exit(1);
});
