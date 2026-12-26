/**
 * Tells every admin about something that needs a person, e.g. a new student
 * question in the tutor chat. The list of admins is remembered for 10 minutes.
 */
const { auth } = require("../firebaseadminvar");

const TTL_MS = 10 * 60 * 1000;
let cached = { at: 0, uids: [] };

async function adminUids() {
  if (Date.now() - cached.at < TTL_MS) return cached.uids;
  const uids = [];
  let token;
  do {
    const page = await auth.listUsers(1000, token);
    for (const u of page.users) {
      if (!u.disabled && ["admin", "superadmin"].includes((u.customClaims || {}).role)) uids.push(u.uid);
    }
    token = page.pageToken;
  } while (token);
  cached = { at: Date.now(), uids };
  return uids;
}

/** Best effort: a failed alert never fails what the student was doing. */
async function alertStaff(n) {
  try {
    const { notify } = require("../controllers/notification.controller");
    await Promise.all((await adminUids()).map((uid) => notify(uid, n)));
  } catch (e) {
    console.error("Staff alert failed:", e.message);
  }
}

module.exports = { alertStaff, _reset: () => { cached = { at: 0, uids: [] }; } };
