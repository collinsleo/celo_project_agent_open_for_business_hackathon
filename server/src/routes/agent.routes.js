const router = require("express").Router();
const authenticate = require("../middleware/auth.middleware");
const requireAgentChatSession = require("../middleware/agent-chat-session.middleware");
const {
  getLatestConversation,
  getConversation,
  sendMessage
} = require("../controllers/agent.controller");

router.use(authenticate, requireAgentChatSession);
router.get("/conversations/latest", getLatestConversation);
router.get("/conversations/:conversationId", getConversation);
router.post("/chat", sendMessage);

module.exports = router;