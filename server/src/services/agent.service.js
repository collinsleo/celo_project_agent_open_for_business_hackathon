const mongoose = require("mongoose");
const { GoogleGenAI } = require("@google/genai");
const AgentConversation = require("../models/agent-conversation.models");
const Wallet = require("../models/wallet.models");
const ApiError = require("../utils/api-error");
const celoService = require("./celo.services");
const transactionService = require("./transaction.service");
const userService = require("./user.service");

const MODEL = "gemini-3.8-flash";
const MAX_MESSAGE_LENGTH = 2000;
const MAX_CONTEXT_MESSAGES = 12;
const MAX_STORED_MESSAGES = 40;
const MAX_TOOL_CALLS = 5;
const MAX_ASSISTANT_LENGTH = 4000;
const MAX_TOOL_RESULT_LENGTH = 8000;
const EMPTY_ARGUMENTS = {
  type: "object",
  properties: {},
  additionalProperties: false
};

const TOOL_DECLARATIONS = [
  {
    type: "function",
    name: "get_balances",
    description: "Get the authenticated user's current CELO, USDT, and cNGN wallet balances.",
    parameters: EMPTY_ARGUMENTS
  },
  {
    type: "function",
    name: "get_wallet_address",
    description: "Get the authenticated user's active public Celo wallet address.",
    parameters: EMPTY_ARGUMENTS
  },
  {
    type: "function",
    name: "get_recent_transactions",
    description: "Get recent wallet activity for the authenticated user.",
    parameters: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 5,
          description: "Number of recent records to return, from 1 to 5."
        }
      },
      additionalProperties: false
    }
  },
  {
    type: "function",
    name: "get_transaction_status",
    description: "Get status and any recorded failure reason for one of the authenticated user's transaction hashes.",
    parameters: {
      type: "object",
      properties: {
        transactionHash: {
          type: "string",
          pattern: "^0x[a-fA-F0-9]{64}$"
        }
      },
      required: ["transactionHash"],
      additionalProperties: false
    }
  },
  {
    type: "function",
    name: "get_account_profile",
    description: "Get a minimal public profile for the authenticated account.",
    parameters: EMPTY_ARGUMENTS
  }
];

const TOOL_NAMES = new Set(TOOL_DECLARATIONS.map((tool) => tool.name));

function safeUserId(user) {
  const userId = user?._id || user?.id;
  if (!userId) throw new ApiError(401, "AUTHENTICATION_REQUIRED", "Authentication required");
  return userId;
}

function validateToolArguments(name, args) {
  if (!TOOL_NAMES.has(name)) {
    return { valid: false, message: "This tool is not available." };
  }
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return { valid: false, message: "Tool arguments must be an object." };
  }

  const allowedKeys = name === "get_recent_transactions"
    ? new Set(["limit"])
    : name === "get_transaction_status"
      ? new Set(["transactionHash"])
      : new Set();
  if (Object.keys(args).some((key) => !allowedKeys.has(key))) {
    return { valid: false, message: "Tool arguments contain unsupported fields." };
  }

  if (name === "get_recent_transactions" && args.limit !== undefined &&
      (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > 5)) {
    return { valid: false, message: "The transaction limit must be an integer from 1 to 5." };
  }

  if (name === "get_transaction_status" &&
      (typeof args.transactionHash !== "string" ||
       !/^0x[a-fA-F0-9]{64}$/.test(args.transactionHash))) {
    return { valid: false, message: "A valid transaction hash is required." };
  }

  return { valid: true };
}

