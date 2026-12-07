
const {
  registerZeekPayAgent,
  getAgentRegistration
} = require("../services/erc8004.service");

async function registerAgent(req, res, next) {
  try {
    const userId = req.user?._id || req.user?.id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required"
      });
    }

    const result = await registerZeekPayAgent(userId);

    return res.status(200).json({
      success: true,
      message: result.alreadyRegistered
        ? "ZeekPay already has an ERC-8004 identity"
        : "ZeekPay successfully registered on ERC-8004",
      data: result
    });

  } catch (error) {
    next(error);
  }
}

async function getRegistration(req, res, next) {
  try {
    const userId = req.user?._id || req.user?.id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required"
      });
    }

    const registration = await getAgentRegistration(userId);

    return res.status(200).json({
      success: true,
      data: registration
    });

  } catch (error) {
    next(error);
  }
}

module.exports = {
  registerAgent,
  getRegistration
};