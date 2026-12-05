const ApiError = require("../utils/api-error");
const sendSuccess = require("../utils/api-response");
const { agentPasswordService } = require("../services/agent-password.service");

function validateBody(body, allowedKeys) {
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some((key) => !allowedKeys.includes(key))) {
    throw new ApiError(400, "INVALID_AGENT_SECURITY_REQUEST", "The security request contains unsupported fields.");
  }
}

async function getPasswordStatus(req, res, next) {
  try {
    const data = await agentPasswordService.getPasswordStatus(req.user.id);
    return sendSuccess(res, { message: "Agent Password status retrieved", data });
  } catch (error) {
    next(error);
  }
}

async function createPassword(req, res, next) {
  try {
    validateBody(req.body, ["password", "confirmPassword"]);
    const data = await agentPasswordService.createPassword(req.user.id, req.body);
    return sendSuccess(res, { message: "Agent Password created", data });
  } catch (error) {
    next(error);
  }
}

async function changePassword(req, res, next) {
  try {
    validateBody(req.body, ["currentPassword", "newPassword", "confirmPassword"]);
    const data = await agentPasswordService.changePassword(req.user.id, req.body);
    return sendSuccess(res, { message: "Agent Password changed", data });
  } catch (error) {
    next(error);
  }
}

async function unlockChat(req, res, next) {
  try {
    validateBody(req.body, ["password"]);
    const data = await agentPasswordService.unlockChat(req.user.id, req.body.password);
    res.set("Cache-Control", "no-store");
    return sendSuccess(res, { message: "Agent chat unlocked", data });
  } catch (error) {
    next(error);
  }
}

async function refreshChat(req, res) {
  res.set("Cache-Control", "no-store");
  return sendSuccess(res, { message: "Agent chat session refreshed", data: { active: true } });
}

async function authorizeApproval(req, res, next) {
  try {
    validateBody(req.body, ["password", "kind", "resourceId", "stage"]);
    const data = await agentPasswordService.authorizeApproval({
      userId: req.user.id,
      password: req.body.password,
      kind: req.body.kind,
      resourceId: req.body.resourceId,
      stage: req.body.stage || null
    });
    res.set("Cache-Control", "no-store");
    return sendSuccess(res, { message: "Transaction approval authorized", data });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  getPasswordStatus,
  createPassword,
  changePassword,
  unlockChat,
  refreshChat,
  authorizeApproval
};