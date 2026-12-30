/**
 * GET /api/students/my-courses - the signed-in student's enrolled courses.
 *
 * Returned in the same legacy shape as /api/all-courses so the app parses both
 * with one model. Because the caller owns these courses, lesson video URLs are
 * included. Enrolment progress is attached per course.
 */
const { db } = require("../firebaseadminvar");
const catchAsync = require("../utils/errors/catchAsync");
const { courseProgress } = require("../utils/courseProgress");
const { legacyCourse } = require("../utils/legacyCourseShape");

module.exports.MyCourses = catchAsync(async (req, res) => {
  // Fresh each time, or the last answer when Firestore can't reply.
  const snap = await require("../utils/readCache").remember(`own:${req.uid}:`, 0, () => db.collection("enrollments").where("student_id", "==", req.uid).get());
  const enrolments = snap.docs
    .map((d) => d.data())
    .filter((e) => (e.status || "active") === "active");

  const byCourse = new Map(enrolments.map((e) => [String(e.course_id), e]));
  const ids = [...byCourse.keys()];

  const wanted = new Set(ids);
  const docs = ids.length ? (await require("../utils/bigLists").courseDocs()).filter((d) => wanted.has(d.id)) : [];

  const courses = docs
    .map((d) => {
      const e = byCourse.get(d.id);
      // Computed from the watched videos every time, so it can't go stale.
      const p = courseProgress(d.data(), (e.progress || {}).completedModules);
      return {
        ...legacyCourse({ _id: d.id, ...d.data() }, { owned: true, withLessons: false }),
        enrolledAt: e.enrollment_date || null,
        progress: { percentage: p.percentage, lessons_completed: p.completed, total_lessons: p.total },
      };
    });

  // Same status code and key the app already expects from the course list.
  res.status(202).json({
    status: "ok",
    message: "Enrolled courses fetched successfully",
    AllCourses: courses,
  });
});
