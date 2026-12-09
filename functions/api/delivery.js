// Cloudflare Pages Function: GET /api/delivery?postcode=2795
// Estimated delivery date for an Australia Post parcel sent from AJ in Oakleigh South (3167).
//
//   ship day  = today if ordered before 12pm Melbourne time on a dispatch day, else the next dispatch day
//               (dispatch days skip weekends, Victorian public holidays and any SHUTDOWN dates below)
//   transit   = Australia Post Parcel Post business days to the postcode: asked live from the Australia Post
//               PAC API (its "delivery_time", cached a day per postcode), else the zone table below
//   arrives   = ship day + transit business days (skipping weekends and national public holidays),
//               plus 1 extra day on the late end in the Christmas rush (Aus Post's busiest weeks)
//
// It's always shown as an estimate ("Arrives about ..."). stripe-webhook.js imports estimateDelivery()
// for the thank-you email and text, so the customer sees the same dates after paying.

const TZ = "Australia/Melbourne";
const FROM = "3167";
const CUTOFF_HOUR = 12; // orders before 12pm on a dispatch day ship the same day

// Days AJ won't post anything (e.g. a Christmas break). Inclusive "YYYY-MM-DD" ranges. Empty = posting as normal.
export const SHUTDOWN = [];

// Victorian public holidays (no dispatch). Keep a year ahead.
const VIC_HOLIDAYS = [
  "2026-12-25", "2026-12-28",
  "2027-01-01", "2027-01-26", "2027-03-08", "2027-03-26", "2027-03-27", "2027-03-29", "2027-04-26",
  "2027-06-14", "2027-09-24", "2027-11-02", "2027-12-27", "2027-12-28",
  "2028-01-03", "2028-01-26",
];
// National public holidays (no deliveries anywhere)
const NATIONAL_HOLIDAYS = [
  "2026-12-25", "2026-12-28",
  "2027-01-01", "2027-01-26", "2027-03-26", "2027-03-29", "2027-04-26", "2027-12-27", "2027-12-28",
  "2028-01-03", "2028-01-26",
];

// Parcel Post business days from Melbourne when Australia Post can't be asked.
// Australia Post's own guide: same state 2-4, interstate 3-6; capitals are quicker, WA/NT/remote slower.
const ZONES = [
  [[3000, 3207], [1, 3]], [[3000, 3999], [2, 4]], [[8000, 8999], [1, 3]],              // VIC metro / regional
  [[2000, 2249], [2, 4]], [[2555, 2574], [2, 4]], [[2740, 2786], [2, 4]],              // Sydney
  [[2600, 2620], [2, 4]], [[2900, 2920], [2, 4]],                                      // Canberra
  [[5000, 5199], [2, 4]], [[4000, 4207], [2, 4]], [[4300, 4305], [2, 4]], [[4500, 4519], [2, 4]], // Adelaide, Brisbane
  [[7000, 7099], [3, 5]], [[6000, 6199], [4, 6]], [[800, 832], [4, 7]],                // Hobart, Perth, Darwin
  [[4700, 4899], [4, 7]],                                                              // central + far north QLD
  [[6200, 6999], [5, 9]], [[833, 999], [5, 10]],                                       // regional WA, regional NT
  [[1000, 2999], [3, 6]], [[4000, 4999], [3, 6]], [[5000, 5999], [3, 6]], [[7000, 7999], [3, 6]], // other NSW/ACT, QLD, SA, TAS
];
const zoneDays = pc => { const n = Number(pc); const z = ZONES.find(([[a, b]]) => n >= a && n <= b); return z ? z[1] : [3, 6]; };

// ---- dates (plain calendar days in Melbourne, kept as UTC-midnight Dates so arithmetic is simple)
const iso = d => d.toISOString().slice(0, 10);
const addDays = (d, n) => new Date(d.getTime() + n * 864e5);
const weekend = d => d.getUTCDay() === 0 || d.getUTCDay() === 6;
const inShutdown = d => SHUTDOWN.some(([a, b]) => iso(d) >= a && iso(d) <= (b || a));
const canShip = d => !weekend(d) && !VIC_HOLIDAYS.includes(iso(d)) && !inShutdown(d);
const canDeliver = d => !weekend(d) && !NATIONAL_HOLIDAYS.includes(iso(d));
const rush = d => (d.getUTCMonth() === 11 && d.getUTCDate() >= 1) || (d.getUTCMonth() === 0 && d.getUTCDate() <= 9);

