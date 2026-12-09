// Back-in-stock alerts test: runs /api/waitlist and /api/stock against a real SQLite database standing in
// for Cloudflare D1, with texts and emails faked, so nobody is messaged. Runs on every PR (check.yml).
// It proves: sign-ups only on sold-out parts, AJ is texted on each sign-up, duplicates merge, alerts go out
// ONCE when a count goes above 0 or a part is switched back on, opt-out works (and a plain GET doesn't opt out),
// a failed send is retried, and the admin list needs the key.
//   node tools/test-waitlist.mjs        (Node 22.5+ for node:sqlite)
import { readFileSync, mkdtempSync, cpSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const data = JSON.parse(readFileSync(join(ROOT, "products.json"), "utf8"));
const dir = mkdtempSync(join(tmpdir(), "vms-wl-"));
cpSync(join(ROOT, "functions/api"), dir, { recursive: true });
writeFileSync(join(dir, "package.json"), '{"type":"module"}');
const waitlist = await import(pathToFileURL(join(dir, "waitlist.js")));
const stock = await import(pathToFileURL(join(dir, "stock.js")));

// Minimal D1 on node:sqlite: prepare().bind().run()/first()/all(), batch()
function d1() {
  const db = new DatabaseSync(":memory:");
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
  });
  return { prepare: sql => stmt(sql), batch: async list => Promise.all(list.map(s => s.run())), raw: db };
}

let products = structuredClone(data.products), texts = [], emails = [], smsDown = false;
globalThis.fetch = async (url, opts = {}) => {
  url = String(url);
  const res = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  if (url.endsWith("/products.json")) return res({ ...data, products });
  if (url.startsWith("https://sms.example/")) { if (smsDown) return res({ state: "Failed", message: "phone offline" }, 500); const b = JSON.parse(opts.body); texts.push({ to: b.phoneNumbers[0], text: b.textMessage.text }); return res({ state: "Pending" }); }
  if (url === "https://api.resend.com/emails") { const b = JSON.parse(opts.body); emails.push({ to: b.to[0], subject: b.subject, text: b.text }); return res({ id: "e" }); }
  throw new Error("Unexpected fetch in test: " + url);
};

const env = { DB: d1(), STATS_KEY: "k3y", OWNER_MOBILE: "0400000000", SMS_GATEWAY_URL: "https://sms.example/", SMS_GATEWAY_USER: "u", SMS_GATEWAY_PASS: "p", RESEND_API_KEY: "re_x" };
const call = async (fn, { method = "POST", body, query = "", headers = {}, form } = {}) => {
  const waits = [];
  const init = { method, headers: { "CF-Connecting-IP": "1.2.3.4", ...headers } };
  if (form) { init.body = new URLSearchParams(form); }
  else if (body) { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(body); }
  const request = new Request("https://vmstruckparts.com.au/api/x" + query, init);
  const r = await fn({ request, env, waitUntil: p => waits.push(p) });
  await Promise.all(waits);
  const ct = r.headers.get("Content-Type") || "";
  return { status: r.status, body: ct.includes("json") ? await r.json() : await r.text() };
};
const admin = { "X-Stats-Key": "k3y" };
let fails = 0;
const ok = (c, msg) => { if (!c) { fails++; console.log("FAIL", msg); } else console.log("ok  ", msg); };

const out = products.find(p => !p.available && p.slug);
const inP = products.find(p => p.available && !Number.isInteger(p.stock));
const counted = products.find(p => Number.isInteger(p.stock));
ok(out && inP, "found a sold-out and an in-stock part to test with");

// Sign-ups
let r = await call(waitlist.onRequestPost, { body: { id: inP.id, mobile: "0412345678" } });
ok(r.status === 409 && r.body.inStock, "in-stock part refuses a sign-up");
r = await call(waitlist.onRequestPost, { body: { id: out.id } });
ok(r.status === 400, "needs a mobile or email");
r = await call(waitlist.onRequestPost, { body: { id: out.id, mobile: "12345" } });
ok(r.status === 400, "bad mobile refused");
r = await call(waitlist.onRequestPost, { body: { id: out.id, mobile: "0412 345 678", email: "Bob@Example.com" } });
ok(r.status === 200 && r.body.waiting === 1, "sign-up saved");
ok(texts.length === 1 && texts[0].to === "+61400000000" && texts[0].text.includes("1 now waiting"), "AJ texted on sign-up");
r = await call(waitlist.onRequestPost, { body: { id: out.id, mobile: "+61412345678" } });
ok(r.body.already, "same mobile again merges, not a second row");
r = await call(waitlist.onRequestPost, { body: { id: out.id, email: "jo@example.com" } });
ok(r.body.waiting === 2, "second customer");
r = await call(waitlist.onRequestPost, { body: { id: out.id, email: "bot@example.com", hp: "spam" } });
ok((await env.DB.prepare("SELECT COUNT(*) n FROM waitlist").first()).n === 2, "honeypot sign-up not saved");

