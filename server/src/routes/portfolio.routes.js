
const router = require("express").Router();

const portfolioController = require("../controllers/portfolio.controller");
const authenticate = require("../middleware/auth.middleware");

router.get(
  "/summary",
  authenticate,
  portfolioController.getPortfolio
);

module.exports = router;
