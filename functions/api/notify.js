// Shared helpers (not a page): texts and emails to customers, used by orders.js and stripe-webhook.js.
// Each one is optional and switches itself on when its secrets are added in Cloudflare:
//   SMS, either of:
//     - AJ's own gateway (SMS Gateway for Android API, reached through a private Cloudflare tunnel or a relay):
//       SMS_GATEWAY_URL (https; a bare host gets /message, or a full send URL such as
//       https://app.trakkhq.com/api/ext/sms) + SMS_GATEWAY_USER + SMS_GATEWAY_PASS,
//       optional CF_ACCESS_CLIENT_ID + CF_ACCESS_CLIENT_SECRET when the URL sits behind Cloudflare Access.
//       Used first when set.
//     - ClickSend (Australian):  CLICKSEND_USERNAME + CLICKSEND_API_KEY   (optional CLICKSEND_FROM, a sender number)
//   Email (Resend):                 RESEND_API_KEY, with vmstruckparts.com.au verified in Resend
// Replies always go to the shop's own phone and Gmail, never to the sending service.

export const SHOP = { name: "VMS Truck Parts", phone: "0481 309 893", email: "vmstruckparts@gmail.com", from: "VMS Truck Parts <orders@vmstruckparts.com.au>", abn: "26 558 545 470" };

const gatewayReady = env => !!(env.SMS_GATEWAY_URL && env.SMS_GATEWAY_USER && env.SMS_GATEWAY_PASS);
export const smsReady = env => gatewayReady(env) || !!(env.CLICKSEND_USERNAME && env.CLICKSEND_API_KEY);
export const emailReady = env => !!env.RESEND_API_KEY;

// Australian mobiles to +614XXXXXXXX. Anything else is sent as typed if it already starts with +.
export function mobile(p) {
  let d = String(p || "").replace(/[^\d+]/g, "");
  if (/^04\d{8}$/.test(d)) d = "+61" + d.slice(1);
  if (/^614\d{8}$/.test(d)) d = "+" + d;
  return /^\+\d{8,15}$/.test(d) ? d : null;
}

export const firstName = n => (String(n || "").trim().split(/\s+/)[0] || "there").replace(/^./, c => c.toUpperCase());
export const trackUrl = t => "https://auspost.com.au/mypost/track/details/" + encodeURIComponent(String(t).replace(/\s+/g, ""));

