/**
 * Small things kept with the student's account so a new phone has them too:
 *
 *   GET/PUT /api/students/exam       the exam they are preparing for
 *   GET/PUT /api/students/positions  where they stopped in each video
 *
 *   studentProfiles/{uid}  { exam: { program, courseId, name, date } }
 *   studentProfiles/{uid}/positions/{courseId}  { moduleId, positionMs, at }
 */
const { db } = require("../firebaseadminvar");
const catchAsync = require("../utils/errors/catchAsync");
const AppError = require("../utils/errors/AppError");

const profile = (uid) => db.collection("studentProfiles").doc(uid);

exports.GetExam = catchAsync(async (req, res) => {
  const snap = await profile(req.uid).get();
  res.status(200).json({ status: "ok", message: "Exam fetched", data: (snap.exists && snap.data().exam) || null });
});

/** PUT { program, date, courseId?, name? }, or { date: null } to clear it. */
exports.SetExam = catchAsync(async (req, res) => {
  const b = req.body || {};
  let exam = null;
  if (b.date) {
    const at = Date.parse(b.date);
    if (!Number.isFinite(at)) throw new AppError("That date is not valid", 400);
    const text = (v, n) => String(v || "").trim().slice(0, n);
    exam = { program: text(b.program, 60), courseId: text(b.courseId, 100), name: text(b.name, 200), date: String(b.date).slice(0, 10) };
    if (!exam.program && !exam.name) throw new AppError("Choose an exam", 400);
  }
  await profile(req.uid).set({ exam }, { merge: true });
  res.status(200).json({ status: "ok", message: "Exam saved", data: exam });
});

/** GET ?courseId= */
exports.GetPosition = catchAsync(async (req, res) => {
  const courseId = String(req.query.courseId || "");
  if (!courseId || courseId.includes("/")) throw new AppError("courseId is required", 400);
  const snap = await profile(req.uid).collection("positions").doc(courseId).get();
  res.status(200).json({ status: "ok", message: "Position fetched", data: snap.exists ? snap.data() : null });
});

/** PUT { courseId, moduleId, positionMs } */
exports.SetPosition = catchAsync(async (req, res) => {
  const { courseId, moduleId, positionMs } = req.body || {};
  const id = String(courseId || "");
  const ms = Number(positionMs);
  if (!id || id.includes("/") || !moduleId || !Number.isFinite(ms)) throw new AppError("courseId, moduleId and positionMs are required", 400);
  const enrol = await db.collection("enrollments").doc(`${req.uid}_${id}`).get();
  if (!enrol.exists) throw new AppError("You are not enrolled in this course", 403);
  const data = { moduleId: String(moduleId).slice(0, 100), positionMs: Math.max(0, Math.round(ms)), at: new Date().toISOString() };
  await profile(req.uid).collection("positions").doc(id).set(data);
  res.status(200).json({ status: "ok", message: "Position saved", data });
});
