
const portfolioService = require("../services/portfolio.service");
const sendSuccess = require("../utils/api-response");

async function getPortfolio(req, res) {
  const portfolio = await portfolioService.getPortfolioSummary(
    req.user.id
  );

  return sendSuccess(res, {
    message: "Portfolio summary retrieved successfully",
    data: portfolio
  });
}

module.exports = {
  getPortfolio
};
