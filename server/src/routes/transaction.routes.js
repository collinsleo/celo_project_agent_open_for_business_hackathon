
const express = require("express");
const transactionController = require("../controllers/transaction.controller");
const authenticate = require("../middleware/auth.middleware");

const router = express.Router();

router.get("/", authenticate, transactionController.getTransactions);

module.exports = router;
