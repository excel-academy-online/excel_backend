/**
 * The three collections that several pages need whole. Reading them costs one
 * read per document, so everyone shares one copy (see readCache.js).
 * index.js forgets them when staff change something.
 */
const { remember, forget } = require("./readCache");
const all = (name, ttl) => () => {
  const { db } = require("../firebaseadminvar");
  return remember(`all:${name}`, ttl, async () => (await db.collection(name).get()).docs);
};
const MIN = 60 * 1000;

module.exports = {
  courseDocs: all("courses", 15 * MIN),
  userDocs: all("users", 5 * MIN),
  enrolmentDocs: all("enrollments", 5 * MIN),
  forgetCourses: () => forget("all:courses"),
  forgetPeople: () => { forget("all:users"); forget("all:enrollments"); },
};
