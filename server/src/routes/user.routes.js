const express = require("express");
const userController = require("../controllers/user.controller");
const authenticate = require("../middleware/auth.middleware");
const validate = require("../middleware/validate.middleware");
const validateQuery = require("../middleware/validate-query.middleware");
const {
  updateUsernameSchema,
  usernameAvailabilityQuerySchema
} = require("../validators/username.validators");

const router = express.Router();

router.get("/me", authenticate, userController.getProfile);
router.get(
  "/username/availability",
  authenticate,
  validateQuery(usernameAvailabilityQuerySchema),
  userController.checkUsernameAvailability
);
router.patch(
  "/me/username",
  authenticate,
  validate(updateUsernameSchema),
  userController.updateUsername
);

module.exports = router;
