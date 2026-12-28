#!/usr/bin/env node
/** Links the API hands out must never use onrender.com: some networks block it. */
const assert = require("assert");
const http = require("http");
const Module = require("module");
const express = require("express");

const OLD = "https://excel-academy-api-deic.onrender.com", SITE = "https://www.excelacademyonline.com";
process.env.PUBLIC_BASE_URL = OLD; // as it is set on the live server
const store = {}, auth = {};
const db = { collection: (c) => ({ doc: (id) => ({
  async get() { const d = store[`${c}/${id}`]; return { exists: !!d, data: () => d }; },
  async set(d, o) { store[`${c}/${id}`] = o && o.merge ? { ...store[`${c}/${id}`], ...d } : d; },
}) }) };
const load = Module._load;
Module._load = function (r, ...a) {
  return /firebaseadminvar$/.test(r) ? { db, admin: { auth: () => ({ updateUser: async (u, d) => { auth[u] = d; } }), firestore: {} } } : load.call(this, r, ...a);
};
const { publicBase, reachable, jsonReplacer } = require("../utils/publicUrl");
const { saveAttachment } = require("../utils/chatMedia");
const avatar = require("../controllers/avatar.controller");
const community = require("../controllers/studentCommunity.controller");

const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
let failed = 0;
const test = async (name, fn) => { try { await fn(); console.log(`PASS  ${name}`); } catch (e) { failed++; console.log(`FAIL  ${name}\n      ${e.message}`); } };

(async () => {
  const app = express();
  app.set("json replacer", jsonReplacer);
  app.use(require("helmet")());
  app.use(express.json());
  app.use((req, res, next) => { req.uid = "u1"; next(); });
  app.get("/old", (req, res) => res.json({ photo: `${OLD}/api/students/photo/a?v=1`, list: [{ media: [`${OLD}/api/community/media/x`] }], text: `see ${OLD}/api`, n: 1, at: new Date(0) }));
  app.post("/photo", avatar.UploadPhoto);
  app.get("/media/:id", community.GetMedia);
  const srv = app.listen(0);
  const at = `http://127.0.0.1:${srv.address().port}`;
  const get = (p) => fetch(at + p);

  await test("links on the blocked address move to our domain; others are left alone", () => {
    assert.strictEqual(reachable(`${OLD}/api/x`), `${SITE}/api/x`);
    for (const v of ["https://courses.excelacademyonline.com/a.mp4", "https://lh3.googleusercontent.com/a", "https://x.onrender.com.evil.com/a", "", null, 5]) assert.strictEqual(reachable(v), v);
    assert.strictEqual(publicBase(), SITE);
  });
  await test("old saved links are corrected in every reply; message text is not touched", async () => {
    const b = await (await get("/old")).json();
    assert.strictEqual(b.photo, `${SITE}/api/students/photo/a?v=1`);
    assert.strictEqual(b.list[0].media[0], `${SITE}/api/community/media/x`);
    assert.strictEqual(b.text, `see ${OLD}/api`);
    assert.deepStrictEqual([b.n, b.at], [1, "1970-01-01T00:00:00.000Z"]);
  });
  await test("a new profile photo is saved on our domain", async () => {
    const r = await fetch(`${at}/photo`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ image: JPG.toString("base64") }) });
    const { data } = await r.json();
    assert.ok(data.url.startsWith(`${SITE}/api/students/photo/u1?v=`), data.url);
    assert.strictEqual(store["users/u1"].dp, data.url);
    assert.strictEqual(auth.u1.photoURL, data.url);
  });
  await test("a photo saved on the old address is repaired once", async () => {
    store["users/u2"] = { dp: `${OLD}/api/students/photo/u2?v=9`, name: "Ada" };
    assert.strictEqual(await avatar.repairPhoto("u2"), true);
    assert.deepStrictEqual(store["users/u2"], { dp: `${SITE}/api/students/photo/u2?v=9`, name: "Ada" });
    assert.strictEqual(await avatar.repairPhoto("u2"), false);
    assert.strictEqual(await avatar.repairPhoto("nobody"), false);
  });
  await test("chat files are saved on our domain and open on the dashboards", async () => {
    const f = await saveAttachment({ uid: "u1" }, { buf: JPG, type: "image/jpeg", name: "a.jpg" });
    assert.ok(f.url.startsWith(`${SITE}/api/community/media/`), f.url);
    const r = await get(`/media/${f.url.split("/").pop()}`);
    assert.deepStrictEqual([r.status, r.headers.get("content-type"), r.headers.get("cross-origin-resource-policy")], [200, "image/jpeg", "cross-origin"]);
  });
  srv.close();
  if (failed) process.exit(1);
})();
