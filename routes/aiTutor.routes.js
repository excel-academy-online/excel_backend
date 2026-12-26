const router = require("express").Router();
const ai = require("../controllers/aiTutor.controller");
const { requireAuth, requireAdmin } = require("../middleware/auth");

router.get("/", requireAuth, ai.Status);
router.post("/ask", requireAuth, ai.Ask);
router.post("/messages/:id/helpful", requireAuth, ai.Helpful);
// Staff: the notes it answers from, and what it has cost this month.
router.get("/usage", ...requireAdmin, ai.Usage);
router.get("/notes/:courseId", ...requireAdmin, ai.GetNotes);
router.put("/notes/:courseId", ...requireAdmin, ai.SaveNotes);

module.exports = router;
