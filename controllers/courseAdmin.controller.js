/**
 * Staff tools for the catalogue the app shows:
 *
 *   GET   /api/course/programmes        the app's programmes, with their levels
 *                                       and how many courses each has
 *   PATCH /api/course/:courseId/edit    change a course's title, price,
 *                                       programme, level, package, status or
 *                                       picture (multipart, field "image")
 *
 * The app lists a course under a programme by its `program` code and under a
 * level by its `level` text (see utils/programmes.js), so the dashboard edits
 * exactly those fields.
 */
const { db } = require("../firebaseadminvar");
const AppError = require("../utils/errors/AppError");
const catchAsync = require("../utils/errors/catchAsync");
const { kindOf } = require("../utils/lessonMedia");
const { PROGRAMMES, CODES, programmeOf, refreshProgrammes, freshProgrammes } = require("../utils/programmes");

/** Is it a picture phones and browsers can show? Judged by its first bytes. */
const isPicture = (b) =>
  (b[0] === 0xff && b[1] === 0xd8) ||
  (b[0] === 0x89 && b.toString("latin1", 1, 4) === "PNG") ||
  (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP");

const norm = (s) => String(s || "").trim().toUpperCase();

const cleanLevels = (levels) => [...new Set((Array.isArray(levels) ? levels : []).map(norm).filter(Boolean))].slice(0, 30);

/** GET /api/course/programmes/public - the list the app and website read. */
exports.PublicProgrammes = catchAsync(async (req, res) => {
  await freshProgrammes();
  res.status(200).json({ status: "ok", message: "Programmes", data: PROGRAMMES.filter((p) => p.configured) });
});

/** POST /api/course/programmes { code, label, levels } */
exports.AddProgramme = catchAsync(async (req, res, next) => {
  await refreshProgrammes();
  const code = norm((req.body || {}).code);
  const label = String((req.body || {}).label || "").trim().slice(0, 120);
  if (!/^[A-Z0-9]{2,12}$/.test(code)) return next(new AppError("Use 2-12 letters or numbers for the code", 400));
  if (!label) return next(new AppError("Enter the programme's full name", 400));
  if (CODES.has(code)) return next(new AppError(`${code} already exists`, 409));
  await db.collection("programmeConfig").doc(code).set({ label, levels: cleanLevels(req.body.levels), createdAt: new Date().toISOString() });
  await refreshProgrammes();
  res.status(201).json({ status: "ok", message: "Programme created", data: { code } });
});

/** PATCH /api/course/programmes/:code { label?, levels? } - a level in use can't be removed. */
exports.EditProgramme = catchAsync(async (req, res, next) => {
  await refreshProgrammes();
  const code = norm(req.params.code);
  const current = PROGRAMMES.find((p) => p.code === code);
  if (!current) return next(new AppError("Programme not found", 404));
  const b = req.body || {};
  const levels = b.levels === undefined ? current.levels : cleanLevels(b.levels);
  const courses = { docs: await require("../utils/bigLists").courseDocs() };
  const stranded = new Set();
  for (const d of courses.docs) {
    const c = { id: d.id, ...d.data() };
    const lvl = norm(c.level);
    if (programmeOf(c) === code && current.levels.map(norm).includes(lvl) && !levels.includes(lvl)) stranded.add(lvl);
  }
  if (stranded.size) return next(new AppError(`Courses still use ${[...stranded].join(", ")}. Move them to another level first.`, 409));
  const label = String(b.label ?? current.label).trim().slice(0, 120);
  if (!label) return next(new AppError("Enter the programme's full name", 400));
  await db.collection("programmeConfig").doc(code).set({ label, levels, updatedAt: new Date().toISOString() }, { merge: true });
  await refreshProgrammes();
  res.status(200).json({ status: "ok", message: "Programme updated", data: { code } });
});

/** GET /api/course/programmes */
exports.ListProgrammes = catchAsync(async (req, res) => {
  await freshProgrammes();
  const snap = { docs: await require("../utils/bigLists").courseDocs() };
  const stats = Object.fromEntries(PROGRAMMES.map((p) => [p.code, { courses: 0, live: 0, levels: {} }]));
  const courseProgramme = {};
  let unassigned = 0;
  for (const d of snap.docs) {
    const c = { id: d.id, ...d.data() };
    const code = programmeOf(c);
    courseProgramme[d.id] = code;
    if (!code) { unassigned++; continue; }
    const s = stats[code];
    s.courses++;
    if (Number(c.status) === 1) s.live++;
    const lvl = norm(c.level);
    if (lvl) s.levels[lvl] = (s.levels[lvl] || 0) + 1;
  }
  res.status(200).json({
    status: "ok",
    message: "Programmes",
    data: {
      programmes: PROGRAMMES.map((p) => ({
        ...p,
        courses: stats[p.code].courses,
        live: stats[p.code].live,
        levelCounts: p.levels.map((l) => ({ level: l, courses: stats[p.code].levels[norm(l)] || 0 })),
      })),
      courseProgramme,
      unassigned,
    },
  });
});

/**
 * PATCH /api/course/:courseId/reorder
 * { order: [sessionId...] } puts sections in that order;
 * { sessionId, contentOrder: [index...] } reorders the lessons inside one.
 * Anything not listed stays, at the end, so a stale list can't lose content.
 */
exports.Reorder = catchAsync(async (req, res, next) => {
  const ref = db.collection("courses").doc(String(req.params.courseId));
  const snap = await ref.get();
  if (!snap.exists) return next(new AppError("Course not found", 404));
  const lessons = snap.data().lesson || [];
  const b = req.body || {};
  const idOf = (l) => String(l.session_id ?? l.id ?? "");
  const arrange = (list, keys, keyOf) => {
    const rest = [...list];
    const out = [];
    for (const k of keys) {
      const at = rest.findIndex((x, i) => keyOf(x, i) === String(k));
      if (at >= 0) out.push(rest.splice(at, 1)[0]);
    }
    return [...out, ...rest];
  };
  let next_;
  if (Array.isArray(b.order)) {
    next_ = arrange(lessons, b.order, idOf);
  } else if (b.sessionId && Array.isArray(b.contentOrder)) {
    next_ = lessons.map((l) => {
      if (idOf(l) !== String(b.sessionId)) return l;
      const items = (l.content || []).map((c, i) => ({ c, i }));
      return { ...l, content: arrange(items, b.contentOrder, (x) => String(x.i)).map((x) => x.c) };
    });
  } else {
    return next(new AppError("Nothing to reorder", 400));
  }
  await ref.update({ lesson: next_ });
  res.status(200).json({ status: "ok", message: "Order saved", data: {} });
});

/**
 * DELETE /api/course/:courseId/materials { sessionId, contentId, url }
 * Takes one PDF, Office file, picture or audio off a course. Never a video.
 */
exports.RemoveMaterial = catchAsync(async (req, res, next) => {
  const { sessionId, contentId, url } = req.body || {};
  if (!sessionId || !contentId || !url) return next(new AppError("Say which file to delete", 400));
  const ref = db.collection("courses").doc(String(req.params.courseId));
  const linkOf = (m) => m && (m.url || m.image);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new AppError("Course not found", 404);
    let gone = false;
    const lesson = (snap.data().lesson || []).map((l) => {
      if (String(l.session_id ?? l.id ?? "") !== String(sessionId)) return l;
      const content = (l.content || []).flatMap((c) => {
        const at = gone || String(c.id) !== String(contentId) ? -1 : (c.medias || []).findIndex((m) => linkOf(m) === url);
        if (at < 0) return [c];
        if (kindOf(c.medias[at]) === "video") throw new AppError("That is a video, not a course material", 400);
        gone = true;
        const medias = c.medias.filter((_, i) => i !== at);
        // An item that was only this file goes too; otherwise it would look like a lesson with no video.
        return medias.length ? [{ ...c, medias }] : [];
      });
      return { ...l, content };
    });
    if (!gone) throw new AppError("That file is no longer on the course", 404);
    tx.set(ref, { lesson }, { merge: true });
  });
  require("./course.controller")._resetCatalogueCache(req.params.courseId);
  // The same file can be on two courses (a full course and its revision copy).
  const used = (await require("../utils/bigLists").courseDocs()).some((d) => JSON.stringify(d.data().lesson || []).includes(JSON.stringify(url)));
  if (!used) {
    const store = require("../utils/adminStorage");
    await store.deleteObject(store.ref(store.getStorage(), url));
  }
  res.status(200).json({ status: "ok", message: "File deleted", data: {} });
});