// An order can go in more than one parcel, so "tracking" may hold several numbers, stored as "A, B".
// Accepts that string, an array, or one number per line. Spaces inside a number are dropped
// (they're copied off the sticker as "03 08006 ..."), duplicates removed, at most 10 numbers.
export function trackingList(v) {
  const parts = Array.isArray(v) ? v : String(v == null ? "" : v).split(/[,;\n]+/);
  const out = [];
  for (const p of parts) {
    const t = String(p == null ? "" : p).replace(/\s+/g, "").toUpperCase();
    if (t && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 10);
}

// Texts AJ (OWNER_MOBILE) when something stops a sale: checkout can't open, or Australia Post quoting is down.
// At most one text per problem every 30 minutes, so an outage doesn't flood his phone.
export async function alertOwner(env, key, body) {
  if (!env.OWNER_MOBILE || !smsReady(env)) return { skipped: "owner alerts not set up" };
  const c = typeof caches !== "undefined" ? caches.default : null;
  const k = new Request("https://vmstruckparts.com.au/__alert/" + encodeURIComponent(key));
  if (c && (await c.match(k))) return { skipped: "already alerted in the last 30 minutes" };
  if (c) await c.put(k, new Response("1", { headers: { "Cache-Control": "max-age=1800" } }));
  return sendSms(env, env.OWNER_MOBILE, "VMS website: " + body);
}

export async function sendSms(env, to, body) {
  if (!smsReady(env)) return { skipped: "SMS not set up" };
  const num = mobile(to);
  if (!num) return { error: "No mobile number on the order" };
  // Texts go out from the office phone's Australian plan: overseas (e.g. NZ) customers get the email only
  if (!num.startsWith("+61")) return { skipped: "Overseas number, email only" };
  if (gatewayReady(env)) return sendViaGateway(env, num, body);
  const msg = { source: "vms-site", to: num, body };
  if (env.CLICKSEND_FROM) msg.from = env.CLICKSEND_FROM;
  const r = await fetch("https://rest.clicksend.com/v3/sms/send", {
    method: "POST",
    headers: { Authorization: "Basic " + btoa(env.CLICKSEND_USERNAME + ":" + env.CLICKSEND_API_KEY), "Content-Type": "application/json" },
    body: JSON.stringify({ messages: [msg] }),
  });
  const j = await r.json().catch(() => ({}));
  const m = ((j.data || {}).messages || [])[0] || {};
  if (!r.ok || (m.status && m.status !== "SUCCESS")) return { error: "SMS failed: " + (m.status || j.response_msg || r.status) };
  return { ok: true };
}

// SMS Gateway for Android: POST /message {textMessage:{text}, phoneNumbers:[...]} with Basic auth.
// The gateway queues the text on the phone and answers with its state (Pending / Processed / Sent / Failed).
async function sendViaGateway(env, num, body) {
  if (!/^https:\/\//.test(env.SMS_GATEWAY_URL)) return { error: "SMS_GATEWAY_URL must start with https://" };
  const headers = { Authorization: "Basic " + btoa(env.SMS_GATEWAY_USER + ":" + env.SMS_GATEWAY_PASS), "Content-Type": "application/json" };
  if (env.CF_ACCESS_CLIENT_ID && env.CF_ACCESS_CLIENT_SECRET) {
    headers["CF-Access-Client-Id"] = env.CF_ACCESS_CLIENT_ID;
    headers["CF-Access-Client-Secret"] = env.CF_ACCESS_CLIENT_SECRET;
  }
  try {
    // A bare host gets the gateway's own /message path; a full path (e.g. TrakkHQ's /api/ext/sms) is used as is
    const u = new URL(env.SMS_GATEWAY_URL);
    if (u.pathname === "/" || u.pathname === "") u.pathname = "/message";
    const r = await fetch(u.toString(), {
      method: "POST", headers,
      body: JSON.stringify({ textMessage: { text: body }, phoneNumbers: [num] }),
      signal: AbortSignal.timeout(15000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.state === "Failed") return { error: "SMS failed: " + (j.message || j.state || r.status) };
    return { ok: true, state: j.state || null };
  } catch (e) {
    return { error: "SMS gateway unreachable: " + e.message };
  }
}

export async function sendEmail(env, to, subject, text, html) {
  if (!emailReady(env)) return { skipped: "Email not set up" };
  if (!to) return { error: "No email on the order" };
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ from: SHOP.from, to: [to], reply_to: SHOP.email, subject, text, ...(html ? { html } : {}) }),
  });
  if (!r.ok) { const j = await r.json().catch(() => ({})); return { error: "Email failed: " + (j.message || r.status) }; }
  return { ok: true };
}

// eta: optional estimated delivery text from delivery.js, e.g. "Tue 15 to Fri 18 Dec"
export const thanksSms = (name, eta) =>
  `Hi ${firstName(name)}, thank you for your order with ${SHOP.name}! We'll text you when it's shipped (or ready for pickup).${eta ? ` Estimated delivery: ${eta}.` : ""} Questions? Call or text ${SHOP.phone}.`;

export function trackingSms(name, tracking) {
  const list = trackingList(tracking);
  if (list.length < 2) return `Hi ${firstName(name)}, your ${SHOP.name} order has been shipped. Australia Post tracking: ${list[0] || ""} ${trackUrl(list[0] || "")} Questions? Call or text ${SHOP.phone}.`;
  return `Hi ${firstName(name)}, your ${SHOP.name} order has been shipped in ${list.length} parcels. Australia Post tracking:\n` +
    list.map((t, i) => `Parcel ${i + 1}: ${t} ${trackUrl(t)}`).join("\n") + `\nQuestions? Call or text ${SHOP.phone}.`;
}

