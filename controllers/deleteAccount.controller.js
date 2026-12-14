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

async function deleteWhere(collection, field, uid) {
  const snap = await db.collection(collection).where(field, "==", uid).get();
  await Promise.all(snap.docs.map((d) => d.ref.delete()));
}

async function deleteDocWithItems(collection, uid) {
  const ref = db.collection(collection).doc(uid);
  const items = await ref.collection("items").get();
  await Promise.all(items.docs.map((d) => d.ref.delete()));
  await ref.delete();
}

exports.DeleteMyAccount = catchAsync(async (req, res) => {
  const uid = req.uid;

  await Promise.allSettled([
    db.collection("users").doc(uid).delete(),
    db.collection("studentProfiles").doc(uid).delete(),
    db.collection("avatars").doc(uid).delete(),
    db.collection("cartBonus").doc(uid).delete(),
    deleteDocWithItems("notifications", uid),
    deleteWhere("enrollments", "student_id", uid),
  ]);

  await auth.deleteUser(uid);

  res.status(200).json({ status: "ok", message: "Your account has been deleted." });
});
