/** Firestore is read once and shared, stays correct after a change, and survives an outage. */
const { remember, forget, _clear } = require("../utils/readCache");
let fails = 0;
const ok = (name, pass) => { console.log(`${pass ? "  ok  " : " FAIL "} ${name}`); if (!pass) fails++; };
(async () => {
  let n = 0;
  const read = async () => ++n;
  await Promise.all([1, 2, 3].map(() => remember("a:1", 1000, read)));
  ok("several people asking at once is one read", n === 1 && (await remember("a:1", 1000, read)) === 1);
  forget("a:");
  ok("a change is seen straight away", (await remember("a:1", 1000, read)) === 2);
  let done;
  forget("a:");
  const slow = remember("a:1", 1000, () => new Promise((r) => (done = r)));
  forget("a:"); done("old"); await slow;
  ok("something changed during a read is not kept", (await remember("a:1", 1000, read)) === 3);
  forget("a:");
  const down = async () => { throw Object.assign(new Error("8 RESOURCE_EXHAUSTED: Quota exceeded."), { code: 8 }); };
  ok("the last copy is served when the daily limit is reached", (await remember("a:1", 1000, down)) === 3);
  ok("with no copy the error is reported", await remember("b:1", 1000, down).then(() => false, () => true));
  ok("a real mistake is not hidden", await remember("a:1", 1000, async () => { throw new Error("bug"); }).then(() => false, () => true));
  _clear();
  process.exit(fails ? 1 : 0);
})();
