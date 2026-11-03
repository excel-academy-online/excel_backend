/**
 * Coupons: staff create codes on the dashboard, students enter them at checkout.
 *
 *   coupons/{CODE}  { code, type: percent|fixed, value, active, maxUses, used,
 *                     expiresAt, createdAt }
 *
 * The discount is always worked out here; the app and website only display it.
 */
const { db, admin } = require("../firebaseadminvar");
const AppError = require("../utils/errors/AppError");
const catchAsync = require("../utils/errors/catchAsync");

const col = () => db.collection("coupons");
const clean = (c) => String(c || "").trim().toUpperCase();

/** Why a coupon can't be used right now, or null. */
function problem(c) {
  if (!c || c.active === false) return "That coupon isn't valid";
  if (c.expiresAt && Date.parse(c.expiresAt) < Date.now()) return "That coupon has expired";
  if (c.maxUses && (c.used || 0) >= c.maxUses) return "That coupon has been fully used";
  return null;
}

function discountFor(c, total, floor) {
  const raw = c.type === "percent" ? Math.floor((total * c.value) / 100) : c.value;
  return Math.max(0, Math.min(raw, total - floor));
}

/** Used by the payment controller. Throws if the code can't be used. */
exports.resolveCoupon = async (code, total, floor) => {
  const key = clean(code);
  if (!key) return { code: "", discount: 0 };
  const snap = await col().doc(key).get();
  const c = snap.exists ? snap.data() : null;
  const why = problem(c);
  if (why) throw new AppError(why, 400);
  return { code: key, discount: discountFor(c, total, floor) };
};

/** Counts one use once a payment succeeds. */
exports.markCouponUsed = (code) =>
  col().doc(clean(code)).set({ used: admin.firestore.FieldValue.increment(1) }, { merge: true });

/** POST /api/coupons/check { code, total } */
exports.Check = catchAsync(async (req, res) => {
  const total = Math.max(0, Number((req.body || {}).total) || 0);
  const r = await exports.resolveCoupon((req.body || {}).code, total, 100);
  if (!r.code) throw new AppError("Enter a coupon code", 400);
  res.status(200).json({ status: "ok", message: "Coupon applied", data: r });
});

/** GET /api/coupons */
exports.List = catchAsync(async (req, res) => {
  const snap = await col().get();
  const data = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  res.status(200).json({ status: "ok", message: "Coupons", data });
});

/** POST /api/coupons { code, type, value, maxUses?, expiresAt? } */
exports.Create = catchAsync(async (req, res) => {
  const b = req.body || {};
  const code = clean(b.code);
  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) throw new AppError("Use 3-30 letters or numbers for the code", 400);
  const type = b.type === "fixed" ? "fixed" : "percent";
  const value = Math.round(Number(b.value));
  if (!(value > 0) || (type === "percent" && value > 100)) throw new AppError("Enter a valid discount", 400);
  const ref = col().doc(code);
  if ((await ref.get()).exists) throw new AppError("That code already exists", 409);
  const coupon = {
    code,
    type,
    value,
    active: true,
    used: 0,
    maxUses: Math.max(0, Math.round(Number(b.maxUses) || 0)),
    expiresAt: b.expiresAt ? new Date(b.expiresAt).toISOString() : null,
    createdAt: new Date().toISOString(),
  };
  await ref.set(coupon);
  res.status(201).json({ status: "ok", message: "Coupon created", data: { id: code, ...coupon } });
});

/** PATCH /api/coupons/:code { active } */
exports.SetActive = catchAsync(async (req, res) => {
  await col().doc(clean(req.params.code)).set({ active: (req.body || {}).active === true }, { merge: true });
  res.status(200).json({ status: "ok", message: "Coupon updated", data: {} });
});

/** DELETE /api/coupons/:code */
exports.Remove = catchAsync(async (req, res) => {
  await col().doc(clean(req.params.code)).delete();
  res.status(200).json({ status: "ok", message: "Coupon deleted", data: {} });
});
