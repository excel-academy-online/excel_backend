/**
 * Photos and PDFs sent in chats (study groups and the tutor chat).
 *
 * Kept in Firestore (`communityMedia/{id}`) and served from
 * /api/community/media/:id. The id is random and unguessable.
 */
const crypto = require("crypto");
const { db } = require("../firebaseadminvar");
const AppError = require("./errors/AppError");

const MAX_MEDIA_BYTES = 700 * 1024;

const baseUrl = (req) =>
  (process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");

/** The real type from the file's first bytes; the sender's word isn't trusted. */
function sniff(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  if (buf.toString("latin1", 0, 5) === "%PDF-") return "application/pdf";
  return null;
}

/** Reads { attachment (base64), fileName } from a request body; null when there is none. */
function readAttachment(body = {}) {
  const raw = String(body.attachment || "").replace(/^data:[^,]+,/, "");
  if (!raw) return null;
  const buf = Buffer.from(raw, "base64");
  if (buf.length > MAX_MEDIA_BYTES) throw new AppError("That file is too large - the limit is 700 KB", 413);
  const type = sniff(buf);
  if (!type) throw new AppError("You can share photos (JPEG, PNG, WebP) or PDF files", 400);
  return { buf, type, name: String(body.fileName || "").slice(0, 120) };
}

/** Stores it; returns { url, kind: "pdf" | "image", name, size }. */
async function saveAttachment(req, media, extra = {}) {
  const id = crypto.randomBytes(16).toString("hex");
  await db.collection("communityMedia").doc(id).set({
    data: media.buf.toString("base64"),
    type: media.type,
    name: media.name,
    sender: req.uid,
    createdAt: new Date().toISOString(),
    ...extra,
  });
  return {
    url: `${baseUrl(req)}/api/community/media/${id}`,
    kind: media.type === "application/pdf" ? "pdf" : "image",
    name: media.name,
    size: media.buf.length,
  };
}

module.exports = { readAttachment, saveAttachment, MAX_MEDIA_BYTES };
