/**
 * Present a Firestore course in the shape the Flutter app parses.
 *
 * The app's models (ExcelGroup/lib/pages/home/model.dart and
 * course_view/model.dart) were written against the old MongoDB documents:
 *
 *   { _id, title, creator, description, thumbnail, price: <int>,
 *     subscribers: [],
 *     lessons: [{ _id, lesson_name, subscriptionRequired,
 *                 modules: [{ _id, module_name, firebase_id, subscriptionRequired }] }] }
 *
 * Firestore stores the same content as `lesson[]` sessions holding `content[]`
 * items holding `medias[]`. Rather than break every client, the two legacy
 * course endpoints translate on the way out.
 *
 * Access control lives here too: a lesson's video URL (`firebase_id`) is only
 * included when the caller owns the course. Everyone else sees the course
 * structure with each module locked, which is what the app's lock UI expects.
 */

// Which programme a course is listed under (shared with the dashboard).
const { programmeOf } = require("./programmes");

const { courseCover } = require("./courseCover");

const toInt = (v) => {
  const n = Number(String(v ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? Math.round(n) : 0;
};

const { lessonVideo: firstVideo, lessonFiles } = require("./lessonMedia");

/**
 * @param {object}  course    Firestore course document (with `_id` or `id`)
 * @param {object}  [opts]
 * @param {boolean} [opts.owned=false]     caller has an active enrolment
 * @param {boolean} [opts.withLessons=true] include the lesson tree
 */
function legacyCourse(course, { owned = false, withLessons = true } = {}) {
  const id = String(course._id || course.id || "");

  const lessons = !withLessons
    ? []
    : (course.lesson || []).map((session) => ({
        _id: String(session.id || ""),
        lesson_name: session.session_name || "",
        subscriptionRequired: !owned,
        // A PDF on its own is course material, not a lesson to watch.
        modules: (session.content || []).filter((item) => firstVideo(item) || !lessonFiles(item).length).map((item) => {
          const video = firstVideo(item);
          return {
            _id: String(item.id || ""),
            module_name: item.title || "",
            // Only owners get the playable URL. Non-owners get the structure
            // with an empty URL, so the app renders a locked lesson rather
            // than a free one.
            firebase_id: owned && video ? video.url : "",
            hasVideo: !!video,
            subscriptionRequired: !owned,
          };
        }),
      }));

  // PDFs, Word files and pictures staff added. Everyone sees what there is; only owners get the links.
  const materials = !withLessons
    ? []
    : (course.lesson || []).flatMap((session) =>
        (session.content || []).flatMap((item) =>
          lessonFiles(item).map((f, i) => ({
            _id: `${item.id || ""}-${i}`,
            name: item.title || "File",
            section: session.session_name || "",
            kind: f.kind,
            size: f.size,
            url: owned ? f.url : "",
          }))));

  return {
    _id: id,
    id,
    title: course.title || "",
    creator: course.creator || "",
    description: course.description || "",
    thumbnail: courseCover(course),
    price: toInt(course.price),
    // Free on the old website; enrolled via /students/enroll-free, no payment.
    isFree: course.isFree === true,
    level: course.level || "",
    // Programme code (ICAN, ACCA, ...) so the app lists each programme's own courses.
    program: programmeOf(course),
    // Anyone may watch this one: it is how a student sees what they are buying.
    previewVideo: course.previewVideo || "",
    status: course.status,
    subscribers: [],
    owned,
    lessonCount: (course.lesson || []).reduce((n, s) => n + (s.content || []).length, 0),
    lessons,
    materials,
  };
}

module.exports = { legacyCourse, toInt };
