/** A video added in the dashboard must play for students and count as a video. */
const Module = require("module");
const course = { id: "c1", title: "C", status: 1, lesson: [{ id: "s1", session_name: "Week 1", content: [] }] };
const snap = { empty: false, docs: [{ id: "c1", ref: {}, data: () => course }] };
const load = Module._load;
Module._load = function (req, ...rest) {
  if (/firebaseadminvar$/.test(req)) return { db: {}, bucket: { name: "b" } };
  if (/adminFirestore$/.test(req)) return { getFirestore: () => ({}), collection: () => ({}), query: () => ({}), where: () => ({}), getDocs: async () => snap, updateDoc: async () => {} };
  if (/adminStorage$/.test(req)) return { getStorage: () => ({}), ref: () => ({}), uniquePath: () => "x" };
  if (/encryptVideo$|decryptVideo$|\.model$|\.schema$/.test(req)) return {};
  return load.call(this, req, ...rest);
};
const { uploadSessionContent } = require("../controllers/course.controller");
const { legacyCourse } = require("../utils/legacyCourseShape");
const { courseProgress } = require("../utils/courseProgress");
const url = "https://courses.excelacademyonline.com/wp-content/uploads/2026/12/a.mp4";
let fails = 0;
const ok = (name, pass) => { console.log(`${pass ? "  ok  " : " FAIL "} ${name}`); if (!pass) fails++; };

(async () => {
  const code = await new Promise((done) => uploadSessionContent(
    { query: {}, params: {}, body: { user_id: "a", course_id: "c1", session_id: "s1", content_title: "Intro", medias: JSON.stringify([{ url, type: "video" }]) } },
    { status(n) { this.c = n; return this; }, json() { done(this.c); } }, (e) => done(e.message)));
  ok("the video is saved", code === 200 && course.lesson[0].content.length === 1);
  const play = (c, owned) => legacyCourse(c, { owned }).lessons[0].modules[0];
  ok("someone who paid can play it", play(course, true).firebase_id === url);
  ok("someone who has not paid sees it locked, with no link", play(course, false).hasVideo && !JSON.stringify(legacyCourse(course)).includes(url));
  ok("it counts towards progress", courseProgress(course, []).total === 1);
  const old = { id: "c2", lesson: [{ id: "s", content: [{ id: "v", medias: [{ type: "video", image: url, thumbnail: url }] }, { id: "p", medias: [{ type: "pdf", image: "x.pdf" }] }] }] };
  ok("a video saved before the fix plays too", play(old, true).firebase_id === url && courseProgress(old, ["v"]).percentage === 100);
  if (fails) process.exit(1);
  process.exit(0);
})();
