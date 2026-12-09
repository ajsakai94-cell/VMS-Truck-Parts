// Cloudflare Pages Function: /api/waitlist   "Tell me when it's back in stock"
// A customer on a sold-out part page leaves a mobile and/or email (notify-me.js). When that part is back in
// stock they get ONE text and/or email with a direct link to buy it, then they're done (never messaged again
// for that request). Every message has an opt-out link (/api/waitlist?off=<token>), and AJ gets a text each
// time someone joins a list, so he can see what's worth restocking.
//
// "Back in stock" = products.json "available": true AND, for parts with a real stock count (stock.js),
// a count above 0. Alerts go out:
//   - straight away when AJ saves a count above 0 on /admin/products/ (stock.js POST)
//   - after a products.json change goes live (sold out -> available: true): the next page view that asks
//     /api/stock checks for due alerts, at most once every 5 minutes
//   - when AJ presses "Send due alerts now" on /admin/products/
//
// POST { id, mobile, email, hp }             public sign-up (hp = honeypot field, must be empty)
// POST { off: token }                         public opt-out (the page at GET ?off= posts this)
// GET  ?off=<token>                           small page with a "Stop alerts" button (a GET alone never opts out,
//                                             so email link scanners can't opt people out by accident)
// GET  with X-Stats-Key                       AJ: everyone waiting, per part
// POST { action: "remove", rid } / { action: "send" } with X-Stats-Key   AJ: take someone off / send due alerts now
// Needs the D1 binding DB; texts/emails use the same secrets as the order messages (notify.js).

import { sendSms, sendEmail, mobile, firstName, SHOP } from "./notify.js";
import { stockLeft } from "./stock.js";

const SITE = "https://vmstruckparts.com.au";
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });

const TABLES = [
  // One row per sign-up. sent_ts = alert sent (done), off_ts = opted out or removed by AJ. tries = failed send attempts.
  `CREATE TABLE IF NOT EXISTS waitlist (id INTEGER PRIMARY KEY AUTOINCREMENT, part TEXT NOT NULL, mobile TEXT, email TEXT,
    ts INTEGER NOT NULL, token TEXT NOT NULL, ip TEXT, sent_ts INTEGER, off_ts INTEGER, tries INTEGER NOT NULL DEFAULT 0, result TEXT)`,
  "CREATE INDEX IF NOT EXISTS waitlist_part ON waitlist (part, sent_ts, off_ts)",
  "CREATE UNIQUE INDEX IF NOT EXISTS waitlist_token ON waitlist (token)",
];
let ready = null;
const ensure = db => ready || (ready = db.batch(TABLES.map(t => db.prepare(t))).catch(e => { ready = null; throw e; }));

