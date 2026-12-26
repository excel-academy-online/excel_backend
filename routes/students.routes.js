const {
  enrollCourse,
  getStudents,
  GetAllStudents,
  getStudentDetail,
} = require("../controllers/student.controller");
const { requireAuth, requireAdmin } = require("../middleware/auth");
const { CheckRecovery, ClaimRecovery } = require("../controllers/recovery.controller");
const { MyCourses } = require("../controllers/myCourses.controller");
const sd = require("../controllers/studentData.controller");
const router = require("express").Router();
require("dotenv").config();

// Enrols without payment - staff only (students enrol via payment or enroll-free).
router.post("/enroll", ...requireAdmin, enrollCourse);

// One device per student account (utils/deviceSessions.js).
const device = require("../controllers/deviceSession.controller");
router.post("/session/claim", requireAuth, device.Claim);
router.post("/session/release", requireAuth, device.Release);
router.get("/:uid/device", ...requireAdmin, device.GetDevice);
router.delete("/:uid/device", ...requireAdmin, device.ForceRelease);

// Staff delete a student. Payment records stay, and paid courses come back
// if the person signs up again with the same email.
router.delete("/:uid", ...requireAdmin, require("../controllers/deleteAccount.controller").AdminDeleteStudent);

// Confirming the account's email with a 6-digit code.
const emailCheck = require("../controllers/emailCheck.controller");
router.get("/email", requireAuth, emailCheck.Status);
router.post("/email/send", requireAuth, emailCheck.Send);
router.post("/email/verify", requireAuth, emailCheck.Verify);

// Restoring pre-migration purchases. The email comes from the verified token
// and must be confirmed, so a student can only ever claim their own.
router.get("/recovery", requireAuth, CheckRecovery);
router.post("/recovery/claim", requireAuth, ClaimRecovery);

// The signed-in student's own enrolled courses, with playable lessons.
router.get("/my-courses", requireAuth, MyCourses);

// The student's own notes, bookmarks, progress, receipts and achievements.
router.get("/notes", requireAuth, sd.ListNotes);
router.post("/notes", requireAuth, sd.CreateNote);
router.patch("/notes/:id", requireAuth, sd.UpdateNote);
router.delete("/notes/:id", requireAuth, sd.DeleteNote);
router.get("/bookmarks", requireAuth, sd.GetBookmarks);
router.put("/bookmarks", requireAuth, sd.SetBookmarks);
router.post("/progress", requireAuth, sd.MarkLessonComplete);
router.post("/enroll-free", requireAuth, sd.EnrollFree);

// Profile photo, stored by the API (Firebase Storage uploads are blocked).
const avatar = require("../controllers/avatar.controller");
router.post("/photo", requireAuth, avatar.UploadPhoto);
router.get("/photo/:uid", avatar.GetPhoto);
router.get("/orders", requireAuth, sd.MyOrders);
router.get("/orders/:reference/receipt", requireAuth, sd.Receipt);
router.get("/achievements", requireAuth, sd.Achievements);

// Kept with the account so a new phone has them too.
const settings = require("../controllers/studentSettings.controller");
router.get("/exam", requireAuth, settings.GetExam);
router.put("/exam", requireAuth, settings.SetExam);
router.get("/positions", requireAuth, settings.GetPosition);
router.put("/positions", requireAuth, settings.SetPosition);

// Student rosters and individual records are staff-only.
router.get("/getStudents", ...requireAdmin, getStudents);
router.get("/getAllStudents", ...requireAdmin, GetAllStudents);
router.get("/getStudentDetail", ...requireAdmin, require("../controllers/adminTools.controller").StudentDetail);

module.exports = router;
