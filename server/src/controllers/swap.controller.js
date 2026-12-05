const Swap = require("../models/swap.models");
const ApiError = require("../utils/api-error");
const sendSuccess = require("../utils/api-response");
const { prepareSwap } = require("../services/swap-preparation.service");
const { checkSwapAllowance, reconcileSwapApprovalTransaction } = require("../services/swap-approval.service");
const { prepareSwapApproval } = require("../services/swap-approval-preparation.service");
const { executeSwapApproval } = require("../services/swap-approval-execution.service");
const { executeSwap, reconcileSwapTransaction } = require("../services/swap-execution.service");
const { agentPasswordService } = require("../services/agent-password.service");

async function prepareSwapController(req, res, next) {
  try {
    const { tokenIn, tokenOut, amountIn, slippageBps } = req.body;
    if (!tokenIn || !tokenOut || typeof amountIn !== "string" || typeof slippageBps !== "number") {
      throw new ApiError(400, "MISSING_SWAP_DETAILS", "tokenIn, tokenOut, amountIn, and slippageBps are required");
    }
    const result = await prepareSwap({
      userId: req.user.id,
      tokenIn,
      tokenOut,
      amountIn,
      slippageBps
    });
    return sendSuccess(res, { message: "Swap quote prepared for review", data: result });
  } catch (error) {
    next(error);
  }
}

async function getSwapAllowanceController(req, res, next) {
  try {
    const result = await checkSwapAllowance({ userId: req.user.id, swapId: req.params.swapId });
    return sendSuccess(res, { message: "Swap allowance checked", data: result });
  } catch (error) {
    next(error);
  }
}

async function prepareSwapApprovalController(req, res, next) {
  try {
    const result = await prepareSwapApproval({ userId: req.user.id, swapId: req.params.swapId });
    return sendSuccess(res, { message: "Swap approval prepared", data: result });
  } catch (error) {
    next(error);
  }
}

async function executeSwapApprovalController(req, res, next) {
  try {
    await agentPasswordService.consumeApprovalAuthorization({
      userId: req.user.id,
      kind: "swap-approval",
      resourceId: req.params.swapId,
      stage: req.body.stage,
      token: req.body.authorizationToken
    });
    const result = await executeSwapApproval({
      userId: req.user.id,
      swapId: req.params.swapId,
      stage: req.body.stage,
      confirmed: req.body.confirmed
    });
    return sendSuccess(res, { message: "Swap approval submitted", data: result });
  } catch (error) {
    next(error);
  }
}

async function executeSwapController(req, res, next) {
  try {
    await agentPasswordService.consumeApprovalAuthorization({
      userId: req.user.id,
      kind: "swap-execute",
      resourceId: req.params.swapId,
      stage: null,
      token: req.body.authorizationToken
    });
    const result = await executeSwap({
      userId: req.user.id,
      swapId: req.params.swapId,
      confirmed: req.body.confirmed
    });
    return sendSuccess(res, { message: "Swap transaction submitted", data: result });
  } catch (error) {
    next(error);
  }
}

async function getSwapStatusController(req, res, next) {
  try {
    const swap = await Swap.findOne({ _id: req.params.swapId, user: req.user.id });
    if (!swap) throw new ApiError(404, "SWAP_NOT_FOUND", "Swap not found");
    if (swap.status === "approval_pending") {
      await reconcileSwapApprovalTransaction(swap._id);
    } else if (["pending", "executing"].includes(swap.status)) {
      await reconcileSwapTransaction(swap._id);
    }
    const latest = await Swap.findOne({ _id: swap._id, user: req.user.id });
    return sendSuccess(res, {
      message: "Swap status retrieved",
      data: latest
    });
  } catch (error) {
    next(error);
  }
}

async function getSwapHistoryController(req, res, next) {
  try {
    const swaps = await Swap.find({ user: req.user.id })
      .sort({ createdAt: -1 })
      .select("-__v");
    return sendSuccess(res, { message: "Swap history retrieved", data: { swaps } });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  prepareSwapController,
  getSwapAllowanceController,
  prepareSwapApprovalController,
  executeSwapApprovalController,
  executeSwapController,
  getSwapStatusController,
  getSwapHistoryController
};
