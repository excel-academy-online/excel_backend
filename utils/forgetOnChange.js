/**
 * Firestore lists are kept in memory (readCache.js, bigLists.js). After a
 * successful change, this forgets only what that change touched: forgetting
 * everything on every lesson upload used up the free daily reads.
 */
const { forget } = require("./readCache");
const STAFF = ["admin", "superadmin"];

/** The one course a request changed, or null when it can't be told. */
function courseIdOf(path, body = {}) {
  const m =
    path.match(/^\/api\/course\/(?:deleteCourse|editLessonSession)\/([^/]+)/) ||
    path.match(/^\/api\/course\/([^/]+)\/(?:edit|reorder|materials|lessons|reviews)\b/);
  return m ? decodeURIComponent(m[1]) : body.course_id ? String(body.course_id) : null;
}

/** Changes that can add or alter a student, an enrolment or an order. */
const people = (path, staff) =>
  staff
    ? /^\/api\/(students|auth|roles|admin|payment|community|referrals)\b/.test(path) || /^\/api\/course\/(enrollCourse|updateCourseProgress)/.test(path)
    : /^\/api\/(payment|auth\/(register|account)|students\/(enroll-free|recovery\/claim))\b/.test(path);

module.exports = function forgetOnChange(req, res, next) {
  if (req.method === "GET") return next();
  res.on("finish", () => {
    if (res.statusCode >= 400) return;
    const path = req.originalUrl.split("?")[0];
    const staff = STAFF.includes(req.role);
    if (/^\/api\/(course|dashboard|create-course|course-upload)\b/.test(path)) {
      require("../controllers/course.controller")._resetCatalogueCache(courseIdOf(path, req.body));
    }
    if (people(path, staff) && !/session|\/device$/.test(path)) {
      require("../controllers/student.controller").clearStudentsCache();
      forget("orders:");
    }
    if (staff && path.startsWith("/api/mock-exams")) forget("mocks:");
    if (path.startsWith("/api/gamification")) forget("questions:");
  });
  next();
};
module.exports.courseIdOf = courseIdOf;
