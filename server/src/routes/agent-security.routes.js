const router = require("express").Router();
const authenticate = require("../middleware/auth.middleware");
const requireAgentChatSession = require("../middleware/agent-chat-session.middleware");
const controller = require("../controllers/agent-security.controller");

router.use(authenticate);
router.get("/password", controller.getPasswordStatus);
router.post("/password", controller.createPassword);
router.patch("/password", controller.changePassword);
router.post("/chat/unlock", controller.unlockChat);
router.post("/chat/refresh", requireAgentChatSession, controller.refreshChat);
router.post("/approval-authorizations", controller.authorizeApproval);

module.exports = router;