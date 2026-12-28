/**
 * The address students' phones and browsers can reach this API on.
 *
 * Some Nigerian networks block onrender.com, so the app, website and dashboard
 * talk to the API through our own domain. Links the API hands out (profile
 * photos, chat photos and PDFs, the page after paying) must use it too, or they
 * never load on those networks.
 */
const SITE = "https://www.excelacademyonline.com";
const BLOCKED = /^https?:\/\/[a-z0-9-]+\.onrender\.com(?=\/|$)/i;

/** A link on the blocked address, moved to our own domain. Anything else is unchanged. */
const reachable = (v) => (typeof v === "string" && BLOCKED.test(v) ? v.replace(BLOCKED, SITE) : v);

/** This API's public origin, with no slash at the end. */
const publicBase = (req) => {
  const host = req && typeof req.get === "function" && req.get("host");
  return reachable((process.env.PUBLIC_BASE_URL || (host ? `${req.protocol}://${host}` : "")).replace(/\/+$/, ""));
};

/** For express's "json replacer": also corrects links saved before this existed. */
const jsonReplacer = (key, value) => reachable(value);

module.exports = { reachable, publicBase, jsonReplacer, SITE };
