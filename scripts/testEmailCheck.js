/**
 * Confirming an email with a code, and what is locked until it is confirmed.
 * Firestore, Firebase Auth and the email service are in-memory stand-ins.
 */
const assert = require("assert");
const Module = require("module");

const store = {};
const col = (c) => (store[c] = store[c] || {});
const ref = (c, id) => ({
  id, _c: c,
  get: async () => ({ id, exists: !!col(c)[id], ref: ref(c, id), data: () => col(c)[id] }),
  set: async (v, o) => { col(c)[id] = { ...(o && o.merge ? col(c)[id] : {}), ...v }; },
});
let chain = Promise.resolve();
const db = {
  collection: (c) => ({
    doc: (id) => ref(c, id),
    where: () => ({ get: async () => ({ docs: [] }) }),
  }),
  getAll: async (...rs) => Promise.all(rs.map((r) => r.get())),
  batch: () => { const ops = []; return { set: (r, v, o) => ops.push([r, v, o]), commit: async () => { for (const [r, v, o] of ops) await r.set(v, o); } }; },
  // One at a time, like Firestore's own conflict handling.
  runTransaction: (fn) => {
    const run = chain.then(async () => {
      const ops = [];
      const out = await fn({ get: (r) => r.get(), set: (r, v, o) => ops.push([r, v, o]) });
      for (const [r, v, o] of ops) await r.set(v, o);
      return out;
    });
    chain = run.catch(() => {});
    return run;
  },
};
const people = {};
const auth = { getUser: async (uid) => ({ ...people[uid] }), updateUser: async (uid, v) => Object.assign(people[uid], v) };
let paid = 0;
const load = Module._load;
Module._load = function (req) {
  if (req.includes("firebaseadminvar")) return { db, auth, admin: {}, serviceAccount: { private_key: "test-key" } };
  if (req.includes("notification.controller")) return { notify: async () => {} };
  if (req === "axios") return { create: () => ({ post: async () => { paid++; return { data: { data: { authorization_url: "x", access_code: "y" } } }; } }) };
  return load.apply(this, arguments);
};
let mails = [], mailOk = true;
global.fetch = async (url, o) => { if (mailOk) mails.push(JSON.parse(o.body)); return { ok: mailOk, status: mailOk ? 200 : 500, text: async () => "no" }; };
process.env.PAYSTACK_SECRET_KEY = "sk_test_x";
const mailOn = (on) => { process.env.RESEND_API_KEY = on ? "k" : ""; process.env.MAIL_FROM = on ? "a@b.c" : ""; };

const c = require("../controllers/emailCheck.controller");
const rec = require("../controllers/recovery.controller");
const pay = require("../controllers/payment.controller");
const run = (fn, uid, body = {}) => new Promise((resolve) => {
  const res = { status(x) { this.code = x; return this; }, json(b) { resolve({ code: this.code, body: b }); } };
  fn({ uid, role: "student", body, headers: {}, get: () => "", user: { email: people[uid].email, email_verified: false } }, res, (err) => resolve({ code: err.statusCode, err }));
});
const realNow = Date.now; let shift = 0; Date.now = () => realNow() + shift;
const later = (s) => { shift += s * 1000; };
const lastCode = () => mails[mails.length - 1].text.match(/\d{6}/)[0];
const wrong = () => (lastCode() === "111111" ? "222222" : "111111");
const reset = () => {
  for (const k of Object.keys(store)) delete store[k];
  Object.assign(store, {
    courses: { c1: { title: "Taxation", price: 100, lesson: [{ content: [{ medias: [{ type: "video", url: "v" }] }] }] }, c2: { title: "Audit", price: 100, lesson: [{ content: [{ medias: [{ type: "video", url: "v" }] }] }] } },
    studentRecovery: { ada_x_com: { email: "ada@x.com", courseIds: ["c1"] }, a_b_x_com: { email: "a.b@x.com", courseIds: ["c1"] } },
  });
  people.u = { email: "ada@x.com", emailVerified: false };
  people.v = { email: "a_b@x.com", emailVerified: true };
  mails = []; mailOk = true; mailOn(true); paid = 0;
};

