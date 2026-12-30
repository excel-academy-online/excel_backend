/**
 * The three collections that several pages need whole. Reading them costs one
 * read per document, so everyone shares one copy (see readCache.js).
 * index.js forgets them when staff change something. When one known course
 * changed, only that course is read again: uploading a day's lessons used to
 * re-read every course each time and use up the free daily reads.
 */
const { remember, forget, unavailable } = require("./readCache");
const MIN = 60 * 1000;
const col = (name) => require("../firebaseadminvar").db.collection(name);
const all = (name, ttl) => () => remember(`all:${name}`, ttl, async () => (await col(name).get()).docs);

const everyCourse = all("courses", 60 * MIN);
const changed = new Map(); // course id -> mark, for courses changed since the list was read
const forgetCourses = () => forget("all:courses");

async function courseDocs() {
  for (;;) {
    const docs = await everyCourse();
    if (!changed.size) return docs;
    const marks = [...changed];
    let fresh;
    try {
      fresh = await Promise.all(marks.map(([id]) => col("courses").doc(id).get()));
    } catch (e) {
      if (unavailable(e)) return docs; // still marked, so it is read once Firestore answers
      throw e;
    }
    if ((await everyCourse()) !== docs) continue; // the list was replaced meanwhile
    let unknown = false;
    fresh.forEach((d, i) => {
      const at = docs.findIndex((x) => x.id === d.id);
      if (d.exists && at >= 0) docs[at] = d;
      else if (d.exists) docs.push(d);
      else if (at >= 0) docs.splice(at, 1);
      else unknown = true;
      if (changed.get(marks[i][0]) === marks[i][1]) changed.delete(marks[i][0]);
    });
    docs.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (unknown) forgetCourses(); // not a course's own id: read them all to be safe
  }
}

module.exports = {
  courseDocs,
  userDocs: all("users", 15 * MIN),
  enrolmentDocs: all("enrollments", 15 * MIN),
  forgetCourses,
  courseChanged: (id) => { changed.set(String(id), {}); },
  forgetPeople: () => { forget("all:users"); forget("all:enrollments"); },
};
