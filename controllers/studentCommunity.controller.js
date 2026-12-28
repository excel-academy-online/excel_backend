/**
 * Community groups for students - the same groups staff manage on the
 * dashboard (`communities` collection).
 *
 * The app used to treat every course as a "forum" and keep its own messages
 * inside course documents, so staff groups never reached students and
 * student posts never reached staff. The old postComment endpoint also took
 * the author from the request body, so anyone could post as anyone. Here the
 * author is always the signed-in student.
 *
 * Messages stay in the group's `msg` array in the format the dashboard reads:
 *   { id, comment, sender, media: [url], status: 1, dateCreated, replyTo? }
 * Members who joined are in `members`; banned students in `removedStudent`
 * (the list the dashboard already manages).
 *
 * Attachments can't go to Firebase Storage while its billing is blocked, so
 * like profile photos they are kept in Firestore (`communityMedia/{id}`) and
 * served from /api/community/media/:id. The id is random and unguessable.
 */
const crypto = require("crypto");
const { db } = require("../firebaseadminvar");
const catchAsync = require("../utils/errors/catchAsync");
const AppError = require("../utils/errors/AppError");
const { readAttachment, saveAttachment } = require("../utils/chatMedia");
const { alertStaff } = require("../utils/staffAlerts");
const { ADMIN_ROLES } = require("../middleware/auth");
const isStaff = (req) => ADMIN_ROLES.includes(req.role);

const MAX_TEXT = 2000;
const isPublished = (g) => ["publish", "published"].includes(String(g.status || "").toLowerCase());
const repliesOpen = (g) => g.allow_replies === true || g.allow_replies === "true";

const personOf = (u = {}) => ({
  name: u.name || u.username || (u.email || "").split("@")[0] || "Student",
  email: u.email || "",
  photo: u.dp || null,
  staff: u.type === "admin" || u.admin === true,
});

/**
 * Names and photos of the given people (only those are read, each kept for
 * 15 minutes - see utils/profileCache.js).
 */
const profileCache = require("../utils/profileCache");
async function people(ids = []) {
  const raw = await profileCache.profiles(ids);
  return Object.fromEntries(Object.entries(raw).map(([id, u]) => [id, personOf(u)]));
}
const refreshPerson = (uid) => profileCache.refresh(uid);

const liveMessages = (g) => (g.msg || []).filter((m) => Number(m.status ?? 1) === 1);

/** Joined members; groups from before joining existed count their posters. */
const membersOf = (g) =>
  Array.isArray(g.members) ? g.members : [...new Set(liveMessages(g).map((m) => m.sender))];

/** Figma's three house rules - used until staff write a group's own. */
const DEFAULT_INSTRUCTIONS = [
  {
    title: "Confidentiality",
    body: "Respect the confidentiality of everything shared in this group. Do not share other members' details, answers or materials outside it.",
  },
  {
    title: "Ethical Conduct",
    body: "Keep to high ethical standards. No cheating, leaked exam questions, harassment, spam or advertising.",
  },
  {
    title: "Professional Development",
    body: "Use the group to grow: ask questions, share notes and resources, and help others prepare for their exams.",
  },
];

/** The group's admin shown at the top (Figma: name, credentials). Staff can set it; otherwise the creator. */
const adminOf = (g, who) => {
  const set = g.groupAdmin || {};
  // The chosen admin account, else whoever created the group.
  const uid = set.uid || g.userId || null;
  const person = who[uid] || {};
  return {
    uid,
    name: set.name || person.name || "Excel Academy",
    title: set.title || "",
    photo: person.photo || null,
  };
};

