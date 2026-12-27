/**
 * The picture shown for a course: the one staff uploaded, or a designed cover
 * for its subject with its name on it. The website draws them at
 * /covers/<subject>-<tone>/name.webp?tag=..&name=.. (without a name:
 * /covers/<subject>-<tone>.webp).
 *
 * Decided here so the app, website and dashboard always show the same one.
 */
const { programmeOf } = require("./programmes");

const SITE = (process.env.COVERS_URL || "https://www.excelacademyonline.com").replace(/\/+$/, "");
const TONES = ["peach", "ink", "orange", "sand"];

// First match wins, so the narrower subjects come first.
const SUBJECTS = [
  ["oil", /extractive|petroleum|oil and gas/],
  ["econ", /economic|international tax/],
  ["ethics", /governance|ethic|secretar|\brisk\b|insurance|compliance/],
  ["audit", /audit|assurance|forensic|investigation|fraud/],
  ["it", /information (technology|system)|digital|cyber|\bict\b/],
  ["tax", /tax/],
  ["law", /\blaw\b|legal/],
  ["public", /public sector|government/],
  ["finance", /financial (management|model)|investment|banking|treasury|wealth/],
  ["report", /reporting|ifrs/],
  ["cost", /cost|management accounting|quantitative|statistic|mathematic/],
  ["perf", /performance/],
  ["sheet", /excel|spreadsheet|data anal/],
  ["books", /account|quickbooks|sage|bookkeep/],
  ["talk", /communicat|english|human resource|personnel/],
  ["leader", /strateg|leader|management/],
  ["case", /case study|business|professional competence|entrepreneur/],
  ["market", /stock|securit|market|\bcis\b/],
];

const text = (c) => String((c && c.title) || "").toLowerCase();

function subjectOf(course) {
  // "Excel Academy" in a title is the school, not the spreadsheet.
  const t = text(course).replace(/excel academy/g, "");
  const hit = SUBJECTS.find(([, re]) => re.test(t));
  return hit ? hit[0] : "cap";
}

/**
 * Same course, same colour every time; its revision version gets another one.
 * SEED was picked so the 90 courses at launch rarely sit beside their own colour.
 */
const SEED = 38545;
function toneOf(course, seed = SEED) {
  const t = text(course);
  const name = t.replace(/\([^)]*\)/g, "").replace(/[^a-z0-9]/g, "");
  let h = 2166136261 ^ seed;
  for (const ch of name) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519);
  h ^= h >>> 13;
  return TONES[((h >>> 0) + (/revision/.test(t) ? 2 : 0)) % 4];
}

/**
 * "CITN PT1 - Taxation of Companies (Premium)" is tagged "CITN PT1" and named
 * "Taxation of Companies". Mirrors `tag` and `base` in the app's CoursesModel.
 */
function coverWords(course) {
  const title = String((course && course.title) || "").trim();
  const program = title ? programmeOf(course) : "";
  const mine = program && title.toUpperCase().startsWith(program.toUpperCase());
  const head = mine ? /^([^-–:]+?)\s*[-–:]\s+|^(\S+ ATS \d)\s+/.exec(title) : null;
  const kind = /\s*\((premium|revision)\)\s*$/i;
  const name = title.slice(head ? head[0].length : 0).replace(kind, "").trim();
  const tag = head ? head[1] || head[2] : program;
  return { name, tag: [tag, /\(revision\)\s*$/i.test(title) && "Revision"].filter(Boolean).join(" · ") };
}

function designedCover(course) {
  const art = `${SITE}/covers/${subjectOf(course)}-${toneOf(course)}`;
  const { name, tag } = coverWords(course);
  if (!name) return `${art}.webp`;
  return `${art}/name.webp?${new URLSearchParams({ ...(tag && { tag }), name, v: "1" })}`;
}

/** Pictures from the old website (uploads/2022/10/...) were lost with its server. */
const isLost = (url) => !/^https?:\/\/.+\..+\/.+/.test(url) || /\/wp-content\/?$|\/wp-content\/uploads\/\d{4}\//.test(url);

function courseCover(course) {
  const own = String((course && (course.thumbnail || course.image)) || "");
  return isLost(own) ? designedCover(course || {}) : own;
}

module.exports = { courseCover, designedCover, coverWords, subjectOf, toneOf, SUBJECTS, TONES };
