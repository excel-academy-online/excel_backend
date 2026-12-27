/**
 * The picture shown for a course: the one staff uploaded, or a designed cover
 * for its subject. Covers live on the website at /covers/<subject>-<tone>.webp.
 *
 * Decided here so the app, website and dashboard always show the same one.
 */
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

const designedCover = (course) => `${SITE}/covers/${subjectOf(course)}-${toneOf(course)}.webp`;

/** Pictures from the old website (uploads/2022/10/...) were lost with its server. */
const isLost = (url) => !/^https?:\/\/.+\..+\/.+/.test(url) || /\/wp-content\/?$|\/wp-content\/uploads\/\d{4}\//.test(url);

function courseCover(course) {
  const own = String((course && (course.thumbnail || course.image)) || "");
  return isLost(own) ? designedCover(course || {}) : own;
}

module.exports = { courseCover, designedCover, subjectOf, toneOf, SUBJECTS, TONES };