let ok = 0, bad = 0;
async function test(name, fn) {
  reset();
  try { await fn(); ok++; console.log("PASS ", name); } catch (e) { bad++; console.log("FAIL ", name, "\n     ", e.message); }
}

(async () => {
  await test("a stranger cannot take courses, or see what they are, before confirming", async () => {
    const claim = await run(rec.ClaimRecovery, "u");
    assert.strictEqual(claim.code, 403);
    assert.strictEqual(claim.body.code, "email_not_confirmed");
    assert.ok(!Object.keys(col("enrollments")).length);
    const look = await run(rec.CheckRecovery, "u");
    assert.strictEqual(look.body.data.needsEmailCheck, true);
    assert.deepStrictEqual(look.body.data.courses, []);
  });
  await test("the right code confirms the email and gives the courses back", async () => {
    const s = await run(c.Send, "u");
    assert.strictEqual(s.body.data.method, "code");
    assert.strictEqual(mails[0].to[0], "ada@x.com");
    assert.ok(!JSON.stringify(s.body).includes(lastCode()), "code leaked in the answer");
    assert.ok(!JSON.stringify(store.emailCodes).includes(lastCode()), "code stored in plain text");
    assert.strictEqual((await run(c.Verify, "u", { code: lastCode() })).code, 200);
    assert.strictEqual((await run(rec.ClaimRecovery, "u")).code, 200);
    assert.ok(store.enrollments.u_c1);
  });
  await test("a code works once", async () => {
    await run(c.Send, "u"); const code = lastCode();
    await run(c.Verify, "u", { code });
    assert.strictEqual((await run(c.Verify, "u", { code })).code, 400);
  });
  await test("five wrong tries lock the code, even sent together", async () => {
    await run(c.Send, "u");
    await Promise.all(Array.from({ length: 20 }, () => run(c.Verify, "u", { code: wrong() })));
    assert.strictEqual(store.emailCodes.u.tries, 5);
    assert.strictEqual((await run(c.Verify, "u", { code: lastCode() })).code, 400);
    assert.strictEqual(people.u.emailVerified, false);
  });
  await test("a code expires after 10 minutes", async () => {
    await run(c.Send, "u"); later(601);
    assert.match((await run(c.Verify, "u", { code: lastCode() })).err.message, /expired/);
  });
  await test("a code for one email does not confirm a different one", async () => {
    await run(c.Send, "u"); people.u.email = "victim@x.com";
    assert.strictEqual((await run(c.Verify, "u", { code: lastCode() })).code, 400);
  });
  await test("two taps send one email, and 10 a day is the limit", async () => {
    const r = await Promise.all([run(c.Send, "u"), run(c.Send, "u")]);
    assert.deepStrictEqual(r.map((x) => x.code).sort(), [200, 429]);
    for (let i = 0; i < 12; i++) { later(31); await run(c.Send, "u"); }
    assert.strictEqual(mails.length, 10);
    later(86400);
    assert.strictEqual((await run(c.Send, "u")).code, 200);
  });
  await test("a failed email can be tried again at once", async () => {
    mailOk = false; assert.strictEqual((await run(c.Send, "u")).code, 502);
    mailOk = true; assert.strictEqual((await run(c.Send, "u")).code, 200);
  });
  await test("without an email service, Firebase's link is used", async () => {
    mailOn(false);
    assert.strictEqual((await run(c.Send, "u")).body.data.method, "link");
    people.u.emailVerified = true; // the student opened the link; the token is still old
    assert.strictEqual((await run(rec.ClaimRecovery, "u")).code, 200);
  });
  await test("nobody pays twice: an old purchase asks for confirmation instead", async () => {
    const r = await run(pay.InitializePayment, "u", { courseIds: ["c1"] });
    assert.strictEqual(r.code, 409, r.err && r.err.message);
    assert.strictEqual(r.body.code, "email_not_confirmed");
    assert.strictEqual(paid, 0);
  });
  await test("similar addresses do not share purchases", async () => {
    assert.strictEqual((await run(rec.ClaimRecovery, "v")).code, 404);
  });
  console.log(`\n${ok} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})();