function createToolExecutor({
  findActiveWallet = async (userId) => Wallet.findOne({
    user: userId,
    network: "celo",
    chainId: 42220,
    status: "active"
  }).select("address network chainId").lean(),
  getWalletBalances = celoService.getWalletBalances,
  getUserTransactions = transactionService.getUserTransactions,
  getUserTransactionStatus = transactionService.getUserTransactionStatus,
  getAccountProfile = userService.getProfile
} = {}) {
  return async function executeTool(name, args, user) {
    const validation = validateToolArguments(name, args);
    if (!validation.valid) {
      return { error: { code: "INVALID_TOOL_ARGUMENTS", message: validation.message } };
    }

    const userId = safeUserId(user);
    try {
          
    if (name === "get_balances") {
      const wallet = await findActiveWallet(userId);

      if (!wallet) {
        return {
          error: {
            code: "WALLET_NOT_FOUND",
            message: "No active Celo wallet was found."
          }
        };
      }

      const data = await getWalletBalances(wallet.address);

      return {
        network: data.network,
        assets: {
          celo: {
            symbol: data.assets?.celo?.symbol || "CELO",
            balance: data.assets?.celo?.balance ?? "0"
          },
          usdt: {
            symbol: data.assets?.usdt?.symbol || "USDT",
            balance: data.assets?.usdt?.balance ?? "0"
          },
          cngn: {
            symbol: data.assets?.cngn?.symbol || "cNGN",
            balance: data.assets?.cngn?.balance ?? "0"
          }
        }
      };
    }


      if (name === "get_wallet_address") {
        const wallet = await findActiveWallet(userId);
        return wallet
          ? { address: wallet.address, network: wallet.network }
          : { error: { code: "WALLET_NOT_FOUND", message: "No active Celo wallet was found." } };
      }

      if (name === "get_recent_transactions") {
        const result = await getUserTransactions(userId, {
          page: 1,
          limit: args.limit || 5
        });
        return {
          transactions: (result.transactions || []).slice(0, args.limit || 5).map((transaction) => ({
            transactionHash: transaction.transactionHash || null,
            asset: transaction.asset || null,
            amount: transaction.amount || null,
            direction: transaction.direction || null,
            status: transaction.status || null,
            failureReason: typeof transaction.failureReason === "string"
              ? transaction.failureReason.slice(0, 300)
              : null,
            timestamp: transaction.blockTimestamp || transaction.createdAt || null
          }))
        };
      }

      if (name === "get_transaction_status") {
        const result = await getUserTransactionStatus(userId, args.transactionHash);
        if (!result) {
          return { found: false, message: "No matching transaction was found for this account." };
        }
        return {
          transactionHash: result.transactionHash || null,
          type: result.type || null,
          asset: result.asset || null,
          amount: result.amount || null,
          status: result.status || null,
          failureReason: typeof result.failureReason === "string"
            ? result.failureReason.slice(0, 300)
            : null,
          createdAt: result.createdAt || null,
          confirmedAt: result.confirmedAt || null
        };
      }

      const profile = await getAccountProfile(user);      
      return {
        fullName: profile.fullName,
        username: profile.username,
        accountType: profile.accountType,
        businessName: profile.businessName || null
      };
    } catch (error) {
      return {
        error: {
          code: "ACCOUNT_DATA_UNAVAILABLE",
          message: "This account information is temporarily unavailable."
        }
      };
    }
  };
}

function toInteractionStep(message) {
  return {
    type: message.role === "assistant" ? "model_output" : "user_input",
    content: [{ type: "text", text: message.text }]
  };
}

function getOutputText(outputs) {
  return (outputs || [])
    .filter((output) => output.type === "model_output")
    .flatMap((output) => output.content || [])
    .filter((part) => typeof part.text === "string")
    .map((part) => part.text)
    .join("\n")
    .trim()
    .slice(0, MAX_ASSISTANT_LENGTH);
}

function serializeToolResult(result) {
  try {
    const serialized = JSON.stringify(result);
    if (serialized.length <= MAX_TOOL_RESULT_LENGTH) return serialized;
  } catch {}

  return JSON.stringify({
    error: {
      code: "TOOL_RESULT_UNAVAILABLE",
      message: "The requested account information is too large to process."
    }
  });
}

async function runAssistantTurn({ user, history, message, client, executeTool }) {
  let input = [
    ...history.slice(-MAX_CONTEXT_MESSAGES).map(toInteractionStep),
    { type: "user_input", content: [{ type: "text", text: message }] }
  ];
  let interaction;
  let callsExecuted = 0;
  const request = () => client.interactions.create({
    model: MODEL,
    input,
    store: false,
    system_instruction: "You are ZeekPay's account assistant. Use only the provided read-only tools for account-specific facts. Never guess or invent balances, addresses, transaction records, or statuses. If a tool reports unavailable data, say so plainly. You cannot send payments, approve transactions, execute swaps, or access another user's account. Keep answers concise and explain pending versus confirmed status accurately.",
    tools: TOOL_DECLARATIONS
  });

  do {
    interaction = await request();
    const steps = interaction.steps || [];
    const calls = steps.filter((step) => step.type === "function_call");
    if (calls.length === 0) {
      const text = getOutputText(steps);
      if (text) return text;
      throw new ApiError(502, "AGENT_EMPTY_RESPONSE", "The assistant returned no response.");
    }

    if (callsExecuted + calls.length > MAX_TOOL_CALLS) {
      throw new ApiError(502, "AGENT_TOOL_LIMIT", "The assistant could not complete this request safely.");
    }

    const results = await Promise.all(
      calls.map(async (call) => {
        let result;

        if (!TOOL_NAMES.has(call.name)) {
          result = {
            error: {
              code: "TOOL_NOT_ALLOWED",
              message: "This tool is not available."
            }
          };
        } else {
          result = await executeTool(
            call.name,
            call.arguments || {},
            user
          );
        }

        return {
          type: "function_result",
          name: call.name,
          call_id: call.id,
          result: [
            {
              type: "text",
              text: serializeToolResult(result)
            }
          ]
        };
      })
    );
    callsExecuted += calls.length;
    input = [...input, ...steps, ...results];
  } while (callsExecuted <= MAX_TOOL_CALLS);

  throw new ApiError(502, "AGENT_TOOL_LIMIT", "The assistant could not complete this request safely.");
}