/** When this student last opened each group: { groupId: ISO time }. */
const readsRef = (uid) => db.collection("communityReads").doc(uid);
const lastSeen = new Map(); // "uid:group" -> when we last saved it
/** Saved again only when there is something newer: open groups refresh every few seconds. */
const markSeen = (uid, groupId, newest) => {
  const key = `${uid}:${groupId}`;
  if (newest && (lastSeen.get(key) || 0) > new Date(newest).getTime() + 1000) return null; // message times are whole seconds
  if (lastSeen.size > 5000) lastSeen.clear();
  lastSeen.set(key, Date.now());
  return readsRef(uid).set({ [groupId]: new Date().toISOString() }, { merge: true }).catch(() => lastSeen.delete(key));
};

const previewOf = (m) =>
  String(m.comment || "").slice(0, 120) || ((m.mediaTypes || [])[0] === "pdf" ? "Sent a PDF" : (m.media || []).length ? "Sent a photo" : "");

/** Others' messages since the last visit. A group never opened counts nothing. */
const unreadIn = (msgs, uid, seenAt) =>
  seenAt ? msgs.filter((m) => m.sender !== uid && new Date(m.dateCreated) > new Date(seenAt)).length : 0;

const shapeGroup = (d, uid, who = {}, reads = {}) => {
  const g = d.data();
  const msgs = liveMessages(g);
  const members = membersOf(g);
  const last = msgs[msgs.length - 1];
  const joined = members.includes(uid);
  return {
    id: d.id,
    title: g.title || "",
    description: g.description || "",
    category: g.category_type || "",
    thumbnail: g.thumbnail || null,
    messageCount: msgs.length,
    memberCount: members.length,
    joined,
    lastMessage: last ? { name: (who[last.sender] || {}).name || "Student", text: previewOf(last), mine: last.sender === uid } : null,
    unread: joined ? unreadIn(msgs, uid, reads[d.id]) : 0,
    allowReplies: repliesOpen(g),
    removed: (g.removedStudent || []).includes(uid),
    lastActivity: msgs.length ? msgs[msgs.length - 1].dateCreated : g.dateUpdated || g.dateCreated || null,
    createdAt: g.dateCreated || g.date || null,
    admin: adminOf(g, who),
    instructions: Array.isArray(g.instructions) && g.instructions.length ? g.instructions : DEFAULT_INSTRUCTIONS,
    // Up to five member photos for the card's avatar stack (newest members last).
    memberPhotos: members.map((m) => (who[m] || {}).photo).filter(Boolean).slice(-5),
  };
};

/** GET /api/community/groups - published groups. */
exports.ListGroups = catchAsync(async (req, res) => {
  const snap = await db.collection("communities").get();
  const groups = snap.docs.filter((d) => isPublished(d.data()));
  // Only the few members shown on each card - loading every user made the
  // list take seconds.
  const ids = [
    ...new Set(
      groups.flatMap((d) => [...membersOf(d.data()).slice(-5), d.data().userId, (liveMessages(d.data()).slice(-1)[0] || {}).sender, (d.data().groupAdmin || {}).uid].filter(Boolean))
    ),
  ];
  const who = await people(ids);
  const seen = await readsRef(req.uid).get();
  const data = groups.map((d) => shapeGroup(d, req.uid, who, seen.exists ? seen.data() : {}));
  res.status(200).json({ status: "ok", message: "Groups fetched", data });
});

async function loadGroup(id, { any = false } = {}) {
  const ref = db.collection("communities").doc(String(id));
  const snap = await ref.get();
  if (!snap.exists || (!any && !isPublished(snap.data()))) throw new AppError("Group not found", 404);
  return { ref, snap };
}

