/**
 * Self-service account deletion (required by Google Play).
 *
 * DELETE /api/auth/account  (signed-in student only)
 *
 * Removes the student's personal data and their Firebase Auth login.
 * Payment records (orders) are kept, because we must keep financial records;
 * they hold no login and can't be used to sign in.
 */
const { db, auth } = require("../firebaseadminvar");
const catchAsync = require("../utils/errors/catchAsync");
const AppError = require("../utils/errors/AppError");

async function deleteWhere(collection, field, uid) {
  const snap = await db.collection(collection).where(field, "==", uid).get();
  await Promise.all(snap.docs.map((d) => d.ref.delete()));
}

async function deleteDocWith(collection, uid, parts) {
  const ref = db.collection(collection).doc(uid);
  for (const part of parts) {
    const docs = await ref.collection(part).get();
    await Promise.all(docs.docs.map((d) => d.ref.delete()));
  }
  await ref.delete();
}

/** Everything personal we hold on a student, except orders and the login. */
const deleteStudentData = (uid) =>
  Promise.allSettled([
    db.collection("users").doc(uid).delete(),
    deleteDocWith("studentProfiles", uid, ["notes", "positions"]),
    db.collection("avatars").doc(uid).delete(),
    db.collection("cartBonus").doc(uid).delete(),
    db.collection("emailCodes").doc(uid).delete(),
    deleteDocWith("notifications", uid, ["items"]),
    db.collection("aiChats").doc(uid).delete(),
    db.collection("quizTotals").doc(uid).delete(),
    deleteWhere("quizResults", "uid", uid),
    deleteWhere("mockAttempts", "uid", uid),
    deleteWhere("enrollments", "student_id", uid),
  ]);

exports.DeleteMyAccount = catchAsync(async (req, res) => {
  const uid = req.uid;
  await deleteStudentData(uid);
  await auth.deleteUser(uid);

  res.status(200).json({ status: "ok", message: "Your account has been deleted." });
});

/**
 * DELETE /api/students/:uid  (staff only)
 *
 * Same clean-up as above, but the student didn't ask for it, so nothing they
 * paid for may be lost: their courses are first written to
 * studentRecovery/{emailKey}, unclaimed. Signing up again with the same email
 * gives the courses back instead of asking them to pay twice.
 */
exports.AdminDeleteStudent = catchAsync(async (req, res) => {
  const { ownedCourseIds } = require("../utils/ownership");
  const { emailKey } = require("./recovery.controller");
  const { ADMIN_ROLES } = require("../middleware/auth");
  const uid = String(req.params.uid || "");
  if (uid === req.uid) throw new AppError("You can't delete your own account here", 400);

  const [login, byId, older] = await Promise.all([
    auth.getUser(uid).catch((e) => {
      if (e.code === "auth/user-not-found") return null;
      throw e;
    }),
    db.collection("users").doc(uid).get(),
    // Older records are keyed by an auto id with the uid stored in `id`.
    db.collection("users").where("id", "==", uid).get(),
  ]);
  const profile = byId.exists ? byId.data() : older.docs.length ? older.docs[0].data() : null;
  if (!login && !profile) throw new AppError("Student not found", 404);
  const role = login && login.customClaims && login.customClaims.role;
  if (ADMIN_ROLES.includes(role) || (profile && profile.admin === true)) {
    throw new AppError("This is a staff account. Remove their staff role first.", 403);
  }

  const owned = await ownedCourseIds(uid);
  const email = String((login && login.email) || (profile && profile.email) || "").trim().toLowerCase();
  if (owned.length) {
    if (!email) {
      throw new AppError("This student has courses but no email, so they could not get them back. Deactivate the account instead.", 409);
    }
    const ref = db.collection("studentRecovery").doc(emailKey(email));
    const before = await ref.get();
    const kept = before.exists ? before.data() : {};
    // Another live account already claimed this record: leave it with them.
    const sameEmail = !kept.email || String(kept.email).trim().toLowerCase() === email;
    if (!sameEmail || (kept.claimedByUid && kept.claimedByUid !== uid)) {
      throw new AppError("This email's courses belong to another account. Deactivate this one instead.", 409);
    }
    await ref.set(
      {
        email,
        courseIds: [...new Set([...(kept.courseIds || []).map(String), ...owned])],
        claimedByUid: null,
        claimedAt: null,
      },
      { merge: true }
    );
  }

  if (login) await auth.deleteUser(uid);
  const results = await deleteStudentData(uid);
  await Promise.all(older.docs.map((d) => d.ref.delete()));
  const failed = results.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
  require("./student.controller").clearStudentsCache();

  res.status(200).json({ status: "ok", message: "Student deleted", data: { uid, coursesKept: owned.length } });
});