export function melbourneNow(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-AU", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
    .formatToParts(now).map(x => [x.type, x.value]));
  return { day: new Date(Date.UTC(+p.year, +p.month - 1, +p.day)), hour: +p.hour };
}
function shipDay(day, hour) {
  let d = day;
  if (!(canShip(d) && hour < CUTOFF_HOUR)) { d = addDays(d, 1); while (!canShip(d)) d = addDays(d, 1); }
  return d;
}
function plusBusiness(d, n) { let x = d; for (let i = 0; i < n;) { x = addDays(x, 1); if (canDeliver(x)) i++; } return x; }

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmt = (d, month = true) => `${DOW[d.getUTCDay()]} ${d.getUTCDate()}${month ? " " + MON[d.getUTCMonth()] : ""}`;
export function rangeText(a, b) {
  if (iso(a) === iso(b)) return fmt(a);
  return `${fmt(a, a.getUTCMonth() !== b.getUTCMonth())} to ${fmt(b)}`;
}

// The dates, from a transit range [min, max] business days. Pure, so it can be tested without the network.
export function datesFor(transit, now = new Date()) {
  const { day, hour } = melbourneNow(now);
  const ship = shipDay(day, hour);
  const extra = rush(ship) ? 1 : 0;
  const a = plusBusiness(ship, transit[0]), b = plusBusiness(ship, transit[1] + extra);
  const today = iso(ship) === iso(day);
  // "Order by Mon 14 Dec for Christmas": the last order day whose late estimate still lands by 24 Dec
  let xmas = null;
  if (day.getUTCMonth() === 11 && day.getUTCDate() <= 24) {
    const eve = Date.UTC(day.getUTCFullYear(), 11, 24);
    if (b.getTime() > eve) xmas = "May not arrive before Christmas.";
    else {
      let last = ship;
      for (let d = addDays(ship, 1); d.getTime() <= eve; d = addDays(d, 1)) {
        if (canShip(d) && plusBusiness(d, transit[1] + (rush(d) ? 1 : 0)).getTime() <= eve) last = d;
      }
      xmas = `Order by 12pm ${fmt(last)} for Christmas.`;
    }
  }
  return {
    from: iso(a), to: iso(b), text: rangeText(a, b),
    ships: today ? "today" : fmt(ship),
    shipNote: today ? `Order before ${CUTOFF_HOUR}pm today and it ships today.` : `Ships ${fmt(ship)}.`,
    xmas,
  };
}

// Australia Post's own transit time to a postcode: PAC "delivery_time", e.g. "Delivered in 2-4 business days"
// or "Delivered in up to 3 business days". Cached a day per postcode so page views don't hit Australia Post.
export function parseDeliveryTime(s) {
  const m = String(s || "").match(/(\d+)\s*(?:-|–|to)\s*(\d+)\s*business day/i);
  if (m) return [+m[1], +m[2]];
  const u = String(s || "").match(/(?:up to|in)\s*(\d+)\s*business day/i);
  if (u) return [Math.max(1, +u[1] - 1), +u[1]];
  return null;
}
async function transitDays(env, postcode) {
  if (!env || !env.AUSPOST_API_KEY) return { days: zoneDays(postcode), source: "table" };
  const cacheKey = new Request(`https://vms-cache.internal/eta/${postcode}`);
  const cache = typeof caches !== "undefined" ? caches.default : null;
  try {
    const hit = cache && await cache.match(cacheKey);
    if (hit) { const j = await hit.json(); if (j.days) return j; }
  } catch {}
  let out = { days: zoneDays(postcode), source: "table" };
  try {
    const q = new URLSearchParams({ from_postcode: FROM, to_postcode: postcode, length: 30, width: 22, height: 10, weight: 1, service_code: "AUS_PARCEL_REGULAR" });
    const res = await fetch(`https://digitalapi.auspost.com.au/postage/parcel/domestic/calculate.json?${q}`, { headers: { "AUTH-KEY": env.AUSPOST_API_KEY, "Accept": "application/json" } });
    if (res.ok) {
      const j = await res.json();
      const days = parseDeliveryTime(j && j.postage_result && j.postage_result.delivery_time);
      if (days) out = { days, source: "auspost", said: j.postage_result.delivery_time };
    }
  } catch {}
  try { if (cache) await cache.put(cacheKey, new Response(JSON.stringify(out), { headers: { "Cache-Control": "max-age=86400" } })); } catch {}
  return out;
}

// { postcode, from, to, text, ships, shipNote, xmas, days, source } or null for a bad postcode
export async function estimateDelivery(env, postcode, now = new Date()) {
  const pc = String(postcode || "").trim();
  if (!/^\d{4}$/.test(pc)) return null;
  const t = await transitDays(env, pc);
  return { postcode: pc, ...datesFor(t.days, now), days: t.days, source: t.source };
}

export async function onRequestGet({ request, env }) {
  const pc = new URL(request.url).searchParams.get("postcode");
  const est = await estimateDelivery(env, pc);
  return new Response(JSON.stringify(est || { error: "Enter a 4 digit Australian postcode" }), {
    status: est ? 200 : 400,
    headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=300" },
  });
}
