/**
 * Sends email through Resend's web API. Render's free plan blocks SMTP, so
 * nodemailer with a mailbox password can't work there.
 *
 *   RESEND_API_KEY   key from resend.com
 *   MAIL_FROM        e.g. "Excel Academy <no-reply@excelacademyonline.com>"
 *                    (the domain must be verified in Resend)
 */
const AppError = require("./errors/AppError");

const mailReady = () => !!(process.env.RESEND_API_KEY && process.env.MAIL_FROM);

/** [key] stops the same email being sent twice (Resend remembers it for a day). */
async function sendMail({ to, subject, text, html, key }) {
  if (!mailReady()) throw new AppError("Email is not set up on this server yet", 503);
  let res;
  try {
    res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) },
      body: JSON.stringify({ from: process.env.MAIL_FROM, to: [to], subject, text, ...(html ? { html } : {}) }),
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    console.error("Email failed:", err.message);
    throw new AppError("Could not send the email. Please try again.", 502);
  }
  if (!res.ok) {
    // The provider's reason goes to the log only.
    console.error("Email refused:", res.status, (await res.text().catch(() => "")).slice(0, 300));
    throw new AppError("Could not send the email. Please try again.", 502);
  }
}

module.exports = { mailReady, sendMail };
