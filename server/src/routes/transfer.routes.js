
const express = require("express");

const {
  prepareTransferController
} = require("../controllers/transfer.controller");

const authenticate = require("../middleware/auth.middleware");

const router = express.Router();

router.post(
  "/prepare",
  authenticate,
  prepareTransferController
);

module.exports = router;
