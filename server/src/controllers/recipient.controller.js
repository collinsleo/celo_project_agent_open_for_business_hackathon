
const {
  searchRecipients
} = require("../services/recipient.service");

const sendSuccess = require("../utils/api-response");

async function searchRecipientsController(req, res, next) {
  try {
    const recipients = await searchRecipients(
      req.user.id,
      req.query.search
    );

    return sendSuccess(res, {
      message: "Recipients retrieved successfully",
      data: recipients
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  searchRecipientsController
};
