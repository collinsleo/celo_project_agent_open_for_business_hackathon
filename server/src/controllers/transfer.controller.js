
const { prepareTransfer } = require("../services/transfer.service");
const ApiError = require("../utils/api-error");
const sendSuccess = require("../utils/api-response");


async function prepareTransferController(req, res, next) {
    const {
      asset,
      amount,
      recipientType,
      recipientAddress,
      recipientUserId
    } = req.body;

    if (!asset || !amount) {
      throw new ApiError(
        400,
        "MISSING_TRANSFER_DETAILS",
        "Asset and amount are required"
      );
    }

    const result = await prepareTransfer(
      req.user.id,
      {
        asset,
        amount,
        recipientType,
        recipientAddress,
        recipientUserId
      }
    );

     return sendSuccess(res, {
      message: "Transfer prepared successfully. Review before approval.",
      data: result
    });

  
  
}

module.exports = {
  prepareTransferController
};