/** GET /api/community/groups/:id/messages - oldest first, with author names. */
exports.ListMessages = catchAsync(async (req, res) => {
  const { snap } = await loadGroup(req.params.id, { any: isStaff(req) });
  const all = liveMessages(snap.data());
  const who = await people(all.map((m) => m.sender));
  const byId = Object.fromEntries(all.map((m) => [m.id, m]));
  await markSeen(req.uid, snap.id, (all[all.length - 1] || {}).dateCreated || "2000-01-01");
  const messages = all.map((m) => {
    const author = who[m.sender] || {};
    const quoted = m.replyTo && (byId[m.replyTo.id] || m.replyTo);
    return {
      id: m.id,
      text: m.comment || "",
      senderId: m.sender,
      name: author.name || "Student",
      photo: author.photo || null,
      staff: !!author.staff,
      mine: m.sender === req.uid,
      media: (m.media || []).filter((x) => typeof x === "string"),
      mediaTypes: m.mediaTypes || [],
      mediaNames: m.mediaNames || [],
      replyTo: quoted
        ? {
            id: m.replyTo.id,
            name: (who[quoted.sender] || {}).name || "Student",
            text: String(quoted.comment || "").slice(0, 200),
            hasMedia: (quoted.media || []).length > 0,
          }
        : null,
      createdAt: m.dateCreated ? new Date(m.dateCreated).toISOString() : null,
    };
  });
  res.status(200).json({ status: "ok", message: "Messages fetched", data: { group: shapeGroup(snap, req.uid, who), messages } });
});

/** POST /api/community/groups/:id/join */
exports.Join = catchAsync(async (req, res) => {
  const { ref } = await loadGroup(req.params.id);
  await db.runTransaction(async (tx) => {
    const g = (await tx.get(ref)).data();
    if ((g.removedStudent || []).includes(req.uid)) throw new AppError("You were removed from this group", 403);
    const members = membersOf(g);
    if (!members.includes(req.uid)) tx.set(ref, { members: [...members, req.uid] }, { merge: true });
  });
  await markSeen(req.uid, ref.id);
  res.status(200).json({ status: "ok", message: "Joined", data: { id: req.params.id } });
});

/** POST /api/community/groups/:id/leave */
exports.Leave = catchAsync(async (req, res) => {
  const { ref } = await loadGroup(req.params.id);
  await db.runTransaction(async (tx) => {
    const g = (await tx.get(ref)).data();
    tx.set(ref, { members: membersOf(g).filter((u) => u !== req.uid) }, { merge: true });
  });
  res.status(200).json({ status: "ok", message: "Left the group", data: { id: req.params.id } });
});

/**
 * POST /api/community/groups/:id/messages { text?, replyTo?, attachment?, fileName? }
 * Post as yourself. `attachment` is base64 (image or PDF, up to 700 KB).
 */
exports.PostMessage = catchAsync(async (req, res) => {
  const body = req.body || {};
  const text = String(body.text || "").trim();
  if (!text && !body.attachment) throw new AppError("Write a message first", 400);
  if (text.length > MAX_TEXT) throw new AppError(`Messages are limited to ${MAX_TEXT} characters`, 400);
  const media = readAttachment(body);

  const { ref, snap } = await loadGroup(req.params.id);
  const g = snap.data();
  if ((g.removedStudent || []).includes(req.uid)) throw new AppError("You were removed from this group", 403);
  if (!repliesOpen(g)) throw new AppError("Posting is closed in this group", 403);

  const msg = {
    id: crypto.randomUUID(),
    comment: text,
    sender: req.uid,
    media: [],
    status: 1,
    dateCreated: new Date().toUTCString(),
  };
  const replyId = String(body.replyTo || "");
  if (replyId) {
    const quoted = liveMessages(g).find((m) => m.id === replyId);
    if (quoted) msg.replyTo = { id: quoted.id, sender: quoted.sender, comment: String(quoted.comment || "").slice(0, 200) };
  }
  if (media) {
    const saved = await saveAttachment(req, media, { groupId: ref.id });
    msg.media = [saved.url];
    msg.mediaTypes = [saved.kind];
    msg.mediaNames = [saved.name];
  }

  await db.runTransaction(async (tx) => {
    const fresh = (await tx.get(ref)).data();
    const members = membersOf(fresh);
    tx.set(
      ref,
      {
        msg: [...(fresh.msg || []), msg],
        dateUpdated: msg.dateCreated,
        // Posting makes you a member.
        ...(members.includes(req.uid) ? {} : { members: [...members, req.uid] }),
      },
      { merge: true }
    );
  });
  // The poster's name/photo may have just changed; others see it at once.
  await refreshPerson(req.uid).catch(() => {});
  // Tell the person being replied to (push + in-app notification).
  if (msg.replyTo && msg.replyTo.sender && msg.replyTo.sender !== req.uid) {
    const who = await people([req.uid]);
    const name = (who[req.uid] || {}).name || "Someone";
    const preview = text || (media ? (media.type === "application/pdf" ? "sent a PDF" : "sent a photo") : "");
    require("./notification.controller")
      .notify(msg.replyTo.sender, {
        kind: "groups",
        type: "activities",
        title: `${name} replied to you in ${g.title || "your study group"}`,
        body: preview.length > 120 ? preview.slice(0, 117) + "..." : preview,
        data: { screen: "community", groupId: ref.id, groupTitle: g.title || "", messageId: msg.id },
      })
      .catch(() => {});
  }
  res.status(201).json({ status: "ok", message: "Posted", data: { id: msg.id } });
});

