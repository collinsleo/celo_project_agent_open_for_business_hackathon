
const {
  prepareTransfer,
  approveAndExecuteTransfer
} = require("../services/transfer.service");

const ApiError = require("../utils/api-error");
const sendSuccess = require("../utils/api-response");
const { agentPasswordService } = require("../services/agent-password.service");

async function prepareTransferController(req, res, next) {
  try {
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

    const result = await prepareTransfer(req.user.id, {
      asset,
      amount,
      recipientType,
      recipientAddress,
      recipientUserId
    });

    return sendSuccess(res, {
      message: "Transfer prepared successfully. Review before approval.",
      data: result
    });
  } catch (error) {
    next(error);
  }
}

async function approveTransferController(req, res, next) {
  try {
    const { transferId } = req.params;

    if (!transferId) {
      throw new ApiError(
        400,
        "TRANSFER_ID_REQUIRED",
        "Transfer ID is required"
      );
    }

    await agentPasswordService.consumeApprovalAuthorization({
      userId: req.user.id,
      kind: "transfer",
      resourceId: transferId,
      stage: null,
      token: req.body?.authorizationToken
    });

    const result = await approveAndExecuteTransfer(
      req.user.id,
      transferId
    );

    return sendSuccess(res, {
      message: "Transfer submitted successfully.",
      data: result
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  prepareTransferController,
  approveTransferController
};
