/**
 * Proving that a student really owns the email on their account.
 *
 *   GET  /api/students/email          { email, verified }
 *   POST /api/students/email/send     emails a 6-digit code
 *   POST /api/students/email/verify   { code }
 *
 * Firebase lets anyone create a password account with any address. Old
 * purchases are matched by email, so without this a stranger could sign up
 * with a past student's address and receive their paid courses.
 *
 * While email sending isn't set up (utils/mailer.js), `send` answers
 * method "link": the app or website then asks Firebase to email its own free
 * confirmation link. Both ways end in the same Firebase `emailVerified` flag.
 */
const crypto = require("crypto");
const { db, auth, serviceAccount } = require("../firebaseadminvar");
const catchAsync = require("../utils/errors/catchAsync");
const AppError = require("../utils/errors/AppError");
const { mailReady, sendMail } = require("../utils/mailer");

const CODES = "emailCodes";
const VALID_MS = 10 * 60 * 1000;
const RESEND_MS = 30 * 1000;
const MAX_TRIES = 5;
const MAX_SENDS_PER_DAY = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

const clean = (e) => String(e || "").trim().toLowerCase();

/** Six digits are quick to guess from a plain hash, so it is keyed with a server secret. */
const hash = (uid, email, code) =>
  crypto
    .createHmac("sha256", process.env.EMAIL_CODE_SECRET || (serviceAccount && serviceAccount.private_key) || process.env.MEDIA_SERVER_KEY)
    .update(`${uid}:${email}:${code}`)
    .digest("hex");

/** True once the student confirmed this email. The token can be an hour old, so Firebase is asked too. */
async function emailVerified(req) {
  if (!req.user || !req.user.email) return false;
  if (req.user.email_verified === true) return true;
  const account = await auth.getUser(req.uid);
  return account.emailVerified === true && clean(account.email) === clean(req.user.email);
}

const Status = catchAsync(async (req, res) => {
  const account = await auth.getUser(req.uid);
  // A new email only counts once Firebase has confirmed it, so the profile is
  // brought into line here, the next time the app opens.
  if (account.emailVerified && account.email) {
    const ref = db.collection("users").doc(req.uid);
    const user = await ref.get();
    if (user.exists && clean(user.data().email) !== clean(account.email)) await ref.set({ email: account.email }, { merge: true });
  }
  res.status(200).json({
    status: "ok",
    message: "Email status",
    data: { email: account.email || null, verified: account.emailVerified === true },
  });
});

const Send = catchAsync(async (req, res) => {
  const account = await auth.getUser(req.uid);
  const email = clean(account.email);
  if (!email) throw new AppError("Your account has no email address", 400);
  if (account.emailVerified) {
    return res.status(200).json({ status: "ok", message: "Your email is already confirmed", data: { email, verified: true } });
  }
  if (!mailReady()) {
    return res.status(200).json({ status: "ok", message: "Use the confirmation link", data: { email, verified: false, method: "link" } });
  }

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  const ref = db.collection(CODES).doc(req.uid);
  const now = Date.now();
  // The slot is taken in a transaction, so two taps can't send two emails.
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const old = snap.exists ? snap.data() : {};
    const wait = RESEND_MS - (now - (old.sentAt || 0));
    if (wait > 0) throw new AppError(`Please wait ${Math.ceil(wait / 1000)} seconds before asking for another code`, 429);
    const sameDay = now - (old.dayStart || 0) < DAY_MS;
    const sends = sameDay ? old.sends || 0 : 0;
    if (sends >= MAX_SENDS_PER_DAY) throw new AppError("Too many codes today. Try again tomorrow or contact Excel Academy.", 429);
    tx.set(ref, {
      email,
      hash: hash(req.uid, email, code),
      expiresAt: now + VALID_MS,
      tries: 0,
      sentAt: now,
      sends: sends + 1,
      dayStart: sameDay ? old.dayStart : now,
    });
  });

  try {
    await sendMail({
      to: email,
      subject: `${code} is your Excel Academy code`,
      text:
        `Your Excel Academy code is ${code}\n\n` +
        "Type it in the app or website to confirm your email. It works for 10 minutes.\n\n" +
        "If you did not ask for this code, ignore this email. Never share the code with anyone, including people who say they are from Excel Academy.",
    });
  } catch (err) {
    // Nothing arrived, so let the student try again straight away.
    await ref.set({ sentAt: 0 }, { merge: true }).catch(() => {});
    throw err;
  }
  res.status(200).json({
    status: "ok",
    message: "Code sent",
    data: { email, verified: false, method: "code", resendAfterSec: RESEND_MS / 1000, expiresInSec: VALID_MS / 1000 },
  });
});

const Verify = catchAsync(async (req, res) => {
  const code = String((req.body && req.body.code) || "").trim();
  if (!/^\d{6}$/.test(code)) throw new AppError("Enter the 6-digit code", 400);
  const account = await auth.getUser(req.uid);
  const email = clean(account.email);
  const ref = db.collection(CODES).doc(req.uid);

  // Counting tries in a transaction stops many guesses sent at the same moment.
  const problem = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const saved = snap.exists ? snap.data() : null;
    if (!saved || !saved.hash || saved.email !== email) return "Ask for a new code first";
    if (Date.now() > saved.expiresAt) return "That code has expired. Ask for a new one.";
    if (saved.tries >= MAX_TRIES) return "Too many wrong tries. Ask for a new code.";
    const good = crypto.timingSafeEqual(Buffer.from(saved.hash), Buffer.from(hash(req.uid, email, code)));
    tx.set(ref, good ? { hash: null } : { tries: saved.tries + 1 }, { merge: true });
    return good ? null : "That code is not correct";
  });
  if (problem) throw new AppError(problem, 400);

  await auth.updateUser(req.uid, { emailVerified: true });
  res.status(200).json({ status: "ok", message: "Email confirmed", data: { email, verified: true } });
});

module.exports = { Status, Send, Verify, emailVerified };