/** GET /api/community/media/:id - an attachment (public; ids are unguessable). */
exports.GetMedia = catchAsync(async (req, res, next) => {
  const snap = await db.collection("communityMedia").doc(String(req.params.id)).get();
  if (!snap.exists) return next(new AppError("Not found", 404));
  const m = snap.data();
  res.set("Content-Type", m.type);
  res.set("Cache-Control", "public, max-age=31536000, immutable");
  // The dashboards are on other addresses; helmet's default blocks them.
  res.set("Cross-Origin-Resource-Policy", "cross-origin");
  if (m.type === "application/pdf") {
    res.set("Content-Disposition", `inline; filename="${(m.name || "document.pdf").replace(/"/g, "")}"`);
  }
  res.send(Buffer.from(m.data, "base64"));
});

/** DELETE /api/community/groups/:id/messages/:messageId - your own message; staff may delete any. */
exports.DeleteMessage = catchAsync(async (req, res) => {
  const { ref } = await loadGroup(req.params.id, { any: isStaff(req) });
  let found = false;
  await db.runTransaction(async (tx) => {
    const fresh = await tx.get(ref);
    const msgs = fresh.data().msg || [];
    const next = msgs.filter((m) => !(m.id === req.params.messageId && (m.sender === req.uid || isStaff(req))));
    found = next.length !== msgs.length;
    if (found) tx.set(ref, { msg: next }, { merge: true });
  });
  if (!found) throw new AppError("Message not found", 404);
  // Nothing is left for staff to decide once the message is gone.
  await clearReports(req.params.messageId);
  res.status(200).json({ status: "ok", message: "Deleted", data: { id: req.params.messageId } });
});

/**
 * POST /api/community/groups/:id/messages/:messageId/report { reason? }
 * A student flags someone else's message; staff are alerted once per student.
 */
exports.ReportMessage = catchAsync(async (req, res) => {
  const { ref, snap } = await loadGroup(req.params.id);
  const g = snap.data();
  const msg = liveMessages(g).find((m) => m.id === req.params.messageId);
  if (!msg) throw new AppError("Message not found", 404);
  if (msg.sender === req.uid) throw new AppError("This is your own message", 400);
  const report = db.collection("messageReports").doc(`${msg.id}_${req.uid}`);
  if (!(await report.get()).exists) {
    const text = previewOf(msg);
    await report.set({
      groupId: ref.id, groupTitle: g.title || "", messageId: msg.id, text, sender: msg.sender,
      reportedBy: req.uid, reason: String((req.body || {}).reason || "").trim().slice(0, 500), createdAt: new Date().toISOString(),
    });
    await alertStaff({
      type: "activities",
      title: `A message was reported in ${g.title || "a study group"}`,
      body: text,
      data: { screen: "community", groupId: ref.id, groupTitle: g.title || "", messageId: msg.id },
    });
  }
  res.status(201).json({ status: "ok", message: "Thank you. Our team will look at it.", data: { id: msg.id } });
});

