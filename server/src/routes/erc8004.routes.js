
const express = require("express");
const router = express.Router();

const {
  registerAgent,
  getRegistration
} = require("../controllers/erc8004.controller");

// Replace this import with your existing authentication middleware
// and its actual export name.
const authenticate = require("../middleware/auth.middleware");

router.post(
  "/register",
  authenticate,
  registerAgent
);

router.get(
  "/registration",
  authenticate,
  getRegistration
);

module.exports = router;