const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const xss = require("xss-clean");
const cookieParser = require("cookie-parser");
const mongoSanitize = require("express-mongo-sanitize");
const morgan = require("morgan");
require("dotenv").config();

const globalErrorHandler = require("./utils/errors/errorController");
const AppError = require("./utils/errors/AppError");
const videoRouter = require("./routes/videos");
const userRouter = require("./routes/user.routes");
const adminRouter = require("./routes/admin.routes");
const dashboardRouter = require("./routes/dashboard.routes");
const courseRouter = require("./routes/course.routes");
const gamification = require("./routes/gamification.routes");
const roles = require("./routes/roles_modules.routes");
const community = require("./routes/community.routes");
const advertisement = require("./routes/advertisement.routes");
const studentsRouter = require("./routes/students.routes");
const paymentRouter = require("./routes/purchase.routes");
const announcementRouter = require("./routes/announcement.routes");
const certRouter = require("./routes/cert.routes");
const chatRouter = require("./routes/chat.routes");
const quizRouter = require("./routes/quiz.routes");
const mockExamRouter = require("./routes/mockExam.routes");
const videosRouter = require("./routes/videos.routes");
const adminChatRouter = require("./routes/adminChat.routes");
const rolesRouter = require("./routes/roles.routes");
const notificationRouter = require("./routes/notification.routes");
const referralRouter = require("./routes/referral.routes");
const { optionalAuth } = require("./middleware/auth");
const { CourseSections } = require("./controllers/discover.controller");
const Connect = require("./utils/Db.config");
const Limiter = require("./middleware/Limiter");

// Initialises the Firebase Admin SDK as a side effect of being required.
require("./firebaseadminvar");

const app = express();

// An uncaught exception leaves the process in an unknown state, so we log and
// let the supervisor restart us.
process.on("uncaughtException", (err) => {
  console.error("Uncaught exception, shutting down:", err.name, err.message);
  console.error(err.stack);
  process.exit(1);
});

// Behind Render's proxy, so req.ip (and therefore rate limiting) needs the
// X-Forwarded-For header to be trusted.
app.set("trust proxy", 1);

app.use(helmet());
app.set("json replacer", require("./utils/publicUrl").jsonReplacer);