/* ------------------------------------------------------------ staff */

async function clearReports(messageId) {
  const snap = await db.collection("messageReports").where("messageId", "==", String(messageId)).get();
  await Promise.all(snap.docs.map((d) => d.ref.delete()));
}

/** GET /api/community/reports - staff: reported messages still in a group, one row each, newest first. */
exports.ListReports = catchAsync(async (req, res) => {
  const snap = await db.collection("messageReports").get();
  const rows = {};
  for (const r of snap.docs.map((d) => d.data())) {
    const row = (rows[r.messageId] = rows[r.messageId] || {
      id: r.messageId, groupId: r.groupId, groupTitle: r.groupTitle || "", text: r.text || "", sender: r.sender, reports: [], lastAt: "",
    });
    row.reports.push({ by: r.reportedBy, reason: r.reason || "", at: r.createdAt });
    if (r.createdAt > row.lastAt) row.lastAt = r.createdAt;
  }
  const list = Object.values(rows).sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));
  const groupIds = [...new Set(list.map((r) => r.groupId))];
  const groups = groupIds.length ? await db.getAll(...groupIds.map((id) => db.collection("communities").doc(id))) : [];
  const live = {};
  groups.filter((g) => g.exists).forEach((g) => liveMessages(g.data()).forEach((m) => (live[m.id] = m)));
  const open = list.filter((r) => live[r.id]);
  const who = await people([...new Set(open.flatMap((r) => [r.sender, ...r.reports.map((x) => x.by)]))]);
  const name = (uid) => (who[uid] || {}).name || "Student";
  res.status(200).json({
    status: "ok",
    message: "Reported messages",
    data: open.map((r) => ({
      ...r,
      senderName: name(r.sender),
      senderEmail: (who[r.sender] || {}).email || "",
      media: (live[r.id].media || []).filter((x) => typeof x === "string"),
      mediaTypes: live[r.id].mediaTypes || [],
      reports: r.reports.map((x) => ({ ...x, name: name(x.by) })),
    })),
  });
});

/** DELETE /api/community/reports/:messageId - staff: the message is fine, keep it. */
exports.DismissReport = catchAsync(async (req, res) => {
  await clearReports(req.params.messageId);
  res.status(200).json({ status: "ok", message: "Report closed", data: { id: req.params.messageId } });
});

/** GET /api/community/groups/:id/members - staff: members and banned students. */
exports.ListMembers = catchAsync(async (req, res) => {
  const { snap } = await loadGroup(req.params.id, { any: true });
  const g = snap.data();
  const who = await people([...membersOf(g), ...(g.removedStudent || []), ...liveMessages(g).map((m) => m.sender)]);
  const posts = {};
  liveMessages(g).forEach((m) => (posts[m.sender] = (posts[m.sender] || 0) + 1));
  const row = (uid, banned) => ({
    uid,
    name: (who[uid] || {}).name || "Student",
    email: (who[uid] || {}).email || "",
    photo: (who[uid] || {}).photo || null,
    messages: posts[uid] || 0,
    banned,
  });
  const banned = g.removedStudent || [];
  res.status(200).json({
    status: "ok",
    message: "Members fetched",
    data: {
      members: membersOf(g).filter((u) => !banned.includes(u)).map((u) => row(u, false)),
      banned: banned.map((u) => row(u, true)),
    },
  });
});

/**
 * POST /api/community/groups/:id/members/:uid/:action - staff.
 *   remove: out of the group; they can join again.
 *   ban:    out, and blocked from joining or posting.
 *   unban:  allowed back (they join again themselves).
 */
