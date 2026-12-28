/** In-memory Firestore for tests. Set `box.store` to seed it. */
const box = { store: {} };
let autoId = 0;
const colOf = (p) => (box.store[p] = box.store[p] || {});

function query(colPath, conds = [], order = null, max = Infinity) {
  const run = () => {
    let docs = Object.entries(colOf(colPath))
      .filter(([, d]) => conds.every(([f, op, v]) =>
        op === "==" ? d[f] === v : op === "array-contains" ? (d[f] || []).includes(v) : op === "in" ? v.includes(d[f]) : op === ">=" ? d[f] >= v : op === ">" ? d[f] > v : false))
      .map(([id, d]) => snapOf(colPath, id, d));
    if (order) {
      const [field, dir] = order;
      docs.sort((a, b) => (dir === "desc" ? -1 : 1) * ((a.data()[field] || 0) - (b.data()[field] || 0)));
    }
    return docs.slice(0, max);
  };
  return {
    where: (f, op, v) => query(colPath, [...conds, [f, op, v]], order, max),
    orderBy: (field, dir) => query(colPath, conds, [field, dir], max),
    limit: (n) => query(colPath, conds, order, n),
    count: () => ({ async get() { const n = run().length; return { data: () => ({ count: n }) }; } }),
    async get() { const docs = run(); return { empty: !docs.length, docs }; },
  };
}
function snapOf(colPath, id, d) {
  return { id, exists: d !== undefined, ref: docRef(colPath, id), data: () => (d === undefined ? undefined : JSON.parse(JSON.stringify(d))) };
}
function deepMerge(a, b) {
  const out = { ...(a || {}) };
  for (const [k, v] of Object.entries(b)) {
    out[k] = v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" && !Array.isArray(out[k]) ? deepMerge(out[k], v) : v;
  }
  return out;
}
function docRef(colPath, id) {
  return {
    id,
    async get() { return snapOf(colPath, id, colOf(colPath)[id]); },
    async set(data, opts) { const c = colOf(colPath); c[id] = opts && opts.merge ? deepMerge(c[id], data) : JSON.parse(JSON.stringify(data)); },
    async update(data) { const c = colOf(colPath); if (!c[id]) throw new Error("no document"); c[id] = { ...c[id], ...JSON.parse(JSON.stringify(data)) }; },
    async delete() { delete colOf(colPath)[id]; },
    collection: (sub) => collection(`${colPath}/${id}/${sub}`),
  };
}
function collection(colPath) {
  return {
    ...query(colPath),
    doc: (id) => docRef(colPath, id || `auto${++autoId}`),
    async add(data) { const ref = docRef(colPath, `auto${++autoId}`); await ref.set(data); return ref; },
  };
}
const db = {
  collection,
  async getAll(...refs) { return Promise.all(refs.map((r) => r.get())); },
  batch() { const ops = []; return { set: (r, d, o) => ops.push([r, d, o]), async commit() { for (const [r, d, o] of ops) await r.set(d, o); } }; },
  async runTransaction(fn) { return fn({ get: (r) => r.get(), set: (r, d, o) => r.set(d, o) }); },
};


module.exports = { db, box };