function same(a, b) { // constant-time compare
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const isAdmin = (request, env) => !!env.STATS_KEY && same(request.headers.get("X-Stats-Key") || "", env.STATS_KEY);
const token = () => [...crypto.getRandomValues(new Uint8Array(9))].map(b => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");
const hashIp = async ip => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("vms-wl:" + ip)))].slice(0, 8).map(b => b.toString(16).padStart(2, "0")).join("");
const cleanEmail = e => { const v = String(e || "").trim().toLowerCase().slice(0, 200); return /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/.test(v) ? v : null; };
const money = n => "$" + Number(n).toLocaleString("en-AU", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const shortName = p => p.name.replace(/ to suit .*$/, "");
const buyUrl = p => `${SITE}/parts/${p.slug}/?bis=1`;
const offUrl = t => `${SITE}/api/waitlist?off=${t}`;

const loadProducts = async origin => (await (await fetch(origin + "/products.json")).json()).products;

// Parts that can be bought right now: { id: product }
async function inStock(env, products) {
  const left = await stockLeft(env, products);
  return Object.fromEntries(products.filter(p => p.available && (!(p.id in left) || left[p.id] > 0)).map(p => [p.id, p]));
}

// ---- Messages
export const alertSms = (p, t) =>
  `${SHOP.name}: good news, the ${shortName(p)} is back in stock${p.price != null ? " (" + money(p.price) + ")" : ""}. Limited stock. Buy it here: ${buyUrl(p)} Questions? Call or text ${SHOP.phone}. Stop alerts: ${offUrl(t)}`;

export function alertEmail(p, t) {
  const subject = `Back in stock: ${shortName(p)}`;
  const text = `Hi,

Good news: the ${p.name} is back in stock at ${SHOP.name}${p.price != null ? ", " + money(p.price) : ""}.

You asked us to let you know. Stock is limited, so it's first in, first served.

Buy it here: ${buyUrl(p)}

Questions, or want to check it fits your truck? Reply to this email or call or text ${SHOP.phone}.

${SHOP.name}
vmstruckparts.com.au

This is the only alert we'll send for this request. To stop alerts: ${offUrl(t)}`;
  const html = `<!doctype html><html><body style="margin:0;background:#f4f4f2;font-family:Arial,Helvetica,sans-serif;color:#16181b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f2"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:10px;overflow:hidden">
<tr><td style="background:#16181b;padding:16px 22px;color:#fff;font-size:22px;font-weight:700;letter-spacing:.5px">VMS<span style="color:#c8102e">.</span> <span style="font-size:13px;font-weight:400;letter-spacing:2px;text-transform:uppercase">Truck Parts</span></td></tr>
<tr><td style="padding:22px;font-size:15px;line-height:1.5">
<h1 style="font-size:21px;margin:0 0 12px">It's back in stock</h1>
${p.image ? `<p style="margin:0 0 12px"><img src="${esc(SITE + (p.thumb || p.image))}" alt="" width="160" height="160" style="border-radius:8px;background:#f4f4f2"></p>` : ""}
<p style="margin:0 0 6px;font-size:17px;font-weight:700">${esc(p.name)}</p>
${p.price != null ? `<p style="margin:0 0 14px;font-size:19px;font-weight:700;color:#c8102e">${esc(money(p.price))}</p>` : ""}
<p style="margin:0 0 16px">You asked us to let you know when it was back. Stock is limited, so it's first in, first served.</p>
<p style="margin:0 0 18px"><a href="${esc(buyUrl(p))}" style="display:inline-block;background:#c8102e;color:#fff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:8px">Buy it now</a></p>
<p style="margin:0;color:#555">Want to check it fits your truck first? Reply to this email, or call or text <a href="tel:+61481309893" style="color:#c8102e">${SHOP.phone}</a>.</p>
</td></tr>
<tr><td style="padding:14px 22px;background:#fafaf8;color:#777;font-size:12px">${SHOP.name} &middot; Mercedes-Benz Actros MP4 parts specialists &middot; This is the only alert we'll send for this request. <a href="${esc(offUrl(t))}" style="color:#777">Stop alerts</a></td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

// ---- Send every due alert (part back in stock, not sent, not opted out). Each row is claimed before it's
// sent, so two runs at once can't message anyone twice. A row whose text AND email both fail is tried again
// on a later run, at most 3 times.
export async function sendDue(env, origin, products, onlyPart) {
  if (!env.DB) return { sent: 0 };
  await ensure(env.DB);
  products = products || await loadProducts(origin);
  const ready = await inStock(env, products);
  const ids = Object.keys(ready).filter(id => !onlyPart || id === onlyPart);
  if (!ids.length) return { sent: 0 };
  const { results } = await env.DB.prepare(`SELECT * FROM waitlist WHERE sent_ts IS NULL AND off_ts IS NULL AND tries < 3 AND part IN (${ids.map(() => "?").join(",")}) ORDER BY ts LIMIT 100`).bind(...ids).all();
  const done = {};
  for (const r of results || []) {
    const claim = await env.DB.prepare("UPDATE waitlist SET sent_ts = ? WHERE id = ? AND sent_ts IS NULL AND off_ts IS NULL").bind(Date.now(), r.id).run();
    if (!claim.meta.changes) continue;
    const p = ready[r.part], mail = alertEmail(p, r.token);
    const [sms, em] = await Promise.all([
      r.mobile ? sendSms(env, r.mobile, alertSms(p, r.token)) : null,
      r.email ? sendEmail(env, r.email, mail.subject, mail.text, mail.html) : null,
    ]);
    const ok = (sms && sms.ok) || (em && em.ok);
    const result = [sms && "text: " + (sms.ok ? "sent" : sms.skipped || sms.error), em && "email: " + (em.ok ? "sent" : em.skipped || em.error)].filter(Boolean).join("; ");
    if (ok) await env.DB.prepare("UPDATE waitlist SET result = ? WHERE id = ?").bind(result.slice(0, 300), r.id).run();
    else await env.DB.prepare("UPDATE waitlist SET sent_ts = NULL, tries = tries + 1, result = ? WHERE id = ?").bind(result.slice(0, 300), r.id).run();
    const d = done[r.part] || (done[r.part] = { name: shortName(p), texted: 0, emailed: 0, failed: 0 });
    if (sms && sms.ok) d.texted++;
    if (em && em.ok) d.emailed++;
    if (!ok) d.failed++;
  }
  const parts = Object.values(done);
  if (parts.length && env.OWNER_MOBILE)
    await sendSms(env, env.OWNER_MOBILE, "VMS website: back-in-stock alerts sent. " + parts.map(d =>
      `${d.name}: ${d.texted} texted, ${d.emailed} emailed${d.failed ? `, ${d.failed} couldn't be reached (will retry)` : ""}`).join(". ") + ". vmstruckparts.com.au/admin/products/");
  return { sent: parts.reduce((s, d) => s + d.texted + d.emailed, 0), parts };
}

// Called from /api/stock page views: at most one check every 5 minutes per Cloudflare location.
export async function maybeSendDue(env, origin, products) {
  if (!env.DB) return;
  const c = typeof caches !== "undefined" ? caches.default : null;
  const k = new Request(SITE + "/__waitlist-check");
  if (c && (await c.match(k))) return;
  if (c) await c.put(k, new Response("1", { headers: { "Cache-Control": "max-age=300" } }));
  await ensure(env.DB);
  const due = await env.DB.prepare("SELECT 1 FROM waitlist WHERE sent_ts IS NULL AND off_ts IS NULL AND tries < 3 LIMIT 1").first();
  if (due) await sendDue(env, origin, products);
}

// ---- Opt-out page
const page = (title, inner) => new Response(`<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} | ${SHOP.name}</title></head>
<body style="margin:0;background:#f4f4f2;font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#16181b"><main style="max-width:480px;margin:40px auto;background:#fff;border-radius:12px;padding:24px">
<p style="margin:0 0 14px;font-weight:700;font-size:20px">VMS<span style="color:#c8102e">.</span> <small style="font-weight:400;font-size:12px;letter-spacing:2px;text-transform:uppercase">Truck Parts</small></p>
<h1 style="font-size:21px;margin:0 0 10px">${esc(title)}</h1>${inner}
<p style="margin:18px 0 0"><a href="/" style="color:#c8102e">Back to the shop</a></p></main></body></html>`,
  { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });

async function optOut(env, t) {
  const row = await env.DB.prepare("SELECT * FROM waitlist WHERE token = ?").bind(t).first();
  if (!row) return null;
  // Opt out every request from the same mobile or email that hasn't been sent yet, not just this one
  await env.DB.prepare("UPDATE waitlist SET off_ts = ? WHERE off_ts IS NULL AND sent_ts IS NULL AND (id = ? OR (mobile IS NOT NULL AND mobile = ?) OR (email IS NOT NULL AND email = ?))")
    .bind(Date.now(), row.id, row.mobile, row.email).run();
  return row;
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url), off = url.searchParams.get("off");
  if (off != null) {
    if (!env.DB) return page("Something went wrong", `<p>Please call or text ${SHOP.phone} and we'll take you off the list.</p>`);
    await ensure(env.DB);
    const row = /^[a-z0-9]{6,20}$/.test(off) && await env.DB.prepare("SELECT part, off_ts FROM waitlist WHERE token = ?").bind(off).first();
    if (!row) return page("Link not found", `<p>This link has expired or isn't right. To stop alerts, call or text ${SHOP.phone}.</p>`);
    if (row.off_ts) return page("You're off the list", "<p>We won't send you any more back-in-stock alerts.</p>");
    return page("Stop back-in-stock alerts?", `<p>Press the button and we won't text or email you about this part again.</p>
<form method="post" action="/api/waitlist"><input type="hidden" name="off" value="${esc(off)}"><button style="font:inherit;font-weight:700;background:#c8102e;color:#fff;border:0;border-radius:8px;padding:12px 20px;cursor:pointer">Stop alerts</button></form>`);
  }
  if (!isAdmin(request, env)) return json({ error: env.STATS_KEY ? "Wrong key" : "Not set up" }, env.STATS_KEY ? 401 : 503);
  if (!env.DB) return json({ error: "Database not connected" }, 503);
  await ensure(env.DB);
  const { results } = await env.DB.prepare("SELECT id, part, mobile, email, ts, sent_ts, off_ts, tries, result FROM waitlist ORDER BY ts DESC LIMIT 2000").all();
  const lists = {};
  for (const r of results || []) (lists[r.part] || (lists[r.part] = [])).push(r);
  return json({ lists });
}

