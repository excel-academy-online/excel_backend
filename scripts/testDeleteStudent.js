/**
 * Staff deleting a student, against an in-memory Firestore stand-in.
 * The rule that matters: whoever paid gets their courses back on signing up
 * again with the same email, and orders are never touched.
 */
const assert = require("assert");
const Module = require("module");

const store = {
  users: { u1: { email: "Ada@Example.com" }, auto9: { id: "old1", email: "old@example.com" }, boss: { email: "boss@x.com" }, noemail: { name: "x" }, clash: { email: "taken@example.com" } },
  enrollments: {
    u1_c1: { student_id: "u1", course_id: "c1", status: "active" },
    rnd: { student_id: "u1", course_id: "c2" },
    noemail_c1: { student_id: "noemail", course_id: "c1", status: "active" },
    clash_c1: { student_id: "clash", course_id: "c1", status: "active" },
    other_c1: { student_id: "other", course_id: "c1", status: "active" },
  },
  courses: { c1: { title: "One" }, c2: { title: "Two" }, c3: { title: "Three" } },
  orders: { ref1: { uid: "u1", amount: 100 } },
  studentRecovery: {
    ada_example_com: { email: "ada@example.com", courseIds: ["c3"], orderIds: ["214"], claimedByUid: "u1" },
    taken_example_com: { email: "taken@example.com", courseIds: ["c1"], claimedByUid: "other" },
  },
};
const logins = {
  u1: { email: "ada@example.com" }, boss: { email: "boss@x.com", customClaims: { role: "admin" } },
  noemail: {}, clash: { email: "taken@example.com" },
};
const col = (name) => (store[name] = store[name] || {});
const ref = (name, id) => ({
  id, name,
  get: async () => snap(name, id),
  delete: async () => { delete col(name)[id]; },
  set: async (v, o) => { col(name)[id] = { ...(o && o.merge ? col(name)[id] : {}), ...v }; },
  collection: (sub) => collection(`${name}/${id}/${sub}`),
});
const snap = (name, id) => ({ id, exists: !!col(name)[id], ref: ref(name, id), data: () => col(name)[id] });
const collection = (name) => ({
  doc: (id) => ref(name, id),
  get: async () => ({ docs: Object.keys(col(name)).map((id) => snap(name, id)) }),
  where: (f, _op, v) => ({ get: async () => ({ docs: Object.keys(col(name)).filter((id) => col(name)[id][f] === v).map((id) => snap(name, id)) }) }),
});
const db = {
  collection,
  getAll: async (...refs) => refs.map((r) => snap(r.name, r.id)),
  batch: () => { const ops = []; return { set: (r, v, o) => ops.push(() => r.set(v, o)), commit: async () => { for (const o of ops) await o(); } }; },
};
const auth = {
  getUser: async (uid) => { if (!logins[uid]) throw Object.assign(new Error("gone"), { code: "auth/user-not-found" }); return logins[uid]; },
  deleteUser: async (uid) => { delete logins[uid]; },
};
const load = Module._load;
Module._load = function (req) {
  if (req.includes("firebaseadminvar")) return { db, auth, admin: {} };
  if (req.includes("student.controller")) return { clearStudentsCache() {} };
  if (req.includes("notification.controller")) return { notify: async () => {} };
  return load.apply(this, arguments);
};
const { AdminDeleteStudent } = require("../controllers/deleteAccount.controller");
const { ClaimRecovery } = require("../controllers/recovery.controller");
const run = (fn, req) => new Promise((resolve) => {
  const res = { status(c) { this.code = c; return this; }, json(body) { resolve({ code: this.code, body }); } };
  fn(req, res, (err) => resolve({ err }));
});
const del = (uid) => run(AdminDeleteStudent, { uid: "staff", params: { uid } });

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log("PASS ", name); }
  catch (e) { failed++; console.log("FAIL ", name, "\n     ", e.message); }
}

(async () => {
  await test("removes the login, profile and enrolments but not the order", async () => {
    const r = await del("u1");
    assert.strictEqual(r.code, 200, r.err && r.err.message);
    assert.ok(!logins.u1 && !store.users.u1 && !store.enrollments.u1_c1 && !store.enrollments.rnd);
    assert.ok(store.orders.ref1);
    assert.ok(store.enrollments.other_c1, "another student's course was removed");
  });
  await test("signing up again with the same email gives every course back", async () => {
    const r = await run(ClaimRecovery, { uid: "u1new", user: { email: "ada@example.com", email_verified: true } });
    assert.strictEqual(r.code, 200, r.err && r.err.message);
    assert.deepStrictEqual(["c1", "c2", "c3"].map((c) => store.enrollments[`u1new_${c}`].status), ["active", "active", "active"]);
    assert.deepStrictEqual(store.studentRecovery.ada_example_com.orderIds, ["214"]);
  });
  await test("an older record without a login can be deleted", async () => {
    assert.strictEqual((await del("old1")).code, 200);
    assert.ok(!store.users.auto9);
  });
  const refused = async (uid, code) => {
    const before = JSON.stringify([store, logins]);
    assert.strictEqual((await del(uid)).err.statusCode, code);
    assert.strictEqual(JSON.stringify([store, logins]), before, "something was changed");
  };
  await test("staff accounts are refused", () => refused("boss", 403));
  await test("your own account is refused", () => refused("staff", 400));
  await test("an unknown student is a 404", () => refused("ghost", 404));
  await test("courses but no email is refused", () => refused("noemail", 409));
  await test("courses claimed by another account are refused", () => refused("clash", 409));

  console.log(`\n${passed}/${passed + failed} checks passed.`);
  process.exit(failed ? 1 : 0);
})();
