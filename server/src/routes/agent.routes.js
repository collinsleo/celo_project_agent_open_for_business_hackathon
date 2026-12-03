const router = require("express").Router();
const authenticate = require("../middleware/auth.middleware");
const {
  getLatestConversation,
  getConversation,
  sendMessage
} = require("../controllers/agent.controller");

router.get("/conversations/latest", authenticate, getLatestConversation);
router.get("/conversations/:conversationId", authenticate, getConversation);
router.post("/chat", authenticate, sendMessage);

module.exports = router;