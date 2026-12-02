
const express = require("express");

const {
  prepareTransferController,
  approveTransferController
} = require("../controllers/transfer.controller");

const authenticate = require("../middleware/auth.middleware");

const router = express.Router();

router.post(
  "/prepare",
  authenticate,
  prepareTransferController
);

router.post(
  "/:transferId/approve",
  authenticate,
  approveTransferController
);

module.exports = router;