function publicConversation(conversation) {
  if (!conversation) return null;
  return {
    conversationId: conversation._id.toString(),
    messages: (conversation.messages || []).map((message) => ({
      role: message.role,
      text: message.text,
      createdAt: message.createdAt
    }))
  };
}

function createAgentService({
  Conversation = AgentConversation,
  createClient = () => {
    if (!process.env.GEMINI_API_KEY) {
      throw new ApiError(503, "AGENT_NOT_CONFIGURED", "The assistant is not configured yet.");
    }
    return new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  },
  executeTool = createToolExecutor()
} = {}) {
  async function getLatest(userId) {
    const conversation = await Conversation.findOne({ user: userId })
      .sort({ updatedAt: -1 })
      .lean();
    return publicConversation(conversation);
  }

  async function getById(userId, conversationId) {
    if (!mongoose.Types.ObjectId.isValid(conversationId)) {
      throw new ApiError(400, "INVALID_CONVERSATION_ID", "A valid conversation ID is required.");
    }
    const conversation = await Conversation.findOne({ _id: conversationId, user: userId }).lean();
    if (!conversation) {
      throw new ApiError(404, "CONVERSATION_NOT_FOUND", "Conversation not found.");
    }
    return publicConversation(conversation);
  }

  
async function sendMessage(user, { message, conversationId }) {
  const userId = safeUserId(user);

  if (
    typeof message !== "string" ||
    !message.trim() ||
    message.length > MAX_MESSAGE_LENGTH
  ) {
    throw new ApiError(
      400,
      "INVALID_MESSAGE",
      `Message must contain 1 to ${MAX_MESSAGE_LENGTH} characters.`
    );
  }

  if (
    conversationId !== undefined &&
    !mongoose.Types.ObjectId.isValid(conversationId)
  ) {
    throw new ApiError(
      400,
      "INVALID_CONVERSATION_ID",
      "A valid conversation ID is required."
    );
  }

  let conversation;

  if (conversationId) {
    conversation = await Conversation.findOne({
      _id: conversationId,
      user: userId
    });

    if (!conversation) {
      throw new ApiError(
        404,
        "CONVERSATION_NOT_FOUND",
        "Conversation not found."
      );
    }
  } else {
    conversation = await Conversation.create({
      user: userId,
      messages: []
    });
  }

  const userMessage = message.trim();

  const history = (conversation.messages || []).map((item) => ({
    role: item.role,
    text: item.text
  }));

  // Atomically save the user's message.
  await Conversation.updateOne(
    { _id: conversation._id, user: userId },
    {
      $push: {
        messages: {
          $each: [{ role: "user", text: userMessage }],
          $slice: -MAX_STORED_MESSAGES
        }
      }
    }
  );

  let reply;

  try {
    reply = await runAssistantTurn({
      user,
      history,
      message: userMessage,
      client: createClient(),
      executeTool
    });
  } catch (error) {
    if (error instanceof ApiError) throw error;

    if (error.status === 429 || error.statusCode === 429) {
      throw new ApiError(
        429,
        "AGENT_QUOTA_EXCEEDED",
        "The AI assistant has reached its Gemini API quota. Enable billing or use a key with available quota, then try again."
      );
    }

    throw new ApiError(
      503,
      "AGENT_UNAVAILABLE",
      "The assistant is temporarily unavailable. Please try again."
    );
  }

  // Atomically save the assistant's reply.
  await Conversation.updateOne(
    { _id: conversation._id, user: userId },
    {
      $push: {
        messages: {
          $each: [{ role: "assistant", text: reply }],
          $slice: -MAX_STORED_MESSAGES
        }
      }
    }
  );

  const updatedConversation = await Conversation.findOne({
    _id: conversation._id,
    user: userId
  }).lean();

  return {
    ...publicConversation(updatedConversation),
    reply
  };
}


  return { getLatest, getById, sendMessage };
}

const agentService = createAgentService();

module.exports = {
  agentService,
  createAgentService,
  createToolExecutor,
  validateToolArguments,
  runAssistantTurn,
  MODEL
};