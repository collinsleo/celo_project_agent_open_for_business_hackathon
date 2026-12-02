const express = require("express");
const authenticate = require("../middleware/auth.middleware");
const {
  prepareSwapController,
  getSwapAllowanceController,
  prepareSwapApprovalController,
  executeSwapApprovalController,
  executeSwapController,
  getSwapStatusController,
  getSwapHistoryController
} = require("../controllers/swap.controller");

const router = express.Router();

router.get("/", authenticate, getSwapHistoryController);
router.post("/prepare", authenticate, prepareSwapController);
router.get("/:swapId/allowance", authenticate, getSwapAllowanceController);
router.post("/:swapId/approval/prepare", authenticate, prepareSwapApprovalController);
router.post("/:swapId/approval/execute", authenticate, executeSwapApprovalController);
router.post("/:swapId/execute", authenticate, executeSwapController);
router.get("/:swapId", authenticate, getSwapStatusController);

module.exports = router;
