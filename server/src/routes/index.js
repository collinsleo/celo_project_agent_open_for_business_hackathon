const router = require("express").Router();

router.use('/auth', require("./auth.routes"))
router.use('/users', require("./user.routes"))
router.use('/wallet', require("./wallet.routes"))
router.use('/transactions', require("./transaction.routes"))
router.use('/portfolio', require("./portfolio.routes"))
router.use('/transfers', require("./transfer.routes"))
router.use('/swaps', require("./swap.routes"))
router.use('/recipients', require("./recipient.routes"))
router.use('/agent', require("./agent.routes"))
router.use('/agent-security', require("./agent-security.routes"))
router.use('/textile-fx', require("./textile-fx.routes"))
router.use("/erc8004", require("./erc8004.routes"));
module.exports = router;