// ---- Emails: plain text plus a simple branded HTML version (inline styles, works in Gmail/Outlook/phones)
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = n => "$" + Number(n || 0).toFixed(2);
const row = (l, r, bold) => `<tr><td style="padding:6px 0;border-bottom:1px solid #eee${bold ? ";font-weight:700" : ""}">${l}</td><td style="padding:6px 0;border-bottom:1px solid #eee;text-align:right;white-space:nowrap${bold ? ";font-weight:700" : ""}">${r}</td></tr>`;
function layout(title, inner) {
  return `<!doctype html><html><body style="margin:0;background:#f4f4f2;font-family:Arial,Helvetica,sans-serif;color:#16181b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f2"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:10px;overflow:hidden">
<tr><td style="background:#16181b;padding:16px 22px;color:#fff;font-size:22px;font-weight:700;letter-spacing:.5px">VMS<span style="color:#c8102e">.</span> <span style="font-size:13px;font-weight:400;letter-spacing:2px;text-transform:uppercase">Truck Parts</span></td></tr>
<tr><td style="padding:22px;font-size:15px;line-height:1.5">
<h1 style="font-size:21px;margin:0 0 12px">${esc(title)}</h1>
${inner}
<p style="margin:22px 0 0;color:#555">Questions about your order? Reply to this email, or call or text <a href="tel:+61481309893" style="color:#c8102e">${SHOP.phone}</a>.</p>
</td></tr>
<tr><td style="padding:14px 22px;background:#fafaf8;color:#777;font-size:12px">${SHOP.name} &middot; Mercedes-Benz Actros MP4 parts specialists &middot; <a href="https://vmstruckparts.com.au" style="color:#777">vmstruckparts.com.au</a></td></tr>
</table></td></tr></table></body></html>`;
}

// Order confirmation, sent when an order is paid. When the order carries GST (o.gst, set by stripe-webhook.js for
// Australian orders once products.json has its "gst" block) it is also the TAX INVOICE: the words "Tax invoice",
// seller name and ABN, date, each item ex GST, the GST amount and the total including GST, and the buyer's name.
// Orders without GST (New Zealand exports, or before GST registration) stay a plain receipt.
export function confirmEmail(o) {
  const lines = o.items.map(i => `  ${i.qty} x ${i.name}   ${money(i.total)}`).join("\n");
  const inv = o.gst != null;
  const invHead = inv ? `TAX INVOICE ${o.ref}
${SHOP.name}, ABN ${o.abn}
Date: ${o.date}
To: ${o.name || ""}

` : "";
  const dest = o.pickup ? "Pickup in Victoria: we'll message you to arrange a time." : "Delivering to:\n" + o.address.join("\n");
  const text = `Hi ${firstName(o.name)},

Thank you for your order! We've received your payment and we'll get your parts packed.

${invHead}Order ${o.ref}${inv ? " (prices ex GST)" : ""}
${lines}
  ${o.shippingName}   ${money(o.shipping)}
${inv ? `  GST   ${money(o.gst)}\n  Total paid (inc GST)   ${money(o.total)}` : `  Total paid   ${money(o.total)}`}

${dest}

${o.pickup ? "We'll be in touch soon." : "We'll email and text you the Australia Post tracking number as soon as it's shipped."}${o.eta && !o.pickup ? `\nEstimated delivery: ${o.eta} (an estimate from Australia Post delivery times).` : ""}

If anything isn't right, reply to this email or call or text ${SHOP.phone}.

${SHOP.name}
vmstruckparts.com.au`;
  const html = layout("Thank you for your order", `
<p style="margin:0 0 14px">Hi ${esc(firstName(o.name))}, thank you for your order! We've received your payment and we'll get your parts packed.</p>
${inv ? `<p style="margin:0 0 10px;padding:10px 12px;border:1px solid #ddd;border-radius:8px;font-size:13px;line-height:1.6"><b style="font-size:15px">Tax invoice ${esc(o.ref)}</b><br>${SHOP.name} &middot; ABN ${esc(o.abn)}<br>Date: ${esc(o.date)}<br>To: ${esc(o.name || "")}</p>` : ""}
<p style="margin:0 0 6px;color:#777;font-size:13px">Order ${esc(o.ref)}${inv ? " &middot; prices ex GST" : ""}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px">
${o.items.map(i => row(`${esc(i.qty)} &times; ${esc(i.name)}`, money(i.total))).join("")}
${row(esc(o.shippingName), money(o.shipping))}
${inv ? row("GST", money(o.gst)) : ""}
${row(inv ? "Total paid (inc GST)" : "Total paid", money(o.total), true)}
</table>
<p style="margin:16px 0 4px;font-weight:700">${o.pickup ? "Pickup" : "Delivering to"}</p>
<p style="margin:0;background:#f4f4f2;border-radius:8px;padding:10px 12px">${o.pickup ? "Pickup in Victoria. We'll message you to arrange a time." : o.address.map(esc).join("<br>")}</p>
<p style="margin:16px 0 0">${o.pickup ? "We'll be in touch soon." : "We'll email and text you the Australia Post tracking number as soon as it's shipped."}</p>${o.eta && !o.pickup ? `
<p style="margin:10px 0 0"><b>Estimated delivery: ${esc(o.eta)}</b><br><span style="color:#777;font-size:13px">An estimate from Australia Post delivery times.</span></p>` : ""}`);
  return { subject: `${inv ? "Tax invoice and thank you" : "Thank you for your order"} (${SHOP.name}, order ${o.ref})`, text, html };
}