exports.ModerateMember = catchAsync(async (req, res) => {
  const { action, uid } = req.params;
  if (!["remove", "ban", "unban"].includes(action)) throw new AppError("Unknown action", 400);
  const { ref } = await loadGroup(req.params.id, { any: true });
  await db.runTransaction(async (tx) => {
    const g = (await tx.get(ref)).data();
    const members = membersOf(g);
    const banned = g.removedStudent || [];
    const patch = {};
    if (action !== "unban") patch.members = members.filter((u) => u !== uid);
    if (action === "ban" && !banned.includes(uid)) patch.removedStudent = [...banned, uid];
    if (action === "unban") patch.removedStudent = banned.filter((u) => u !== uid);
    tx.set(ref, patch, { merge: true });
  });
  res.status(200).json({ status: "ok", message: `Member ${action === "unban" ? "unbanned" : action + (action === "ban" ? "ned" : "d")}`, data: { uid } });
});

/**
 * GET /api/community/groups/:id/members - for the group's Members tab.
 * Names, photos and a staff flag only - students never see each other's
 * emails (staff have ListMembers for that). Newest members first.
 */
exports.StudentMembers = catchAsync(async (req, res) => {
  const { snap } = await loadGroup(req.params.id);
  const g = snap.data();
  const banned = new Set(g.removedStudent || []);
  const who = await people(membersOf(g));
  const posts = {};
  liveMessages(g).forEach((m) => (posts[m.sender] = (posts[m.sender] || 0) + 1));
  const data = membersOf(g)
    .filter((u) => !banned.has(u))
    .reverse()
    .map((u) => ({
      uid: u,
      name: (who[u] || {}).name || "Student",
      photo: (who[u] || {}).photo || null,
      staff: !!(who[u] || {}).staff,
      messages: posts[u] || 0,
      me: u === req.uid,
    }));
  res.status(200).json({ status: "ok", message: "Members fetched", data });
});

/**
 * PUT /api/community/groups/:id/details - staff: the group's admin line and
 * its own instructions (Figma's detail page).
 *   { admin: { name, title }, instructions: [{ title, body }] }
 * Empty instructions go back to the default house rules.
 */
exports.SaveDetails = catchAsync(async (req, res) => {
  const { ref } = await loadGroup(req.params.id, { any: true });
  const b = req.body || {};
  const admin = b.admin || {};
  const instructions = (Array.isArray(b.instructions) ? b.instructions : [])
    .map((i) => ({ title: String((i && i.title) || "").trim().slice(0, 80), body: String((i && i.body) || "").trim().slice(0, 1500) }))
    .filter((i) => i.title || i.body)
    .slice(0, 12);
  await ref.set(
    {
      groupAdmin: {
        uid: String(admin.uid || "").trim(),
        name: String(admin.name || "").trim().slice(0, 80),
        title: String(admin.title || "").trim().slice(0, 120),
      },
      instructions,
      dateUpdated: new Date().toUTCString(),
    },
    { merge: true }
  );
  res.status(200).json({ status: "ok", message: "Group details saved", data: { instructions: instructions.length } });
});

/** GET /api/community/groups/:id/details - staff: current values for the form. */
exports.GetDetails = catchAsync(async (req, res) => {
  const { snap } = await loadGroup(req.params.id, { any: true });
  const g = snap.data();
  const who = await people([...membersOf(g), (g.groupAdmin || {}).uid, g.userId]);
  res.status(200).json({
    status: "ok",
    message: "Group details",
    data: {
      admin: { uid: (g.groupAdmin || {}).uid || "", name: (g.groupAdmin || {}).name || "", title: (g.groupAdmin || {}).title || "" },
      creatorUid: g.userId || "",
      creatorName: (who[g.userId] || {}).name || "",
      instructions: Array.isArray(g.instructions) ? g.instructions : [],
      defaults: DEFAULT_INSTRUCTIONS,
    },
  });
});
