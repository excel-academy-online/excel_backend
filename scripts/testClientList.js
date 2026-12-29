/** The client's list: news with a picture, course materials, programmes, topic order, instructor, coupons. */
const Module = require("module");
const http = require("http");
const express = require("express");
const { db, box } = require("./fakeFirestore");
const sent = [];
class Col {}
class Doc {}
class Timestamp {}
const kinds = (o) => Object.assign(Object.create(o.add ? Col.prototype : Doc.prototype), o);
const realCol = db.collection;
db.collection = (p) => { const c = kinds(realCol(p)); const d = c.doc; c.doc = (id) => kinds(d(id)); return c; };
db.doc = (p) => { const at = p.lastIndexOf("/"); return db.collection(p.slice(0, at)).doc(p.slice(at + 1)); };
const admin = { firestore: { CollectionReference: Col, DocumentReference: Doc, Timestamp, FieldValue: { serverTimestamp: () => Date.now(), increment: (n) => n } }, auth: () => ({ getUser: async () => null }), messaging: () => ({ send: async (m) => sent.push(m) }) };
const load = Module._load;
Module._load = function (req, ...rest) {
  if (/firebaseadminvar$/.test(req)) return { db, admin, auth: admin.auth(), bucket: {} };
  if (/encryptVideo$|decryptVideo$|\.model$|\.schema$/.test(req)) return {};
  return load.call(this, req, ...rest);
};
process.env.DATA_SOURCE = "firestore";
let fails = 0;
const ok = (name, pass, got) => { console.log(`${pass ? "  ok  " : " FAIL "} ${name}`); if (!pass) { fails++; console.log("       ", JSON.stringify(got)); } };
const FILES = "https://courses.excelacademyonline.com/wp-content/uploads/app-files/";