/**
 * DELETE /api/course/:courseId/lessons { sessionId, index, contentId }
 * Takes one lesson off a course; without `index`, the whole section.
 * Answers with the video files nothing uses any more, for staff to delete or keep.
 */
exports.RemoveLesson = catchAsync(async (req, res, next) => {
  const { sessionId, index, contentId } = req.body || {};
  if (!sessionId) return next(new AppError("Say which section", 400));
  const { videosOf } = require("./videos.controller");
  const ref = db.collection("courses").doc(String(req.params.courseId));
  let removed;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new AppError("Course not found", 404);
    const lesson = [...(snap.data().lesson || [])];
    const at = lesson.findIndex((l) => String(l.session_id ?? l.id ?? "") === String(sessionId));
    if (at < 0) throw new AppError("That section is no longer on the course", 404);
    if (index === undefined) {
      [removed] = lesson.splice(at, 1);
    } else {
      // The place and the id must agree, so a list that changed meanwhile can't cost another lesson.
      const content = [...(lesson[at].content || [])];
      const item = content[Number(index)];
      if (!item || String(item.id ?? "") !== String(contentId ?? "")) throw new AppError("The list has changed. Refresh the page and try again.", 409);
      content.splice(Number(index), 1);
      removed = { content: [item] };
      lesson[at] = { ...lesson[at], content };
    }
    tx.set(ref, { lesson }, { merge: true });
  });
  require("./course.controller")._resetCatalogueCache(req.params.courseId);
  const used = new Set((await require("../utils/bigLists").courseDocs()).flatMap((d) => [...videosOf(d.data())]));
  res.status(200).json({
    status: "ok",
    message: index === undefined ? "Section deleted" : "Lesson deleted",
    data: { videos: [...videosOf({ lesson: [removed] })].filter((v) => !used.has(v)) },
  });
});

