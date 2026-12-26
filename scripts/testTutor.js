#!/usr/bin/env node
/** Tests for the AI tutor, chat attachments, staff alerts and group unread counts. */
const assert = require("assert");
const Module = require("module");
const { db, box } = require("./fakeFirestore");

const results = [];
const test = async (name, fn) => {
  try { await fn(); results.push(true); console.log(`PASS  ${name}`); }
  catch (e) { results.push(false); console.log(`FAIL  ${name}\n      ${e.stack}`); }
};
const FieldValue = { serverTimestamp: () => Date.now(), increment: (n) => n };
const admin = { firestore: { FieldValue }, messaging: () => ({ sendEachForMulticast: async () => ({ responses: [] }) }) };
const auth = { listUsers: async () => ({ users: [{ uid: "boss", customClaims: { role: "admin" } }, { uid: "ada" }] }) };
const load = Module._load;
Module._load = function (r, ...a) {
  return r.includes("firebaseadminvar") ? { db, admin, auth, bucket: {} } : load.call(this, r, ...a);
};
const ai = require("../controllers/aiTutor.controller");
const chat = require("../controllers/chat.controller");
const groups = require("../controllers/studentCommunity.controller");

const call = (h, req) => new Promise((resolve) => {
  const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, data: b.data }); }, set() {}, send(b) { resolve({ code: this.code, body: b }); } };
  h({ query: {}, params: {}, body: {}, uid: "ada", role: "student", user: { name: "Ada" }, protocol: "https", get: () => "api.test", ...req }, res, (error) => resolve({ error }));
});
const fails = (r, code) => { assert(r.error, "expected an error"); assert.strictEqual(r.error.statusCode, code, r.error.message); };

let sent; let say; let boom; let stop;
ai._setClient({ beta: { messages: { create: async (p) => {
  sent = p;
  if (boom) throw new Error("down");
  return { model: "claude-opus-5-6", stop_reason: stop, content: [{ type: "thinking", thinking: "" }, { type: "text", text: say }], usage: { input_tokens: 1000, output_tokens: 500 } };
} } } });

function seed() {
  say = "Depreciation spreads the cost.\n\nSOURCE: Non-current assets"; boom = false; stop = "end_turn"; sent = null;
  box.store = {
    courses: { c1: { title: "Financial Accounting", description: "FA", lesson: [{ content: [{ id: "m1", title: "Non-current assets" }, { id: "m2", title: "Leases" }] }] }, c2: { title: "Tax" } },
    courseNotes: { c1: { general: "", lessons: { m1: "NOTE-ONE", m2: "NOTE-TWO" } } },
    enrollments: { ada_c1: { student_id: "ada", course_id: "c1" } },
    users: { ada: { name: "Ada" }, bola: { name: "Bola" } },
    communities: { g1: { title: "FA group", status: "published", allow_replies: true, members: ["ada", "bola"], msg: [] } },
  };
}
const day = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 10);
const ask = (body, more) => call(ai.Ask, { body, ...more });
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString("base64");