(async () => {
  const calls = [];
  const media = http.createServer((q, r) => {
    const parts = [];
    q.on("data", (c) => parts.push(c)).on("end", () => {
      calls.push({ method: q.method, url: q.url, body: Buffer.concat(parts) });
      r.end(JSON.stringify({ data: { url: `${FILES}announcement/pic${calls.length}.png`, path: `app-files/announcement/pic${calls.length}.png` } }));
    });
  });
  await new Promise((d) => media.listen(0, d));
  process.env.MEDIA_URL = `http://127.0.0.1:${media.address().port}`;
  process.env.MEDIA_SERVER_KEY = "k".repeat(32);

  const news = require("../controllers/announcement.controller");
  const c = require("../controllers/courseAdmin.controller");
  const course = require("../controllers/course.controller");
  const notes = require("../controllers/notification.controller");
  const coupons = require("../controllers/coupon.controller");
  const app = express();
  app.use(express.json());
  app.use((q, _r, n) => { q.uid = q.headers.uid || "boss"; q.role = q.headers.uid ? "student" : "admin"; n(); });
  const one = require("../utils/multer").single("image");
  app.post("/news/add", one, news.AddAnnouncement);
  app.post("/news/edit", one, news.EditAnnouncement);
  app.post("/news/publish", news.PublishAnnouncement);
  app.get("/news/popup", news.GetPopup);
  app.get("/news", news.GetAnnouncements);
  app.get("/notifications", notes.ListNotifications);
  app.get("/course/:courseId", course.GetCourseDetails);
  app.delete("/course/:courseId/materials", c.RemoveMaterial);
  app.delete("/course/:courseId/lessons", c.RemoveLesson);
  app.get("/course/:courseId/delete-check", c.DeleteCheck);
  app.patch("/course/:courseId/reorder", c.Reorder);
  app.patch("/course/:courseId/edit", c.UpdateCourse);
  app.get("/programmes", c.PublicProgrammes);
  app.post("/programmes", c.AddProgramme);
  app.patch("/programmes/:code", c.EditProgramme);
  app.post("/coupons", coupons.Create);
  app.post("/coupons/check", coupons.Check);
  app.use((e, _q, r, _n) => r.status(e.statusCode || 500).json({ message: e.message }));
  const srv = app.listen(0);
  await new Promise((d) => srv.on("listening", d));
  const go = async (method, path, body, headers = {}) => {
    const form = body instanceof FormData;
    const r = await fetch(`http://127.0.0.1:${srv.address().port}${path}`, { method, body: form ? body : body && JSON.stringify(body), headers: { ...(body && !form ? { "Content-Type": "application/json" } : {}), ...headers } });
    return { code: r.status, ...(await r.json()) };
  };
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.alloc(300, 7)]);
  const form = (fields, pic) => {
    const f = new FormData();
    Object.entries(fields).forEach(([k, v]) => f.append(k, v));
    if (pic) f.append("image", new Blob([png], { type: "image/png" }), "news.png");
    return f;
  };

  // News
  const add = await go("POST", "/news/add", form({ user_id: "boss", type: "news", title: "New class", description: "Starts Monday", popup: "true" }, true));
  const id = add.data && add.data.id;
  const saved = () => box.store.announcements[id];
  ok("news is saved with its picture on our own server", add.code === 200 && /app-files\/announcement\/pic1/.test(saved().image) && calls[0].method === "PUT" && calls[0].body.equals(png), [add, calls.length]);
  const edit = await go("POST", "/news/edit", form({ user_id: "boss", id, type: "news", title: "New class (moved)", description: "Starts Tuesday" }, true));
  ok("editing it works and swaps the picture", edit.code === 200 && saved().title === "New class (moved)" && /pic2/.test(saved().image), edit);
  ok("a draft is not shown to students", (await go("GET", "/news/popup", null, { uid: "ada" })).data === null);
  const pub = await go("POST", "/news/publish", { user_id: "boss", uid: "boss", id, announcement_id: id, status: "Publish" });
  const pop = await go("GET", "/news/popup", null, { uid: "ada" });
  ok("publishing shows the pop-up with the picture", pub.code === 200 && pop.data && pop.data.image === saved().image, [pub, pop]);
  await new Promise((r) => setTimeout(r, 100));
  const list = await go("GET", "/notifications", null, { uid: "ada" });
  ok("students get it as a push and in their notifications", sent.length === 4 && list.data.items.length === 1 && /New class/.test(JSON.stringify(list.data.items[0])), [sent.length, list]);

  // Materials
  const pdf = `${FILES}notes/a.pdf`, ppt = `${FILES}notes/b.pptx`, xls = `${FILES}notes/c.xlsx`, vid = "https://courses.excelacademyonline.com/wp-content/uploads/2026/12/a.mp4";
  const item = (i, url) => ({ id: i, title: i, medias: [{ type: "file", url }] });
  box.store.courses = {
    c1: { title: "C1", status: 1, price: 5, lesson: [{ session_id: "s1", session_name: "Week 1", content: [item("v", vid), item("p", pdf), item("t", ppt), item("x", xls)] }, { session_id: "s2", session_name: "Week 2", content: [] }] },
    c2: { title: "C2", status: 1, price: 5, lesson: [{ session_id: "s1", content: [item("t", ppt)] }] },
  };
  box.store.enrollments = { ada_c1: { student_id: "ada", course_id: "c1", status: "active" } };
  course._resetCatalogueCache();
  const files = async (uid) => (await go("GET", "/course/c1", null, { uid })).courseDetails.materials;
  const mine = await files("ada");
  ok("PowerPoint and Excel files are course materials", mine.map((m) => m.kind).join() === "pdf,slides,sheet" && mine[1].url === ppt, mine);
  ok("someone who has not paid gets no links", !JSON.stringify(await files("bola")).includes("http"));
  const del = (contentId, url) => go("DELETE", "/course/c1/materials", { sessionId: "s1", contentId, url });
  calls.length = 0;
  const gone = await del("p", pdf);
  ok("staff can delete one, and students stop seeing it", gone.code === 200 && (await files("ada")).length === 2, gone);
  ok("its file is removed from the server", calls.length === 1 && calls[0].method === "DELETE" && JSON.parse(calls[0].body).path === "app-files/notes/a.pdf", calls.map(String));
  ok("deleting it again says it is gone", (await del("p", pdf)).code === 404);
  ok("a video can't be deleted this way", (await del("v", vid)).code === 400);
  calls.length = 0;
  ok("a file another course uses is kept on the server", (await del("t", ppt)).code === 200 && calls.length === 0);
  ok("the video is still there", box.store.courses.c1.lesson[0].content.map((i) => i.id).join() === "v,x");

  // Topics and course details
  ok("topics can be reordered", (await go("PATCH", "/course/c1/reorder", { order: ["s2", "s1"] })).code === 200 && box.store.courses.c1.lesson[0].session_id === "s2");
  await go("PATCH", "/course/c1/edit", { creator: "Jane Doe, ACA", description: "All you need" });
  const seen = (await go("GET", "/course/c1", null, { uid: "ada" })).courseDetails;
  ok("instructor and description reach students at once", seen.creator === "Jane Doe, ACA" && seen.description === "All you need", seen);

  // Deleting a course: which videos may go with it
  const v = (n) => `https://courses.excelacademyonline.com/wp-content/uploads/2026/12/${n}.mp4`;
  const with_ = (...n) => ({ title: "D", status: 1, lesson: [{ session_id: "s", content: n.map((x) => item(x, v(x))).concat(item("doc", pdf)) }] });
  Object.assign(box.store.courses, { d1: with_("one", "both"), d2: with_("both", "two"), d3: with_("three") });
  box.store.enrollments.x = { student_id: "ada", course_id: "d2" };
  box.store.studentRecovery = { old: { courseIds: ["d3"] } };
  course._resetCatalogueCache();
  const check = async (i) => (await go("GET", `/course/${i}/delete-check`)).data;
  const d1 = await check("d1"), d2 = await check("d2"), d3 = await check("d3");
  ok("only videos no other course uses are offered", d1.videos.join() === "2026/12/one.mp4" && d1.shared === 1 && d1.students === 0, d1);
  ok("none when someone paid for the course", d2.videos.length === 0 && d2.students === 1, d2);
  ok("none when an old student is still to get it back", d3.videos.length === 0 && d3.returning === 1, d3);

  // Deleting lessons and sections, and the preview video
  Object.assign(box.store.courses, { e1: { title: "E", status: 1, lesson: [{ session_id: "s", content: [item("x1", v("x1")), item("x2", v("x2")), item("one", v("both"))] }, { session_id: "z", content: [item("z", v("z"))] }] } });
  course._resetCatalogueCache();
  const cut = (b) => go("DELETE", "/course/e1/lessons", b);
  const left = () => box.store.courses.e1.lesson.map((l) => l.content.map((x) => x.id).join("")).join("|");
  ok("a stale list can't delete the wrong lesson", (await cut({ sessionId: "s", index: 0, contentId: "x2" })).code === 409 && left() === "x1x2one|z");
  const cut1 = await cut({ sessionId: "s", index: 0, contentId: "x1" });
  ok("a lesson can be deleted, and its unused video is named", cut1.data.videos.join() === "2026/12/x1.mp4" && left() === "x2one|z", cut1);
  ok("a video another course uses is not named", (await cut({ sessionId: "s", index: 1, contentId: "one" })).data.videos.length === 0 && left() === "x2|z");
  ok("only our own videos can be the preview", (await go("PATCH", "/course/e1/edit", { previewVideo: "https://evil/x.mp4" })).code === 400);
  await go("PATCH", "/course/e1/edit", { previewVideo: v("x2") });
  const guest = await go("GET", "/course/e1", null, { uid: "bola" });
  ok("anyone can watch the preview, and nothing else", guest.courseDetails.previewVideo === v("x2") && !JSON.stringify(guest.courseDetails.lessons).includes("http"), guest);
  ok("the preview's file is still in use when its lesson goes", (await cut({ sessionId: "s", index: 0, contentId: "x2" })).data.videos.length === 0);
  ok("a whole section can be deleted", (await cut({ sessionId: "z" })).data.videos.join() === "2026/12/z.mp4" && left() === "");
  await go("PATCH", "/course/e1/edit", { previewVideo: "" });
  ok("the preview can be taken off", (await go("GET", "/course/e1", null, { uid: "bola" })).courseDetails.previewVideo === "");

  // Programmes
  ok("a programme can be created", (await go("POST", "/programmes", { code: "PMP", label: "Project Management", levels: ["One"] })).code === 201);
  ok("and edited, and students' lists follow", (await go("PATCH", "/programmes/PMP", { label: "Project Management Professional" })).code === 200 && (await go("GET", "/programmes")).data.some((p) => p.code === "PMP" && /Professional/.test(p.label)));

  // Coupons
  const cp = await go("POST", "/coupons", { code: "save10", type: "percent", value: 10 });
  const chk = await go("POST", "/coupons/check", { code: "SAVE10", total: 50000 }, { uid: "ada" });
  ok("a coupon takes its share off", cp.code < 300 && /5000/.test(JSON.stringify(chk)), [cp, chk]);
  ok("a wrong coupon is refused", (await go("POST", "/coupons/check", { code: "NOPE", total: 50000 }, { uid: "ada" })).code === 400);

  console.log(fails ? `\n${fails} failed` : "\nAll client-list checks passed");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
