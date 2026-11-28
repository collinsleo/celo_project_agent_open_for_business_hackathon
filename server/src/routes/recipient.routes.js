
const express = require("express");

const {
  searchRecipientsController
} = require("../controllers/recipient.controller");

const authenticate = require("../middleware/auth.middleware");

const router = express.Router();

router.get(
  "/search",
  authenticate,
  searchRecipientsController
);

module.exports = router;
