const ApiError = require("../utils/api-error");
const { agentPasswordService } = require("../services/agent-password.service");

async function requireAgentChatSession(req, res, next) {
  const token = req.get("x-agent-chat-session");
  if (!token) {
    return next(new ApiError(423, "AGENT_CHAT_LOCKED", "Unlock the Agent with your Agent Password to continue."));
  }
  try {
    const session = await agentPasswordService.refreshChatSession(req.user.id, token);
    res.set("X-Agent-Chat-Session", session.chatSessionToken);
    return next();
  } catch (error) {
    if (error.code === "AGENT_CHAT_LOCKED") return next(error);
    return next(new ApiError(423, "AGENT_CHAT_LOCKED", "Unlock the Agent with your Agent Password to continue."));
  }
}

module.exports = requireAgentChatSession;