export async function onRequestPost({ request, env, waitUntil }) {
  const origin = new URL(request.url).origin;
  let b = {};
  const form = /form/.test(request.headers.get("Content-Type") || "");
  try { b = form ? Object.fromEntries(await request.formData()) : await request.json(); } catch { return json({ error: "Bad request" }, 400); }
  if (!env.DB) return form ? page("Something went wrong", `<p>Please call or text ${SHOP.phone}.</p>`) : json({ error: "Not available right now. Call or text " + SHOP.phone + "." }, 503);
  await ensure(env.DB);

  // Opt-out (from the page above, or a fetch)
  if (b.off != null) {
    const row = /^[a-z0-9]{6,20}$/.test(String(b.off)) && await optOut(env, String(b.off));
    if (form) return row ? page("You're off the list", "<p>Done. We won't send you any more back-in-stock alerts.</p>") : page("Link not found", `<p>To stop alerts, call or text ${SHOP.phone}.</p>`);
    return row ? json({ ok: true }) : json({ error: "Link not found" }, 404);
  }

  // AJ's actions from /admin/products/
  if (b.action) {
    if (!isAdmin(request, env)) return json({ error: "Wrong key" }, 401);
    if (b.action === "remove") {
      await env.DB.prepare("UPDATE waitlist SET off_ts = ?, result = COALESCE(result, 'removed by shop') WHERE id = ? AND off_ts IS NULL").bind(Date.now(), Math.floor(Number(b.rid)) || 0).run();
      return json({ ok: true });
    }
    if (b.action === "send") return json({ ok: true, ...(await sendDue(env, origin)) });
    return json({ error: "Unknown action" }, 400);
  }

  // Customer sign-up
  if (b.hp) return json({ ok: true }); // bots fill the hidden field: pretend it worked
  const products = await loadProducts(origin);
  const p = products.find(x => x.id === b.id);
  if (!p) return json({ error: "Part not found" }, 400);
  const mob = String(b.mobile || "").trim() ? mobile(b.mobile) : null, email = String(b.email || "").trim() ? cleanEmail(b.email) : null;
  if (String(b.mobile || "").trim() && !mob) return json({ error: "That mobile number doesn't look right. Use 04XX XXX XXX." }, 400);
  if (String(b.email || "").trim() && !email) return json({ error: "That email address doesn't look right." }, 400);
  if (!mob && !email) return json({ error: "Enter your mobile or email." }, 400);
  if ((await inStock(env, products))[p.id]) return json({ error: "Good news: it's in stock now. Add it to your cart above.", inStock: true }, 409);

  const ip = await hashIp(request.headers.get("CF-Connecting-IP") || "");
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM waitlist WHERE ip = ? AND ts > ?").bind(ip, Date.now() - 3600e3).first();
  if (recent && recent.n >= 10) return json({ error: "Too many requests. Call or text " + SHOP.phone + " instead." }, 429);

  // Already waiting for this part with the same mobile or email: update it instead of adding a second row
  const dup = await env.DB.prepare("SELECT id FROM waitlist WHERE part = ? AND sent_ts IS NULL AND off_ts IS NULL AND ((mobile IS NOT NULL AND mobile = ?) OR (email IS NOT NULL AND email = ?))").bind(p.id, mob, email).first();
  if (dup) {
    await env.DB.prepare("UPDATE waitlist SET mobile = COALESCE(?, mobile), email = COALESCE(?, email) WHERE id = ?").bind(mob, email, dup.id).run();
    return json({ ok: true, already: true });
  }
  await env.DB.prepare("INSERT INTO waitlist (part, mobile, email, ts, token, ip) VALUES (?, ?, ?, ?, ?, ?)").bind(p.id, mob, email, Date.now(), token(), ip).run();

  // Tell AJ, so he knows what's worth restocking
  const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM waitlist WHERE part = ? AND sent_ts IS NULL AND off_ts IS NULL").bind(p.id).first();
  if (env.OWNER_MOBILE) {
    const msg = `VMS website: someone wants the ${shortName(p)} when it's back in stock (${n.n} now waiting). ${[mob, email].filter(Boolean).join(", ")}. vmstruckparts.com.au/admin/products/`;
    waitUntil(sendSms(env, env.OWNER_MOBILE, msg).catch(e => console.log("owner alert failed", e.message)));
  }
  return json({ ok: true, waiting: n.n });
}
