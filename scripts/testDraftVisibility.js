/** Drafts: staff see them in the course list, nobody else can reach them. */
const Module = require("module");
const rows = {
  live: { title: "Live", status: 1, level: "L1", programId: "p", lesson: [{ content: [{ url: "secret" }] }], quiz: [1], exams: [1] },
  draft: { title: "Draft", status: 0, level: "L1", programId: "p", lesson: [] },
  gone: { title: "Gone", status: 0, level: "L1", programId: "p", dateDeleted: "yesterday" },
};
const docs = () => Object.entries(rows).map(([id, d]) => ({ id, data: () => ({ id, ...d }) }));
const snap = () => ({ empty: false, docs: docs(), forEach: (f) => docs().forEach(f) });
let reads = 0;
const load = Module._load;
Module._load = function (req, ...rest) {
  if (/firebaseadminvar$/.test(req)) return { db: { collection: () => ({ get: async () => (reads++, snap()), doc: () => ({ get: async () => ({ exists: false }) }) }) } };
  if (/adminFirestore$/.test(req)) return { getFirestore: () => ({}), collection: () => ({}), query: () => ({}), where: () => ({}), getDocs: async () => snap() };
  if (/courseRepository$/.test(req)) return { source: "firestore", _toApiShape: (d) => ({ _id: d.id, ...d.data() }), findById: async (id) => rows[id] && { _id: id, id, ...rows[id] } };
  if (/ownership$/.test(req)) return { ownsCourse: async (uid) => uid === "owner", ownedCourseIds: async () => [] };
  if (/discover\.controller$/.test(req)) return { _resetCache() {} };
  if (/encryptVideo$|decryptVideo$|\.model$|\.schema$/.test(req)) return {};
  return load.call(this, req, ...rest);
};
const c = require("../controllers/course.controller");

let fails = 0;
const ok = (name, pass) => { console.log(`${pass ? "  ok  " : " FAIL "} ${name}`); if (!pass) fails++; };
const call = (fn, req) => new Promise((done) => {
  const res = { code: 200, status(n) { this.code = n; return this; }, json(b) { done({ code: this.code, ...b }); } };
  fn({ query: { user_id: "a", level: "L1", program_id: "p", title: "x" }, params: {}, ...req }, res, (e) => done({ code: e.statusCode || 500, message: e.message }));
});
const titles = (r) => (r.data || []).map((x) => x.title).join();

(async () => {
  for (const fn of ["getAllCourses", "getAllCoursesViaLevel", "getAllProgramsCourses", "searchCourses"]) {
    const staff = await call(c[fn], { role: "admin" });
    const out = await call(c[fn], {});
    const student = await call(c[fn], { role: "student", uid: "s" });
    if (fn !== "searchCourses") ok(`${fn}: staff see the draft, not the deleted course`, titles(staff) === "Live,Draft");
    ok(`${fn}: visitors and students get only the published course`, titles(out) === "Live" && titles(student) === "Live");
    ok(`${fn}: no lessons or answers for them`, !/secret|"quiz"|"exams"/.test(JSON.stringify([out.data, student.data])));
  }
  const details = (id, who) => call(c.GetCourseDetails, { params: { courseId: id }, ...who });
  ok("a draft's page is closed to visitors and students", (await details("draft", {})).code === 403 && (await details("draft", { uid: "s", role: "student" })).code === 403);
  ok("a draft's page opens for staff, and a hidden course for its owner", (await details("draft", { uid: "a", role: "admin" })).code === 200 && (await details("draft", { uid: "owner", role: "student" })).code === 200);
  ok("a published course's page opens for anyone", (await details("live", {})).code === 200);
  const before = reads;
  c._resetCatalogueCache();
  await call(c.getAllCourses, { role: "admin" });
  ok("a change to courses refreshes the staff list at once", reads === before + 1);
  console.log(fails ? `\n${fails} failed` : "\nAll draft checks passed");
  process.exit(fails ? 1 : 0);
})();
