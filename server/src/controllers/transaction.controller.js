
const transactionService = require("../services/transaction.service");
const sendSuccess = require("../utils/api-response");

async function getTransactions(req, res) {
  const result = await transactionService.getUserTransactions(
    req.user.id,
    req.query
  );

  return sendSuccess(res, {
    message: "Transactions retrieved successfully",
    data: result
  });
}

module.exports = {
  getTransactions
};
