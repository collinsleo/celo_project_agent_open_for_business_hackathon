const express = require("express");
const walletController = require("../controllers/wallet.controller");
const authenticate = require("../middleware/auth.middleware");

const router = express.Router();

router.get("/me", authenticate, walletController.getWallet);
router.post("/create", authenticate, walletController.createWallet);
router.get("/balance", authenticate, walletController.getBalance);

module.exports = router;
