#!/usr/bin/env node
/** Tests that request limits count each person on their own. */
const assert = require("assert");
const express = require("express");
const { Limiter, StrictLimiter, clientAddress } = require("../middleware/Limiter");

const results = [];
const test = async (name, fn) => {
  try { await fn(); results.push(true); console.log(`PASS  ${name}`); }
  catch (e) { results.push(false); console.log(`FAIL  ${name}\n      ${e.stack}`); }
};
const app = express();
app.set("trust proxy", 1);
app.use(express.json());
app.get("/", Limiter, (req, res) => res.send("ok"));
app.post("/strict", (req, res, next) => { req.uid = req.headers["x-uid"]; next(); }, StrictLimiter, (req, res) => res.send("ok"));

const server = app.listen(0, "127.0.0.1", async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (xff) => (await fetch(base, { headers: { "x-forwarded-for": xff } })).status;
  const post = async (headers, body = {}) =>
    (await fetch(`${base}/strict`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) })).status;

  await test("one busy person is stopped; others behind the same proxy are not", async () => {
    for (let i = 0; i < 300; i++) assert.strictEqual(await get("41.1.1.1, 10.0.0.1"), 200);
    assert.strictEqual(await get("41.1.1.1, 10.0.0.1"), 429);
    assert.strictEqual(await get("41.1.1.2, 10.0.0.1"), 200);
  });
  await test("the strict limit follows the account, whatever the address", async () => {
    for (let i = 0; i < 10; i++) assert.strictEqual(await post({ "x-uid": "ada", "x-forwarded-for": `41.2.2.${i}` }), 200);
    assert.strictEqual(await post({ "x-uid": "ada", "x-forwarded-for": "41.9.9.9" }), 429);
    assert.strictEqual(await post({ "x-uid": "bola", "x-forwarded-for": "41.9.9.9" }), 200);
  });
  await test("password guessing on one email is stopped even from many addresses", async () => {
    for (let i = 0; i < 10; i++) await post({ "x-forwarded-for": `41.3.3.${i}` }, { email: "Boss@example.com" });
    assert.strictEqual(await post({ "x-forwarded-for": "41.3.3.99" }, { email: "boss@example.com " }), 429);
  });
  await test("addresses: IPv6 by /64, and nonsense is ignored", async () => {
    const at = (xff) => clientAddress({ headers: { "x-forwarded-for": xff }, ip: "10.0.0.1" });
    assert.strictEqual(at("2c0f:f5c0:1:2::5"), at("2c0f:f5c0:0001:2:a:b:c:d"));
    assert.notStrictEqual(at("2c0f:f5c0:1:2::5"), at("2c0f:f5c0:1:3::5"));
    assert.strictEqual(at("::1"), "0:0:0:0::/64");
    assert.strictEqual(at("hello"), "10.0.0.1");
    assert.strictEqual(at(undefined), "10.0.0.1");
  });
  const bad = results.filter((r) => !r).length;
  console.log(`\n${results.length - bad}/${results.length} checks passed.`);
  process.exit(bad ? 1 : 0);
});
