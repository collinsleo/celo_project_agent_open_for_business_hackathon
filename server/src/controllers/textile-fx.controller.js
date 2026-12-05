const ApiError = require("../utils/api-error");
const sendSuccess = require("../utils/api-response");
const { textileSwapService } = require("../services/textile-swap.service");
const { agentPasswordService } = require("../services/agent-password.service");

function validateBody(body, allowedKeys) {
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some((key) => !allowedKeys.includes(key))) {
    throw new ApiError(400, "INVALID_TEXTILE_REQUEST", "The Textile request contains unsupported fields.");
  }
}

async function preview(req, res, next) {
  try {
    validateBody(req.body, ["tokenIn", "tokenOut", "amountIn"]);
    const data = await textileSwapService.preview({ userId: req.user.id, ...req.body });
    return sendSuccess(res, { message: "Textile price preview retrieved", data });
  } catch (error) {
    next(error);
  }
}

async function requestQuote(req, res, next) {
  try {
    validateBody(req.body, ["tokenIn", "tokenOut", "amountIn"]);
    const data = await textileSwapService.requestQuote({ userId: req.user.id, ...req.body });
    return sendSuccess(res, {
      message: data.status === "no_quote" ? "No Textile quote is available for this amount" : "Textile quote prepared for review",
      data
    });
  } catch (error) {
    next(error);
  }
}

async function getAllowance(req, res, next) {
  try {
    const data = await textileSwapService.getAllowance({ userId: req.user.id, quoteId: req.params.quoteId });
    return sendSuccess(res, { message: "Textile token allowance checked", data });
  } catch (error) {
    next(error);
  }
}

async function prepareApproval(req, res, next) {
  try {
    validateBody(req.body || {}, []);
    const data = await textileSwapService.prepareApproval({ userId: req.user.id, quoteId: req.params.quoteId });
    return sendSuccess(res, { message: "Textile token approval prepared for review", data });
  } catch (error) {
    next(error);
  }
}

async function executeApproval(req, res, next) {
  try {
    validateBody(req.body, ["stage", "confirmed", "authorizationToken"]);
    await agentPasswordService.consumeApprovalAuthorization({
      userId: req.user.id,
      kind: "textile-approval",
      resourceId: req.params.quoteId,
      stage: req.body.stage,
      token: req.body.authorizationToken
    });
    const data = await textileSwapService.executeApproval({
      userId: req.user.id,
      quoteId: req.params.quoteId,
      stage: req.body.stage,
      confirmed: req.body.confirmed
    });
    return sendSuccess(res, { message: "Textile token approval submitted", data });
  } catch (error) {
    next(error);
  }
}

async function executeSwap(req, res, next) {
  try {
    validateBody(req.body, ["confirmed", "authorizationToken"]);
    await agentPasswordService.consumeApprovalAuthorization({
      userId: req.user.id,
      kind: "textile-execute",
      resourceId: req.params.quoteId,
      stage: null,
      token: req.body.authorizationToken
    });
    const data = await textileSwapService.executeSwap({
      userId: req.user.id,
      quoteId: req.params.quoteId,
      confirmed: req.body.confirmed
    });
    return sendSuccess(res, { message: "Textile swap submitted", data });
  } catch (error) {
    next(error);
  }
}

async function getStatus(req, res, next) {
  try {
    validateBody(req.body || {}, []);
    const data = await textileSwapService.getStatus({ userId: req.user.id, quoteId: req.params.quoteId });
    return sendSuccess(res, { message: "Textile quote status retrieved", data });
  } catch (error) {
    next(error);
  }
}

async function getHistory(req, res, next) {
  try {
    const data = await textileSwapService.getHistory(req.user.id, req.query.limit);
    return sendSuccess(res, { message: "Textile quote history retrieved", data: { quotes: data } });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  preview,
  requestQuote,
  getAllowance,
  prepareApproval,
  executeApproval,
  executeSwap,
  getStatus,
  getHistory
};