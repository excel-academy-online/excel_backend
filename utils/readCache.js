/**
 * Remembers what was read from Firestore, because every read is counted (and
 * the free plan stops the whole site once a day's reads are used up).
 *
 * All writes go through this server, so whoever changes something calls
 * forget() and the next request reads it fresh. The time limit is only a
 * safety net. If Firestore can't answer, the last good copy is served.
 */
const store = new Map(); // key -> { at, value, version, loading }
const MAX_KEYS = 2000;

const unavailable = (e) =>
  [4, 8, 14].includes(e && e.code) || /RESOURCE_EXHAUSTED|UNAVAILABLE|DEADLINE_EXCEEDED|Quota exceeded/i.test(String((e && e.message) || ""));

async function remember(key, ttlMs, load) {
  let e = store.get(key);
  if (e && e.has && Date.now() - e.at < ttlMs) return e.value;
  if (e && e.loading) return e.loading; // several people asking at once = one read
  if (!e) {
    if (store.size >= MAX_KEYS) store.delete(store.keys().next().value);
    store.set(key, (e = { at: 0, version: 0, has: false }));
  }
  const version = e.version;
  const loading = (async () => {
    try {
      const value = await load();
      // Changed while we were reading: hand it over but don't keep it.
      if (e.version === version) Object.assign(e, { value, has: true, at: Date.now() });
      return value;
    } catch (err) {
      if (e.has && unavailable(err)) {
        console.warn(`Firestore unavailable, serving the last copy of ${key}`);
        return e.value;
      }
      throw err;
    } finally {
      if (e.loading === loading) e.loading = null;
    }
  })();
  e.loading = loading;
  return loading;
}

/** Everything whose key starts with [prefix] is read again next time. */
function forget(prefix) {
  for (const [k, e] of store) {
    if (k.startsWith(prefix)) Object.assign(e, { at: 0, version: e.version + 1, loading: null });
  }
}

module.exports = { remember, forget, unavailable, _clear: () => store.clear() };