(async () => {
  await test("answers from the notes of the lesson being watched", async () => {
    seed();
    const r = await ask({ question: "What is it?", context: { courseId: "c1", lesson: "Non-current assets", at: 466 } });
    if (r.error) throw r.error;
    assert.strictEqual(r.data.answer.text, "Depreciation spreads the cost.");
    assert.strictEqual(r.data.answer.source, "Non-current assets");
    assert.strictEqual(r.data.left, 19);
    assert(sent.system[1].text.includes("NOTE-ONE") && !sent.system[1].text.includes("NOTE-TWO"));
    assert(sent.system[1].cache_control);
    assert(sent.messages[0].content.includes("07:46"));
    const s = await call(ai.Status, {});
    assert.deepStrictEqual(s.data.messages.map((m) => m.role), ["user", "assistant"]);
    assert(s.data.allowed && s.data.on);
  });
  await test("earlier questions are sent along", async () => {
    await ask({ question: "And the next step?" });
    assert.deepStrictEqual(sent.messages.map((m) => m.role), ["user", "assistant", "user"]);
  });
  await test("never says 'from the notes' for a course without notes", async () => {
    seed(); delete box.store.courseNotes;
    assert.strictEqual((await ask({ question: "Q", context: { courseId: "c1" } })).data.answer.source, null);
  });
  await test("not sure is passed on", async () => {
    seed(); say = "I am not sure of the current rate.\nUNSURE";
    const a = (await ask({ question: "Q" })).data.answer;
    assert(a.unsure); assert.strictEqual(a.text, "I am not sure of the current rate.");
  });
  await test("only students with a course; only for a course they own", async () => {
    seed();
    fails(await ask({ question: "Q", context: { courseId: "c2" } }), 403);
    fails(await ask({ question: "Q" }, { uid: "bola" }), 403);
    assert.strictEqual(sent, null, "nothing was spent");
    assert.strictEqual((await call(ai.Status, { uid: "bola" })).data.allowed, false);
  });
  await test("daily limit, back again the next day", async () => {
    seed(); box.store.aiChats = { ada: { days: { [day()]: 20 } } };
    fails(await ask({ question: "Q" }), 429);
    box.store.aiChats = { ada: { days: { "2020-01-01": 20 } } };
    assert.strictEqual((await ask({ question: "Q" })).data.left, 19);
  });
  await test("monthly cap stops everyone, and spend is counted", async () => {
    seed();
    await ask({ question: "Q" });
    const m = day().slice(0, 7);
    assert(Math.abs(box.store.aiUsage[m].usd - 0.014) < 1e-9);
    box.store.aiUsage[m].usd = 20; sent = null;
    fails(await ask({ question: "Q" }), 503);
    assert.strictEqual(sent, null);
    assert.strictEqual((await call(ai.Status, {})).data.on, false);
  });
  await test("a failed or refused answer does not use up a question", async () => {
    seed(); boom = true;
    fails(await ask({ question: "Q" }), 502);
    boom = false; stop = "refusal";
    fails(await ask({ question: "Q" }), 502);
    const s = (await call(ai.Status, {})).data;
    assert.strictEqual(s.left, 20); assert.strictEqual(s.messages.length, 0);
  });
  await test("helpful is saved on your own answer only", async () => {
    seed();
    const { answer, question } = (await ask({ question: "Q" })).data;
    assert.strictEqual((await call(ai.Helpful, { params: { id: answer.id }, body: { helpful: false } })).data.helpful, false);
    fails(await call(ai.Helpful, { params: { id: question.id }, body: { helpful: true } }), 404);
    fails(await call(ai.Helpful, { uid: "bola", params: { id: answer.id }, body: { helpful: true } }), 404);
  });
  await test("staff save notes; too much is refused, not cut", async () => {
    seed();
    const save = (b) => call(ai.SaveNotes, { uid: "boss", role: "admin", params: { courseId: "c1" }, body: b });
    assert.strictEqual((await save({ general: "abc", lessons: { m1: "x", m2: " " } })).data.size, 4);
    fails(await save({ general: "x".repeat(60001) }), 413);
    assert.strictEqual((await call(ai.GetNotes, { params: { courseId: "c1" } })).data.lessons[0].notes, "x");
  });

  const send = (body, more) => call(chat.SendMessage, { params: { studentUid: "ada" }, body, ...more });
  const list = async () => (await call(chat.ListMessages, { params: { studentUid: "ada" } })).data.messages;
  await test("a photo with no words, and what was being watched", async () => {
    seed();
    const r = await send({ attachment: JPEG, fileName: "page.jpg", context: { lesson: "Leases", at: 12.7, junk: "x" } });
    if (r.error) throw r.error;
    const [m] = await list();
    assert.strictEqual(m.attachment.kind, "image");
    assert.deepStrictEqual(m.context, { lesson: "Leases", at: 12 });
    assert.strictEqual(box.store.conversations.ada.lastMessage, "Sent a photo");
    const id = m.attachment.url.split("/").pop();
    assert((await call(groups.GetMedia, { params: { id } })).body.length > 0);
  });
  await test("other files and empty messages are refused", async () => {
    fails(await send({ attachment: Buffer.from("MZ exe").toString("base64") }), 400);
    fails(await send({ body: " " }), 400);
  });
  await test("staff are alerted once until they read it", async () => {
    seed();
    await send({ body: "Help" }); await send({ body: "Please" });
    const items = () => Object.values(box.store["notifications/boss/items"] || {});
    assert.strictEqual(items().length, 1);
    assert.strictEqual(items()[0].data.studentUid, "ada");
    assert.strictEqual(box.store["notifications/ada/items"], undefined);
  });

  await test("groups show the last message and what is unread", async () => {
    seed();
    const g = async (uid) => (await call(groups.ListGroups, { uid })).data[0];
    const post = (uid, body) => call(groups.PostMessage, { uid, params: { id: "g1" }, body });
    await call(groups.ListMessages, { params: { id: "g1" } });
    box.store.communityReads.ada.g1 = "2020-01-01T00:00:00Z";
    await post("bola", { text: "Hello" });
    await post("bola", { attachment: JPEG });
    const a = await g("ada");
    assert.deepStrictEqual(a.lastMessage, { name: "Bola", text: "Sent a photo", mine: false });
    assert.strictEqual(a.unread, 2);
    assert.strictEqual((await g("bola")).unread, 0);
    await call(groups.ListMessages, { params: { id: "g1" } });
    assert.strictEqual((await g("ada")).unread, 0);
  });

  await test("a message can be reported once; staff hear about it", async () => {
    seed();
    const { data } = await call(groups.PostMessage, { uid: "bola", params: { id: "g1" }, body: { text: "Buy my notes" } });
    const report = (uid) => call(groups.ReportMessage, { uid, params: { id: "g1", messageId: data.id } });
    assert(!(await report("ada")).error); await report("ada");
    fails(await report("bola"), 400);
    assert.strictEqual(Object.keys(box.store["notifications/boss/items"]).length, 1);
  });

  await test("staff see reported messages, keep one or delete it", async () => {
    seed();
    const post = async (text) => (await call(groups.PostMessage, { uid: "bola", params: { id: "g1" }, body: { text } })).data.id;
    const [a, b] = [await post("Buy my notes"), await post("Call me")];
    for (const id of [a, b]) await call(groups.ReportMessage, { params: { id: "g1", messageId: id }, body: { reason: "Spam" } });
    const list = async () => { const r = await call(groups.ListReports, { uid: "boss", role: "admin" }); if (r.error) throw r.error; return r.data; };
    const rows = await list();
    assert.strictEqual(rows.length, 2);
    assert.strictEqual(rows[0].senderName, "Bola");
    assert.strictEqual(rows[0].reports[0].reason, "Spam");
    await call(groups.DismissReport, { uid: "boss", role: "admin", params: { messageId: a } });
    assert.deepStrictEqual((await list()).map((r) => r.id), [b]);
    fails(await call(groups.DeleteMessage, { uid: "ada", params: { id: "g1", messageId: b } }), 404);
    const gone = await call(groups.DeleteMessage, { uid: "boss", role: "admin", params: { id: "g1", messageId: b } });
    assert(!gone.error, gone.error && gone.error.message);
    assert.strictEqual((await list()).length, 0);
    assert.strictEqual(box.store.communities.g1.msg.length, 1);
    assert.deepStrictEqual(Object.keys(box.store.messageReports || {}), []);
  });

  const bad = results.filter((r) => !r).length;
  console.log(`\n${results.length - bad}/${results.length} checks passed.`);
  process.exit(bad ? 1 : 0);
})();
