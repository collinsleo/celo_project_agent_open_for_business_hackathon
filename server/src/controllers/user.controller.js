const userService = require("../services/user.service");
const sendSuccess = require("../utils/api-response");

function getProfile(req, res) {
  return sendSuccess(res, {
    message: "Profile retrieved successfully",
    data: { user: userService.getProfile(req.user) }
  });
}

async function checkUsernameAvailability(req, res) {
  const result = await userService.checkUsernameAvailability(
    req.user.id,
    req.validatedQuery.username
  );
  return sendSuccess(res, {
    message: "Username availability checked",
    data: result
  });
}

async function updateUsername(req, res) {
  const result = await userService.updateUsername(
    req.user.id,
    req.body.username
  );
  return sendSuccess(res, {
    message: "Username updated successfully",
    data: result
  });
}

module.exports = {
  getProfile,
  checkUsernameAvailability,
  updateUsername
};
