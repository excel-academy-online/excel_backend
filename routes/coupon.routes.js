const express = require("express");
const c = require("../controllers/coupon.controller");
const { requireAuth, requireAdmin } = require("../middleware/auth");

const router = express.Router();
router.post("/check", requireAuth, c.Check);
router.get("/", ...requireAdmin, c.List);
router.post("/", ...requireAdmin, c.Create);
router.patch("/:code", ...requireAdmin, c.SetActive);
router.delete("/:code", ...requireAdmin, c.Remove);
module.exports = router;
