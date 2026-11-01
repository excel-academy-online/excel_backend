const { auth } = require("../firebaseadminvar");

/**
 * When ADMIN_EMAIL and ADMIN_PASSWORD are set (Render env), make that Firebase
 * account match them on boot: password set, account enabled, admin claim on.
 * Lets the owner fix the dashboard login without the account's mailbox.
 */
async function syncAdminPassword() {
  const email = (process.env.ADMIN_EMAIL || "").trim();
  const password = process.env.ADMIN_PASSWORD || "";
  if (!email || !password) return;
  if (password.length < 6) return console.warn("ADMIN_PASSWORD needs at least 6 characters; skipped.");
  try {
    const user = await auth.getUserByEmail(email).catch(() => auth.createUser({ email, password }));
    await auth.updateUser(user.uid, { password, disabled: false, emailVerified: true });
    const claims = user.customClaims || {};
    await auth.setCustomUserClaims(user.uid, { ...claims, admin: true, role: claims.role === "superadmin" ? "superadmin" : "admin" });
    console.log(`Admin login synced for ${email}`);
  } catch (e) {
    console.error("Admin login sync failed:", e.message);
  }
}

module.exports = { syncAdminPassword };