// "Your order has been shipped", with the tracking number(s). Sent from the Send tracking button on /admin/orders/.
// Two or more numbers = the order went in that many parcels: each gets its own line and Track button.
export function trackingEmail(name, tracking, items) {
  const list = trackingList(tracking), many = list.length > 1;
  const intro = many ? `Good news: your order has been shipped with Australia Post in ${list.length} parcels.` : "Good news: your order has been shipped with Australia Post.";
  const trackText = many
    ? list.map((t, i) => `Parcel ${i + 1} tracking number: ${t}\nTrack it here: ${trackUrl(t)}`).join("\n\n")
    : `Tracking number: ${list[0] || ""}\nTrack it here: ${trackUrl(list[0] || "")}`;
  const text = `Hi ${firstName(name)},

${intro}

${trackText}
${items && items.length ? "\nIn your order:\n" + items.map(i => `  ${i.qty} x ${i.name}`).join("\n") + "\n" : ""}
Thanks for buying from us. If anything isn't right, reply to this email or call or text ${SHOP.phone}.

${SHOP.name}
vmstruckparts.com.au`;
  const block = (t, i) => `
<p style="margin:0 0 4px;color:#777;font-size:13px">${many ? `Parcel ${i + 1} tracking number` : "Tracking number"}</p>
<p style="margin:0 0 10px;font-size:19px;font-weight:700;letter-spacing:.5px">${esc(t)}</p>
<p style="margin:0 0 18px"><a href="${esc(trackUrl(t))}" style="display:inline-block;background:#c8102e;color:#fff;text-decoration:none;font-weight:700;padding:11px 18px;border-radius:8px">${many ? `Track parcel ${i + 1}` : "Track your parcel"}</a></p>`;
  const html = layout("Your order has been shipped", `
<p style="margin:0 0 14px">Hi ${esc(firstName(name))}, ${esc(intro.replace(/^Good news/, "good news"))}</p>
${list.map(block).join("")}
${items && items.length ? `<p style="margin:0 0 4px;font-weight:700">${many ? "In your order" : "In the parcel"}</p><ul style="margin:0;padding-left:20px">${items.map(i => `<li>${esc(i.qty)} &times; ${esc(i.name)}</li>`).join("")}</ul>` : ""}`);
  return { subject: `Your ${SHOP.name} order has been shipped`, text, html };
}

export function onRequest() { return new Response("Not found", { status: 404 }); }
