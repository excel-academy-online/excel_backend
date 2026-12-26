const net = require("net");
const { rateLimit } = require("express-rate-limit");

/**
 * The address of the person asking.
 *
 * Requests pass through Vercel and/or Cloudflare and then Render, so `req.ip`
 * is one of Render's own few machines: counting by it put every user in the
 * same few buckets. The first address in X-Forwarded-For is the person's own.
 * It can be faked by calling the server directly, so it is only good enough
 * for the baseline limit; the strict limit below never relies on it alone.
 */
function clientAddress(req) {
  const first = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const ip = net.isIP(first) ? first : req.ip || "unknown";
  if (!net.isIPv6(ip) || ip.includes(".")) return ip;
  // One home or phone owns a whole /64 of IPv6 addresses.
  const [head, tail = ""] = ip.toLowerCase().split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const full = ip.includes("::") ? [...h, ...Array(8 - h.length - t.length).fill("0"), ...t] : h;
  return full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

/** The signed-in account; else the email being tried; else the address. */
function strictKey(req) {
  if (req.uid) return `uid:${req.uid}`;
  const email = req.body && typeof req.body.email === "string" ? req.body.email.trim().toLowerCase().slice(0, 200) : "";
  return email ? `email:${email}` : `ip:${clientAddress(req)}`;
}

/**
 * Baseline limit applied to the whole API.
 *
 * The previous setting - 4 requests per 20 seconds - throttled ordinary
 * browsing (a single course page fires several parallel calls), so it is
 * relaxed here and the strict limit is applied per-route to the endpoints that
 * actually warrant it: login, registration and payment.
 *
 * 300 a minute because a school, or many customers of one mobile network, can
 * share a single address.
 */
const Limiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  keyGenerator: clientAddress,
  message: { status: "fail", message: "Too many requests, please try again later" },
  standardHeaders: "draft-7",
  legacyHeaders: false,
});

/** Strict limit for credential and payment endpoints. */
const StrictLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  keyGenerator: strictKey,
  message: { status: "fail", message: "Too many attempts, please try again later" },
  standardHeaders: "draft-7",
  legacyHeaders: false,
});

module.exports = Limiter;
module.exports.Limiter = Limiter;
module.exports.StrictLimiter = StrictLimiter;
module.exports.clientAddress = clientAddress;
module.exports.strictKey = strictKey;
