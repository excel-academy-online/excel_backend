const n = require("../controllers/notification.controller");
const { requireAuth, requireAdmin } = require("../middleware/auth");
const router = require("express").Router();

// A student's own notifications and devices.
router.get("/", requireAuth, n.ListNotifications);
router.patch("/read", requireAuth, n.MarkAllRead);
router.get("/settings", requireAuth, n.GetSettings);
router.put("/settings", requireAuth, n.SetSettings);
router.post("/token", requireAuth, n.RegisterToken);
router.delete("/token", requireAuth, n.RemoveToken);

// Sending is staff-only.
router.post("/broadcast", ...requireAdmin, n.AdminBroadcast);
router.get("/broadcasts", ...requireAdmin, n.AdminListBroadcasts);
router.post("/send", ...requireAdmin, n.AdminSend);

module.exports = router;
