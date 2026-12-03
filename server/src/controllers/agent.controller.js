const ApiError = require("../utils/api-error");
const sendSuccess = require("../utils/api-response");
const { agentService } = require("../services/agent.service");

async function getLatestConversation(req, res, next) {
  try {
    const data = await agentService.getLatest(req.user.id);
    return sendSuccess(res, { message: "Latest conversation retrieved", data });
  } catch (error) {
    next(error);
  }
}

async function getConversation(req, res, next) {
  try {
    const data = await agentService.getById(req.user.id, req.params.conversationId);
    return sendSuccess(res, { message: "Conversation retrieved", data });
  } catch (error) {
    next(error);
  }
}

async function sendMessage(req, res, next) {
  try {
    const body = req.body || {};
    const allowedKeys = new Set(["message", "conversationId"]);
    if (Object.keys(body).some((key) => !allowedKeys.has(key))) {
      throw new ApiError(400, "INVALID_CHAT_REQUEST", "The chat request contains unsupported fields.");
    }
    const data = await agentService.sendMessage(req.user, body);
    return sendSuccess(res, { message: "Assistant response received", data });
  } catch (error) {
    if (["AGENT_NOT_CONFIGURED", "AGENT_UNAVAILABLE"].includes(error.code)) {
      return res.status(error.statusCode || 503).json({
        success: false,
        error: { code: error.code, message: error.message }
      });
    }
    next(error);
  }
}

module.exports = { getLatestConversation, getConversation, sendMessage };