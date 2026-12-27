/** Every course has a picture: the uploaded one, or the right designed cover. */
const { courseCover, subjectOf, toneOf } = require("../utils/courseCover");
const { legacyCourse } = require("../utils/legacyCourseShape");
let fails = 0;
const ok = (name, pass) => { console.log(`${pass ? "  ok  " : " FAIL "} ${name}`); if (!pass) fails++; };
const cover = (title, thumbnail) => courseCover({ title, thumbnail });

for (const [title, want] of [
  ["ACCA F6 - Taxation", "tax"], ["CITN PT2 - Tax Audit & Investigation", "audit"], ["CITN PT2 - International Taxation", "econ"],
  ["ACCA F2 - Management Accounting", "cost"], ["ACCA F9 - Financial Management", "finance"], ["ICAN ATS 3 Management (Premium)", "leader"],
  ["ACCA - Strategic Business Reporting (Premium)", "report"], ["ACCA F4 - Corporate & Business Law", "law"], ["CIS L1 - Paper 1.1", "market"],
  ["Microsoft Excel", "sheet"], ["Excel Academy Orientation", "cap"], ["", "cap"],
]) ok(`"${title}" gets the ${want} cover`, subjectOf({ title }) === want);

const mine = "https://courses.excelacademyonline.com/wp-content/uploads/app-files/images/a.png";
ok("an uploaded picture is kept", cover("Taxation", mine) === mine);
const fb = "https://firebasestorage.googleapis.com/v0/b/x/o/a.png?alt=media";
ok("one in Firebase is kept", cover("Taxation", fb) === fb);
for (const lost of ["https://courses.excelacademyonline.com/wp-content/uploads/2022/10/F6.png", "https://courses.excelacademyonline.com/wp-content", "", null])
  ok(`${lost || "no picture"} gets a cover`, /\/covers\/tax-(peach|ink|orange|sand)\.webp$/.test(cover("Taxation", lost)));
ok("the revision version has another colour", toneOf({ title: "Tax (Premium)" }) !== toneOf({ title: "Tax (Revision)" }));
ok("the app gets it as the course picture", legacyCourse({ id: "a", title: "Taxation" }).thumbnail === cover("Taxation"));
process.exit(fails ? 1 : 0);
