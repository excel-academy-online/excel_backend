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

  // A lesson that never had its video (21 came like this from the old website).
  course.lesson[0].content.push({ id: "wp-1", title: "Interest Rate Risk", medias: [] });
  const attach = (id) => new Promise((done) => uploadSessionContent(
    { query: {}, params: {}, body: { user_id: "a", course_id: "c1", session_id: "s1", content_id: id, medias: JSON.stringify([{ url, type: "video" }]) } },
    { status(n) { this.c = n; return this; }, json() { done(this.c); } }, (e) => done(e.statusCode)));
  ok("its owner is told nothing is playable", (({ firebase_id, hasVideo, subscriptionRequired }) => !firebase_id && !hasVideo && !subscriptionRequired)(legacyCourse(course, { owned: true }).lessons[0].modules[1]));
  ok("a video can be added to it", (await attach("wp-1")) === 200 && course.lesson[0].content.length === 2 && legacyCourse(course, { owned: true }).lessons[0].modules[1].firebase_id === url);
  ok("not twice, and not to a lesson that isn't there", (await attach("wp-1")) === 409 && (await attach("nope")) === 404);

  // Course materials.
  const withFiles = { id: "c3", lesson: [{ id: "s", session_name: "Week 1", content: [
    { id: "v", title: "Intro", medias: [{ type: "video", url }] },
    { id: "p", title: "Week 1 notes", medias: [{ type: "pdf", url: "https://x/notes.pdf", size: 2048 }] },
    { id: "w", title: "Worksheet", medias: [{ type: "unknown", image: "https://x/sheet.docx" }] },
    { id: "m", title: "Wrongly saved", medias: [{ type: "unknown", url }] }] }] };
  const mine = legacyCourse(withFiles, { owned: true }), theirs = legacyCourse(withFiles);
  ok("PDF and Word files are materials, not locked lessons", mine.lessons[0].modules.map((m) => m._id).join() === "v,m" && mine.materials.map((m) => m.kind).join() === "pdf,doc");
  ok("someone who paid can open them", mine.materials[0].url === "https://x/notes.pdf" && mine.materials[0].size === 2048 && mine.materials[0].section === "Week 1");
  ok("someone who has not sees the names, never the links", theirs.materials.length === 2 && !JSON.stringify(theirs).includes("https://x/"));
  ok("they don't hold back progress", courseProgress(withFiles, ["v", "m"]).percentage === 100);
  if (fails) process.exit(1);
  process.exit(0);
})();