/**
 * GET /api/course/:courseId/delete-check - asked before a course is deleted.
 * `videos` are the files no other course uses. Students who paid keep a deleted
 * course, so when there are any (or old students still to get it back) none are offered.
 */
exports.DeleteCheck = catchAsync(async (req, res, next) => {
  const id = String(req.params.courseId);
  const { videosOf } = require("./videos.controller");
  const docs = await require("../utils/bigLists").courseDocs();
  const course = docs.find((d) => d.id === id);
  if (!course) return next(new AppError("Course not found", 404));
  const size = async (q) => (await q.count().get()).data().count;
  const [students, returning] = await Promise.all([
    size(db.collection("enrollments").where("course_id", "==", id)),
    size(db.collection("studentRecovery").where("courseIds", "array-contains", id)),
  ]);
  const elsewhere = new Set(docs.filter((d) => d.id !== id).flatMap((d) => [...videosOf(d.data())]));
  const mine = [...videosOf(course.data())];
  const only = mine.filter((v) => !elsewhere.has(v));
  const paid = students + returning > 0;
  res.status(200).json({
    status: "ok",
    message: "Delete check",
    data: { students, returning, videos: paid ? [] : only, shared: mine.length - only.length },
  });
});

/** PATCH /api/course/:courseId/edit  { title?, description?, price?, cancelPrice?, program?, level?, package?, status?, isFree? } */
exports.UpdateCourse = catchAsync(async (req, res, next) => {
  const ref = db.collection("courses").doc(String(req.params.courseId));
  const snap = await ref.get();
  if (!snap.exists) return next(new AppError("Course not found", 404));

  const b = req.body || {};
  const patch = {};
  if (b.title !== undefined) {
    const t = String(b.title).trim();
    if (!t) return next(new AppError("The title can't be empty", 400));
    patch.title = t.slice(0, 200);
  }
  if (b.description !== undefined) patch.description = String(b.description).slice(0, 5000);
  // Instructor's name, shown on the course page in the app and website.
  if (b.creator !== undefined) patch.creator = String(b.creator).trim().slice(0, 120);
  // A video anyone can watch before buying. "" takes it off.
  if (b.previewVideo !== undefined) {
    const link = String(b.previewVideo).trim();
    if (link && !(require("./videos.controller").relOf(link) && kindOf({ url: link }) === "video")) {
      return next(new AppError("Choose a video uploaded here", 400));
    }
    patch.previewVideo = link;
  }
  for (const k of ["price", "cancelPrice"]) {
    if (b[k] === undefined) continue;
    const n = Number(String(b[k]).replace(/[^0-9.]/g, ""));
    if (!Number.isFinite(n) || n < 0 || n > 10000000) return next(new AppError(`Invalid ${k}`, 400));
    patch[k] = Math.round(n);
  }
  if (b.program !== undefined) {
    const code = norm(b.program);
    if (code && !CODES.has(code)) return next(new AppError(`Unknown programme "${b.program}"`, 400));
    patch.program = code;
  }
  if (b.level !== undefined) {
    const code = patch.program !== undefined ? patch.program : programmeOf({ id: snap.id, ...snap.data() });
    const levels = (PROGRAMMES.find((p) => p.code === code) || { levels: [] }).levels;
    const lvl = norm(b.level);
    // The app files a course under a level only when it matches the programme's list.
    if (lvl && levels.length && !levels.includes(lvl)) {
      return next(new AppError(`"${b.level}" is not a ${code} level. Use one of: ${levels.join(", ")}`, 400));
    }
    patch.level = lvl;
  }
  if (b.package !== undefined) patch.package = String(b.package).trim().slice(0, 80);
  if (b.status !== undefined) {
    const s = Number(b.status);
    if (![0, 1].includes(s)) return next(new AppError("Status must be 1 (published) or 0 (hidden)", 400));
    patch.status = s;
  }
  if (b.isFree !== undefined) patch.isFree = b.isFree === true || b.isFree === "true";
  if (!Object.keys(patch).length && !req.file) return next(new AppError("Nothing to change", 400));
  if (req.file && !isPicture(req.file.buffer)) return next(new AppError("Use a JPEG, PNG or WebP picture", 400));

  const after = { ...snap.data(), ...patch };
  const touchesSale = ["status", "price", "isFree"].some((k) => k in patch);
  if (touchesSale && Number(after.status) === 1 && !after.isFree && !(Number(after.price) > 0)) {
    return next(new AppError("Set a price (or mark it free) before publishing - students can't buy a course with no price", 400));
  }

  // Last, so a refused edit leaves no stray file behind.
  if (req.file) {
    const store = require("../utils/adminStorage");
    const up = await store.uploadBytes(store.ref(store.getStorage(), store.uniquePath("courses", req.file.originalname)), req.file.buffer);
    patch.thumbnail = patch.image = await store.getDownloadURL(up.ref);
  }

  patch.dateUpdated = new Date().toISOString();
  await ref.set(patch, { merge: true });
  // The app's catalogue is cached for a minute; show the change straight away.
  require("./course.controller")._resetCatalogueCache(req.params.courseId);

  res.status(200).json({ status: "ok", message: "Course updated", data: { id: snap.id, ...patch } });
});
