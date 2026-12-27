/** PATCH /course/:id/edit with a picture: stored through the file server, saved on the course. */
const Module = require("module");
const http = require("http");
const express = require("express");

const course = { title: "Paper 1.1", price: 50000, status: 1, thumbnail: "http://old/dead.jpg", program: "CIS", level: "LEVEL 1" };
let saved = null;
const doc = { get: async () => ({ exists: true, id: "c1", data: () => course }), set: async (p) => { saved = p; Object.assign(course, p); } };
const load = Module._load;
Module._load = function (req, ...rest) {
  if (/firebaseadminvar$/.test(req)) return { db: { collection: () => ({ doc: () => doc, get: async () => ({ docs: [], forEach() {} }) }) } };
  if (/adminFirestore$/.test(req)) return { getFirestore: () => ({}), collection: () => ({}), doc: () => ({ id: "n1" }), setDoc: async (_r, d) => { saved = d; } };
  if (/courseRepository$|encryptVideo$|decryptVideo$|\.model$|\.schema$/.test(req)) return {};
  if (/^\.\/course\.controller$/.test(req)) return { _resetCatalogueCache() {} };
  return load.call(this, req, ...rest);
};

let fails = 0;
const ok = (name, pass) => { console.log(`${pass ? "  ok  " : " FAIL "} ${name}`); if (!pass) fails++; };

(async () => {
  let got = null;
  const media = http.createServer((q, r) => {
    const parts = [];
    q.on("data", (c) => parts.push(c)).on("end", () => {
      got = { url: q.url, key: q.headers["x-media-key"], name: q.headers["x-file-name"], body: Buffer.concat(parts) };
      r.end(JSON.stringify({ data: { url: "https://files/app-files/courses/new.png", path: "app-files/courses/new.png" } }));
    });
  });
  await new Promise((d) => media.listen(0, d));
  process.env.MEDIA_URL = `http://127.0.0.1:${media.address().port}`;
  process.env.MEDIA_SERVER_KEY = "k".repeat(32);

  const realController = require("../controllers/course.controller");
  const app = express();
  app.use(express.json());
  app.patch("/:courseId/edit", require("../utils/multer").single("image"), require("../controllers/courseAdmin.controller").UpdateCourse);
  app.post("/new", require("../utils/multer").single("image"), realController.createProgramCourse);
  app.use((e, _q, r, _n) => r.status(e.statusCode || 500).json({ message: e.message }));
  const srv = app.listen(0);
  await new Promise((d) => srv.on("listening", d));
  const url = `http://127.0.0.1:${srv.address().port}/c1/edit`;
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.alloc(500, 7)]);
  const send = (bytes, fields = {}) => {
    const f = new FormData();
    Object.entries(fields).forEach(([k, v]) => f.append(k, v));
    f.append("image", new Blob([bytes]), "cover.png");
    return fetch(url, { method: "PATCH", body: f });
  };

  let r = await send(png, { title: "Paper 1.1 New", price: "45000", status: "1", isFree: "false" });
  ok("picture and details saved together", r.status === 200 && saved.title === "Paper 1.1 New" && saved.price === 45000 && saved.isFree === false);
  ok("thumbnail and image point at the new file", saved.thumbnail === "https://files/app-files/courses/new.png" && saved.image === saved.thumbnail);
  ok("the exact bytes reached the file server, in courses, with the key", !!got && got.body.equals(png) && /folder=courses/.test(got.url) && got.key.length === 32);

  got = saved = null;
  r = await send(Buffer.from("<svg onload=alert(1)>"));
  ok("a file that is not a picture is refused and not stored", r.status === 400 && !got && !saved);
  r = await send(png, { price: "0", isFree: "false" });
  ok("a refused edit stores no file", r.status === 400 && !got && !saved);
  r = await fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Plain" }) });
  ok("editing without a picture still works and keeps the picture", r.status === 200 && saved.title === "Plain" && !("thumbnail" in saved));

  // Drafts: createProgramCourse is one controller in a file that needs the
  // whole SDK, so it runs here on the same fake database.
  const made = await fetch(url.replace("/c1/edit", "/new"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user_id: "a", title: "Half done", status: "0" }) });
  const m = await made.json();
  ok("a draft needs only a title and is hidden", made.status === 200 && m.data.status === 0 && saved.title === "Half done" && saved.thumbnail === "");
  saved = null;
  const post = (body) => fetch(url.replace("/c1/edit", "/new"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user_id: "a", ...body }) });
  ok("a draft without a title is refused", (await post({ status: "0" })).status === 403 && !saved);
  ok("publishing straight away still needs a price, level and picture", (await post({ title: "X", program: "CIS" })).status === 403 && (await post({ title: "X", price: 5, program: "CIS", level: "LEVEL 1" })).status === 400 && !saved);
  const full = new FormData();
  Object.entries({ user_id: "a", title: "Full", price: "5000", program: "CIS", level: "LEVEL 1" }).forEach(([k, v]) => full.append(k, v));
  full.append("image", new Blob([png]), "a.png");
  const f = await fetch(url.replace("/c1/edit", "/new"), { method: "POST", body: full });
  ok("a full course saves with its picture", f.status === 200 && saved.status === 1 && saved.thumbnail.endsWith("new.png"));

  srv.close(); media.close();
  console.log(fails ? `\n${fails} failed` : "\nAll course picture checks passed");
  process.exit(fails ? 1 : 0);
})();
