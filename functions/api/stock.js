// Cloudflare Pages Function: /api/stock   — real stock counts for parts that have "stock" in products.json
// Only parts with a "stock" number in products.json are counted; every other part works as before
// (in stock or sold out by "available").
// The live count is kept in the D1 table stock (binding DB). The first time a part is seen, its count
// starts from products.json "stock". After that the database count wins: each paid order takes its qty off
// (stripe-webhook.js, once per order even if Stripe retries), and the owner can set a new count on
// /admin/products/ after a restock. At 0 the part shows sold out and checkout refuses it.
// GET  -> { stock: { "<part id>": <count left> } }   (public: counts only, nothing about orders)
// POST { id, qty } with header X-Stats-Key = STATS_KEY -> sets that part's count (admin only)
// Back-in-stock alerts (waitlist.js): a count saved above 0 sends that part's alerts straight away, and page
// views check now and then for alerts due because a part went back to "available": true in products.json.

import { sendDue, maybeSendDue } from "./waitlist.js";

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });

const TABLES = [
  "CREATE TABLE IF NOT EXISTS stock (id TEXT PRIMARY KEY, qty INTEGER NOT NULL, updated_ts INTEGER)",
  // One row per part per paid order, so a Stripe retry never takes stock twice
  "CREATE TABLE IF NOT EXISTS stock_moves (session TEXT NOT NULL, id TEXT NOT NULL, qty INTEGER NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (session, id))",
];
let ready = null;
const ensure = db => ready || (ready = db.batch(TABLES.map(t => db.prepare(t))).catch(e => { ready = null; throw e; }));

// Counts left for every tracked part: { id: qty }. products = the products.json list.
export async function stockLeft(env, products) {
  const tracked = products.filter(p => Number.isInteger(p.stock));
  const out = Object.fromEntries(tracked.map(p => [p.id, Math.max(0, p.stock)]));
  if (!tracked.length || !env.DB) return out;
  await ensure(env.DB);
  const { results } = await env.DB.prepare("SELECT id, qty FROM stock").all();
  for (const r of results || []) if (r.id in out) out[r.id] = Math.max(0, r.qty);
  return out;
}

// "fuel-cap:1,other:2" in the Stripe session metadata (set by checkout.js) -> take it off the counts.
// Returns the parts that just hit 0, for the owner's new-order text.
export async function takeStock(env, session, meta, products) {
  if (!env.DB || !meta) return [];
  await ensure(env.DB);
  const byId = Object.fromEntries(products.map(p => [p.id, p]));
  const soldOut = [];
  for (const bit of String(meta).split(",")) {
    const [id, n] = bit.split(":"), qty = Math.floor(Number(n));
    const p = byId[id];
    if (!p || !Number.isInteger(p.stock) || !(qty >= 1)) continue;
    const claim = await env.DB.prepare("INSERT OR IGNORE INTO stock_moves (session, id, qty, ts) VALUES (?, ?, ?, ?)").bind(session, id, qty, Date.now()).run();
    if (!claim.meta.changes) continue; // already taken for this order
    await env.DB.prepare("INSERT OR IGNORE INTO stock (id, qty, updated_ts) VALUES (?, ?, ?)").bind(id, p.stock, Date.now()).run();
    const left = await env.DB.prepare("UPDATE stock SET qty = MAX(0, qty - ?), updated_ts = ? WHERE id = ? RETURNING qty").bind(qty, Date.now(), id).first();
    if (left && left.qty <= 0) soldOut.push(p.name);
  }
  return soldOut;
}

function same(a, b) { // constant-time compare
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

const products = async request => (await (await fetch(new URL("/products.json", request.url))).json()).products;

export async function onRequestGet({ request, env, waitUntil }) {
  try {
    const list = await products(request);
    if (waitUntil) waitUntil(maybeSendDue(env, new URL(request.url).origin, list).catch(e => console.log("back-in-stock check failed", e.message)));
    return json({ stock: await stockLeft(env, list) });
  }
  catch (e) { return json({ error: "Couldn't read stock" }, 500); }
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.STATS_KEY) return json({ error: "Not set up" }, 503);
  if (!same(request.headers.get("X-Stats-Key") || "", env.STATS_KEY)) return json({ error: "Wrong key" }, 401);
  if (!env.DB) return json({ error: "Database not connected" }, 503);
  let b; try { b = await request.json(); } catch { return json({ error: "Bad request" }, 400); }
  const qty = Math.floor(Number(b.qty));
  const list = await products(request), p = list.find(x => x.id === b.id);
  if (!p || !Number.isInteger(p.stock)) return json({ error: "That part doesn't have a stock count" }, 400);
  if (!(qty >= 0 && qty <= 9999)) return json({ error: "Enter a number from 0 up" }, 400);
  await ensure(env.DB);
  await env.DB.prepare("INSERT INTO stock (id, qty, updated_ts) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET qty = excluded.qty, updated_ts = excluded.updated_ts")
    .bind(p.id, qty, Date.now()).run();
  // Back in stock: text/email everyone waiting for this part now
  if (qty > 0 && waitUntil) waitUntil(sendDue(env, new URL(request.url).origin, list, p.id).catch(e => console.log("back-in-stock alerts failed", e.message)));
  return json({ ok: true, id: p.id, qty });
}