// An allowlist rather than a wildcard: credentials cannot be sent to `*`, and
// cookie-based sessions would otherwise be readable by any origin.
const allowedOrigins = (process.env.CORS_ORIGINS || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
// The student dashboard's own address, whatever the env list says.
if (allowedOrigins.length) allowedOrigins.push("https://dashboard.excelacademyonline.com");

app.use(
  cors({
    origin(origin, callback) {
      // Mobile apps and server-to-server calls send no Origin header.
      if (!origin) return callback(null, true);
      if (allowedOrigins.length === 0 || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error(`Origin ${origin} is not allowed by CORS`));
    },
    credentials: true,
  })
);

// Cap request bodies; the default is unbounded enough to be a cheap DoS.
// Keep the raw bytes: Paystack signs the exact body it sends, so the webhook
// has to verify against those bytes, not a re-serialised copy.
app.use(express.json({ limit: "1mb", verify: (req, res, buf) => { req.rawBody = buf; } }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use(xss());
app.use(mongoSanitize());
app.use(morgan(process.env.NODE_ENV === "production" ? "combined" : "dev"));
app.use(cookieParser());

// Baseline rate limit across the whole API. Auth and payment routes add their
// own stricter limiter on top.
app.use(Limiter);

app.get("/health", (req, res) =>
  res.status(200).json({ status: "ok", uptime: process.uptime() })
);

// The app's course catalogue is cached (it was re-read from Firestore every
// minute). Any successful change to courses - on these routes - clears it at
// once, so students never see a stale catalogue.
app.use(["/api/course", "/api/dashboard", "/api/videos", "/api/create-course", "/api/course-upload"], (req, res, next) => {
  if (req.method !== "GET") {
    res.on("finish", () => {
      if (res.statusCode < 400) require("./controllers/course.controller")._resetCatalogueCache();
    });
  }
  next();
});

// The shared student and enrolment lists: a change made by staff shows at once,
// a student's own (a purchase, a new account) within five minutes.
app.use("/api", (req, res, next) => {
  if (req.method !== "GET") {
    res.on("finish", () => {
      if (res.statusCode < 400 && ["admin", "superadmin"].includes(req.role) && !/chat|session|recovery|notifications/.test(req.originalUrl)) {
        require("./controllers/student.controller").clearStudentsCache();
      }
      if (res.statusCode < 400 && req.originalUrl.startsWith("/api/gamification")) require("./utils/readCache").forget("questions:");
    });
  }
  next();
});

app.use("/api", videoRouter);
app.use("/api/auth", userRouter);
app.use("/api/admin", adminRouter);
app.use("/api/dashboard", dashboardRouter);
app.use("/api/course", courseRouter);
app.use("/api/coupons", require("./routes/coupon.routes"));
app.use("/api/gamification", gamification);
app.use("/api/roles", roles);
app.use("/api/community", community);
app.use("/api/advertisement", advertisement);
app.use("/api/students", studentsRouter);
app.use("/api/announcements", announcementRouter);
app.use("/api/payment", paymentRouter);
app.use("/api/certificates", certRouter);
app.use("/api/chat", chatRouter);
app.use("/api/ai-tutor", require("./routes/aiTutor.routes"));
app.use("/api/quiz", quizRouter);
app.use("/api/mock-exams", mockExamRouter);
app.use("/api/videos", videosRouter);
app.use("/api/admin-chat", adminChatRouter);
app.use("/api/roles", rolesRouter);
app.use("/api/notifications", notificationRouter);
app.use("/api/referrals", referralRouter);
// Nightly database backup, triggered by the VPS (shared-key auth).
app.use("/api/ops", require("./routes/ops.routes"));
// Home screen rows. Public; signed-in students get personal recommendations.
app.get("/api/course-sections", optionalAuth, CourseSections);

app.all("*", (req, res, next) => {
  next(
    new AppError(
      `Can not find ${req.originalUrl} with ${req.method} on this server`,
      404
    )
  );
});
app.use(globalErrorHandler);

const Port = process.env.PORT || 7070;

let server;
// Staff-made programmes, loaded for the whole process and kept fresh across instances.
const { refreshProgrammes, freshProgrammes } = require("./utils/programmes");
refreshProgrammes().catch((e) => console.error("Programmes:", e.message));
setInterval(() => freshProgrammes().catch(() => {}), 15 * 60 * 1000).unref();
const { syncAdminPassword } = require("./utils/syncAdminPassword");
syncAdminPassword();

const start = () =>
  (server = app.listen(Port, () => console.log(`Server running on port ${Port}`)));

// With DATA_SOURCE=firestore the course and payment reads come from Firestore,
// so MongoDB is no longer needed to serve traffic. A few legacy Mongoose routes
// remain (the unused bcrypt login, the Admin model), so we still try to connect
// and warn loudly rather than pretend the database is there.
const firestoreMode = (process.env.DATA_SOURCE || "mongo").toLowerCase() === "firestore";

Connect()
  .then(start)
  .catch((err) => {
    if (firestoreMode) {
      console.warn(
        `MongoDB unavailable (${err.message}). Continuing on Firestore; any ` +
          "remaining Mongoose-backed route will fail until it is migrated."
      );
      return start();
    }
    // Without a database every request 500s, so refuse to come up at all
    // rather than serving a process that looks healthy and is not.
    console.error("Could not connect to MongoDB, aborting startup:", err.message);
    process.exit(1);
  });

process.on("unhandledRejection", (err) => {
  console.error("Unhandled rejection, shutting down:", err.name, err.message);
  if (server) {
    server.close(() => process.exit(1));
  } else {
    process.exit(1);
  }
});

module.exports = app;
