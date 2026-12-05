const router = require("express").Router();
const authenticate = require("../middleware/auth.middleware");
const controller = require("../controllers/textile-fx.controller");

router.use(authenticate);
router.get("/quotes", controller.getHistory);
router.post("/preview", controller.preview);
router.post("/quotes", controller.requestQuote);
router.get("/quotes/:quoteId/allowance", controller.getAllowance);
router.post("/quotes/:quoteId/approval/prepare", controller.prepareApproval);
router.post("/quotes/:quoteId/approval/execute", controller.executeApproval);
router.post("/quotes/:quoteId/execute", controller.executeSwap);
router.get("/quotes/:quoteId", controller.getStatus);

module.exports = router;