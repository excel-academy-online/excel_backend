/** Firestore is read once and shared, stays correct after a change, and survives an outage. */
const { remember, forget, _clear } = require("../utils/readCache");
let fails = 0;
const ok = (name, pass) => { console.log(`${pass ? "  ok  " : " FAIL "} ${name}`); if (!pass) fails++; };
(async () => {
  let n = 0;
  const read = async () => ++n;
  await Promise.all([1, 2, 3].map(() => remember("a:1", 1000, read)));
  ok("several people asking at once is one read", n === 1 && (await remember("a:1", 1000, read)) === 1);
  forget("a:");
  ok("a change is seen straight away", (await remember("a:1", 1000, read)) === 2);
  let done;
  forget("a:");
  const slow = remember("a:1", 1000, () => new Promise((r) => (done = r)));
  forget("a:"); done("old"); await slow;
  ok("something changed during a read is not kept", (await remember("a:1", 1000, read)) === 3);
  forget("a:");
  const down = async () => { throw Object.assign(new Error("8 RESOURCE_EXHAUSTED: Quota exceeded."), { code: 8 }); };
  ok("the last copy is served when the daily limit is reached", (await remember("a:1", 1000, down)) === 3);
  ok("with no copy the error is reported", await remember("b:1", 1000, down).then(() => false, () => true));
  ok("a real mistake is not hidden", await remember("a:1", 1000, async () => { throw new Error("bug"); }).then(() => false, () => true));
  _clear();

  // One course changing costs one read, not the whole list.
  const Module = require("module");
  const { db, box } = require("./fakeFirestore");
  const load = Module._load;
  Module._load = function (req, ...rest) { return /firebaseadminvar$/.test(req) ? { db, admin: {} } : load.call(this, req, ...rest); };
  let whole = 0, single = 0, off = false;
  const real = db.collection;
  const hit = () => { if (off) throw Object.assign(new Error("Quota exceeded"), { code: 8 }); };
  db.collection = (p) => { const c = real(p); return { ...c, get: async () => { hit(); whole++; return c.get(); }, doc: (id) => { const d = c.doc(id); return { ...d, get: async () => { hit(); single++; return d.get(); } }; } }; };
  const lists = require("../utils/bigLists");
  box.store.courses = { a: { title: "A" }, b: { title: "B" }, d: { title: "D" } };
  const titles = async () => (await lists.courseDocs()).map((x) => x.data().title).join("");
  await titles();
  box.store.courses.b = { title: "B2" }; lists.courseChanged("b");
  ok("a changed course is seen for one read", (await titles()) === "AB2D" && whole === 1 && single === 1);
  box.store.courses.c = { title: "C" }; lists.courseChanged("c");
  ok("a new course appears in its place", (await titles()) === "AB2CD" && whole === 1);
  delete box.store.courses.a; lists.courseChanged("a");
  ok("a deleted course goes", (await titles()) === "B2CD" && whole === 1);
  box.store.courses.b = { title: "B3" }; lists.courseChanged("b"); off = true;
  ok("the list still works when the daily limit is reached", (await titles()) === "B2CD");
  off = false;
  ok("and catches up afterwards", (await titles()) === "B3CD" && whole === 1);
  lists.courseChanged("nope");
  const again = await titles();
  ok("an id that is no course reads everything again", ["B3", "C", "D"].every((t) => again.includes(t)) && whole === 2);

  const { courseIdOf } = require("../utils/forgetOnChange");
  ok("the changed course is found in the request", courseIdOf("/api/course/wp-21/lessons") === "wp-21" && courseIdOf("/api/course/deleteCourse/wp-9") === "wp-9" && courseIdOf("/api/course/uploadSessionContent", { course_id: "wp-3" }) === "wp-3" && courseIdOf("/api/course/programmes") === null);
  process.exit(fails ? 1 : 0);
})();
