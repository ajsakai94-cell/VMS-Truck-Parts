// Builds the crawlable pages from products.json:
//   /parts/<slug>/index.html   one page per part
//   /<category>/index.html     one page per category
//   /404.html                  real "not found" page (also stops Cloudflare's send-everything-to-home fallback)
//   /guides/<slug>/index.html  guide pages (content in GUIDES below)
//   /index.html                only the <!--build:...--> regions are filled in (cards, categories, guides, head tags)
//   /policies.html, /success.html  hand-written; only the ?v= on their styles.css / app.js / track.js links is updated
//   /sitemap.xml, /feed.xml    sitemap for Search Console, product feed for Merchant Center
// Run:   node build.mjs          write the files
//        node build.mjs --check  fail if the committed files are out of date (used by the GitHub check)
// The generated files are committed, so Cloudflare Pages still needs no build step.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
// Every page links styles.css and app.js with ?v=<hash of the file>, so when either changes the URL changes
// and browsers fetch the new copy instead of mixing new pages with an old cached stylesheet.
const ver = f => createHash("sha1").update(readFileSync(join(ROOT, f))).digest("hex").slice(0, 8);
const CSS = `/styles.css?v=${ver("styles.css")}`, JS = `/app.js?v=${ver("app.js")}`, TRACK = `/track.js?v=${ver("track.js")}`;
const NOTIFY = `/notify-me.js?v=${ver("notify-me.js")}`; // back-in-stock box, part pages only
const versionAssets = html => html.replace(/(href=")\/?styles\.css(\?v=[0-9a-f]+)?"/g, `$1${CSS}"`).replace(/(src=")\/?app\.js(\?v=[0-9a-f]+)?"/g, `$1${JS}"`).replace(/(src=")\/?track\.js(\?v=[0-9a-f]+)?"/g, `$1${TRACK}"`);
const data = JSON.parse(readFileSync(join(ROOT, "products.json"), "utf8"));

// Brand and site settings live in one place, so a rename or domain change is one edit.
const SITE = {
  name: "VMS Truck Parts",
  url: "https://vmstruckparts.com.au",
  region: "Melbourne, Victoria, Australia",
  ...(data.site || {}),
};
const C = data.contact, SHIP = data.shipping;
// shipping for a part on its own (no free shipping): its Australia Post satchel price(s), else its
// size-class rate (heavy / extra heavy, the fallback when Australia Post can't be priced), else the flat rate
const shipRate = p => (p.satchel ? [].concat(p.satchel).reduce((t, z) => t + SHIP.satchels[z].price, 0) : 0)
  + (p.pack || !p.satchel ? (p.shipClass ? SHIP.rates[p.shipClass] : SHIP.flatRate) : 0);

const CATS = {
  Filters: { path: "filters", title: "Actros MP4 & MP5 Filters: Oil, Fuel, Air and Cabin (OM471 / OM473)", intro: "Oil, fuel, air, cabin, AdBlue and power steering filters and air dryer cartridges for the MP4 and MP5 Mercedes-Benz Actros with the OM471 and OM473 engines. Every filter lists its OE number and MAHLE, MANN and Hengst equivalents, so you can match the number on your old filter before you buy." },
  Cooling: { path: "cooling", title: "Actros MP4 & MP5 Cooling Parts: Radiator, Fan Clutch, Expansion Tank", intro: "Radiators, viscous fan clutches and coolant expansion tanks for the MP4 and MP5 Mercedes-Benz Actros, with OE numbers and MAHLE, Nissens and NRF cross-references." },
  Clutch: { path: "clutch", title: "Actros MP4 & MP5 Clutch Kits and Clutch Actuators", intro: "Clutch kits and clutch actuators for the MP4 and MP5 Mercedes-Benz Actros. Send us your VIN and we'll confirm the right part for your gearbox before you pay." },
  Engine: { path: "engine", title: "Actros MP4 & MP5 Engine Parts (OM471 / OM473)", intro: "Starter motors, cylinder heads, liner kits, oil spinners (crankcase oil separators) and battery sensors for the OM471 and OM473 engines in the MP4 and MP5 Mercedes-Benz Actros." },
  Brakes: { path: "brakes", title: "Actros MP4 & MP5 Brake Pads, Air and Trailer Parts", intro: "Front and rear brake pads, brake hoses, air-line fittings and trailer suzi coils (ABS/EBS ISO 7638 and 7 pin lighting) for the MP4 and MP5 Mercedes-Benz Actros, listed by OE number with WVA, Knorr-Bremse and Narva cross-references." },
  Cab: { path: "cab", title: "Actros MP4 & MP5 Cab Parts: Mirror Covers and Headlight Globes", intro: "Main and corner mirror covers (left and right), the exterior sun visor, H7 24V headlight globes and other cab parts for the MP4 and MP5 Mercedes-Benz Actros, listed by OE number." },
  Workshop: { path: "workshop-equipment", title: "Truck Workshop Equipment for Actros MP4 / MP5 Servicing", intro: "Workshop equipment for truck servicing, such as air-operated oil drum pumps. These suit any truck workshop, and are handy for oil services on the Mercedes-Benz Actros MP4 / MP5." },
  Tools: { path: "workshop-tools", title: "Actros MP4 & MP5 Workshop Tools", intro: "Workshop tools for servicing the OM471 and OM473 engines in the MP4 and MP5 Mercedes-Benz Actros." },
};

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = n => "$" + n.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const shortMoney = n => "$" + (Number.isInteger(n) ? n.toLocaleString("en-AU") : n.toFixed(2));
const partUrl = p => `/parts/${p.slug}/`;
const catUrl = cat => `/${CATS[cat].path}/`;
// first breadcrumb on every page: gives Google the words people search for as the link text to the home page
const HOME = "Actros MP4 parts";
const truckPart = p => p.fits.models.length > 0;
// non-vehicle items (workshop gear) still name the truck we specialise in
const WORKSHOP = " for truck workshops, great for Mercedes-Benz Actros MP4 / MP5 servicing";
const models = p => p.fits.models.join(" / ");
const fitsText = p => !truckPart(p) ? "Any workshop (not vehicle-specific)" : models(p) + " Mercedes-Benz Actros" + (p.fits.engines.length ? `, ${p.fits.engines.join(" / ")} engine` : "");
const products = data.products;

for (const p of products) if (!CATS[p.cat]) throw new Error(`No category page set up for "${p.cat}" (part ${p.id}). Add it to CATS in build.mjs.`);
for (const p of products) if (p.optionParts) for (const o of p.options || []) {
  const id = p.optionParts[o];
  if (!id || !products.some(x => x.id === id)) throw new Error(`${p.id}: option "${o}" needs a real part id in optionParts`);
}

const abs = u => u && (u.startsWith("http") ? u : SITE.url + u);
const ld = obj => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, "\\u003c")}</script>\n`;
const DEFAULT_IMG = "/images/og-default.png";
// The shop as an entity: what AI assistants and Google read to answer "who sells Actros MP4 parts in Australia?".
// Full version on the home and About pages; every other page points to it by @id.
const TEL = "+61" + C.phone.replace(/\s/g, "").replace(/^0/, "");
const ABOUT_LINE = "VMS Truck Parts is an independent online parts supplier in Melbourne, Victoria that specialises in parts for the MP4 and MP5 Mercedes-Benz Actros (OM471 and OM473 engines). Every part is listed by Mercedes-Benz OE number with aftermarket cross-references, the shop checks fitment from your VIN or rego before you pay, and orders ship Australia-wide by Australia Post or can be picked up free in Victoria.";
const ORG = { "@type": "OnlineStore", "@id": SITE.url + "/#org", name: SITE.name, url: SITE.url + "/", telephone: TEL, email: C.email };
const ORG_FULL = { ...ORG, alternateName: ["VMS", "vmstruckparts.com.au"], description: ABOUT_LINE,
  slogan: "Mercedes-Benz Actros MP4 & MP5 parts specialists",
  logo: SITE.url + "/icon-512.png", image: SITE.url + DEFAULT_IMG,
  address: { "@type": "PostalAddress", addressLocality: "Melbourne", addressRegion: "VIC", addressCountry: "AU" },
  areaServed: { "@type": "Country", name: "Australia" },
  knowsAbout: ["Mercedes-Benz Actros MP4", "Mercedes-Benz Actros MP5", "OM471 engine", "OM473 engine", "Actros truck filters", "Actros brake pads", "Actros cooling parts", "Mercedes-Benz OE part numbers"],
  contactPoint: { "@type": "ContactPoint", contactType: "sales", telephone: TEL, email: C.email, areaServed: "AU", availableLanguage: "en",
    ...(C.hours ? { hoursAvailable: [{ "@type": "OpeningHoursSpecification", dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], opens: "07:00", closes: "18:00" }, { "@type": "OpeningHoursSpecification", dayOfWeek: "Saturday", opens: "07:00", closes: "12:00" }] } : {}) },
  hasMerchantReturnPolicy: { "@type": "MerchantReturnPolicy", applicableCountry: "AU", returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow", merchantReturnDays: 30, returnMethod: "https://schema.org/ReturnByMail", returnFees: "https://schema.org/ReturnFeesCustomerResponsibility", url: SITE.url + "/policies#returns" } };

function layout({ title, desc, path, body, part = "", image = "", type = "website", jsonld = [] }) {
  const og = path ? `<meta property="og:type" content="${type}">
<meta property="og:site_name" content="${esc(SITE.name)}">
<meta property="og:locale" content="en_AU">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${SITE.url}${path}">
<meta property="og:image" content="${esc(abs(image || DEFAULT_IMG))}">
<meta name="twitter:card" content="summary_large_image">
` : "";
  return `<!doctype html>
<html lang="en-AU">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
${path ? `<link rel="canonical" href="${SITE.url}${path}">\n` : `<meta name="robots" content="noindex">\n`}${og}${jsonld.map(ld).join("")}<link rel="preload" href="/fonts/ibm-plex-sans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/barlow-condensed-700.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${CSS}">
</head>
<body${part ? ` data-part="${esc(part)}"` : ""}>

<header class="top">
  <div class="wrap">
    <a class="logo" href="/"><b>VMS<span>.</span></b><small>Truck Parts</small></a>
    <div class="contact">Call <b><a href="tel:${C.phone.replace(/\s/g, "")}">${esc(C.phone)}</a></b></div>
    <button class="cartbtn" id="openCart" type="button">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 4h2l2.4 11h10.8L21 7H6.2"/><circle cx="9" cy="19.5" r="1.5"/><circle cx="17" cy="19.5" r="1.5"/></svg>
      <span class="vh">Open cart, items in cart:</span><span class="n" id="cartCount">0</span>
    </button>
  </div>
</header>

<main class="wrap page">
${body}
</main>

<footer><div class="wrap">
  <div><b>${esc(SITE.name)}</b><span>${esc(SITE.region)}</span><span>${esc(C.phone)}</span><span>${esc(C.email)}</span></div>
  <div><b>Shop</b><a href="/">All Actros MP4 &amp; MP5 parts</a>${Object.entries(CATS).filter(([k]) => products.some(p => p.cat === k)).map(([k, v]) => `<a href="/${v.path}/">${esc(k)}</a>`).join("")}<a href="/om471-parts/">OM471 parts</a><a href="/om473-parts/">OM473 parts</a></div>
  <div><b>Guides</b>${GUIDES.slice(0, 6).map(g => `<a href="${g.path}">${esc(g.short)}</a>`).join("")}<a href="/guides/">All guides</a></div>
  <div><b>Help</b><a href="/about/">About us</a><a href="/#faq">FAQ</a><a href="/delivery/">Delivery times</a><a href="/policies#shipping">Shipping</a><a href="/policies#returns">Returns and refunds</a><a href="/policies#privacy">Privacy</a><a href="/policies#terms">Terms</a></div>
  <p class="legal">VMS Truck Parts is an independent parts supplier, not affiliated with Mercedes-Benz or Daimler Truck. Mercedes-Benz and Actros are their owners' trademarks, used only to show which trucks our parts suit. OE numbers are for reference.</p>
</div></footer>

<div class="overlay right" id="drawer" hidden>
  <div class="panel" role="dialog" aria-modal="true" aria-labelledby="cartTitle">
    <div class="ph"><h2 id="cartTitle">Your cart</h2><button class="x" type="button" data-close="drawer">Close</button></div>
    <div class="lines" id="lines"></div>
    <div class="tot">
      <div><span>Subtotal</span><span id="sub">$0.00</span></div>
      <div><span>Shipping</span><span id="ship">—</span></div>
      <label class="pc" id="ctyRow" hidden>Deliver to <select id="country" autocomplete="country"><option value="AU">Australia</option><option value="NZ">New Zealand</option></select></label>
      <label class="pc" id="pcRow" hidden>Delivery postcode <input id="postcode" inputmode="numeric" autocomplete="postal-code" maxlength="4" placeholder="e.g. 4655"></label>
      <p class="note eta" id="eta" hidden></p>
      <div class="big"><span>Total</span><span id="total">$0.00</span></div>
    </div>
    <button class="primary" id="checkout" type="button">Checkout</button>
    <p class="note" id="checkoutNote">Shipped by Australia Post. No account needed, and you can choose free pickup at checkout instead.</p>
  </div>
</div>

<script src="${TRACK}"></script>
<script src="${JS}"></script>
${part ? `<script src="${NOTIFY}"></script>\n` : ""}</body>
</html>
`;
}

const crumbs = items => `<nav class="crumbs" aria-label="Breadcrumb"><ol>${items.map(([t, u], i) =>
  i === items.length - 1 ? `<li aria-current="page">${esc(t)}</li>` : `<li><a href="${u}">${esc(t)}</a></li>`).join("")}</ol></nav>`;

const crumbLd = items => ({ "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: items.map(([t, u], i) => ({ "@type": "ListItem", position: i + 1, name: t, ...(u ? { item: SITE.url + u } : {}) })) });

// "big" = the part page photo; "first" = top-of-page cards on category pages (loaded straight away, not lazily,
// because they're the first thing a phone shows)
const pic = (p, cls = "") => p.image
  ? `<img src="${esc(cls === "big" ? p.image : (p.thumb || p.image))}" alt="${esc(p.name)}${truckPart(p) ? " to suit Mercedes-Benz Actros MP4 / MP5" : WORKSHOP}" width="${cls === "big" ? 1000 : 400}" height="${cls === "big" ? 1000 : 400}"${cls === "big" ? ' fetchpriority="high"' : cls === "first" ? "" : ' loading="lazy"'}>`
  : `<span class="noimg">${esc(p.cat)}</span>`;
const picBig = p => pic(p, "big") + (p.image && p.illustration ? `<p class="illus">Illustration – actual part may vary</p>` : "");
const picNote = p => p.image && p.imageNote ? `<p class="illus">${esc(p.imageNote)}</p>` : "";

const priceHtml = p => p.price != null ? `<div class="price">${money(p.price)}</div>` : `<div class="price ask">Call for price</div>`;
const stockHtml = p => `<div class="stock ${p.available ? "" : "out"}">${p.available ? "In stock" : "Sold out, ask us"}</div>`;

const card = (p, first) => `<a class="card" href="${partUrl(p)}">
    <div class="pic">${pic(p, first === true ? "first" : "")}</div>
    <div class="body"><h3>${esc(p.name)}</h3><span class="pn">${p.oem.length ? "OE " + esc(p.oem[0]) : "Part no. " + esc(p.sku)}</span>
    <div class="foot"><div>${priceHtml(p)}${stockHtml(p)}</div><span class="view">View</span></div></div></a>`;

const sortParts = list => [...list].sort((a, b) => (b.available - a.available) || a.name.localeCompare(b.name));

// ---- part numbers in the forms mechanics type into Google ----
// OE "A 472 184 04 25" is also searched as "A4721840425", "4721840425" and "472 184 04 25".
// Aftermarket "MANN HU 12 001 z" is also searched as "HU12001z" (with or without the brand).
const oeForms = n => { const sp = n.replace(/^A\s*/i, ""); const c = sp.replace(/\s+/g, ""); return [n, "A" + c, c, sp]; };
const BRANDS = ["DT Spare Parts", "Luber-finer", "Knorr-Bremse", "Highway Automotive", "AKS Dasis", "Osram Truckstar Pro", "MAHLE", "MANN", "Hengst", "Bosch", "Febi", "Fleetguard", "Donaldson", "Wix", "Baldwin", "Sakura", "Trucktec", "NRF", "Nissens", "Prestolite", "WVA", "Knorr", "Narva", "Hella", "Trail Link", "Osram", "Philips", "Haldex", "Ferodo", "AVA", "Frigair", "TitanX"];
// case-insensitive, so "Mahle AL 35" and "febi 106249" are split like "MAHLE OX 832D"
const crossSplit = s => { const b = BRANDS.find(b => s.toLowerCase().startsWith(b.toLowerCase() + " ")); return b ? [s.slice(0, b.length), s.slice(b.length + 1)] : ["", s]; };
const crossForms = s => { const [b, n] = crossSplit(s.replace(/[()]/g, "")); const c = n.replace(/\s+/g, ""); return c === n ? [s] : [s, (b ? b + " " : "") + c, c]; };
// every distinct form after the one already shown, for the "Also written as" line
const altNumbers = p => [...new Set([...p.oem.flatMap(n => oeForms(n).slice(1)), ...p.cross.flatMap(n => crossForms(n).slice(1))])];
const compactOe = n => oeForms(n)[1];

function partPage(p) {
  const oe = p.oem[0] ? ` ${p.oem[0]}` : "";
  const eng = p.fits.engines.length && !/OM47\d/.test(p.name) ? ` ${p.fits.engines.join("/")}` : "";
  // Google title: plain part name, then fitment, then OE number, then price
  const title = `${p.name}${p.titleExtra ? " (" + p.titleExtra + ")" : ""}${truckPart(p) ? " for Mercedes Actros MP4/MP5" + eng : " for Truck Workshops & Fleets"}${p.oem[0] ? " – OE " + p.oem[0] : ""}${p.price != null ? " | " + shortMoney(p.price) + (p.available ? " In Stock" : "") : ""} | ${SITE.name}`;
  const desc = `${p.available && p.price != null ? "In stock, " + shortMoney(p.price) + ". " : p.available ? "In stock. " : ""}${p.name}${truckPart(p) ? " for the Mercedes-Benz Actros MP4 / MP5" + (eng ? " (" + eng.trim() + ")" : "") : WORKSHOP}.${p.oem.length ? " Replaces OE " + p.oem.slice(0, 3).join(", ") + "." : ""} ${p.freightQuote ? "Freight quoted, or free pickup in Melbourne." : `Shipped Australia-wide from ${SITE.region.split(",")[0]}.`}${truckPart(p) ? " Send us your VIN and we'll check it fits." : ""}`;
  const canBuy = p.available && p.price != null;
  const shipNote = p.freightQuote
    ? "Freight isn't included on this part. We'll quote it after you order and call you before sending, or pick up free in Melbourne."
      : p.satchel && !p.pack
        ? `${money(shipRate(p))} Australia-wide by Australia Post satchel${Array.isArray(p.satchel) ? "s" : ""}, or free pickup in Melbourne. Also ships to New Zealand: choose it in the cart to see the postage.`
      : Array.isArray(p.pack)
        ? "Australia Post to your postcode: enter it in the cart to see the cost. Or free pickup in Melbourne."
        : `${money(shipRate(p))} Australia-wide, or free pickup in Melbourne.`;
  // "Often replaced with": optional pairsWith ids in products.json, shown above the category list
  const pairs = (p.pairsWith || []).map(id => products.find(x => x.id === id)).filter(Boolean);
  const related = sortParts(products.filter(x => x.cat === p.cat && x.id !== p.id && !pairs.includes(x))).slice(0, 4);
  const spec = [
    ["Fits", esc(fitsText(p))],
    p.oem.length && ["Replaces OE", `<span class="mono">${p.oem.map(esc).join("<br>")}</span>`],
    p.cross.length && ["Cross-reference", `<span class="mono">${p.cross.map(esc).join("<br>")}</span>`],
    altNumbers(p).length && ["Also written as", `<span class="mono">${altNumbers(p).map(esc).join(" · ")}</span>`],
    ["Brand", esc(p.brand)],
    ["Our part no.", `<span class="mono">${esc(p.sku)}</span>`],
    ["Condition", "New"],
    p.tags?.length && ["Also called", esc(p.tags.join(", "))],
  ].filter(Boolean).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
  const body = `${crumbs([[HOME, "/"], [p.cat, catUrl(p.cat)], [p.name, ""]])}
${p.bundle && canBuy ? kitPdp(p, spec, shipNote) : `<article class="pdp">
  <div class="pic big">${picBig(p)}</div>${picNote(p)}
  <div class="info">
    <h1>${esc(p.name)} <small>${truckPart(p) ? "to suit Mercedes-Benz Actros MP4 / MP5" : WORKSHOP.trim()}</small></h1>
    <span class="pn">${p.oem.length ? "OE " + esc(p.oem[0]) + " · " : ""}Part no. ${esc(p.sku)}</span>
    ${priceHtml(p).replace("price", "price big")}
    ${stockHtml(p)}
${kitsWith(p).length ? `    ${kitNudge(p)}\n` : ""}    <p class="desc">${esc(p.desc)}</p>
${p.specs ? `    <p><b>At a glance:</b></p><ul class="kit">${p.specs.map(([k, v]) => `<li><b>${esc(k)}:</b> ${esc(v)}</li>`).join("")}</ul>\n` : ""}${p.bundle ? `    <p><b>In this kit:</b></p><ul class="kit">${p.bundle.map(id => products.find(x => x.id === id)).map(x => `<li><a href="${partUrl(x)}">${esc(x.name)}</a>${x.oem[0] ? ` <span class="mono">${esc(x.oem[0])}</span>` : ""}</li>`).join("")}</ul>\n` : ""}${p.options ? `    <label>${esc(p.optionLabel || "Side")} <select id="pOpt">${p.options.map(o => `<option>${esc(o)}</option>`).join("")}</select></label>\n` : ""}    ${canBuy
      ? `<button class="primary" type="button" id="pAdd">Add to cart</button>${p.freightQuote ? "" : "\n    " + postCheckHtml(p, postNoteFor(p, shipNote))}`
      : `<p class="note">${p.available ? "Call for a price" : "This part is sold out online"}. Call <b><a href="tel:${C.phone.replace(/\s/g, "")}">${esc(C.phone)}</a></b> or email <b>${esc(C.email)}</b> for a price and lead time.</p>`}
    ${truckPart(p) ? `<p class="note">Not sure it fits? Email your VIN to <a href="mailto:${esc(C.email)}">${esc(C.email)}</a> or call <a href="tel:${C.phone.replace(/\s/g, "")}">${esc(C.phone)}</a> and we'll check before you pay.</p>` : ""}
    <dl>${spec}</dl>
    <details><summary>Shipping and returns</summary><p>${shipNote} Unused parts can be returned within 30 days. <a href="/policies#shipping">Shipping</a> · <a href="/policies#returns">Returns</a></p></details>
  </div>
</article>${canBuy ? `\n<div class="stickybuy" id="stickyBuy" hidden><div><b>${money(p.price)}</b>${p.available ? "<span>In stock</span>" : ""}</div><button class="primary" type="button" id="stickyAdd">Add to cart</button></div>` : ""}`}
${partFaqHtml(p, shipNote)}
${guidesFor(p).length ? `<section class="block"><h2 class="sec">Guides for this part</h2><div class="guides">${guidesFor(p).map(guideCard).join("")}</div></section>\n` : ""}${pairs.length ? `<section class="block"><h2 class="sec">Often replaced with</h2><div class="grid">${pairs.map(card).join("")}</div></section>\n` : ""}${related.length ? `<section class="block"><h2 class="sec">More ${esc(p.cat.toLowerCase())}</h2><div class="grid">${related.map(card).join("")}</div></section>` : ""}`;
  const crumbItems = [[HOME, "/"], [p.cat, catUrl(p.cat)], [p.name, partUrl(p)]];
  const product = {
    "@context": "https://schema.org", "@type": "Product",
    name: p.name + (truckPart(p) ? " to suit Mercedes-Benz Actros MP4 / MP5" : WORKSHOP),
    description: p.desc, sku: p.sku, mpn: p.mpn,
    brand: { "@type": "Brand", name: p.brand },
    category: p.cat,
    ...(p.image ? { image: [abs(p.image)] } : {}),
    url: SITE.url + partUrl(p),
    ...(p.price != null ? { offers: {
      "@type": "Offer", url: SITE.url + partUrl(p), priceCurrency: "AUD", price: p.price.toFixed(2),
      availability: "https://schema.org/" + (p.available ? "InStock" : "OutOfStock"),
      itemCondition: "https://schema.org/NewCondition",
      seller: { "@id": ORG["@id"] },
      ...(p.freightQuote ? {} : { shippingDetails: {
        "@type": "OfferShippingDetails",
        shippingRate: { "@type": "MonetaryAmount", value: shipRate(p), currency: "AUD" },
        shippingDestination: { "@type": "DefinedRegion", addressCountry: "AU" },
        deliveryTime: { "@type": "ShippingDeliveryTime",
          handlingTime: { "@type": "QuantitativeValue", minValue: 1, maxValue: 2, unitCode: "DAY" },
          transitTime: { "@type": "QuantitativeValue", minValue: 1, maxValue: 7, unitCode: "DAY" } },
      } }),
      hasMerchantReturnPolicy: { "@type": "MerchantReturnPolicy", applicableCountry: "AU",
        returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow", merchantReturnDays: 30,
        returnMethod: "https://schema.org/ReturnByMail", returnFees: "https://schema.org/ReturnFeesCustomerResponsibility" },
    } } : {}),
  };
  // Part numbers up front: unspaced OE in the title, OE + top cross-refs at the start of the description,
  // and every number as a PropertyValue in the Product schema. sku/mpn stay our own numbers (these aren't
  // genuine Mercedes parts, and the Merchant Center feed uses the same mpn).
  const numTitle = p.oem[0] ? title.replace(" – OE " + p.oem[0], ` – OE ${p.oem[0]} (${compactOe(p.oem[0])})`) : title;
  const numLead = p.bundle ? `${p.titleExtra ? p.titleExtra + " filters in one box" : p.bundle.length + " filters in one box"}${kitMath(p).save > 0 ? ", save " + money(kitMath(p).save) + " on buying them separately" : ""}. `
    : p.oem.length || p.cross.length ? [p.oem[0] && `OE ${p.oem[0]} (${compactOe(p.oem[0])})`, ...p.cross.slice(0, 2)].filter(Boolean).join(", ") + ". " : "";
  product.alternateName = [...new Set([...p.oem.flatMap(oeForms), ...p.cross.flatMap(crossForms)])].slice(0, 40);
  if (!product.alternateName.length) delete product.alternateName;
  const props = [...p.oem.map(n => ({ "@type": "PropertyValue", name: "Replaces OE number", value: n })),
    ...p.cross.map(n => { const [b, num] = crossSplit(n); return { "@type": "PropertyValue", name: (b ? b + " " : "") + "cross-reference", value: num }; })];
  if (props.length) product.additionalProperty = props;
  if (truckPart(p)) product.isAccessoryOrSparePartFor = p.fits.models.map(m => ({ "@type": "Product", name: `Mercedes-Benz Actros ${m}`, brand: { "@type": "Brand", name: "Mercedes-Benz" } }));
  return layout({ title: numTitle, desc: numLead + desc, path: partUrl(p), body, part: p.id, image: p.image, type: "product", jsonld: [product, crumbLd(crumbItems), faqLd(body)] });
}

// Postage and delivery check on a part page: the price and an estimated delivery date to a postcode,
// from the same /api/shipping the cart uses plus /api/delivery (app.js fills in #postOut).
function postCheckHtml(p, note) {
  return `<form class="postcheck" id="postCheck" data-id="${esc(p.id)}"><label for="postPc"><b>Postage and delivery</b> to your postcode</label><span><input id="postPc" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" placeholder="e.g. 4655" autocomplete="postal-code"><button type="submit">Check</button></span><p class="note" id="postOut">${esc(note)}</p></form>`;
}
const postNoteFor = (p, shipNote) => p.satchel && !p.pack
  ? `${money(shipRate(p))} anywhere in Australia by Australia Post satchel, tracked. Enter your postcode to see when it should arrive.`
  : Array.isArray(p.pack) ? "Priced by Australia Post to your postcode, tracked. Or free pickup in Melbourne." : shipNote;

// Kit pages (a part with "bundle" ids): built to sell on a phone. Name, price, saving and Add to cart
// come first, then the photo, then each filter in the box with its OE number and price on its own,
// postage checked live to a postcode, and the reasons to buy here. Every number comes from products.json.
// Kit options that swap one part in the box (products.json "optionParts": option -> part id),
// e.g. the service kit's oil filter: standard A 472 184 04 25 or slim base A 473 180 05 09
const swapIds = p => p.optionParts ? [...new Set(Object.values(p.optionParts))] : [];
// a kit's price maths (bought separately vs kit price), shared by the kit page, the home page and filter pages
const kitMath = k => { const items = k.bundle.map(byId); const separate = Math.round(items.reduce((t, x) => t + x.price, 0) * 100) / 100; return { items, separate, save: Math.round((separate - k.price) * 100) / 100 }; };
// in-stock kits that contain this part (in the box or as an option), so its page can point to the kit
const kitsWith = p => products.filter(k => k.bundle && k.available && k.price != null && k.id !== p.id && (k.bundle.includes(p.id) || swapIds(k).includes(p.id)));
// "what's in the box" as plain text with each filter's OE and top cross-ref: used in the kit's meta description and feed
const kitContents = k => kitMath(k).items.map(x => `${x.name.replace(/\s*\(.*?\)/g, "")}${x.oem[0] ? ` (OE ${x.oem[0]}${x.cross[0] ? ", " + x.cross[0] : ""})` : ""}`).join("; ");
function kitNudge(p) {
  return kitsWith(p).map(k => { const { items, save } = kitMath(k);
    return `<a class="kitnudge" href="${partUrl(k)}">${k.thumb ? `<img src="${esc(k.thumb)}" alt="" width="72" height="72" loading="lazy">` : ""}<span><b>Doing a full service?</b> This filter comes in the ${esc(k.name.replace(/\s*–.*$/, ""))} with the other ${items.length - 1}, for ${shortMoney(k.price)}${save > 0 ? `. You save ${money(save)} on buying them one by one` : ""}. <u>See the kit</u></span></a>`; }).join("\n    ");
}
function kitOptions(p) {
  const tel = C.phone.replace(/\s/g, "");
  return `    <div class="kitopt"><label for="pOpt"><b>${esc(p.optionLabel || "Option")}</b></label><select id="pOpt">${p.options.map(o => `<option>${esc(o)}</option>`).join("")}</select>
    <details class="whichone"><summary>Which oil filter do I have?</summary>
      <p><b>Actros MP4:</b> standard, A 472 184 04 25 (MAHLE OX 832D, MANN HU 12 001 z).</p>
      <p><b>Actros MP5 (2019-20 on):</b> can have either, depending on the oil filter housing fitted at the factory. Check before you order.</p>
      <p><b>How to check:</b> the number is printed on the old filter element. Slim base is A 473 180 05 09 or 08 09 (MAHLE OX 1389D, MANN HU 12 021 z) and narrows at the bottom; standard is the same width all the way down. The two don't swap.</p>
      <p>Still not sure? Email a photo of your old filter or your VIN to <a href="mailto:${esc(C.email)}">${esc(C.email)}</a> or call <a href="tel:${C.phone.replace(/\s/g, "")}">${esc(C.phone)}</a> and we'll tell you which one.</p>
    </details></div>
`;
}
function kitPdp(p, spec, shipNote) {
  const { items, separate, save } = kitMath(p);
  const tel = C.phone.replace(/\s/g, "");
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const sats = [].concat(p.satchel || []);
  const satText = sats.length ? sats.map(z => `one ${z === "xl" ? "extra large" : z} satchel (${money(SHIP.satchels[z].price)})`).join(" and ") : "";
  const postNote = Array.isArray(p.pack)
    ? `${satText ? cap(satText) + " plus one" : "One"} box priced by Australia Post to your postcode. Or free pickup in Melbourne.`
    : shipNote;
  return `<article class="pdp kitpdp">
  <div class="kithead">
    <h1>${esc(p.name)} <small>to suit Mercedes-Benz Actros MP4 / MP5</small></h1>
    <p class="fitline"><b>Fits:</b> ${esc(fitsText(p))}</p>
    <div class="pricerow">${priceHtml(p).replace("price", "price big")}${save > 0 ? `<div class="saving"><span>Bought separately <s>${money(separate)}</s></span><b>You save ${money(save)}</b></div>` : ""}</div>
    ${stockHtml(p)}
${p.options ? kitOptions(p) : ""}    <button class="primary" type="button" id="pAdd">Add to cart</button>
    ${postCheckHtml(p, postNote)}
  </div>
  <div class="pic big">${picBig(p)}</div>${picNote(p)}
  <div class="info">
    <h2 class="sec">What's in the box</h2>
    <ul class="inbox">${items.map(x => swapIds(p).includes(x.id) ? `<li><span><a href="${partUrl(x)}">${esc(x.name)}</a> or <a href="${partUrl(byId(swapIds(p).find(i => i !== x.id)))}">slim base</a><small class="pickhint">your choice, picked above</small></span><span class="mono">${swapIds(p).map(i => byId(i)).map(o => "OE " + esc(o.oem[0])).join("<br>")}</span><span class="each">${money(x.price)}</span></li>` : `<li><a href="${partUrl(x)}">${esc(x.name)}</a><span class="mono">${x.oem[0] ? "OE " + esc(x.oem[0]) : ""}${x.cross[0] ? `<br>${esc(x.cross[0])}` : ""}</span><span class="each">${money(x.price)}</span></li>`).join("")}
      <li class="sum"><span>Bought separately</span><span class="each">${money(separate)}</span></li>
      <li class="sum kitprice"><span>Kit price</span><span class="each">${money(p.price)}</span></li></ul>
    <ul class="why">
      <li><b>Australian seller.</b> Melbourne-based Actros MP4 and MP5 parts specialist.</li>
      <li><b>Ships fast.</b> Order before 12pm on a weekday and it usually goes out the same day, by Australia Post with tracking.</li>
      <li><b>Not sure it fits?</b> Email your part number, rego or VIN to <a href="mailto:${esc(C.email)}">${esc(C.email)}</a> or call <a href="tel:${C.phone.replace(/\s/g, "")}">${esc(C.phone)}</a> and we'll check before you pay.</li>
      <li><b>Easy returns.</b> Unused parts within 30 days.</li>
      <li><b>Secure checkout.</b> Card, Apple Pay or Google Pay. No account needed.</li>
    </ul>
    <p class="desc">${esc(p.desc)}</p>
    <dl>${spec}</dl>
    <details><summary>Shipping and returns</summary><p>${shipNote} Unused parts can be returned within 30 days. <a href="/policies#shipping">Shipping</a> · <a href="/policies#returns">Returns</a></p></details>
  </div>
</article>
<div class="stickybuy" id="stickyBuy" hidden><div><b>${money(p.price)}</b>${save > 0 ? `<span>Save ${money(save)}</span>` : ""}</div><button class="primary" type="button" id="stickyAdd">Add to cart</button></div>`;
}
// guides that mention a part in this category (up to 4), linked from the category page
const catGuides = cat => GUIDES.filter(g => g.parts.some(id => byId(id)?.cat === cat)).slice(0, 4);
function catPage(cat) {
  const c = CATS[cat];
  const list = sortParts(products.filter(p => p.cat === cat));
  const body = `${crumbs([[HOME, "/"], [cat, ""]])}
<section class="block catintro">
  <h1>${esc(c.title)}</h1>
  <p>${esc(c.intro)}</p>
  <p class="note">${list.length} part${list.length === 1 ? "" : "s"} · Australia Post to your postcode · Free pickup in Melbourne</p>
</section>
<section class="block"><h2 class="vh">All ${esc(cat.toLowerCase())} parts</h2><div class="grid">${list.map((p, i) => card(p, i < 2)).join("")}</div></section>${list.some(p => p.fits.engines.length) ? `
<section class="block"><h2 class="sec">Shop by engine</h2><div class="guides">${ENGINES.map(e => guideCard({ path: e.path, short: `${e.key} parts`, blurb: `Every part for the ${e.litres} ${e.key} (usually the ${e.models}).` })).join("")}</div></section>` : ""}${catGuides(cat).length ? `
<section class="block"><h2 class="sec">${esc(cat)} guides</h2><div class="guides">${catGuides(cat).map(guideCard).join("")}</div></section>` : ""}`;
  return layout({ title: `${c.title} | ${SITE.name}`, desc: c.intro.length > 160 ? c.intro.slice(0, 157).replace(/[\s,(]+\S*$/, "") + "…" : c.intro, path: catUrl(cat), body, image: list.find(p => p.image)?.image, jsonld: [crumbLd([[HOME, "/"], [cat, catUrl(cat)]])] });
}

// ---- engine hub pages: /om471-parts/ and /om473-parts/ ----
// Everything we sell for one engine on one page, for searches like "OM471 parts" or "OM473 parts".
// Built only from products.json fits.engines; parts that suit any MP4 / MP5 engine are listed underneath.
const ENGINES = [
  { key: "OM471", path: "/om471-parts/", litres: "12.8 litre", models: "2643, 2646 and 2653", alias: "Detroit DD13",
    other: "OM473", blurb: "oil, fuel and air filters, starter motor, fan clutch, oil separator, injector line seals and more", note: "The OM471 is the 12.8 litre straight six used in most MP4 and MP5 Actros prime movers, usually the 2643, 2646 and 2653." },
  { key: "OM473", path: "/om473-parts/", litres: "15.6 litre", models: "2658 and 2663", alias: "Detroit DD15 / DD16", also: "Also fits Detroit DD15 engines, which share parts with the OM473.",
    other: "OM471", blurb: "turbocharger, cylinder head, liner kit, manifold gaskets, filters, starter motor and more", note: "The OM473 is the 15.6 litre straight six in the most powerful MP4 and MP5 Actros, usually the 2658 and 2663 heavy haulers." },
];
const engUrl = key => ENGINES.find(e => e.key === key).path;
function enginePage(e) {
  const mine = sortParts(products.filter(p => p.fits.engines.includes(e.key)));
  const any = sortParts(products.filter(p => truckPart(p) && !p.fits.engines.length && ["Filters", "Engine", "Cooling", "Clutch"].includes(p.cat)));
  const onlyMine = mine.filter(p => !p.fits.engines.includes(e.other));
  const g = GUIDES.find(x => x.path === "/guides/om471-vs-om473-parts/");
  const title = `Mercedes ${e.key} Engine Parts for Actros MP4 / MP5 (${e.litres})`;
  const desc = `${e.key} engine parts for the Mercedes-Benz Actros MP4 / MP5 (usually the ${e.models}): ${e.blurb}, listed by OE number.${e.also ? " Also suits the Detroit DD15." : ""} Shipped Australia-wide.`;
  const faq = [
    [`Which Actros models have the ${e.key}?`, `${e.note} Check the engine plate on the block or your service records to be sure, or email your VIN to ${C.email} or call ${C.phone} and we'll check.`],
    [`Do ${e.key} and ${e.other} engines use the same parts?`, `Many service parts are shared: ${products.filter(p => p.fits.engines.includes("OM471") && p.fits.engines.includes("OM473") && !p.bundle).slice(0, 5).map(p => p.name.replace(/\s*\(.*?\)/g, "")).filter((n, i, a) => a.indexOf(n) === i).join(", ")} suit both. ${onlyMine.length ? `These suit the ${e.key} only: ${onlyMine.map(p => p.name).join(", ")}.` : `Big engine parts like the cylinder head, liners and turbo are different.`} Match the number on your old part.`],
    [`Is the ${e.key} the same as the ${e.alias}?`, `They're the same Daimler engine family. The ${e.alias} is the North American version${e.also ? ", and the DD15 shares parts with the OM473, so OM473 parts suit a DD15" : ", and some aftermarket parts are listed for both"}. Always match the part number on your old part.`],
    [`Where can I buy ${e.key} parts in Australia?`, `${SITE.name} sells ${e.key} parts for the Actros MP4 and MP5 online at ${SITE.url.replace("https://", "")}, shipped Australia-wide by Australia Post from Melbourne, or free pickup.`],
  ];
  const body = `${crumbs([[HOME, "/"], [`${e.key} parts`, ""]])}
<section class="block catintro">
  <h1>Mercedes-Benz ${e.key} Engine Parts for the Actros MP4 &amp; MP5</h1>
  <p>${esc(e.note)}${e.also ? " " + esc(e.also) : ""} Below is every part we stock for the ${e.key} (${esc(e.litres)}), each listed with its Mercedes-Benz OE number and aftermarket equivalents so you can match the number on your old part.</p>
  <p class="note">${mine.length} ${e.key} part${mine.length === 1 ? "" : "s"} · Australia Post to your postcode · Free pickup in Melbourne · <a href="${engUrl(e.other)}">Looking for ${e.other} parts?</a></p>
</section>
<section class="block"><h2 class="sec">Parts for the ${e.key}</h2><div class="grid">${mine.map((p, i) => card(p, i < 2)).join("")}</div></section>
<section class="block"><h2 class="sec">Also fits every MP4 / MP5 engine</h2><div class="grid">${any.map(p => card(p)).join("")}</div></section>
<section class="block"><h2 class="sec">Quick answers</h2>
<div class="faq">
${faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join("\n")}
</div></section>
<section class="block"><h2 class="sec">Guides</h2><div class="guides">${[g, GUIDES.find(x => x.path === "/guides/find-actros-part-number/"), GUIDES.find(x => x.path === "/guides/actros-mp4-mp5-part-numbers/")].filter(Boolean).map(guideCard).join("")}</div></section>`;
  const list = { "@context": "https://schema.org", "@type": "CollectionPage", name: title, url: SITE.url + e.path, description: desc,
    about: { "@type": "Thing", name: `Mercedes-Benz ${e.key} engine` },
    mainEntity: { "@type": "ItemList", itemListElement: mine.map((p, i) => ({ "@type": "ListItem", position: i + 1, url: SITE.url + partUrl(p), name: p.name })) } };
  return layout({ title: `${title} | ${SITE.name}`, desc, path: e.path, body, image: mine.find(p => p.image)?.image,
    jsonld: [list, crumbLd([[HOME, "/"], [`${e.key} parts`, e.path]]), faqSchema(faq)] });
}

function notFound() {
  const body = `<section class="block catintro">
  <h1>Page not found</h1>
  <p>That page isn't here. It may have moved when we updated the shop. Every part is listed below, or call <a href="tel:${C.phone.replace(/\s/g, "")}">${esc(C.phone)}</a> and we'll find it for you.</p>
</section>
<section class="block"><div class="grid">${sortParts(products).map(card).join("")}</div></section>`;
  return layout({ title: `Page not found | ${SITE.name}`, desc: "Page not found.", path: "", body });
}

// ---- "Quick answers" on every part page ----
// Plain question-and-answer text built only from products.json, so Google, ChatGPT, Perplexity and other
// AI assistants can quote a complete, correct answer (fitment, part numbers, price, where to buy).
// Also output as FAQPage schema (faqLd reads the same <div class="faq"> markup as the home page).
function partFaq(p, shipNote) {
  const nm = p.name, forTruck = truckPart(p) ? " for an Actros " + p.fits.models.join(" or ") : "";
  const truck = truckPart(p) ? `the ${models(p)} Mercedes-Benz Actros` : "";
  const eng = p.fits.engines.length ? ` with the ${p.fits.engines.join(" or ")} engine` : "";
  const qa = [];
  if (truckPart(p)) qa.push([`Will the ${nm} fit my Actros?`,
    `This part suits ${truck}${eng}.${p.oem.length ? ` It replaces Mercedes-Benz OE ${p.oem.join(", ")}, so the easiest check is the number on your old part.` : ""} If you're not sure, email your VIN or rego to ${C.email} or call ${C.phone} and we'll confirm it fits before you pay.`]);
  if (Array.isArray(p.faq)) qa.push(...p.faq);
  if (p.oem.length) qa.push([`What is the Mercedes-Benz part number for the ${nm}${forTruck}?`,
    `OE ${p.oem.join(", ")}. ${p.oem.length > 1 ? "These are alternative or superseded numbers for the same part. " : ""}It's also written as ${p.oem.slice(0, 3).flatMap(n => oeForms(n).slice(1, 3)).join(", ")}.`]);
  if (p.cross.length) qa.push([`What are the aftermarket equivalents?`,
    `Cross-references for this part: ${p.cross.join(", ")}. Match the number on your old part before you order.`]);
  qa.push([`Where can I buy the ${nm}${forTruck} in Australia?`,
    `${SITE.name}, a Melbourne-based ${truckPart(p) ? "Actros MP4 and MP5 parts specialist" : "truck parts supplier"}, sells it online at ${SITE.url.replace("https://", "")}${p.price != null ? ` for ${money(p.price)} AUD` : ""}. ${p.available ? (p.price != null ? "It's in stock and you can order it straight from this page." : "It's in stock: call for a price.") : `It's sold out online right now: call ${C.phone} or email ${C.email} for a price and lead time.`} ${shipNote}`]);
  qa.push([`Can I return it if it's the wrong part?`, `Yes. Unused parts in their original packaging can be returned within 30 days. Contact us first and we'll arrange it.`]);
  return qa;
}
const partFaqHtml = (p, shipNote) => `<section class="block"><h2 class="sec">Quick answers</h2>
<div class="faq">
${partFaq(p, shipNote).map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join("\n")}
</div></section>`;

// ---- guides ----
const byId = id => products.find(p => p.id === id);
const link = p => `<a href="${partUrl(p)}">${esc(p.name)}</a>`;
const mono = list => list.length ? `<span class="mono">${list.map(esc).join("<br>")}</span>` : "–";
// Service intervals guide: [label, product ids, typical interval, source key]. Keep every number sourced (see INTERVAL_SOURCES).
const INTERVALS = [
  ["Engine oil + oil filter", ["oil-filter"], "Around 80,000 km on Australian highway work. Less on heavy or stop-start work (see the next table). Mercedes quotes up to 150,000 km as its best case in Europe.", "When the dash says so. Needs MB 228.51 oil to get the long intervals."],
  ["Fuel filter + fuel pre-filter / water separator", ["fuel-filter", "diesel-water-separator"], "Shown on the maintenance display. Most workshops change both with the oil.", "Change the pre-filter early if you're draining water from the bowl often."],
  ["Engine air filter", ["air-filter"], "Up to 300,000 km on long-distance work (Mercedes).", "On gravel and in dry country, change it when the restriction indicator says, which can be a lot sooner."],
  ["Cabin filter", ["cabin-filter"], "Every 120,000 km or once a year, whichever comes first (Bosch truck guidance).", "Sooner on dirt roads, or when the vents go weak or smell musty."],
  ["Air dryer cartridge", ["air-dryer-cartridge"], "Once a year or every 100,000 km (DT Spare Parts; Bosch says yearly).", "Sooner if you're draining water or oil from the air tanks."],
  ["AdBlue pump filter", ["adblue-filter"], "About every 100,000 km (Dinex), or as the maintenance display shows.", "Try it first if you get an AdBlue warning with power loss."],
  ["Coolant", [], "Every 3 years for MB 325.0 / 326.0 coolant, 5 years for MB 325.3 / 326.3 (Mercedes sheet 310.1, commercial vehicles).", "Check which coolant is in your truck before topping up. Don't mix types."],
  ["Diesel particulate filter (DPF)", [], "Swap or clean at 450,000 km, then every 300,000 km (Mercedes, Euro VI long-distance).", "Heavy idling and short runs fill it faster."],
  ["Power steering filter", ["power-steering-filter"], "Whenever the power steering fluid is changed.", "Mercedes doesn't publish a separate km figure we could find."],
];
const INTERVAL_SOURCES = [
  ["Mercedes-Benz press kit, new Actros engines (via automotivedesignguide)", "http://automotivedesignguide.blogspot.com/2011/07/new-mercedes-benz-actros-engines-and.html", "Service up to 150,000 km depending on vehicle and use; air filter 300,000 km; DPF 450,000 km then every 300,000 km."],
  ["Mercedes-Benz Roadstars, Actros economy (2015)", "https://roadstars.mercedes-benz-trucks.com/en_GB/magazine/2015/september/mercedes-benz-actros-economical-and-environmentally-friendly.html", "Maintenance intervals of up to 150,000 km; DPF 450,000 km then every 300,000 km."],
  ["trucksales.com.au, Actros 13-litre review", "https://www.trucksales.com.au/editorial/details/review-mercedes-benz-actros-13-litre-58374/", "Australian trucks: service intervals nominally out to 80,000 km, worked out from fuel burn, torque demand and weight."],
  ["Chevron Delo OEM drain interval guide", "https://latinamerica.chevronlubricants.com/content/dam/external/delo/common/marketing-support/web-images/delo-reliability/24985%20-%20OEM%20Drain%20Intervals%20Bro%20042718.pdf", "Detroit DD13 (Daimler's sister engine to the OM471): 35,000 to 65,000 miles depending on duty."],
  ["Bosch truck filter change guide", "https://www.boschaftermarket.com/xrm/media/images/country_specific/de/services_6/news_downloads/23_4_filter/bosch_truck-filterprogramm_filterwechsel.pdf", "Cabin filter 120,000 km or yearly; air dryer cartridge yearly."],
  ["DT Spare Parts air dryer cartridge instructions", "https://ppdocs.dieseltechnic.com/pim/DO/DB5088_assembly_instruction.pdf", "Air dryer cartridge every year or 100,000 km under normal conditions."],
  ["Dinex AdBlue filters", "https://www.dinex.eu/mechatronics/adblue-pumps-filters/", "Change the AdBlue / DEF filter every 100,000 km."],
  ["Mercedes-Benz sheet 310.1 coolant table (reprint)", "https://mercedesbenzfluids.blogspot.com/2016/02/3101-coolant-specifications.html", "Commercial vehicles: MB 325.0 / 326.0 coolant 3 years, 325.3 / 326.3 5 years."],
];

// ---- "find my part" help: engine picker (home page) and the email/call request form (home page + guide) ----
const PHONE = C.phone.replace(/\s/g, "");
const ASK = `<form class="ask" id="askForm" data-phone="${esc(PHONE)}" data-email="${esc(C.email)}">
  <label>What part do you need?<input name="part" required placeholder="e.g. fuel filter, starter motor"></label>
  <label>Rego and state, or VIN<input name="truck" placeholder="e.g. XC12AB VIC, or your 17-character VIN"></label>
  <label>Your name<input name="name" autocomplete="name"></label>
  <div class="askbtns"><button class="primary" type="submit" name="how" value="email">Email us</button><a class="primary alt" href="tel:${esc(PHONE)}">Call us</a></div>
  <p class="note">This opens your email with the details filled in. Add a photo of the old part or its label and send it. We reply with the right part number and a price.</p>
  <noscript><p class="note">Or email ${esc(C.email)} / call ${esc(C.phone)} with your rego or VIN and a photo of the old part.</p></noscript>
</form>`;

const FINDGUIDE = `<p>The quickest way to get the right part is the number printed on the old one. If you can't read it, your rego or VIN lets us look the truck up for you. Here's where to find each.</p>
<h2>1. The number on the old part</h2>
<p>Mercedes-Benz part numbers (OE numbers) start with an A and look like <span class="mono">A 472 184 04 25</span>. They're printed or stamped on the part, on a sticker, or on the box. Aftermarket parts carry their own brand's number, such as MAHLE <span class="mono">OX 832D</span> or MANN <span class="mono">HU 12 001 z</span>.</p>
<p>Type either kind into the <a href="/#q">search box</a>. Spaces and dashes don't matter, and you can leave off the A.</p>
<h2>2. Which engine you have</h2>
<p>Every truck part on this site suits the MP4 and MP5 Actros. A few engine parts depend on the engine. The model number on the cab, such as 2653, gives you the power: the last two digits are the horsepower divided by ten.</p>
<div class="tablewrap"><table><thead><tr><th>Model on the cab</th><th>Power</th><th>Engine (usually)</th></tr></thead><tbody>
<tr><td>2643, 2646</td><td>430 to 460 hp</td><td>OM471 (12.8 litre)</td></tr>
<tr><td>2653</td><td>530 hp</td><td>OM471 (12.8 litre)</td></tr>
<tr><td>2658, 2663</td><td>580 to 630 hp</td><td>OM473 (15.6 litre)</td></tr>
</tbody></table></div>
<p>The engine type is also on the plate on the engine block and on your service records. Pick your engine on the <a href="/#finder">home page</a> and we'll only show parts that suit it.</p>
<h2>3. Your VIN or rego</h2>
<p>The VIN (Mercedes calls it the FIN) is 17 characters and starts with W. It's on your registration papers and on the vehicle data plate in the door frame. Your rego and state are usually enough for us to look it up.</p>
<h2>Send it to us and we'll check</h2>
<p>Fill this in, add a photo of the old part, and send. We'll reply with the right part number and a price.</p>
${ASK}`;
const GUIDES = [
  { path: "/guides/actros-mp4-mp5-part-numbers/", short: "All MP4 / MP5 part numbers",
    title: "Mercedes-Benz Actros MP4 / MP5 Part Numbers: Every Part We Stock",
    desc: "Every Mercedes-Benz Actros MP4 / MP5 part we stock in one table: OE numbers, MAHLE, MANN, WVA and other cross-references, which engine it suits, price and stock.",
    blurb: "One table of every part: OE number, cross-references, engine, price.",
    body: () => `<p>This is every part ${esc(SITE.name)} stocks for the MP4 and MP5 Mercedes-Benz Actros, in one table. Mercedes-Benz OE numbers start with A and are printed on the old part or its box. Cross-references are the matching aftermarket numbers. You can type any of these numbers into the <a href="/#q">search box</a>, with or without the spaces.</p>
${Object.keys(CATS).filter(c => products.some(p => p.cat === c && truckPart(p))).map(c => `<h2>${esc(c)}</h2>
<div class="tablewrap"><table><thead><tr><th>Part</th><th>Suits</th><th>OE number</th><th>Cross-reference</th><th>Price</th></tr></thead><tbody>
${sortParts(products.filter(p => p.cat === c && truckPart(p))).map(p => `<tr><td>${link(p)}</td><td>${esc(models(p) + (p.fits.engines.length ? ", " + p.fits.engines.join(" / ") : ""))}</td><td>${mono(p.oem)}</td><td>${mono(p.cross)}</td><td>${p.price != null ? money(p.price) : "Call"}${p.available ? "" : " (sold out)"}</td></tr>`).join("")}
</tbody></table></div>`).join("\n")}
<p>OE numbers are for reference. ${esc(SITE.name)} is independent and not affiliated with Mercedes-Benz or Daimler Truck. Can't see your number? Email it, or your VIN, to <a href="mailto:${esc(C.email)}">${esc(C.email)}</a> or call <a href="tel:${C.phone.replace(/\s/g, "")}">${esc(C.phone)}</a> and we'll find the part.</p>` },
  { path: "/guides/find-actros-part-number/", short: "How to find your part number",
    title: "How to Find the Right Part Number for Your Actros MP4 / MP5",
    desc: "Where to find the OE part number, VIN and engine type on a Mercedes-Benz Actros MP4 / MP5, and how to get us to check the right part for your truck.",
    blurb: "Where the numbers are on the part and the truck, and how we check it for you.",
    body: () => FINDGUIDE },
  { path: "/guides/actros-mp4-service-intervals/", short: "MP4 service intervals", updated: "2026-12-12",
    title: "Actros MP4 / MP5 Service Intervals: Oil, Filters, Air Dryer, Coolant",
    desc: "Typical service intervals in km for the Mercedes-Benz Actros MP4 / MP5 (OM471, OM473): oil and oil filter, fuel filters, air filter, cabin filter, air dryer, AdBlue filter, coolant and DPF.",
    blurb: "Typical km for oil, filters, air dryer, AdBlue and coolant.",
    body: () => `<p><b>Short answer:</b> on Australian highway work an MP4 or MP5 Actros usually comes up for an oil and filter service at <b>around 80,000 km</b>. Heavy, hilly or stop-start work brings that down to something like 55,000 to 65,000 km. The dash has the final say, because the truck works out each service itself.</p>
<p>That's why there's no single number in the owner's manual. The maintenance system watches how much fuel the engine burns, how hard it's worked and how heavy the truck is, and counts down to the next service on the instrument cluster. Two trucks the same age can be due 30,000 km apart. The figures below are typical numbers from Mercedes and the big filter makers, so you can plan parts and workshop time. Each one has its source at the bottom of the page.</p>
<h2>Typical intervals, part by part</h2>
<div class="tablewrap"><table><thead><tr><th>Item</th><th>Typical interval</th><th>Worth knowing</th></tr></thead><tbody>
${INTERVALS.map(([label, ids, when, note]) => { const ps = ids.map(byId).filter(Boolean);
  return `<tr><td><b>${esc(label)}</b>${ps.length ? "<br>" + ps.map(p => `${link(p)}${p.price != null ? ", " + money(p.price) : ""}`).join("<br>") : ""}</td><td>${esc(when)}</td><td>${esc(note)}</td></tr>`; }).join("")}
</tbody></table></div>
${byId("service-kit") ? `<p>Doing the oil service? The <a href="${partUrl(byId("service-kit"))}">service filter kit</a> has the oil filter, fuel filter, water separator, air filter and cabin filter in one box for ${money(byId("service-kit").price)}, which is cheaper than buying them one at a time.</p>` : ""}
<h2>Oil change interval by type of work</h2>
<p>The oil is the one that moves around the most. As a rough guide:</p>
<div class="tablewrap"><table><thead><tr><th>Type of work</th><th>Typical oil + filter interval</th></tr></thead><tbody>
<tr><td>Linehaul, steady highway running, light to average loads</td><td>About 80,000 km. Mercedes quotes up to 150,000 km as its best case in Europe.</td></tr>
<tr><td>Regional work, heavier loads, hills</td><td>About 60,000 to 65,000 km</td></tr>
<tr><td>Stop-start, tipper, road train, lots of idling or PTO work</td><td>About 55,000 km or less</td></tr>
</tbody></table></div>
<p>The Australian figure comes from a local road test of the 13 litre Actros. The lower bands come from the published intervals for the Detroit DD13, which is Daimler's sister engine to the OM471 in the US (35,000 to 55,000 miles depending on duty, or about 56,000 to 89,000 km). Treat them as a planning guide, not a promise.</p>
<h2>What about engine hours?</h2>
<p>The maintenance system counts fuel burned, not hours. A truck that idles a lot or runs a PTO burns fuel standing still, so the display brings the service forward on its own. Mercedes doesn't publish a fixed hours figure for the on-road Actros that we could find. If your truck lives on hours rather than kilometres, go by the display, and our advice is not to leave the oil in for more than a year however few kilometres it's done.</p>
<h2>Things that shorten the intervals</h2>
<ul>
<li><b>The wrong oil.</b> The long intervals assume a low-ash oil approved to MB 228.51 (also printed as DTFR 15C110). A lower grade means shorter intervals, and the system needs to know what oil is in it. Our <a href="/guides/actros-mp4-oil-change/">oil change guide</a> has the oil specs and examples sold in Australia.</li>
<li><b>Dust.</b> Gravel roads chew through air filters and cabin filters. Check the air filter restriction indicator every few days out west rather than waiting for the service.</li>
<li><b>Bad fuel.</b> Water in the fuel loads up the pre-filter. If the water warning keeps coming on, drain the bowl and change the pre-filter early.</li>
<li><b>Short trips and idling.</b> They fill the DPF faster and put water through the air system, which wears out the air dryer cartridge sooner.</li>
</ul>
<h2>Keep a record</h2>
<p>Write the date, kilometres and part numbers on the service sticker or in the logbook every time, and keep the old filter until the new one is in so you can compare numbers. The OE numbers for every filter are in our <a href="/guides/om471-om473-filter-part-numbers/">OM471 / OM473 filter numbers</a> table. Step-by-step jobs: <a href="/guides/actros-mp4-oil-change/">oil change</a>, <a href="/guides/actros-mp4-air-filter-replacement/">air filter</a>, <a href="/guides/actros-mp4-fuel-filter-change/">fuel filters</a> and <a href="/guides/actros-mp4-cabin-filter-replacement/">cabin filter</a>.</p>
<h2>Not sure which parts suit your truck?</h2>
<p>Email your VIN or rego to <a href="mailto:${esc(C.email)}">${esc(C.email)}</a> or call <a href="tel:${C.phone.replace(/\s/g, "")}">${esc(C.phone)}</a> and we'll confirm the right filters for your build before you pay.</p>
<h2>Where these numbers come from</h2>
<ul>
${INTERVAL_SOURCES.map(([name, url, what]) => `<li><a href="${esc(url)}" rel="nofollow noopener" target="_blank">${esc(name)}</a>: ${esc(what)}</li>`).join("\n")}
</ul>
<p class="note">Intervals vary with your truck's build, engine software and the work it does. Your truck's maintenance display and your workshop's service schedule come first.</p>` },
  { path: "/guides/om471-om473-filter-part-numbers/", short: "OM471 / OM473 filter numbers",
    title: "OM471 / OM473 Filter Part Numbers for the Actros MP4 / MP5",
    desc: "Mercedes-Benz OE numbers and MAHLE, MANN and Hengst cross-references for every OM471 / OM473 filter on the MP4 / MP5 Actros.",
    blurb: "OE numbers and MAHLE, MANN and Hengst equivalents in one table.",
    body: () => `<p>These are the filters for the MP4 and MP5 Mercedes-Benz Actros with the OM471 and OM473 engines. The OE number is printed on the old filter or its box, and looks like <span class="mono">A 472 184 04 25</span>. When you search this site you can type it with or without the spaces and the leading A.</p>
<p>Where one part has several OE numbers, they're superseded or alternative numbers for the same filter. Cross-references are the equivalent MAHLE, MANN, Hengst and other aftermarket numbers.</p>
<h2>Filter part numbers</h2>
<div class="tablewrap"><table><thead><tr><th>Filter</th><th>OE numbers</th><th>Cross-reference</th><th>Price</th></tr></thead><tbody>
${sortParts(products.filter(p => p.cat === "Filters" && !p.bundle)).map(p => `<tr><td>${link(p)}</td><td>${mono(p.oem.flatMap(n => [n, compactOe(n)]))}</td><td>${mono(p.cross)}</td><td>${p.price != null ? money(p.price) : "Call"}</td></tr>`).join("")}
</tbody></table></div>
<p>Can't find your number? Call <a href="tel:${C.phone.replace(/\s/g, "")}">${esc(C.phone)}</a> with the number off your old filter and we'll match it.</p>` },
  { path: "/guides/actros-mp4-filter-kit-part-numbers/", short: "MP4 filter kit part numbers",
    title: "Actros MP4 Service Filter Kit Part Numbers (OM471 / OM473)",
    desc: "The 5 filters in an Actros MP4 / MP5 service kit with every OE number written the ways mechanics search it, plus MAHLE, MANN and Hengst equivalents.",
    blurb: "The 5 service filters, their OE numbers in every format, and the kit price.",
    body: () => { const kit = byId("service-kit"); const parts = kit.bundle.map(byId);
      return `<p>A standard oil service on the MP4 or MP5 Mercedes-Benz Actros (OM471 or OM473) uses five filters: engine oil, the main fuel filter, the fuel pre-filter / water separator, the engine air filter and the cabin filter. Per the MAHLE MP4 / MP5 catalogue, the oil, fuel, pre-filter and air filters are the same parts on the OM471 and the OM473.</p>
<p>Mercedes numbers are printed with spaces, like <span class="mono">A 472 184 04 25</span>, but invoices and parts systems often run them together as <span class="mono">A4721840425</span> or drop the A. All of those are the same part, and they're all listed below.</p>
<h2>What's in the kit</h2>
<div class="tablewrap"><table><thead><tr><th>Filter</th><th>OE number</th><th>Also written as</th><th>Cross-reference</th></tr></thead><tbody>
${parts.map(p => `<tr><td>${link(p)}</td><td>${mono(p.oem)}</td><td>${mono(p.oem.slice(0, 2).flatMap(n => oeForms(n).slice(1, 3)))}</td><td>${mono(p.cross.slice(0, 3))}</td></tr>`).join("")}
</tbody></table></div>
<p>The <a href="${partUrl(kit)}">service filter kit</a> is all five in one box for ${money(kit.price)}, ${money(parts.reduce((t, p) => t + p.price, 0) - kit.price)} less than buying them one by one.</p>
<h2>Numbers to double-check</h2>
<ul>
<li><b>Air filter:</b> MAHLE also lists LX 5438 (OE A 004 094 97 04) for the same trucks, which looks like a different housing size. Match the number on your old element.</li>
<li><b>Fuel filter:</b> some catalogues list A 471 090 24 55 or 08 55 instead of 27 55. Check the number on your old filter or its box.</li>
<li><b>Cabin filter:</b> MP4 / MP5 cabs use more than one cabin filter, including a carbon version (A 960 830 01 18, MAHLE LAK 863). Ours is the pollen filter, A 960 830 02 18.</li>
</ul>
<p>Not sure? Email your VIN or a photo of the old filter to <a href="mailto:${esc(C.email)}">${esc(C.email)}</a> or call <a href="tel:${C.phone.replace(/\s/g, "")}">${esc(C.phone)}</a> and we'll check before you pay.</p>`; } },
  { path: "/guides/actros-mp4-brake-pad-part-numbers/", short: "MP4 brake pad part numbers",
    title: "Actros MP4 / MP5 Brake Pad Part Numbers: Front and Rear",
    desc: "Front and rear brake pad numbers for the Mercedes-Benz Actros MP4 / MP5: OE A 006 420 14 20 (A0064201420) and A 006 420 53 20 (A0064205320), WVA numbers and calipers.",
    blurb: "Front and rear pads are different. OE, WVA and caliper numbers for each.",
    body: () => `<p>The front and rear brake pads on the MP4 and MP5 Mercedes-Benz Actros are different sizes, so you need the right number for each axle. Most MP4s run Knorr-Bremse disc brakes: an SM7 caliper on the front and an SL7 on the rear.</p>
<h2>Brake pad numbers</h2>
<div class="tablewrap"><table><thead><tr><th>Axle</th><th>Mercedes OE</th><th>Also written as</th><th>WVA</th><th>Caliper</th><th>Pad size (approx.)</th></tr></thead><tbody>
<tr><td>Front</td><td>${mono(["A 006 420 14 20"])}</td><td>${mono(oeForms("A 006 420 14 20").slice(1, 3))}</td><td>${mono(["29246", "29247"])}</td><td>Knorr SM7</td><td>244 x 115 x 30 mm</td></tr>
<tr><td>Rear</td><td>${mono(["A 006 420 53 20"])}</td><td>${mono(oeForms("A 006 420 53 20").slice(1, 3))}</td><td>${mono(["29244", "29245"])}</td><td>Knorr SL7</td><td>207 x 113 x 30 mm</td></tr>
</tbody></table></div>
<p>Other numbers that turn up for the same pads: front <span class="mono">A 006 420 52 20</span> and <span class="mono">A 000 421 72 10</span>; rear <span class="mono">A 006 420 15 20</span>. Treat these as "check the old pad" rather than a sure match.</p>
<h2>Check your caliper first</h2>
<p>Some MP4s run a Wabco MAXX22L caliper instead of Knorr. Those use a different pad (WVA <span class="mono">29315</span>, front and rear). The WVA number is stamped on the backing plate of the old pad, so match it before you order.</p>
<h2>Need pads?</h2>
<p>We sell a <a href="${partUrl(byId("brake-pads-front"))}">front brake pad set</a> and a <a href="${partUrl(byId("brake-pads-rear"))}">rear brake pad set</a> for the Knorr SM7 and SL7 calipers, 4 pads per axle. Not sure which you have? Email the WVA or OE number off your old pads, or your VIN, to <a href="mailto:${esc(C.email)}">${esc(C.email)}</a> or call <a href="tel:${C.phone.replace(/\s/g, "")}">${esc(C.phone)}</a>.</p>
<p>Doing the brakes? We also stock the <a href="${partUrl(byId("brake-hose"))}">brake hose set with M22 connectors</a>.</p>` },
  { path: "/guides/actros-mp4-engine-cooling-part-numbers/", short: "MP4 engine and cooling numbers",
    title: "Actros MP4 Engine and Cooling Part Numbers (OM471 / OM473)",
    desc: "OE numbers and aftermarket equivalents for the Actros MP4 / MP5 fan clutch, expansion tank, starter motor, oil spinner, cylinder head and battery sensor.",
    blurb: "Fan clutch, expansion tank, starter, oil spinner and more, by OE number.",
    body: () => { const list = sortParts(products.filter(p => (p.cat === "Engine" || p.cat === "Cooling") && p.oem.length));
      return `<p>These are the engine and cooling parts we stock for the MP4 and MP5 Mercedes-Benz Actros, listed by Mercedes OE number and the aftermarket numbers that match. Type any of them into the <a href="/#q">search box</a>, with or without the spaces and the leading A.</p>
<h2>Part numbers</h2>
<div class="tablewrap"><table><thead><tr><th>Part</th><th>OE number</th><th>Also written as</th><th>Cross-reference</th><th>Price</th></tr></thead><tbody>
${list.map(p => `<tr><td>${link(p)}</td><td>${mono(p.oem)}</td><td>${mono(p.oem.flatMap(n => oeForms(n).slice(1, 2)))}</td><td>${mono(p.cross)}</td><td>${p.price != null ? money(p.price) : "Call"}${p.available ? "" : " (sold out)"}</td></tr>`).join("")}
</tbody></table></div>
<h2>Which engine?</h2>
<p>Some of these differ between the OM471 (12.8 litre) and the OM473 (15.6 litre). Each part page says which engine it suits. If you're not sure, the <a href="/guides/find-actros-part-number/">part number guide</a> shows where to find the engine type, or email your VIN to <a href="mailto:${esc(C.email)}">${esc(C.email)}</a> or call <a href="tel:${C.phone.replace(/\s/g, "")}">${esc(C.phone)}</a> and we'll check.</p>`; } },
];
// ---- more guides: problem / comparison guides that answer real searches and point to the parts ----
// Facts come from products.json and the MP4 research notes. Anything a part page doesn't confirm is worded as "usually" or "check".
const P = id => { const p = byId(id); if (!p) throw new Error(`Guide links to missing part "${id}"`); return p; };
const oe1 = id => `<span class="mono">${esc(P(id).oem[0])}</span>`;
const both = p => p.fits.engines.includes("OM471") && p.fits.engines.includes("OM473");
const MODEL_TABLE = `<div class="tablewrap"><table><thead><tr><th>Model on the cab</th><th>Power</th><th>Engine (usually)</th></tr></thead><tbody>
<tr><td>2643, 2646</td><td>430 to 460 hp</td><td>OM471 (12.8 litre)</td></tr>
<tr><td>2653</td><td>530 hp</td><td>OM471 (12.8 litre)</td></tr>
<tr><td>2658, 2663</td><td>580 to 630 hp</td><td>OM473 (15.6 litre)</td></tr>
</tbody></table></div>`;
const partRows = list => list.map(p => `<tr><td>${link(p)}</td><td>${esc(p.fits.engines.join(" / ") || "Any")}</td><td>${mono(p.oem.slice(0, 2))}</td><td>${p.price != null ? money(p.price) : "Call"}${p.available ? "" : " (sold out)"}</td></tr>`).join("");
const MORE_GUIDES = [
  { path: "/guides/om471-vs-om473-parts/", short: "OM471 vs OM473 parts", updated: "2026-11-26",
    title: "OM471 vs OM473: Which Actros MP4 / MP5 Parts Are Different?",
    desc: "Which Actros MP4 / MP5 parts are the same on the OM471 (12.8 L) and OM473 (15.6 L), which are different, and how to tell which engine your truck has.",
    blurb: "Which parts are shared between the two engines, which aren't, and how to tell yours.",
    parts: ["service-kit", "oil-filter", "viscous-fan-clutch", "turbocharger-om473", "cylinder-head-om473", "injector-line-seal"],
    faq: [
      ["Do the OM471 and OM473 use the same filters?", "Mostly, yes. Per the MAHLE MP4 / MP5 catalogue, the oil, fuel, pre-filter and air filters are the same parts on both engines, and our service filter kit suits both. The oil filter also comes in a newer slim-base style (A 473 180 05 09), so match the number on your old filter."],
      ["How do I tell if my Actros has an OM471 or an OM473?", "The model number on the cab is the quickest guide: 2643, 2646 and 2653 usually have the 12.8 litre OM471, and 2658 and 2663 usually have the 15.6 litre OM473. The engine type is also on the plate on the engine block and on your service records. Or email your VIN or rego to " + C.email + " or call " + C.phone + " and we'll check."],
      ["Is the OM471 the same as the Detroit DD15?", "They come from the same engine family (and the OM473 matches the DD16), so some parts are shared. Don't assume a part swaps across unless its page says so: our OM473 cylinder head is one that is listed for the DD15 / DD16 as well."],
    ],
    body: () => { const truck = products.filter(p => truckPart(p) && p.fits.engines.length);
      const shared = sortParts(truck.filter(both)), diff = sortParts(truck.filter(p => !both(p)));
      return `<p>The MP4 and MP5 Mercedes-Benz Actros sold in Australia came with one of two six-cylinder engines: the <b>OM471</b> (12.8 litre) or the bigger <b>OM473</b> (15.6 litre). Most service parts are the same on both. The ones that differ are mostly the big engine parts: the head, the liners, the turbo and the exhaust manifold.</p>
<h2>Which engine have you got?</h2>
<p>The model number on the cab gives you the power: the last two digits are the horsepower divided by ten.</p>
${MODEL_TABLE}
<p>That's the usual pattern, not a guarantee. The engine type is also on the plate on the engine block and in your service records. If you're not sure, the <a href="/guides/find-actros-part-number/">part number guide</a> shows where to look, or email your VIN to <a href="mailto:${esc(C.email)}">${esc(C.email)}</a> or call <a href="tel:${C.phone.replace(/\s/g, "")}">${esc(C.phone)}</a>.</p>
<h2>Parts that suit both engines</h2>
<div class="tablewrap"><table><thead><tr><th>Part</th><th>Engines</th><th>OE number</th><th>Price</th></tr></thead><tbody>
${partRows(shared)}
</tbody></table></div>
<p>The ${link(P("service-kit"))} (oil, fuel, water separator, air and cabin filters) suits both engines too.</p>
<h2>Parts that are engine-specific</h2>
<div class="tablewrap"><table><thead><tr><th>Part</th><th>Listed for</th><th>OE number</th><th>Price</th></tr></thead><tbody>
${partRows(diff)}
</tbody></table></div>
<p>A part listed for one engine only isn't always wrong for the other, but it hasn't been confirmed. For example, our ${link(P("viscous-fan-clutch"))} is listed for the OM471. If you have an OM473, send us the number off your old part and we'll check before you order.</p>
<h2>Parts that don't depend on the engine</h2>
<p>Brake pads, trailer suzi coils, mirror covers, lights, the clutch and most cab parts are the same whichever engine you have. Where an MP4 and MP5 part differ, the part page says so. See <a href="/guides/actros-mp4-vs-mp5-parts/">MP4 vs MP5 parts</a>.</p>`; } },

  { path: "/guides/actros-mp4-vs-mp5-parts/", short: "MP4 vs MP5 parts", updated: "2026-11-26",
    title: "Actros MP4 vs MP5: Do the Same Parts Fit Both?",
    desc: "Which Mercedes-Benz Actros parts fit both the MP4 and the MP5, which are MP4 only, and how to check before you order.",
    blurb: "Most mechanical parts fit both. Here's which ones don't, and how to check.",
    parts: ["service-kit", "brake-pads-front", "h7-globe-24v", "driver-door-switch", "sun-visor", "long-mirror-cover"],
    faq: [
      ["Do MP4 filters fit the MP5 Actros?", "Our filters are listed for both the MP4 and the MP5, because both use the OM471 and OM473 engines. Match the OE number on your old filter to be sure."],
      ["What years is the MP4 Actros in Australia?", "Roughly late 2016 or early 2017 to 2020, when the MP5 replaced it. Build dates vary, so the date on your rego papers or the data plate is a better guide than the year it was first registered."],
      ["Which parts are different between the MP4 and MP5?", "Mostly cab, body and electrical parts. On this site the H7 headlight globes, the driver's door switch panel and the big-cab exterior sun visor are listed for the MP4 only. Each part page says which trucks it suits."],
    ],
    body: () => { const truck = products.filter(truckPart); const mp4only = sortParts(truck.filter(p => !p.fits.models.includes("MP5")));
      return `<p>The MP4 Actros went on sale in Australia around late 2016 to early 2017. The MP5 replaced it from 2020. Both use the same OM471 and OM473 engines, so most engine, filter, cooling, brake and driveline parts are the same. The differences are mostly in the cab: switches, lights and some body panels.</p>
<p>Of the ${truck.length} truck parts on this site, ${truck.length - mp4only.length} are listed for both the MP4 and MP5. The rest are listed for the MP4 only.</p>
<h2>Parts listed for the MP4 only</h2>
<div class="tablewrap"><table><thead><tr><th>Part</th><th>OE number</th><th>Price</th></tr></thead><tbody>
${mp4only.map(p => `<tr><td>${link(p)}</td><td>${mono(p.oem.slice(0, 2))}</td><td>${p.price != null ? money(p.price) : "Call"}${p.available ? "" : " (sold out)"}</td></tr>`).join("")}
</tbody></table></div>
<p>"MP4 only" means we've only confirmed it on the MP4. It may suit some MP5s, so email us the number off your old part if you have an MP5.</p>
<h2>Parts that fit both</h2>
<p>Filters, brake pads, cooling parts, the clutch, the starter and most engine parts suit both. The <a href="/guides/actros-mp4-mp5-part-numbers/">full part number table</a> shows what each part suits, and every part page says it in the "Fits" line.</p>
<h2>How to check before you order</h2>
<ul>
<li><b>Match the number on the old part.</b> Mercedes OE numbers start with A, like <span class="mono">A 960 545 12 13</span>. Type it into the <a href="/#q">search box</a>.</li>
<li><b>Check the build date</b> on the rego papers or the data plate in the door frame. A truck first registered in 2020 or 2021 could be either model.</li>
<li><b>Send us your VIN or rego.</b> Email it to <a href="mailto:${esc(C.email)}">${esc(C.email)}</a> or call <a href="tel:${C.phone.replace(/\s/g, "")}">${esc(C.phone)}</a> and we'll confirm the right part before you pay.</li>
</ul>`; } },

  { path: "/guides/actros-mp4-losing-coolant/", short: "MP4 losing coolant", updated: "2026-11-26",
    title: "Actros MP4 Losing Coolant or Running Hot? 7 Causes to Check, in Order",
    desc: "The usual reasons an Actros MP4 / MP5 loses coolant or runs hot, in the order to check them: expansion tank, cap, hoses, radiator, water pump, EGR cooler and fan clutch.",
    blurb: "The usual causes, in the order to check them, from cheap to expensive.",
    parts: ["expansion-tank", "top-radiator-hose", "radiator", "viscous-fan-clutch"],
    faq: [
      ["Why is my Actros losing coolant with no visible leak?", "On the MP4 the most common cause is an EGR cooler cracking inside, which lets coolant into the exhaust side where you can't see it. A workshop can pressure test the cooling system to confirm it. Check the cheaper outside causes first: the expansion tank, its cap and the hoses."],
      ["Can a cracked expansion tank cause coolant loss?", "Yes. The plastic expansion tank cracks with age and heat. A sweet smell, crusty dried coolant around the tank, or a slow drop in the level are the usual signs. Replace the cap at the same time if it doesn't hold pressure."],
      ["What is the part number for the MP4 expansion tank?", `OE ${P("expansion-tank").oem.join(", also ")}. Aftermarket equivalents are ${P("expansion-tank").cross.join(" and ")}.`],
      ["My Actros runs hot but isn't losing coolant. What should I check?", "Look at the viscous fan clutch. If the engine runs hot on hills or in traffic, or the fan roars all the time, or oil is leaking from the hub, the fan clutch has probably failed. A blocked radiator core is the other common cause."],
    ],
    body: () => `<p>Coolant loss is one of the most common problems on an MP4 Actros at 6 to 10 years old. Start with the cheap outside checks and work in. Never open the expansion tank cap while the engine is hot.</p>
<h2>Check in this order</h2>
<div class="tablewrap"><table><thead><tr><th>What you see</th><th>Likely cause</th><th>Part</th></tr></thead><tbody>
<tr><td>Sweet smell, crusty dried coolant around the tank, level slowly dropping</td><td>Cracked expansion tank</td><td>${link(P("expansion-tank"))}</td></tr>
<tr><td>Level drops, coolant pushed out of the overflow, tank looks fine</td><td>Cap not holding pressure</td><td>Replace the cap with the tank</td></tr>
<tr><td>Wet or crusty clamps, a hose that's soft, swollen or split</td><td>Radiator hose</td><td>${link(P("top-radiator-hose"))}</td></tr>
<tr><td>Wet core, coolant dripping under the front, engine runs hot</td><td>Radiator leaking or blocked</td><td>${link(P("radiator"))}</td></tr>
<tr><td>Coolant weeping from the weep hole on the front of the engine</td><td>Water pump</td><td>Call us for a price</td></tr>
<tr><td>Coolant goes down, no leak anywhere, sometimes white smoke</td><td>EGR cooler cracked inside</td><td>Workshop pressure test</td></tr>
</tbody></table></div>
<h2>The hidden one: the EGR cooler</h2>
<p>Repair shops report that when an MP4 loses coolant with no visible leak, the EGR cooler cracking inside is the most common cause. The coolant goes into the exhaust side, so you won't see a drip. A workshop can confirm it with a cooling system pressure test before you spend money on parts. Rule out the tank, cap and hoses first, because they're much cheaper.</p>
<h2>Running hot without losing coolant</h2>
<p>If the level holds but the temperature climbs on hills or in traffic, check the ${link(P("viscous-fan-clutch"))}. A fan that roars all the time, or oil leaking from the hub, are also signs it has failed. A blocked radiator core does the same thing.</p>
<h2>Doing the job once</h2>
<p>If the radiator is coming out, it's worth replacing the top hose and checking the expansion tank and cap at the same time. The <a href="/guides/actros-mp4-engine-cooling-part-numbers/">engine and cooling part numbers</a> guide lists every OE number we stock. Not sure what you need? Email a photo and your VIN to <a href="mailto:${esc(C.email)}">${esc(C.email)}</a> or call <a href="tel:${C.phone.replace(/\s/g, "")}">${esc(C.phone)}</a>.</p>` },

  { path: "/guides/actros-mp4-adblue-warning/", short: "MP4 AdBlue warning", updated: "2026-12-12",
    title: "Actros MP4 AdBlue Warning or Derate: What to Check First",
    desc: "An AdBlue or emissions warning on an Actros MP4 / MP5 can put the truck into derate. The cheap things to check first, the AdBlue filter part number, and when it's a workshop job.",
    blurb: "Cheap checks before the workshop, and the AdBlue filter part number.",
    parts: ["adblue-filter", "adblue-cap"],
    faq: [
      ["What is the AdBlue filter part number for the Actros MP4?", `OE ${P("adblue-filter").oem[0]}. MAHLE lists ${P("adblue-filter").cross[0]} for MP4 / MP5 trucks. Check the number on your old filter, or send us your VIN.`],
      ["Can a blocked AdBlue filter cause derate?", "Yes. A blocked filter starves the AdBlue dosing pump, which can bring up an emissions warning and put the truck into derate (limp mode). It's a cheap part, so it's a sensible thing to rule out early."],
      ["How often should the AdBlue filter be changed?", "Dinex suggests about every 100,000 km. Go by the truck's maintenance display, and change it straight away if you get an AdBlue or emissions warning."],
      ["How long does AdBlue keep?", "About 12 months if it's stored below 30 degrees and out of direct sun. In an Australian summer, a drum left in a hot shed or on a ute can go off sooner, so use it fresh."],
      ["What if water or diesel got into the AdBlue tank?", "Don't keep running it. Contaminated AdBlue can damage the pump and the SCR system, so have the tank drained and flushed by a workshop. A locking AdBlue cap stops it happening again."],
    ],
    body: () => `<p>An AdBlue light on an MP4 or MP5 Actros gets your attention fast, because if it isn't sorted the truck pulls the power back (derate, or limp mode). Before you book it in for a diagnosis, there are a few things you can check yourself in ten minutes with a torch. Sometimes it's just what went into the tank, or a blocked filter, rather than an expensive sensor.</p>
<h2>1. What's in the tank</h2>
<p>Start with the obvious: is it low, and has anyone put something other than AdBlue in it? Diesel or water in the AdBlue tank does happen, especially when the fill points sit side by side. If that's happened, don't keep driving on it. Get the tank drained and flushed, because contaminated AdBlue can wreck the pump and the SCR system.</p>
<p>Old AdBlue causes trouble too, and that matters in Australia. AdBlue keeps for about 12 months stored below 30&deg;C and out of the sun (Liebherr AdBlue FAQ). A drum that's sat in a hot shed or on the back of a ute all summer can be past it. If the warning came on soon after a fill from an old drum, that's your first suspect.</p>
<p>A missing or cracked cap lets dust and water straight in. Our ${link(P("adblue-cap"))} locks with a key, which also stops someone topping it up with the wrong thing at a truck stop.</p>
<h2>2. The AdBlue pump filter</h2>
<p>The AdBlue pump has its own small filter. When it blocks, the pump can't push enough AdBlue to the doser and the system throws a fault. It's the cheapest part in the system, so rule it out before anything else. Dinex suggests changing it about every 100,000 km. If you don't know when yours was last done, assume it's due.</p>
<div class="tablewrap"><table><thead><tr><th>Part</th><th>OE number</th><th>Cross-reference</th><th>Price</th></tr></thead><tbody>
<tr><td>${link(P("adblue-filter"))}</td><td>${oe1("adblue-filter")}</td><td>${mono(P("adblue-filter").cross)}</td><td>${money(P("adblue-filter").price)}</td></tr>
</tbody></table></div>
<p>Check the number on your old filter before you order, and have a look at your workshop manual for where the pump sits on your build.</p>
<h2>3. White crust on the lines</h2>
<p>AdBlue dries to a white crust. If you see it around the pump, the lines or the dosing injector on the exhaust, there's a leak at that spot. Wash the crust off with clean water so you can see where it's coming from, and check it again after a run.</p>
<h2>4. When to hand it to a workshop</h2>
<p>If the tank, the AdBlue and the filter are all good, the fault is further along: the pump itself, the doser, a NOx sensor, DPF regeneration or a sticking EGR valve are the usual ones on Euro 6 trucks this age. Those need the fault codes read with a diagnostic tool. Swapping sensors on a guess gets expensive quickly.</p>
<p>If your workshop gives you a part number, email it to <a href="mailto:${esc(C.email)}">${esc(C.email)}</a> or call <a href="tel:${PHONE}">${esc(C.phone)}</a> and we'll find it for you.</p>
<p class="note">Source: Liebherr AdBlue FAQ (storage below 30&deg;C, 12 months); Dinex AdBlue filters (change every 100,000 km).</p>` },
  { path: "/guides/ebs-vs-7-pin-suzi-coil/", short: "EBS vs 7 pin suzi coil", updated: "2026-12-12",
    title: "ABS/EBS vs 7 Pin Trailer Suzi Coil: Which One Do You Need?",
    desc: "The difference between an ABS/EBS (ISO 7638) suzi coil and a 7 pin trailer light suzi coil, how to tell them apart, and when to replace one.",
    blurb: "The two electrical suzis between truck and trailer, and how to tell them apart.",
    parts: ["ebs-trailer-cable", "trailer-light-suzi-coil"],
    faq: [
      ["What's the difference between an EBS suzi coil and a normal suzi coil?", "An ABS/EBS suzi (ISO 7638) carries power and data to the trailer's ABS/EBS brake module, including roll stability control. A normal 7 pin suzi carries the trailer lights: tail, stop, indicators and auxiliary. They're not interchangeable."],
      ["Can I use a 7 pin light suzi for the trailer EBS?", "No. The trailer brakes need the ISO 7638 ABS/EBS cable. The light suzi only carries the lighting circuits."],
      ["Does the ABS/EBS suzi coil fit any truck?", "It suits any prime mover and trailer with ISO 7638 sockets, including the MP4 Actros. ISO 7638 is a standard plug, so the make of the truck or trailer brake system (Wabco, Knorr-Bremse or Haldex) doesn't matter."],
      ["When should I replace a suzi coil?", "If the trailer ABS/EBS warning light comes on, a light on the trailer stops working, the plugs are loose or cracked, or the coil is cut, flattened or has lost its spring."],
    ],
    body: () => `<p>Look at the back of the cab on any prime mover and you'll see two air lines and two curly electrical cables going to the trailer. One of those electrical suzis runs the trailer lights. The other is the ABS/EBS cable, and it feeds power and data to the trailer's brake module. They look a lot alike hanging off the catwalk, but they're not interchangeable and the plugs won't swap.</p>
<h2>Side by side</h2>
<div class="tablewrap"><table><thead><tr><th></th><th>${link(P("ebs-trailer-cable"))}</th><th>${link(P("trailer-light-suzi-coil"))}</th></tr></thead><tbody>
<tr><td>Carries</td><td>Power and data to the trailer ABS/EBS module, including roll stability control</td><td>Trailer lights: tail, stop, indicators and auxiliary</td></tr>
<tr><td>Plug</td><td>ISO 7638 ABS/EBS plug, both ends</td><td>7 pin trailer plug, both ends</td></tr>
<tr><td>Replaces</td><td>${mono(P("ebs-trailer-cable").cross)}</td><td>${mono(P("trailer-light-suzi-coil").cross)}</td></tr>
<tr><td>Price</td><td>${money(P("ebs-trailer-cable").price)}</td><td>${money(P("trailer-light-suzi-coil").price)}</td></tr>
</tbody></table></div>
<h2>Quick way to tell them apart</h2>
<p>Look at the plug. The ABS/EBS plug is the ISO 7638 one, and the sockets on the truck and trailer are usually labelled ABS or EBS. The lighting plug is the one your trailer lights run through. If you unplug the EBS cable with the trailer hooked up, the trailer ABS/EBS warning comes on the dash, which is a fair giveaway.</p>
<h2>12 volt or 24 volt?</h2>
<p>ISO 7638 comes in two voltages: ISO 7638-1 for 24 volt and ISO 7638-2 for 12 volt. The plug housings are coded differently so you can't plug one into the other by mistake. A prime mover like the Actros is 24 volt, and our ABS/EBS cable is the 24 volt version. There's also a 5 pin ABS-only plug that leaves out pins 6 and 7, the data lines that EBS needs.</p>
<h2>Signs it's time for a new one</h2>
<ul>
<li><b>ABS/EBS cable:</b> the trailer ABS/EBS light comes on and goes away when you wiggle the plug, the plug is loose in the socket or cracked, or the coil is cut or flattened.</li>
<li><b>Light suzi:</b> a trailer light flickers or drops out, a pin is burnt or green with corrosion, or the cable has kinked hard where it meets the plug.</li>
<li><b>Either one:</b> the coil has lost its spring and drags on the deck or the chassis. Once the outer jacket wears through, water gets in and the faults start.</li>
</ul>
<h2>Make them last</h2>
<p>What usually wears a suzi out is being dragged, pinched or left hanging in the weather. When the trailer's dropped, plug the ends into the park sockets on the back of the cab rather than leaving them swinging. Check the coils aren't catching on the turntable when you turn tight, and keep the dust caps on. A shot of contact cleaner on the pins at service time doesn't hurt either.</p>
<h2>Check the plug before you order</h2>
<p>ISO 7638 is a standard, so our ABS/EBS cable suits any 24 volt truck and trailer with those sockets, whatever brake system the trailer has (Wabco, Knorr-Bremse or Haldex). Our 7 pin light suzi has the heavy duty 7 pin round plugs (AS 4735) that Australian trucks and trailers over 3.5 tonnes use. It won't suit the smaller 7 pin flat or round plugs on cars and caravans. If in doubt, email a photo of the plug to <a href="mailto:${esc(C.email)}">${esc(C.email)}</a> or call <a href="tel:${PHONE}">${esc(C.phone)}</a> and we'll tell you.</p>
<p>Wiring a plug? The <a href="/guides/truck-trailer-plug-wiring-diagram/">trailer plug pin-outs</a> guide has every pin and wire colour for both plugs. Doing the brakes while you're at it? See the <a href="/guides/actros-mp4-brake-pad-part-numbers/">MP4 brake pad part numbers</a>.</p>
<p class="note">Source for the ISO 7638 voltage and pin details: Erich Jaeger, ISO 7638-1 and -2 scope and application; Hella Australia ABS/EBS cables and connectors catalogue.</p>` },
  { path: "/guides/truck-trailer-plug-wiring-diagram/", short: "Trailer plug pin-outs", updated: "2026-12-12",
    title: "Truck Trailer Plug Wiring: 7 Pin Heavy Duty and ABS/EBS (ISO 7638) Pin-Outs",
    desc: "Pin-out and wire colours for Australian truck trailer plugs: the 7 pin heavy duty round (AS 4735) lighting plug, the 7 pin ABS/EBS plug (ISO 7638) and the light-duty 7 pin flat and round.",
    blurb: "Pin by pin: the heavy duty 7 pin light plug and the ABS/EBS plug.",
    parts: ["trailer-light-suzi-coil", "ebs-trailer-cable"],
    faq: [
      ["What is the pin-out of a heavy duty 7 pin truck trailer plug in Australia?", "On the AS 4735 heavy duty 7 pin round: 1 earth (white), 2 left tail and clearance (black), 3 left indicator (yellow), 4 stop (red), 5 right indicator (green), 6 right tail and clearance (brown), 7 centre pin reverse or auxiliary (blue)."],
      ["What is the ISO 7638 ABS/EBS plug pin-out?", "1 permanent positive for the brake valves (red, 4 mm2), 2 positive via the ignition for the electronics (black, 1.5 mm2), 3 earth for the electronics (yellow), 4 earth for the valves (brown, 4 mm2), 5 warning lamp (white), 6 CAN high (white/green), 7 CAN low (white/brown). A 5 pin ABS-only plug has no pins 6 and 7."],
      ["Is the truck 7 pin plug the same as a caravan 7 pin plug?", "No. The heavy duty truck plug (AS 4735) has a different pin layout and pin-out to the light-duty 7 pin flat and small round plugs used on cars, caravans and box trailers. Earth is pin 1 on the truck plug and pin 3 on the light-duty plugs."],
    ],
    body: () => `<p>Here are the pin-outs for the two electrical plugs between a prime mover and its trailer: the 7 pin heavy duty lighting plug and the 7 pin ABS/EBS plug. Both tables come from Narva's Australian wiring guide, and the EBS one matches the published ISO 7638 pin assignment. The pin numbers are moulded into the face of the plug and socket, next to each pin, so check those rather than counting round.</p>
<p class="safety"><b>Before you start:</b> disconnect the battery or isolate it before you open up a socket, and test with a multimeter or a socket tester rather than by sparking wires. The EBS plug carries the trailer's brake power, so a wiring mistake there is a brakes problem, not just a lights problem.</p>
<h2>7 pin heavy duty round: trailer lights (AS 4735)</h2>
<p>This is the lighting plug on Australian trucks and trailers over 3.5 tonnes. It's based on the American SAE J560 plug, with the earth on pin 1 and a centre pin. Pin 1 takes a heavier wire than the rest.</p>
<div class="tablewrap"><table><thead><tr><th>Pin</th><th>Circuit</th><th>Wire colour</th></tr></thead><tbody>
<tr><td><b>1</b></td><td>Earth (return)</td><td>White</td></tr>
<tr><td><b>2</b></td><td>Left tail, clearance and marker lamps</td><td>Black</td></tr>
<tr><td><b>3</b></td><td>Left indicator</td><td>Yellow</td></tr>
<tr><td><b>4</b></td><td>Stop lamps</td><td>Red</td></tr>
<tr><td><b>5</b></td><td>Right indicator</td><td>Green</td></tr>
<tr><td><b>6</b></td><td>Right tail, clearance and marker lamps</td><td>Brown</td></tr>
<tr><td><b>7</b> (centre)</td><td>Reversing lamps or auxiliary</td><td>Blue</td></tr>
</tbody></table></div>
<p>The suzi for this plug is our ${link(P("trailer-light-suzi-coil"))} (${money(P("trailer-light-suzi-coil").price)}). It has heavy duty 7 pin round plugs at both ends and replaces Narva 7 core coils like the 82524 and 82529.</p>
<h2>7 pin ABS/EBS plug: trailer brakes (ISO 7638)</h2>
<p>This plug powers the trailer's ABS/EBS brake module and carries its data, including roll stability control. Under ADR 38/04, new trailers have needed it since 1 January 2015 (with some exceptions). Pins 1 and 4 carry the heavy current for the brake valves, so they use thicker wire.</p>
<div class="tablewrap"><table><thead><tr><th>Pin</th><th>Circuit</th><th>Wire size</th><th>Wire colour</th></tr></thead><tbody>
<tr><td><b>1</b></td><td>Positive, brake control valves (permanent)</td><td>4.0 mm&sup2;</td><td>Red</td></tr>
<tr><td><b>2</b></td><td>Positive, electronics (via ignition)</td><td>1.5 mm&sup2;</td><td>Black</td></tr>
<tr><td><b>3</b></td><td>Earth, electronics</td><td>1.5 mm&sup2;</td><td>Yellow</td></tr>
<tr><td><b>4</b></td><td>Earth, brake control valves</td><td>4.0 mm&sup2;</td><td>Brown</td></tr>
<tr><td><b>5</b></td><td>Warning lamp signal</td><td>1.5 mm&sup2;</td><td>White</td></tr>
<tr><td><b>6</b></td><td>CAN bus high (EBS data)</td><td>1.5 mm&sup2;</td><td>White / green</td></tr>
<tr><td><b>7</b></td><td>CAN bus low (EBS data)</td><td>1.5 mm&sup2;</td><td>White / brown</td></tr>
</tbody></table></div>
<p>A 5 pin ABS-only plug is the same without pins 6 and 7. The plug comes in 24 volt (ISO 7638-1) and 12 volt (ISO 7638-2) versions with different coding, so one won't go into the other. The Actros is 24 volt, and so is our ${link(P("ebs-trailer-cable"))} (${money(P("ebs-trailer-cable").price)}).</p>
<p>If the trailer ABS/EBS warning stays on, the usual quick checks are pins 1 to 4 for power and earth with the ignition on, then the coil itself. Our <a href="/guides/ebs-vs-7-pin-suzi-coil/">EBS vs 7 pin suzi guide</a> covers the signs a coil is done.</p>
<h2>Light-duty 7 pin flat and small round (cars, caravans, box trailers)</h2>
<p>These aren't truck plugs, but they get mixed up with the heavy duty one a lot. The 7 pin flat (AS 4177.5) and the 7 pin small and large round (AS 2513) all share this pin-out. Note the earth is on pin 3, not pin 1.</p>
<div class="tablewrap"><table><thead><tr><th>Pin</th><th>Circuit</th><th>Wire colour</th></tr></thead><tbody>
<tr><td><b>1</b></td><td>Left indicator</td><td>Yellow</td></tr>
<tr><td><b>2</b></td><td>Reversing lamps</td><td>Black</td></tr>
<tr><td><b>3</b></td><td>Earth (return)</td><td>White</td></tr>
<tr><td><b>4</b></td><td>Right indicator</td><td>Green</td></tr>
<tr><td><b>5</b></td><td>Electric brakes</td><td>Blue</td></tr>
<tr><td><b>6</b></td><td>Stop lamps</td><td>Red</td></tr>
<tr><td><b>7</b></td><td>Tail, clearance and marker lamps</td><td>Brown</td></tr>
</tbody></table></div>
<h2>Need a suzi or not sure which plug you've got?</h2>
<p>Email a photo of the plug face to <a href="mailto:${esc(C.email)}">${esc(C.email)}</a> or call <a href="tel:${PHONE}">${esc(C.phone)}</a> and we'll tell you which one it is.</p>
<p class="note">Sources: Narva trailer plug wiring guide (AS 4735, AS 4177.5, AS 2513 and ADR 38/04 EBS pin-outs); Wikipedia, ISO standards for trailer connectors (ISO 7638-1 pin assignment); Erich Jaeger, ISO 7638-1 and -2 scope. Always follow the wiring diagram for your own truck and trailer.</p>` },
  // ---- how-to service guides (9 Dec 2026). Specs that can't be checked against a Mercedes source are worded "about" / "check your manual". ----
  { path: "/guides/actros-mp4-oil-change/", short: "How to change the oil", updated: "2026-12-09",
    title: "How to Change the Oil on an Actros MP4 / MP5 (OM471 / OM473)",
    desc: "Step-by-step oil change for the Mercedes-Benz Actros MP4 / MP5 with the OM471 or OM473: how much oil, which oil spec (MB 228.51), the sump plug, the oil filter and the checks after.",
    blurb: "Step by step: how much oil, which spec, the sump plug, filter and checks.",
    parts: ["oil-filter", "oil-filter-slim", "oil-sump-plug", "service-kit", "pneumatic-oil-pump"],
    faq: [
      ["How much oil does an Actros MP4 take?", "Published fill figures are about 36 litres for the OM471 plus about 3 litres for the filter (about 39 litres in all), and about 39 litres for the OM473 plus about 3 litres for the filter (about 42 litres). The exact amount depends on the sump fitted to your truck, so put most of it in, run the engine, then top up to the level shown on the dash or dipstick."],
      ["What oil does the OM471 and OM473 take?", "Both engines take the same oil: a low-ash diesel engine oil approved to Mercedes-Benz sheet MB 228.51 (also printed as DTFR 15C110). 10W-40 is the common grade in Australia. Examples include Mobil Delvac XHP ESP 10W-40 and Shell Rimula R6 LM 10W-40. Check the approval on the drum and the viscosity in your owner's manual."],
      ["Can I use MB 228.61 or 228.71 oil in an MP4?", "Only if your engine's documentation allows it. MB 228.61 (DTFR 15C130) and MB 228.71 (DTFR 15C140) are low-viscosity fuel saver oils for engines built for them, and 228.71 is not backward compatible. MB 228.51 (DTFR 15C110) is the standard choice for the OM471 and OM473. Never use a high-ash oil such as MB 228.5 or 228.3, because it blocks the DPF."],
      ["Which oil filter does the OM471 take?", "A cartridge element that sits in a plastic housing on the engine. The common one is OE A 472 184 04 25 (MAHLE OX 832D, MANN HU 12 001 z). Some later engines use a slim-base element, A 473 180 05 09 (MAHLE OX 1389D). Match the number on your old element."],
      ["How tight should the Actros sump plug be?", "The OM471 / OM473 has a plastic sump with a plastic wing-head drain plug. Do it up by hand, plus about a quarter turn, with a new O-ring. Never use a rattle gun: over-tightening cracks the plug or the sump."],
      ["How often should I change the oil on an MP4?", "Typically around 80,000 km on highway work, and roughly 55,000 to 65,000 km on heavy or stop-start work, with MB 228.51 oil. The truck's maintenance system sets the exact point and shows it on the dash. See our MP4 service intervals guide for the full table."],
    ],
    body: () => { const kit = P("service-kit"), of = P("oil-filter"), plug = P("oil-sump-plug");
      return `<p>An oil change on an MP4 or MP5 Actros is a simple job, but it's a big one: around 40 litres of oil. This guide covers the OM471 (12.8 litre) and OM473 (15.6 litre) engines. Read it through before you start, and use your workshop manual for anything specific to your build.</p>
<p class="safety"><b>Safety first.</b> Park on level ground, chock the wheels and apply the park brake. If you tilt the cab, follow the cab tilt steps in your owner's manual and make sure it is fully over and locked before you put your hands near the engine. Hot oil burns, so let the engine cool for a while first, but drain it warm so it flows.</p>
<h2>What you need</h2>
<div class="tablewrap"><table><thead><tr><th>Item</th><th>Details</th></tr></thead><tbody>
<tr><td>Engine oil</td><td>About 39 litres (OM471) or 42 litres (OM473) including the filter. Low-ash diesel oil approved to <b>MB 228.51</b> (DTFR 15C110) or a newer MB approval. Check the viscosity in your owner's manual.</td></tr>
<tr><td>Oil filter</td><td>${link(of)}, OE ${mono([of.oem[0]])}. Newer engines may use the ${link(P("oil-filter-slim"))}. Match the number on your old element.</td></tr>
<tr><td>Sump plug O-ring or a new plug</td><td>${link(plug)}, OE ${mono([plug.oem[0]])}. Worth having a spare, because the plastic plug cracks easily.</td></tr>
<tr><td>Drain tray</td><td>One that holds at least 45 litres, or two smaller ones.</td></tr>
<tr><td>Tools</td><td>A socket or spanner to suit your oil filter cap, gloves, rags, a funnel, and a torque wrench for the filter cap.</td></tr>
</tbody></table></div>
<p>Doing a full service at the same time? The <a href="${partUrl(kit)}">service filter kit</a> has the oil, fuel, water separator, air and cabin filters in one box for ${money(kit.price)}.</p>
<h2>Step by step</h2>
<ol class="steps">
<li><b>Warm it up, then switch off.</b> A short run gets the oil warm and thin so it drains properly. Switch the engine off and take the key out.</li>
<li><b>Open the oil filter cap first.</b> The oil filter element sits in a plastic housing with a screw cap on the engine. Undo the cap a few turns and wait a minute so the oil in the housing drains down into the sump. That way you don't spill it when you lift the element out.</li>
<li><b>Drain the sump.</b> The drain plug is the black plastic wing-head plug in the bottom of the plastic sump. Put the tray under it, undo it by hand or with a gentle spanner, and let the oil drain completely. Keep your arm out of the way, it comes out fast.</li>
<li><b>Check the plug.</b> Look at the O-ring and the plug itself. If the O-ring is hard, flat or cut, or the plug is cracked or the wings are chewed, replace it. A weeping sump plug is one of the most common oil leaks on these engines.</li>
<li><b>Refit the sump plug.</b> Wipe the sump face clean and screw the plug in by hand, then about a quarter turn more. Don't use a rattle gun, and don't lean on it. Plastic plugs and sumps crack.</li>
<li><b>Change the filter element.</b> Lift the cap and old element out. Fit the new O-rings supplied with the filter to the cap (smear them with clean oil), clip the new element onto the cap, and screw it back in. Tighten it to the torque printed on the cap or in your workshop manual. Over-tightening cracks the plastic cap.</li>
<li><b>Fill with oil.</b> Put most of the oil in through the filler, then wait a few minutes for it to run down. Don't fill straight to the top figure: the amount varies with the sump fitted.</li>
<li><b>Run it and check for leaks.</b> Start the engine and let it idle for a minute or two until the oil pressure warning goes out. Look at the sump plug and the filter cap for drips.</li>
<li><b>Check the level and top up.</b> Switch off and let the oil settle with the truck on level ground, then check the level on the dash display or the dipstick and top up to the full mark. Don't overfill.</li>
<li><b>Reset the service display</b> as your owner's manual describes, or have your workshop do it, so the maintenance system knows the oil has been changed.</li>
</ol>
<h2>Which oil does the OM471 and OM473 need?</h2>
<p>Both engines take the same type of oil. They're Euro VI engines with a diesel particulate filter (DPF), so they need a <b>low-ash</b> diesel engine oil approved to <b>Mercedes-Benz sheet MB 228.51</b>. Daimler now prints the same approval as <b>DTFR 15C110</b>, so a drum may show either number.</p>
<div class="tablewrap"><table><thead><tr><th>Engine</th><th>Oil approval</th><th>Common grade in Australia</th></tr></thead><tbody>
<tr><td>OM471 (12.8 L)</td><td>MB 228.51 (DTFR 15C110), low ash</td><td>10W-40</td></tr>
<tr><td>OM473 (15.6 L)</td><td>MB 228.51 (DTFR 15C110), low ash</td><td>10W-40</td></tr>
</tbody></table></div>
<p>Oils sold in Australia that list this approval on their data sheets include:</p>
<ul>
<li><b>Mobil Delvac XHP ESP 10W-40</b> (DTFR 15C110)</li>
<li><b>Shell Rimula R6 LM 10W-40</b> (DTFR 15C110, previously MB 228.51)</li>
</ul>
<p>Other brands make 228.51 oils too, in 10W-40 and in 5W-30. Look for the MB 228.51 or DTFR 15C110 approval on the drum, not just "meets" or "suitable for". Check the viscosity for your truck in your owner's manual.</p>
<h2>Mercedes-Benz oil specs (MB sheets) explained</h2>
<p>Mercedes-Benz approves oils against numbered "sheets" (MB-Approval 228.xx). Daimler Truck has renamed them DTFR codes, and many drums now show both. Here's what each one means for an OM471 or OM473:</p>
<div class="tablewrap"><table><thead><tr><th>MB sheet</th><th>What it is</th><th>OM471 / OM473?</th></tr></thead><tbody>
<tr><td><b>MB 228.51</b><br><span class="mono">DTFR 15C110</span></td><td>Low-ash, long-drain oil for engines with a DPF. Allows extended oil change intervals. 10W-40, 10W-30 or 5W-30.</td><td><b>Yes. The standard choice.</b></td></tr>
<tr><td>MB 228.52<br><span class="mono">DTFR 15C120</span></td><td>Like 228.51 with a tighter calcium (ash) limit, made for certain Euro VI engines. 10W-40, 10W-30 or 5W-30.</td><td>Only if your manual lists it.</td></tr>
<tr><td>MB 228.61<br><span class="mono">DTFR 15C130</span></td><td>Low-ash, low-viscosity fuel saver oil. 5W-30.</td><td>Only if your engine's documentation allows it.</td></tr>
<tr><td>MB 228.71<br><span class="mono">DTFR 15C140</span></td><td>Low-ash, very low viscosity fuel saver oil (0W-20 type) for the latest OM471 engines. Not backward compatible.</td><td>Only for engines that specify it.</td></tr>
<tr><td>MB 228.31<br><span class="mono">DTFR 15C100</span></td><td>Low-ash oil, a lower grade than 228.51. 15W-40, 10W-40 or 10W-30.</td><td>Not recommended. Expect shorter oil change intervals.</td></tr>
<tr><td>MB 228.5 / 228.3<br><span class="mono">DTFR 15B120 / 15B110</span></td><td>Older high-ash oils for engines without a DPF.</td><td><b>No.</b> High ash blocks the DPF.</td></tr>
</tbody></table></div>
<p>The oil grade also feeds into the MP4's maintenance system, which works out when the next service is due. A 228.51 oil is what lets it run the longest intervals. If your workshop has set the system for a different oil, ask them to check it.</p>
<h2>How much oil?</h2>
<div class="tablewrap"><table><thead><tr><th>Engine</th><th>Sump (about)</th><th>Filter (about)</th><th>Total (about)</th></tr></thead><tbody>
<tr><td>OM471 (12.8 L)</td><td>36 litres</td><td>3 litres</td><td>39 litres</td></tr>
<tr><td>OM473 (15.6 L)</td><td>39 litres</td><td>3 litres</td><td>42 litres</td></tr>
</tbody></table></div>
<p>These are published approximate figures. The exact amount depends on the sump fitted, so always finish by checking the level, not by tipping in a set amount. Buying oil in a drum? Our ${link(P("pneumatic-oil-pump"))} pumps straight from a 205 litre drum with a metered gun.</p>
<h2>Getting rid of the old oil</h2>
<p>Most council tips and many service stations take used engine oil for free. <a href="https://recyclingnearyou.com.au/" rel="noopener">Recycling Near You</a> shows the nearest drop-off. Put the old filter in a bag and take it too.</p>
<p>Not sure which filter suits your engine? Email your VIN or a photo of the old filter to <a href="mailto:${esc(C.email)}">${esc(C.email)}</a> or call <a href="tel:${C.phone.replace(/\s/g, "")}">${esc(C.phone)}</a> and we'll check before you pay.</p>`; } },

  { path: "/guides/actros-mp4-air-filter-replacement/", short: "How to replace the air filter", updated: "2026-12-09",
    title: "How to Replace the Air Filter on an Actros MP4 / MP5",
    desc: "How to check and replace the engine air filter on a Mercedes-Benz Actros MP4 / MP5 (OM471 / OM473): when to change it, step by step, the part number (A 004 094 69 04, MAHLE LX 5437) and dusty-road tips.",
    blurb: "When it's due, how to swap it, and the right part number.",
    parts: ["air-filter", "service-kit", "cabin-filter"],
    faq: [
      ["What is the air filter part number for an Actros MP4?", `OE ${P("air-filter").oem.join(" or ")}. Aftermarket equivalents are ${P("air-filter").cross.join(", ")}. MAHLE also lists LX 5438 (A 004 094 97 04) for some trucks, so match the number on your old element.`],
      ["How often should the air filter be changed on an MP4?", "When the restriction indicator shows it's blocked, when the maintenance system asks for it, or at least once a year. On dusty or gravel roads check it every few days and expect to change it much more often."],
      ["Can I blow out the air filter and reuse it?", "It's not a good idea. Compressed air can split the paper and let dust straight into the engine, and a cleaned filter never flows like a new one. Replace it."],
      ["Do I need to reset anything after changing the air filter?", "Reset the restriction indicator if your truck has a mechanical one (press the button on top). If the warning is on the dash, it should clear once the new filter is in and the engine is running."],
    ],
    body: () => { const af = P("air-filter"), kit = P("service-kit");
      return `<p>The engine air filter on the MP4 and MP5 Actros is a large paper element, about 491 mm long, in a housing outside the engine bay. Changing it is a 15 minute job with basic tools. In dusty Australian conditions it's the filter that needs the most attention.</p>
<h2>When to change it</h2>
<ul>
<li>When the <b>restriction indicator</b> on the housing or intake shows red, or a filter warning comes up on the dash.</li>
<li>When the truck's <b>maintenance system</b> asks for it at a service.</li>
<li>At least <b>once a year</b>, and much more often on gravel or in dry country.</li>
<li>If the engine feels flat, smokes more than usual or fuel use goes up, check the filter first.</li>
</ul>
<h2>What you need</h2>
<ul>
<li>A new ${link(af)} (OE ${mono([af.oem[0]])}, same size as MAHLE LX 5437 and MANN C 50 004/1), ${money(af.price)}.</li>
<li>A clean damp rag, a torch, and whatever tool your housing lid needs (most are clips or wing nuts).</li>
</ul>
<h2>Step by step</h2>
<ol class="steps">
<li><b>Engine off, key out.</b> Never open the air filter housing with the engine running. It can pull dirt or a rag straight into the turbo.</li>
<li><b>Find the housing.</b> Follow the big intake pipe from the turbo back to the air filter housing. Your owner's manual shows where it is on your build.</li>
<li><b>Clean around the lid.</b> Brush or wipe off the dust around the lid before you open it, so it doesn't fall into the clean side.</li>
<li><b>Open the lid</b> by releasing the clips or nuts, and pull the old element straight out. Do it slowly to keep dust in the element.</li>
<li><b>Check the old element.</b> Look for dust on the clean (inside) side. Dust there means air has been getting past the seal, so check the housing, seal face and intake pipes for cracks or loose clamps.</li>
<li><b>Wipe out the housing</b> with a damp rag. Don't use compressed air inside it, and don't let anything fall into the outlet towards the turbo.</li>
<li><b>Match the number.</b> Compare the old element's number with the new one before you fit it.</li>
<li><b>Fit the new element.</b> Push it squarely home so the seal seats all the way round, then refit the lid and make sure every clip or nut is done up. A lid that isn't sealed lets dirty air in.</li>
<li><b>Reset the indicator.</b> If there's a mechanical restriction indicator, press its button to reset it. Start the engine and check the dash warning has cleared.</li>
</ol>
<h2>Don't clean and reuse it</h2>
<p>Blowing out a paper element with an air gun splits the paper and lets fine dust straight through to the turbo and engine. Dust is the quickest way to wear out an engine, and a new filter is ${money(af.price)}. Replace it rather than clean it.</p>
<h2>Tips for dusty roads</h2>
<ul>
<li>Check the restriction indicator every few days when you're on dirt.</li>
<li>Keep a spare element in the shed. Our air filter ships in its own box, so allow for postage time if you're remote.</li>
<li>If the filter keeps blocking fast, check the pre-cleaner or intake on the cab is clear and the intake hoses aren't split.</li>
</ul>
<p>Doing a full service? The <a href="${partUrl(kit)}">service filter kit</a> includes the air filter with the oil, fuel, water separator and cabin filters for ${money(kit.price)}. See also <a href="/guides/actros-mp4-oil-change/">how to change the oil</a>.</p>`; } },

  { path: "/guides/actros-mp4-fuel-filter-change/", short: "How to change the fuel filters", updated: "2026-12-09",
    title: "How to Change the Fuel Filter and Water Separator on an Actros MP4 / MP5",
    desc: "Step-by-step fuel filter and fuel pre-filter / water separator change for the Mercedes-Benz Actros MP4 / MP5 (OM471 / OM473), with part numbers, priming and how to drain water.",
    blurb: "Main fuel filter and water separator: swap, prime, and drain water.",
    parts: ["fuel-filter", "diesel-water-separator", "service-kit"],
    faq: [
      ["What fuel filters does an Actros MP4 have?", `Two at a service: the main fuel filter element (OE ${P("fuel-filter").oem[0]}, MAHLE KX 581KIT) and the spin-on fuel pre-filter / water separator (OE ${P("diesel-water-separator").oem[0]}, MAHLE KC 505D). Both suit the OM471 and OM473.`],
      ["How do I drain water from the MP4 water separator?", "With the engine off, put a container under the separator, open the drain screw or valve at the bottom of the bowl and let it run until clean diesel comes out, then close it. If the water warning keeps coming on, change the pre-filter and check your fuel supply."],
      ["Do I need to bleed the fuel system after changing the filters?", "Yes, prime it before you start. Fill the new pre-filter with clean diesel if it's a spin-on can, then use the hand primer on the filter module if your truck has one, or follow the priming steps in your workshop manual. Don't crank the starter for long periods to do it."],
    ],
    body: () => { const ff = P("fuel-filter"), ws = P("diesel-water-separator"), kit = P("service-kit");
      return `<p>The MP4 and MP5 Actros have two fuel filters that are changed at a service: the <b>fuel pre-filter / water separator</b>, a spin-on can that catches water and coarse dirt, and the <b>main fuel filter</b>, an element in a housing that protects the injection system. Dirty fuel is expensive on a common-rail engine, so don't stretch these.</p>
<p class="safety"><b>Safety first.</b> Engine off and cool. No smoking or naked flames. Diesel on hot exhaust parts can catch fire, so mop up every spill and keep rags away from the exhaust.</p>
<h2>Parts</h2>
<div class="tablewrap"><table><thead><tr><th>Filter</th><th>OE number</th><th>Cross-reference</th><th>Price</th></tr></thead><tbody>
<tr><td>${link(ws)}</td><td>${mono(ws.oem)}</td><td>${mono(ws.cross)}</td><td>${money(ws.price)}</td></tr>
<tr><td>${link(ff)}</td><td>${mono(ff.oem)}</td><td>${mono(ff.cross)}</td><td>${money(ff.price)}</td></tr>
</tbody></table></div>
<p>Some catalogues list A 471 090 08 55 for the main filter as well. Match the number on your old filter.</p>
<h2>Step by step</h2>
<ol class="steps">
<li><b>Engine off, key out,</b> and a tray under the filter module. Clean around both filters so no dirt falls in when they come off.</li>
<li><b>Drain the water separator.</b> Open the drain at the bottom of the separator and let the water and diesel run into the tray. Note how much water comes out: a lot means your fuel supply needs a look.</li>
<li><b>Remove the pre-filter can.</b> Unscrew the spin-on can (a filter wrench helps). Make sure the old O-ring came off with it and isn't stuck to the head.</li>
<li><b>Fit the new pre-filter.</b> Smear the new O-ring with clean diesel, fill the can with clean diesel if you can, and screw it on by hand until the seal touches, then tighten as the instructions on the can say. Hand tight is usually right for a spin-on can.</li>
<li><b>Open the main filter housing.</b> Undo the cap and lift the old element out. Wait for the housing to drain down first if it has a drain-back.</li>
<li><b>Fit the new main filter.</b> The kit comes with new O-rings and a small mesh pre-strainer. Fit the new O-rings (wet them with clean diesel), replace the strainer, fit the element and screw the cap back on. Tighten it to the torque on the cap or in your workshop manual.</li>
<li><b>Prime the system.</b> Use the hand primer pump on the filter module if your truck has one, pumping until it goes firm. Otherwise prime as your workshop manual describes.</li>
<li><b>Start and check.</b> It may take a few seconds to fire. Let it idle, check both filters for leaks, and check there are no fuel warnings on the dash.</li>
</ol>
<h2>Water in the fuel</h2>
<p>A water-in-fuel warning means the separator bowl is full. Drain it as in step 2. If it comes back quickly, change the pre-filter, and check where you're filling up and whether water is getting in through the fuel cap. A locking ${link(P("fuel-cap"))} keeps dirt and water out and stops fuel theft.</p>
<p>Doing a full service? The <a href="${partUrl(kit)}">service filter kit</a> includes both fuel filters plus the oil, air and cabin filters for ${money(kit.price)}.</p>`; } },

  { path: "/guides/actros-mp4-cabin-filter-replacement/", short: "How to replace the cabin filter", updated: "2026-12-09",
    title: "Actros MP4 / MP5 Cabin Filter: Where It Is, Part Number and How to Replace It",
    desc: "Where the cabin pollen filter is on a Mercedes-Benz Actros MP4 / MP5, the part number (A 960 830 02 18, MAHLE LA 1006), when to change it and how, step by step, plus the carbon filter option.",
    blurb: "Weak air con or a musty smell? Swap the cabin filter in minutes.",
    parts: ["cabin-filter", "service-kit"],
    faq: [
      ["What is the cabin filter part number for an Actros MP4?", `The pollen filter is OE ${P("cabin-filter").oem[0]} (MAHLE LA 1006). Some MP4 / MP5 cabs have a carbon filter instead, OE A 960 830 01 18 (MAHLE LAK 863). Match the number on your old filter.`],
      ["How often should the cabin filter be changed?", "At least once a year, or when the airflow from the vents drops, the windows fog up, or the cab smells musty. Change it more often on dusty roads."],
      ["Why is my Actros air con weak?", "A blocked cabin filter is the cheapest thing to check first. If a new filter doesn't fix it, the problem is more likely the gas charge, the blower or a blocked condenser, which is a job for an air con workshop."],
    ],
    body: () => { const cf = P("cabin-filter"), kit = P("service-kit");
      return `<p>The cabin filter cleans the air that comes into the cab through the heater and air conditioning. When it blocks up, airflow drops, the windscreen fogs, and the cab can smell musty. It's a cheap part and a quick job.</p>
<h2>When to change it</h2>
<ul>
<li>At least once a year, or at the service when the maintenance system asks.</li>
<li>When airflow from the vents drops on the fan's higher settings.</li>
<li>When the windows fog up more than they used to, or there's a musty smell.</li>
<li>More often on dusty roads or in harvest season.</li>
</ul>
<h2>What you need</h2>
<p>A new ${link(cf)} (OE ${mono([cf.oem[0]])}, MAHLE LA 1006), ${money(cf.price)}. Some cabs use the carbon version, A 960 830 01 18, so check your old filter's number first. A screwdriver or trim tool may be needed for the cover.</p>
<h2>Step by step</h2>
<ol class="steps">
<li><b>Turn the fan and air con off</b> and switch the ignition off.</li>
<li><b>Find the filter housing.</b> On the Actros the cabin air intake is at the front of the cab below the windscreen, usually reached by opening the front flap (the maintenance flap). Your owner's manual shows the exact spot for your cab.</li>
<li><b>Remove the cover</b> over the filter and slide the old filter out. Note which way the airflow arrow points.</li>
<li><b>Clean out the housing.</b> Remove leaves, bugs and dust from the housing and the intake, so they don't get sucked into the new filter or the blower.</li>
<li><b>Check the number,</b> then slide the new filter in with the airflow arrow pointing the same way as the old one.</li>
<li><b>Refit the cover,</b> close the flap, and run the fan on high to check the airflow.</li>
</ol>
<p>Doing a full service? The <a href="${partUrl(kit)}">service filter kit</a> includes the cabin filter with the oil, fuel, water separator and air filters for ${money(kit.price)}.</p>`; } },
];
GUIDES.push(...MORE_GUIDES);
// footer and home page show these first; every guide is on /guides/
const GUIDE_ORDER = ["actros-mp4-mp5-part-numbers", "find-actros-part-number", "actros-mp4-oil-change", "actros-mp4-air-filter-replacement", "actros-mp4-service-intervals", "om471-vs-om473-parts", "actros-mp4-vs-mp5-parts", "actros-mp4-losing-coolant", "actros-mp4-adblue-warning"];
GUIDES.sort((a, b) => { const i = s => { const n = GUIDE_ORDER.indexOf(s.path.split("/")[2]); return n < 0 ? 99 : n; }; return i(a) - i(b); });
// FAQs and linked parts for the original guides
const EXTRA = {
  "/guides/actros-mp4-mp5-part-numbers/": { parts: [], faq: [
    ["Where is the part number on a Mercedes-Benz part?", "Mercedes OE numbers start with an A, like A 472 184 04 25, and are printed or stamped on the part, on a sticker, or on its box."],
    ["Can I search with or without the spaces?", "Yes. Spaces and dashes don't matter, and you can leave off the leading A."]] },
  "/guides/find-actros-part-number/": { parts: [], faq: [
    ["Where is the VIN on an Actros MP4?", "The VIN (Mercedes calls it the FIN) is 17 characters and starts with W. It's on your registration papers and on the vehicle data plate in the door frame."],
    ["Can you find the right part from my rego?", "Usually, yes. Email your rego and state, or your VIN, to " + C.email + " with a photo of the old part and we'll reply with the right part number and a price."]] },
  "/guides/actros-mp4-service-intervals/": { parts: ["service-kit", "oil-filter", "fuel-filter", "air-filter", "cabin-filter", "adblue-filter", "air-dryer-cartridge"], faq: [
    ["How often does an Actros MP4 need a service?", "On Australian highway work an MP4 usually comes up for an oil and filter service at around 80,000 km. Heavy, hilly or stop-start work brings it down to roughly 55,000 to 65,000 km. Mercedes quotes up to 150,000 km as a best case in Europe. The truck's maintenance system works out the exact point from fuel burned, load and engine work, and shows it on the dash."],
    ["How often should the air filter be changed on an Actros?", "Mercedes quotes up to 300,000 km on long-distance work, but on dusty Australian roads change it when the restriction indicator says, which can be much sooner."],
    ["How often should the air dryer cartridge be changed?", "Once a year or every 100,000 km under normal conditions, and sooner if you're draining water or oil from the air tanks."],
    ["How often should the coolant be changed on an Actros MP4?", "Mercedes sheet 310.1 lists 3 years for MB 325.0 / 326.0 coolant and 5 years for MB 325.3 / 326.3 in commercial vehicles. Check which coolant is in your truck and don't mix types."],
    ["Which filters are changed at an MP4 service?", "A standard oil service uses five filters: engine oil, the main fuel filter, the fuel pre-filter / water separator, the engine air filter and the cabin filter. The AdBlue filter, power steering filter and air dryer cartridge are changed on their own schedules."]] },
  "/guides/om471-om473-filter-part-numbers/": { parts: ["oil-filter", "fuel-filter", "air-filter", "diesel-water-separator"], faq: [
    ["Are OM471 and OM473 filters the same?", "Per the MAHLE MP4 / MP5 catalogue, the oil, fuel, pre-filter and air filters are the same parts on the OM471 and the OM473. Match the number on your old filter to be sure."]] },
  "/guides/actros-mp4-filter-kit-part-numbers/": { parts: ["service-kit"], faq: [
    ["What's in an Actros MP4 service filter kit?", "Five filters: engine oil, the main fuel filter, the fuel pre-filter / water separator, the engine air filter and the cabin pollen filter."]] },
  "/guides/actros-mp4-brake-pad-part-numbers/": { parts: ["brake-pads-front", "brake-pads-rear", "brake-hose"], faq: [
    ["Are the front and rear brake pads the same on an Actros MP4?", "No. Front pads are OE A 006 420 14 20 (WVA 29246 / 29247, Knorr SM7 caliper) and rear pads are OE A 006 420 53 20 (WVA 29244 / 29245, Knorr SL7 caliper)."],
    ["What if my MP4 has Wabco calipers?", "Some MP4s run a Wabco MAXX22L caliper, which uses a different pad (WVA 29315). Match the WVA number stamped on the backing plate of your old pad."]] },
  "/guides/actros-mp4-engine-cooling-part-numbers/": { parts: ["viscous-fan-clutch", "expansion-tank", "starter-motor", "oil-separator"], faq: [] },
};
for (const g of GUIDES) Object.assign(g, { parts: [], faq: [], ...EXTRA[g.path], ...g });
for (const g of GUIDES) for (const id of g.parts) P(id);
const guidesFor = p => GUIDES.filter(g => g.parts.includes(p.id));
const GUIDES_CRUMB = ["Guides", "/guides/"];
const faqBlock = faq => faq.length ? `<section class="block"><h2 class="sec">Quick answers</h2>
<div class="faq">
${faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join("\n")}
</div></section>\n` : "";
const faqSchema = faq => ({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) });
// the service kit card (home page, and the top of every guide about its filters)
// guides that list the kit or one of its filters get the kit card after their first paragraph
const kitGuide = g => { const kit = byId("service-kit"); return !!kit && g.parts.some(id => id === kit.id || kit.bundle.includes(id)); };
function kitPromo(kicker) {
  const kit = byId("service-kit");
  if (!kit || !kit.available || kit.price == null) return "";
  const { items, save } = kitMath(kit);
  return `
  <a class="kitpromo" href="${partUrl(kit)}">${kit.thumb ? `<img src="${esc(kit.thumb)}" alt="${esc(kit.name)}" width="400" height="400" loading="lazy">` : ""}<span><small>${esc(kicker)}</small><b>${esc(kit.name)}</b>${kit.titleExtra ? `<em>${esc(kit.titleExtra)} filters for the OM471 and OM473.</em>` : ""}<span class="kp"><b class="price">${shortMoney(kit.price)}</b>${save > 0 ? `<i>Save ${money(save)} on buying all ${items.length} separately</i>` : ""}</span><u>See what's in the kit</u></span></a>
`;
}
function guidePage(g) {
  const parts = g.parts.map(byId), others = GUIDES.filter(x => x !== g).slice(0, 6);
  const body = `${crumbs([[HOME, "/"], GUIDES_CRUMB, [g.short, ""]])}
<article class="block article">
  <h1>${esc(g.title)}</h1>
${kitGuide(g) ? g.body().replace("</p>", () => "</p>" + kitPromo("Doing the service yourself?")) : g.body()}
${g.updated ? `<p class="note">Updated ${new Date(g.updated + "T00:00:00Z").toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })} by ${esc(SITE.name)}, Actros MP4 and MP5 parts specialists.</p>\n` : ""}</article>
${faqBlock(g.faq)}${parts.length ? `<section class="block"><h2 class="sec">Parts in this guide</h2><div class="grid">${parts.map(p => card(p)).join("")}</div></section>\n` : ""}<section class="block"><h2 class="sec">More Actros MP4 guides</h2><div class="guides">${others.map(guideCard).join("")}${guideCard({ path: "/guides/", short: "All guides", blurb: `All ${GUIDES.length} guides in one place.` })}</div></section>`;
  const article = { "@context": "https://schema.org", "@type": "Article", headline: g.title, description: g.desc, url: SITE.url + g.path, mainEntityOfPage: SITE.url + g.path, inLanguage: "en-AU",
    author: { "@id": ORG["@id"] }, publisher: { "@id": ORG["@id"] }, ...(g.updated ? { datePublished: g.updated, dateModified: g.updated } : {}),
    about: [{ "@type": "Thing", name: "Mercedes-Benz Actros MP4" }, { "@type": "Thing", name: "Mercedes-Benz Actros MP5" }],
    ...(parts.length ? { mentions: parts.map(p => ({ "@type": "Thing", name: p.name, url: SITE.url + partUrl(p) })) } : {}) };
  return layout({ title: `${g.title} | ${SITE.name}`, desc: g.desc, path: g.path, body, type: "article",
    jsonld: [{ ...ORG, "@context": "https://schema.org" }, article, crumbLd([[HOME, "/"], GUIDES_CRUMB, [g.short, g.path]]), ...(g.faq.length ? [faqSchema(g.faq)] : [])] });
}
const guideCard = g => `<a class="guide" href="${g.path}"><b>${esc(g.short)}</b><span>${esc(g.blurb)}</span></a>`;
// /guides/: every guide in one place
function guidesHub() {
  const desc = `Free guides for Mercedes-Benz Actros MP4 / MP5 owners and mechanics: part numbers, OM471 vs OM473, MP4 vs MP5, service filters, coolant loss, AdBlue warnings and more.`;
  const body = `${crumbs([[HOME, "/"], ["Guides", ""]])}
<article class="block article">
  <h1>Actros MP4 &amp; MP5 Guides</h1>
  <p>Plain-English guides for the MP4 and MP5 Mercedes-Benz Actros with the OM471 and OM473 engines. They cover part numbers, which parts fit which truck, and what to check when something goes wrong. Each one links to the parts it mentions.</p>
</article>
<section class="block"><div class="guides">${GUIDES.map(guideCard).join("")}</div></section>`;
  return layout({ title: `Actros MP4 & MP5 Guides: Part Numbers, Fitment and Fault Checks | ${SITE.name}`, desc, path: "/guides/", body,
    jsonld: [{ "@context": "https://schema.org", "@type": "CollectionPage", name: "Actros MP4 & MP5 Guides", url: SITE.url + "/guides/", description: desc, publisher: { "@id": ORG["@id"] },
      mainEntity: { "@type": "ItemList", itemListElement: GUIDES.map((g, i) => ({ "@type": "ListItem", position: i + 1, url: SITE.url + g.path, name: g.title })) } },
      crumbLd([[HOME, "/"], ["Guides", "/guides/"]])] });
}

// FAQPage schema from the home page's <details> FAQ, so the questions and answers are spelled out for Google
const strip = h => h.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const faqLd = html => ({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: [...(html.match(/<div class="faq">([\s\S]*?)<\/div>/)?.[1] || "").matchAll(/<summary>([\s\S]*?)<\/summary>\s*<p>([\s\S]*?)<\/p>/g)]
  .map(([, q, a]) => ({ "@type": "Question", name: strip(q), acceptedAnswer: { "@type": "Answer", text: strip(a) } })) });

// ---- home page: fill the marked regions of index.html so the page works without JavaScript ----
const ICONS = Function(readFileSync(join(ROOT, "app.js"), "utf8").match(/const ICONS=(\{[\s\S]*?\n\});/)[1].replace(/^/, "return "))();
function homePage() {
  let html = readFileSync(join(ROOT, "index.html"), "utf8");
  const fill = (name, content) => {
    const re = new RegExp(`<!--build:${name}-->[\\s\\S]*?<!--/build:${name}-->`);
    if (!re.test(html)) throw new Error(`index.html is missing <!--build:${name}--> markers`);
    html = html.replace(re, () => `<!--build:${name}-->${content}<!--/build:${name}-->`);
  };
  const cats = Object.keys(CATS).filter(c => products.some(p => p.cat === c));
  fill("head", `
<link rel="canonical" href="${SITE.url}/">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(SITE.name)}">
<meta property="og:locale" content="en_AU">
<meta property="og:title" content="Mercedes Actros MP4 &amp; MP5 Truck Parts Australia | ${esc(SITE.name)}">
<meta property="og:description" content="Parts for the MP4 and MP5 Mercedes-Benz Actros, listed by OE number and shipped Australia-wide.">
<meta property="og:url" content="${SITE.url}/">
<meta property="og:image" content="${SITE.url}${DEFAULT_IMG}">
<meta name="twitter:card" content="summary_large_image">
${ld({ "@context": "https://schema.org", "@graph": [ORG_FULL, { "@type": "WebSite", name: SITE.name, url: SITE.url + "/", publisher: { "@id": ORG["@id"] } }] })}${ld(faqLd(html))}`);
  fill("cats", cats.map(c => `<a class="cat" href="${catUrl(c)}">${ICONS[c] || ""}${esc(c)}<small>${products.filter(p => p.cat === c).length}</small></a>`).join(""));
  fill("grid", sortParts(products).map(card).join(""));
  // the service kit, up top: the one thing buyers add to the cart, otherwise far down the A-Z grid
  fill("kit", kitPromo("Service time?"));
  fill("ask", ASK);
  fill("guides", GUIDES.slice(0, 7).map(guideCard).join("") + guideCard({ path: "/guides/", short: "All guides", blurb: `All ${GUIDES.length} guides: fitment, part numbers and fault checks.` }));
  return versionAssets(html);
}

// ---- Delivery page: real Australia Post transit times from our dispatch postcode, satchel prices, what fits.
// Times were read from /api/delivery (Australia Post PAC "delivery_time", Parcel Post) on DELIVERY_CHECKED. Re-check now and then.
const DELIVERY_CHECKED = "2 January 2027";
const DELIVERY_TIMES = [
  ["Capital cities", [["Melbourne", "3000", [1, 2]], ["Sydney", "2000", [2, 3]], ["Canberra", "2600", [2, 3]], ["Adelaide", "5000", [2, 3]], ["Brisbane", "4000", [3, 4]], ["Hobart", "7000", [3, 4]], ["Perth", "6000", [4, 5]], ["Darwin", "0800", [6, 7]]]],
  ["Regional Victoria and New South Wales", [["Ballarat", "3350", [2, 3]], ["Bendigo", "3550", [2, 3]], ["Mildura", "3500", [2, 3]], ["Newcastle", "2300", [3, 5]], ["Wagga Wagga", "2650", [3, 5]], ["Bathurst", "2795", [3, 5]], ["Dubbo", "2830", [3, 5]]]],
  ["Regional Queensland", [["Toowoomba", "4350", [4, 5]], ["Rockhampton", "4700", [4, 5]], ["Emerald", "4720", [4, 5]], ["Townsville", "4810", [6, 8]], ["Cairns", "4870", [6, 8]]]],
  ["Regional SA, WA, NT and Tasmania", [["Mount Gambier", "5290", [4, 5]], ["Launceston", "7250", [3, 4]], ["Alice Springs", "0870", [5, 6]], ["Kalgoorlie", "6430", [6, 8]], ["Karratha", "6714", [8, 11]], ["Port Hedland", "6721", [8, 11]]]],
];
const daysText = ([a, b]) => a === b ? `${a} business day${a > 1 ? "s" : ""}` : `${a} to ${b} business days`;
function deliveryPage() {
  const sizes = Object.entries(SHIP.satchels);
  const inSize = k => products.filter(p => !p.bundle && !Array.isArray(p.pack)).filter(p => p.satchel === k || (Array.isArray(p.satchel) && p.satchel.length === 1 && p.satchel[0] === k)).slice(0, 4);
  const faq = [
    ["How long does delivery take to Perth?", `Usually ${daysText(DELIVERY_TIMES[0][1].find(r => r[0] === "Perth")[2])} by Australia Post Parcel Post after the day we post it, going by Australia Post's own estimate for 6000.`],
    ["How long does delivery take to Brisbane or regional Queensland?", `Brisbane is usually ${daysText([3, 4])}. Toowoomba, Rockhampton and Emerald are usually 4 to 5, and Townsville and Cairns 6 to 8 business days after we post it.`],
    ["When do you post orders?", "Orders paid before 12pm (Melbourne time) on a weekday usually ship the same day. Later orders, and weekend and public holiday orders, ship the next business day. You get the tracking number by email."],
    ["How much is postage on filters and small parts?", `A flat satchel price anywhere in Australia: ${sizes.map(([k, z]) => `${money(z.price)} ${k === "xl" ? "extra large" : k}`).join(", ")}. Several parts share a satchel where they fit.`],
    ["Do you deliver to rural and remote addresses?", "Yes. Everything goes with Australia Post, tracked, so anywhere Australia Post delivers. Remote areas take longer, so check your postcode on any part page for an estimated date before you order."],
  ];
  const body = `${crumbs([[HOME, "/"], ["Delivery times", ""]])}
<article class="block article">
  <h1>Delivery times and postage across Australia</h1>
  <p>We post every order from Melbourne with Australia Post, tracked. Most of our buyers run trucks in regional Australia, so here is how long a part usually takes to reach you, and what it costs to send. Orders paid before 12pm (Melbourne time) on a weekday usually ship the same day.</p>
  <h2>How long delivery takes</h2>
  <p>Australia Post's own Parcel Post estimate from our postcode, in business days after the day we post it. Checked ${esc(DELIVERY_CHECKED)}. It's an estimate, not a guarantee. On any part page you can type your postcode for an estimated arrival date.</p>
${DELIVERY_TIMES.map(([group, rows]) => `  <h3>${esc(group)}</h3>
  <div class="tablewrap"><table><thead><tr><th>To</th><th>Postcode</th><th>Usually arrives</th></tr></thead><tbody>
${rows.map(([town, pc, d]) => `  <tr><td>${esc(town)}</td><td>${pc}</td><td>${daysText(d)}</td></tr>`).join("\n")}
  </tbody></table></div>`).join("\n")}
  <h2>What postage costs</h2>
  <p>Filters and small parts go in Australia Post satchels at one price anywhere in Australia. Several parts share a satchel where they fit, and the cart works that out for you.</p>
  <div class="tablewrap"><table><thead><tr><th>Satchel</th><th>Price, anywhere in Australia</th><th>For example</th></tr></thead><tbody>
${sizes.map(([k, z]) => `  <tr><td>${k === "xl" ? "Extra large" : k[0].toUpperCase() + k.slice(1)}</td><td>${money(z.price)}</td><td>${inSize(k).map(p => `<a href="${partUrl(p)}">${esc(p.name)}</a>`).join(", ") || "&nbsp;"}</td></tr>`).join("\n")}
  </tbody></table></div>
  <p>Bigger parts (starter motors, fan clutches, clutch actuators, engine air filters and the <a href="${partUrl(byId("service-kit"))}">service filter kit</a>) are priced by Australia Post to your postcode: enter it in the cart to see the cost before you pay. Clutch kits are ${money(SHIP.rates.extraHeavy)} anywhere in Australia. Radiators, turbos and cylinder heads are freight quoted. Pickup in Victoria is free.</p>
  <p>Filters and other satchel parts can also go to New Zealand. Full details are in our <a href="/policies#shipping">shipping policy</a>.</p>
  <h2>Questions</h2>
<div class="faq">
${faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join("\n")}
</div>
  <p>Need a part quickly or not sure it fits? Call <a href="tel:${PHONE}">${esc(C.phone)}</a> or email <a href="mailto:${esc(C.email)}">${esc(C.email)}</a>.</p>
</article>`;
  return layout({ title: `Truck Parts Delivery Times Across Australia, Postage from Melbourne | ${SITE.name}`,
    desc: `How long Mercedes Actros MP4 / MP5 parts take to reach Perth, Brisbane, Sydney, regional Queensland, WA and the NT from Melbourne, with Australia Post satchel prices from ${money(Math.min(...sizes.map(([, z]) => z.price)))}.`,
    path: "/delivery/", body, jsonld: [crumbLd([[HOME, "/"], ["Delivery times", "/delivery/"]]), faqLd(body)] });
}

// ---- About page: plain facts about the shop, the page AI assistants and Google use to describe who we are ----
function aboutPage() {
  const truckParts = products.filter(truckPart), inStock = products.filter(p => p.available);
  const cats = Object.keys(CATS).filter(c => products.some(p => p.cat === c));
  const body = `${crumbs([[HOME, "/"], ["About us", ""]])}
<article class="block article">
  <h1>About ${esc(SITE.name)}</h1>
  <p>${esc(ABOUT_LINE)}</p>
  <h2>What we do</h2>
  <ul>
  <li><b>One truck, done properly.</b> We sell parts for the MP4 and MP5 Mercedes-Benz Actros only, with the OM471 (12.8 litre) and OM473 (15.6 litre) engines. That's ${truckParts.length} parts across ${cats.map(c => `<a href="${catUrl(c)}">${esc(c.toLowerCase())}</a>`).join(", ")}.</li>
  <li><b>Listed by part number.</b> Every part shows its Mercedes-Benz OE number, written the ways mechanics type it, plus MAHLE, MANN, Hengst, WVA, Nissens and other aftermarket equivalents. See <a href="/guides/actros-mp4-mp5-part-numbers/">every MP4 / MP5 part number</a> in one table.</li>
  <li><b>Fitment checked before you pay.</b> Email your VIN or rego and a photo of the old part to <a href="mailto:${esc(C.email)}">${esc(C.email)}</a> or call <a href="tel:${C.phone.replace(/\s/g, "")}">${esc(C.phone)}</a> and we'll confirm the right part.</li>
  <li><b>Simple postage.</b> Filters and small parts go in Australia Post satchels from ${money(Math.min(...Object.values(SHIP.satchels).map(z => z.price)))}, anywhere in Australia. Bigger parts are priced live to your postcode in the cart. Pickup in Victoria is free.</li>
  <li><b>Easy returns.</b> Unused parts can be returned within 30 days. See <a href="/policies#returns">returns</a>.</li>
  </ul>
  <h2>Popular parts</h2>
  <p>Service filters for the OM471 and OM473 (oil, fuel, water separator, air, cabin, AdBlue), the <a href="${partUrl(byId("service-kit"))}">5-filter service kit</a>, brake pads, the viscous fan clutch, starter motor, oil spinner, battery terminal sensor, mirror covers and trailer suzi coils. ${inStock.length} of our ${products.length} listings are in stock right now.</p>
  <h2>Contact</h2>
  <p>Call <a href="tel:${PHONE}">${esc(C.phone)}</a> or email <a href="mailto:${esc(C.email)}">${esc(C.email)}</a>.${C.hours ? ` ${esc(C.hours)} (Melbourne time).` : ""} We're an online shop based in ${esc(SITE.region)}.</p>
</article>`;
  return layout({ title: `About ${SITE.name}: Actros MP4 & MP5 Parts Specialists in Melbourne`, desc: ABOUT_LINE.slice(0, 157).replace(/[\s,(]+\S*$/, "") + "…", path: "/about/", body,
    jsonld: [{ "@context": "https://schema.org", "@graph": [ORG_FULL, { "@type": "AboutPage", "@id": SITE.url + "/about/#page", url: SITE.url + "/about/", name: `About ${SITE.name}`, about: { "@id": ORG["@id"] }, mainEntity: { "@id": ORG["@id"] } }] }, crumbLd([[HOME, "/"], ["About us", "/about/"]])] });
}

// ---- llms.txt / llms-full.txt: a plain-text summary of the shop for AI assistants (llmstxt.org format) ----
// llms.txt is the short map; llms-full.txt has every part with its numbers, fitment, price and stock.
const txtPart = p => `- [${p.name}](${SITE.url}${partUrl(p)}): ${fitsText(p)}.${p.oem.length ? ` OE ${p.oem.join(", ")}.` : ""}${p.cross.length ? ` Cross-ref ${p.cross.join(", ")}.` : ""} ${p.price != null ? money(p.price) + " AUD" : "Call for price"}, ${p.available ? "in stock" : "sold out (ask for lead time)"}.`;
const LLMS_HEAD = `# ${SITE.name}

> ${ABOUT_LINE}

Key facts:
- Website: ${SITE.url}/ (online shop, prices in AUD, Stripe checkout with card, Apple Pay, Google Pay and Afterpay)
- Specialty: parts for the Mercedes-Benz Actros MP4 and MP5 only (OM471 and OM473 engines)
- Location: ${SITE.region}. Ships Australia-wide by Australia Post; free pickup in Victoria
- Postage: Australia Post. Small parts in satchels from ${money(Math.min(...Object.values(SHIP.satchels).map(z => z.price)))}; bigger parts priced live to the postcode
- Fitment check: email a VIN or rego to ${C.email} (or call ${C.phone}) and the shop confirms the right part before payment
- Returns: unused parts within 30 days
- Contact: ${C.phone} (call), ${C.email}${C.hours ? `, ${C.hours}` : ""}
- Independent supplier, not affiliated with Mercedes-Benz or Daimler Truck; OE numbers are for reference
`;
function llmsTxt() {
  const cats = Object.keys(CATS).filter(c => products.some(p => p.cat === c));
  return `${LLMS_HEAD}
## Shop by category

${cats.map(c => `- [${CATS[c].title}](${SITE.url}${catUrl(c)}): ${CATS[c].intro}`).join("\n")}

## Guides

- [All Actros MP4 & MP5 guides](${SITE.url}/guides/): every guide in one place

${GUIDES.map(g => `- [${g.title}](${SITE.url}${g.path}): ${g.desc}`).join("\n")}

## About and policies

- [About ${SITE.name}](${SITE.url}/about/): who we are and how we check fitment
- [Delivery times across Australia](${SITE.url}/delivery/): Australia Post transit days from Melbourne to capitals and regional towns, satchel prices
- [Shipping, returns, privacy and terms](${SITE.url}/policies)

## Optional

- [Full part list with OE numbers, cross-references, prices and stock](${SITE.url}/llms-full.txt)
`;
}
function llmsFullTxt() {
  const cats = Object.keys(CATS).filter(c => products.some(p => p.cat === c));
  return `${LLMS_HEAD}
Every part ${SITE.name} lists, by category. Each line: part name and link, what it suits, Mercedes-Benz OE numbers, aftermarket cross-references, price in AUD, stock.

${cats.map(c => `## ${c}\n\n${sortParts(products.filter(p => p.cat === c)).map(txtPart).join("\n")}`).join("\n\n")}
`;
}

// ---- write or check ----
const out = new Map();
for (const p of products) out.set(join("parts", p.slug, "index.html"), partPage(p));
for (const cat of Object.keys(CATS)) if (products.some(p => p.cat === cat)) out.set(join(CATS[cat].path, "index.html"), catPage(cat));
for (const e of ENGINES) out.set(join(e.path.slice(1), "index.html"), enginePage(e));
out.set("404.html", notFound());
for (const g of GUIDES) out.set(join(g.path.slice(1), "index.html"), guidePage(g));
out.set(join("guides", "index.html"), guidesHub());
out.set("index.html", homePage());
out.set(join("about", "index.html"), aboutPage());
out.set(join("delivery", "index.html"), deliveryPage());
out.set("llms.txt", llmsTxt());
out.set("llms-full.txt", llmsFullTxt());
// hand-written pages: only their stylesheet/script links are updated
for (const f of ["policies.html", "success.html"]) out.set(f, versionAssets(readFileSync(join(ROOT, f), "utf8")));

// sitemap.xml: home, categories, parts, policies (no lastmod, so --check stays stable)
const urls = ["/", ...Object.keys(CATS).filter(cat => products.some(p => p.cat === cat)).map(catUrl), ...ENGINES.map(e => e.path), ...products.map(partUrl), "/guides/", ...GUIDES.map(g => g.path), "/about/", "/delivery/", "/policies"];
out.set("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(u => `  <url><loc>${SITE.url}${u}</loc></url>`).join("\n")}
</urlset>
`);

// feed.xml: Google Merchant Center product feed (free Shopping listings).
// Left out: parts with no price, no real photo, an illustration instead of a photo, or freight quoted separately.
const GCAT = { Workshop: "Hardware > Tools", Tools: "Hardware > Tools" };
const feedItems = products.filter(p => p.price != null && p.image && !p.illustration && !p.freightQuote);
const x = s => esc(s);
out.set("feed.xml", `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
<channel>
<title>${x(SITE.name)}</title>
<link>${SITE.url}/</link>
<description>Parts for the MP4 and MP5 Mercedes-Benz Actros</description>
${feedItems.map(p => `<item>
  <g:id>${x(p.id)}</g:id>
  <g:title>${x((p.name + (p.titleExtra ? " (" + p.titleExtra + ")" : "") + (truckPart(p) ? " for Mercedes-Benz Actros MP4 / MP5" + (p.fits.engines.length && !/OM47\d/.test(p.name) ? " " + p.fits.engines.join("/") : "") : "") + (p.oem[0] ? " – OE " + p.oem[0] : "")).slice(0, 150))}</g:title>
  <g:description>${x(p.desc + (p.bundle ? " In the box: " + kitContents(p) + "." + (kitMath(p).save > 0 ? ` Bought separately ${money(kitMath(p).separate)}, the kit saves ${money(kitMath(p).save)}.` : "") : "") + (p.oem.length ? " Replaces OE " + p.oem.join(", ") + "." : "") + (p.cross.length ? " Cross-reference: " + p.cross.join(", ") + "." : ""))}</g:description>
  <g:link>${SITE.url}${partUrl(p)}</g:link>
  <g:image_link>${x(abs(p.image))}</g:image_link>
  <g:availability>${p.available ? "in_stock" : "out_of_stock"}</g:availability>
  <g:price>${p.price.toFixed(2)} AUD</g:price>
  <g:brand>${x(p.brand)}</g:brand>
  <g:mpn>${x(p.mpn)}</g:mpn>
  <g:identifier_exists>${p.identifierExists === false ? "no" : "yes"}</g:identifier_exists>
  <g:condition>${x(p.condition || "new")}</g:condition>
  <g:google_product_category>${x(GCAT[p.cat] || "Vehicles & Parts > Vehicle Parts & Accessories > Motor Vehicle Parts")}</g:google_product_category>
  <g:product_type>${x((truckPart(p) ? "Actros MP4 MP5 > " : "") + p.cat)}</g:product_type>
${p.bundle ? "  <g:is_bundle>yes</g:is_bundle>\n" : ""}${Array.isArray(p.pack) ? "" : `  <g:shipping><g:country>AU</g:country><g:service>Standard</g:service><g:price>${shipRate(p).toFixed(2)} AUD</g:price></g:shipping>\n`}${Array.isArray(p.pack) ? `  <g:shipping_length>${p.pack[0]} cm</g:shipping_length><g:shipping_width>${p.pack[1]} cm</g:shipping_width><g:shipping_height>${p.pack[2]} cm</g:shipping_height><g:shipping_weight>${p.pack[3]} kg</g:shipping_weight>\n` : ""}
</item>`).join("\n")}
</channel>
</rss>
`);

// favicon set on every generated page (Google shows the 48px+ icon next to search results)
const FAVICONS = `<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" type="image/png" sizes="96x96" href="/favicon-96x96.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta name="theme-color" content="#0f2237">`;
for (const [rel, html] of out) if (rel.endsWith(".html") && !html.includes('rel="apple-touch-icon"'))
  out.set(rel, html.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n' + FAVICONS));

const check = process.argv.includes("--check");
const stale = [];
for (const [rel, html] of out) {
  const file = join(ROOT, rel);
  const now = existsSync(file) ? readFileSync(file, "utf8") : null;
  if (now === html) continue;
  if (check) { stale.push(rel); continue; }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
}
// Part pages for parts that were removed or renamed
const partsDir = join(ROOT, "parts");
if (existsSync(partsDir)) for (const slug of readdirSync(partsDir)) {
  if (!products.some(p => p.slug === slug)) { if (check) stale.push(`parts/${slug} (no longer in products.json)`); else rmSync(join(partsDir, slug), { recursive: true }); }
}
if (check) {
  if (stale.length) { console.error("Generated pages are out of date. Run `node build.mjs` and commit:\n  " + stale.join("\n  ")); process.exit(1); }
  console.log(`Generated pages up to date (${out.size} files).`);
} else console.log(`Wrote ${out.size} files: ${products.length} parts, ${out.size - products.length - GUIDES.length - ENGINES.length - 11} categories, ${ENGINES.length} engine pages, ${GUIDES.length} guides + guides hub, home, about, delivery, 404, policies, success, sitemap.xml, feed.xml, llms.txt, llms-full.txt (${feedItems.length} items).`);