// Admin list
r = await call(waitlist.onRequestGet, { method: "GET" });
ok(r.status === 401, "admin list needs the key");
r = await call(waitlist.onRequestGet, { method: "GET", headers: admin });
ok(r.body.lists[out.id].length === 2, "admin list shows both waiting");

// Not back yet: nothing sent
texts = []; emails = [];
r = await call(waitlist.onRequestPost, { body: { action: "send" }, headers: admin });
ok(r.body.sent === 0 && !texts.length && !emails.length, "nothing sent while still sold out");

// Back in stock via products.json (available: true), picked up by a page view hitting /api/stock
products.find(p => p.id === out.id).available = true;
await call(stock.onRequestGet, { method: "GET" });
const cust = texts.filter(t => t.to === "+61412345678");
ok(cust.length === 1 && cust[0].text.includes("/parts/" + out.slug + "/") && cust[0].text.includes("?off="), "customer texted once with buy link + opt-out");
ok(emails.filter(e => e.to === "bob@example.com").length === 1 && emails.filter(e => e.to === "jo@example.com").length === 1, "both customers emailed once");
ok(texts.some(t => t.to === "+61400000000" && t.text.includes("back-in-stock alerts sent")), "AJ told the alerts went out");
const n = texts.length + emails.length;
await call(stock.onRequestGet, { method: "GET" });
await call(waitlist.onRequestPost, { body: { action: "send" }, headers: admin });
ok(texts.length + emails.length === n, "never sent twice");

// Counted part: restock count above 0 on /admin/products/ sends straight away
if (counted) {
  texts = []; emails = [];
  await call(stock.onRequestPost, { body: { id: counted.id, qty: 0 }, headers: admin });
  r = await call(waitlist.onRequestPost, { body: { id: counted.id, mobile: "0498765432" } });
  ok(r.status === 200, "sign-up on a counted part at 0");
  smsDown = true; texts = [];
  await call(stock.onRequestPost, { body: { id: counted.id, qty: 3 }, headers: admin });
  const row = await env.DB.prepare("SELECT * FROM waitlist WHERE mobile = '+61498765432'").first();
  ok(!row.sent_ts && row.tries === 1, "text failed: left waiting to retry");
  smsDown = false;
  await call(waitlist.onRequestPost, { body: { action: "send" }, headers: admin });
  ok(texts.filter(t => t.to === "+61498765432").length === 1, "retried and texted once SMS was back");
}

// Opt-out: GET shows a page only, POST opts out
products.find(p => p.id === out.id).available = false;
await call(waitlist.onRequestPost, { body: { id: out.id, mobile: "0411111111" } });
const tok = (await env.DB.prepare("SELECT token FROM waitlist WHERE mobile = '+61411111111'").first()).token;
r = await call(waitlist.onRequestGet, { method: "GET", query: "?off=" + tok });
ok(r.body.includes("Stop alerts") && !(await env.DB.prepare("SELECT off_ts FROM waitlist WHERE token = ?").bind(tok).first()).off_ts, "GET opt-out link only shows a button");
r = await call(waitlist.onRequestPost, { form: { off: tok } });
ok(r.body.includes("off the list") && (await env.DB.prepare("SELECT off_ts FROM waitlist WHERE token = ?").bind(tok).first()).off_ts, "button opts out");
texts = [];
products.find(p => p.id === out.id).available = true;
await call(waitlist.onRequestPost, { body: { action: "send" }, headers: admin });
ok(!texts.some(t => t.to === "+61411111111"), "opted-out customer not texted");

// Rate limit
for (let i = 0; i < 12; i++) r = await call(waitlist.onRequestPost, { body: { id: products.find(p => !p.available).id, email: `x${i}@example.com` } });
ok(r.status === 429, "more than 10 sign-ups an hour from one address refused");

if (fails) { console.log(`\n${fails} check(s) failed`); process.exit(1); }
console.log("\nBack-in-stock alerts: all checks passed");
