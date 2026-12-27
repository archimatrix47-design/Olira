// Reading enquiries: market, volume and port from what the buyer wrote, a
// transparent lead score, and pipeline timing. Everything here runs in the
// admin's browser on data the admin already has; nothing is sent anywhere.
import { countryName, int, hours } from './format.js';
import { massIn, numberIn, piecesIn, placeIn, whenIn, measuresIn, wantsSample } from './buyer-words.js';
export { wantsSample };

export const STAGES = [
  { id: 'new', label: 'New', open: true },
  { id: 'read', label: 'Accepted', open: true },
  { id: 'contacted', label: 'Contacted', open: true },
  { id: 'quoted', label: 'Quoted', open: true },
  { id: 'won', label: 'Won', open: false },
  { id: 'lost', label: 'Lost', open: false },
  { id: 'archived', label: 'Archived', open: false },
];
export const stageLabel = (id) => STAGES.find((s) => s.id === id)?.label || id;
export const lineOf = (product) => (/packag|bag/i.test(product || '') ? 'pack' : 'agri');
// the line stored with the enquiry wins; older enquiries are read from the product
export const lineOfLead = (i) => (i?.line === 'agri' || i?.line === 'pack' ? i.line : lineOf(i?.product));

/* ---------- how an enquiry reached us (WO-14): not every client comes through the website ---------- */

/** The ways staff can say a client reached us when they add the enquiry by hand. */
export const WAYS = { call: 'Phone call', whatsapp: 'WhatsApp', telegram: 'Telegram', visit: 'Visit to the office', fair: 'Trade fair', referral: 'Referral', mailbox: 'Email to our own mailbox', customer: 'Old customer', other: 'Other' };
/** Where an enquiry came from: 'website', one of the WAYS, or 'reorder' (a new order made from an old one). */
export const sourceOf = (i) => (Object.hasOwn(WAYS, String(i?.source)) || i?.source === 'reorder' ? i.source : 'website');
export const SOURCE_LABEL = { website: 'Website', ...WAYS, reorder: 'New order from an earlier one' };
/** Came through the website's forms: what visitor rates and "contacted within 24 hours" are about. */
export const fromWebsite = (i) => sourceOf(i) === 'website';
/** A total in its two parts: { all, website, other }, read as "28 enquiries: 17 website, 11 other". */
export function twoParts(list) { const website = (list || []).filter(fromWebsite).length; return { all: (list || []).length, website, other: (list || []).length - website }; }
export const twoPartsText = (p) => (p.other ? `${int(p.website)} website, ${int(p.other)} other` : 'All from the website');
/** From when enquiries that did not come through the website are in the figures: the first one staff added or made (ms), or null. */
export function othersSince(list) {
  const t = (list || []).filter((i) => !fromWebsite(i)).map((i) => Date.parse(i.addedAt || i.createdAt)).filter(Number.isFinite);
  return t.length ? Math.min(...t) : null;
}
/** The line that says so, on every screen with these figures. */
export const othersNote = (since) => (since === null
  ? 'All from the website so far. Clients who call, write, visit or order again count from the day the first one is added.'
  : `Clients who did not use the website (calls, WhatsApp, visits, new orders) count from ${new Date(since).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Addis_Ababa' })}.`);

/** What staff promised a client, the first "next step" of an enquiry added by hand ("nothing" is no next step). */
export const PROMISES = { price: 'Send a price', sample: 'Send a sample', call: 'Call back' };

/** The team's notice went out and the buyer's confirmation did not: the address is probably mistyped.
 *  When neither went out, the mail account is the fault, and that is said elsewhere. */
export const addressSeemsWrong = (i) => i?.confirmed === false && i.emailed !== false;

export const GENERIC = /^(Agricultural products|Packaging|Not specified|Other|Several products)?$/i; // what the form says when no product is named
/**
 * The products one enquiry asks for, each once: the one it names, every one in its packing list
 * and the one in its studio design. products: the catalogue ({ id, name }), so that a product
 * renamed since counts under its name today. The form's general word ("Packaging") counts only
 * when nothing more exact is named.
 */
export function productsAsked(i, products = []) {
  const names = new Set();
  const add = (id, name) => { const n = (id && products.find((p) => p?.id === id)?.name) || String(name || '').trim(); if (n) names.add(n); };
  for (const b of Array.isArray(i?.bundle) ? i.bundle : []) add(b?.productId, b?.name);
  if (i?.design) add(i.design.template, i.design.templateName);
  const own = String(i?.product || '').trim();
  if (!GENERIC.test(own) || !names.size) names.add(own || 'Not specified');
  return [...names];
}
/** How many enquiries ask for each product: { name: enquiries }. */
export function productDemand(list, products = []) {
  const out = new Map();
  for (const i of list || []) for (const n of productsAsked(i, products)) out.set(n, (out.get(n) || 0) + 1);
  return Object.fromEntries(out);
}
/**
 * What enquiries ask of each packaging product: the enquiries that name it in any way, the packing
 * lists holding it (two sizes in one list are one list), the units asked for and the studio designs.
 */
export function packDemand(list, products = []) {
  const demand = productDemand(list, products), by = new Map();
  for (const p of products) by.set(p.id, { enquiries: demand[p.name] || 0, lists: 0, units: 0, designs: 0 });
  for (const l of list || []) {
    const bundle = Array.isArray(l.bundle) ? l.bundle : [];
    for (const id of new Set(bundle.map((b) => b?.productId))) if (by.has(id)) by.get(id).lists++;
    for (const b of bundle) if (by.has(b?.productId)) by.get(b.productId).units += Number(b.qty) || 0;
    if (by.has(l.design?.template)) by.get(l.design.template).designs++;
  }
  return by;
}

// International dialling codes, longest prefix wins. Buyers type their own
// numbers, so this is a hint about the market, not a verified location.
const DIAL = {
  1: 'US', 7: 'RU', 20: 'EG', 27: 'ZA', 30: 'GR', 31: 'NL', 32: 'BE', 33: 'FR', 34: 'ES', 39: 'IT', 40: 'RO', 41: 'CH', 44: 'GB', 45: 'DK', 46: 'SE', 47: 'NO', 48: 'PL', 49: 'DE',
  52: 'MX', 55: 'BR', 60: 'MY', 61: 'AU', 62: 'ID', 63: 'PH', 64: 'NZ', 65: 'SG', 66: 'TH', 81: 'JP', 82: 'KR', 84: 'VN', 86: 'CN', 90: 'TR', 91: 'IN', 92: 'PK', 94: 'LK', 98: 'IR',
  211: 'SS', 212: 'MA', 213: 'DZ', 216: 'TN', 218: 'LY', 233: 'GH', 234: 'NG', 249: 'SD', 251: 'ET', 252: 'SO', 253: 'DJ', 254: 'KE', 255: 'TZ', 256: 'UG', 291: 'ER',
  351: 'PT', 353: 'IE', 358: 'FI', 380: 'UA', 852: 'HK', 880: 'BD', 886: 'TW',
  961: 'LB', 962: 'JO', 963: 'SY', 964: 'IQ', 965: 'KW', 966: 'SA', 967: 'YE', 968: 'OM', 970: 'PS', 971: 'AE', 972: 'IL', 973: 'BH', 974: 'QA',
};
const FREE_MAIL = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.uk', 'hotmail.com', 'outlook.com', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'gmx.de', 'mail.ru', 'yandex.ru', 'yandex.com', 'qq.com', '163.com', '126.com', 'sina.com', 'zoho.com', 'web.de', 'rediffmail.com']);
// country-code domains that are used generically and say nothing about a market
const GENERIC_CC = new Set(['co', 'io', 'me', 'tv', 'ai', 'app', 'cc', 'ws', 'fm', 'ly', 'to', 'gg']);

/**
 * The buyer's phone number as it is dialled. On a packaging enquiry the local way of writing an
 * Ethiopian mobile (09 or 07 and eight more digits) and a number starting with 251 are read as
 * +251; any other number stays as the buyer typed it, only "00" in front is written as "+".
 * { e164: '+2519...' or '', local: read from the local way, call: for a tel: link, whatsapp: the
 * digits for a wa.me link, or '' when they would open a wrong address }, or null without digits.
 */
export function phoneOf(i) {
  const typed = String(i?.phone || '').trim(), digits = typed.replace(/\D/g, '');
  if (!digits) return null;
  let full = /^\D*\+/.test(typed) && !digits.startsWith('0') ? digits : digits.startsWith('00') ? digits.slice(2) : '', local = false;
  if (!full && lineOfLead(i) === 'pack') {
    if (/^0[79]\d{8}$/.test(digits)) { full = `251${digits.slice(1)}`; local = true; } else if (/^251\d{9}$/.test(digits)) full = digits;
  }
  full = full.replace(/^2510(?=[79]\d{8}$)/, '251'); // "+251 (0)9...", written by many
  // WhatsApp needs the country code and no zero in front; a number without one opens another person's chat or none
  return { e164: full && `+${full}`, local, call: full ? `+${full}` : digits, whatsapp: full || (digits.startsWith('0') ? '' : digits) };
}
/** A phone number as one client's mark however it was typed ("0911 000 107" and "+251 911 000 107" are one), or '' for a short or made-up one such as 0900000000. */
export function phoneMark(phone) {
  const p = phoneOf({ phone, line: 'pack' }), digits = p ? p.e164.slice(1) || p.call.replace(/\D/g, '') : '';
  return digits.length >= 9 && !/(\d)\1{5}/.test(digits) ? digits : '';
}
/**
 * SX-6: a search that finds a client however their number was typed, by them or by us. Words are
 * found in any of the texts; a number ("+251 911 000 107", "0911 000 107", "911000107", or the
 * first digits of one) is compared with the phone numbers by their digits, the country code and the
 * 0 in front read the same way. finder(q)(texts, phones) is true when the client is the one asked for.
 */
export function finder(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return () => true;
  const digits = (s) => String(s || '').replace(/\D/g, '');
  const national = (s) => {
    let d = digits(s);
    const intl = /^\s*(\+|00)/.test(String(s || '')) || d.length === 12;
    if (d.startsWith('00')) d = d.slice(2);
    if (intl && d.startsWith('251')) d = d.slice(3);
    return d.replace(/^0+/, '');
  };
  const qd = digits(q), qn = national(q);
  // typed with its country code ("+251 91"): the number begins so; otherwise any part of it
  const fromStart = /^\s*(\+|00)/.test(q);
  const number = qd.length >= 4 && qn.length >= (fromStart ? 2 : 3) && /^[\d\s+().\-/]+$/.test(q);
  return (texts = [], phones = []) =>
    [...texts, ...phones].some((v) => String(v || '').toLowerCase().includes(q))
    || (number && phones.some((v) => digits(v).includes(qd) || (fromStart ? national(v).startsWith(qn) : national(v).includes(qn))));
}
/** "+251 900 000 000": a number read from the local way, spaced for reading. */
export const spacedPhone = (e164) => String(e164).replace(/^(\+251)(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3 $4');

export function marketOf(i) {
  const phone = phoneOf(i), d = phone?.e164.slice(1);
  if (d) for (const len of [3, 2, 1]) { const cc = DIAL[d.slice(0, len)]; if (cc) return { cc, name: countryName(cc), from: phone.local ? 'phone number' : 'phone code' }; }
  const domain = String(i.email || '').split('@')[1]?.toLowerCase() || '';
  const tld = domain.split('.').pop();
  if (tld && tld.length === 2 && !GENERIC_CC.has(tld)) {
    const cc = tld === 'uk' ? 'GB' : tld.toUpperCase();
    return { cc, name: countryName(cc), from: 'email domain' };
  }
  return null;
}

const mt = (n) => `${Number(n).toLocaleString('en-US', { maximumFractionDigits: 3 })} MT`;

export function detailsOf(i) {
  const msg = String(i.message || ''), pack = lineOfLead(i) === 'pack';
  // the agriculture form's own fields first; older enquiries wrote them into the message
  const port = String(i.port || '').trim() || (msg.match(/Destination port:\s*(.+)/i) || [])[1]?.trim() || null;
  // the quantity staff typed (an enquiry added by hand, or corrected) wins over what the message says
  const typed = String(i.quantity || '').trim() || (msg.match(/Quantity:\s*(.+)/i) || [])[1]?.trim() || null;
  // tons: the amount in metric tons, pieces: the number of pieces, each null when the words give none
  const mass = pack ? null : massIn(typed) || massIn(msg), count = pack ? piecesIn(typed) || piecesIn(msg) : null;
  const tons = Number(i.volumeMt) > 0 && !i.quantity ? Number(i.volumeMt) : mass?.mt ?? null;
  const pieces = pack ? count?.n ?? (/^[\d.,\s]+$/.test(typed || '') ? numberIn(typed.replace(/\s+/g, '')) : null) : null;
  let volume = Number(i.volumeMt) > 0 && !i.quantity ? mt(i.volumeMt) : typed || (pack ? count?.text : mass?.text) || null;
  if (!volume) { const m = msg.match(pack ? TONS_OF_PAPER : CONTAINERS); if (m) volume = `${m[1]} ${m[2].toUpperCase() === 'MT' ? 'MT' : m[2].toLowerCase()}`; }
  const incoterm = String(i.incoterm || '').trim() || null, window = String(i.window || '').trim() || null;
  const domain = String(i.email || '').split('@')[1]?.toLowerCase() || '';
  return { port, volume, tons, pieces, incoterm, window, place: port || placeIn(msg) || null, when: window || whenIn(msg) || null, sample: i.sample === true || wantsSample(msg), domain, freeMail: FREE_MAIL.has(domain), market: marketOf(i) };
}
// amounts that cannot be compared with a minimum: a container of sesame is not a container of coffee
const CONTAINERS = /(\d[\d,.]{0,14})\s{0,4}(containers?|fcl\b|bags?\b|pcs\b|pieces\b)/i, TONS_OF_PAPER = /(\d[\d,.]{0,14})\s{0,4}(metric\s{0,4}tons?|mt\b|tonnes?|tons?\b)/i;

/**
 * The least that can be ordered of what this enquiry names, in metric tons or pieces, from the
 * teams' own catalogues, or null when they do not say. Without a named export product it is the
 * smallest minimum of all of them. The server sends it with each enquiry (lib/workspace.js).
 */
export function minimumOf(i, { agri = [], pack = [] } = {}) {
  const name = String(i?.product || '').trim().toLowerCase(), named = (list) => list.find((p) => String(p?.name || '').trim().toLowerCase() === name);
  if (lineOfLead(i) === 'pack') {
    const p = pack.find((x) => x?.id && x.id === i?.design?.template) || named(pack);
    if (!p) return null;
    const sizes = Array.isArray(p.sizes) ? p.sizes : [], size = sizes.find((s) => s.id === i?.design?.size);
    const each = size ? [size.minOrder || p.minOrder] : sizes.length ? sizes.map((s) => s.minOrder || p.minOrder) : [p.minOrder];
    return each.every((n) => n > 0) ? Math.min(...each) : null;
  }
  const own = named(agri), least = (own ? [own] : GENERIC.test(name) ? agri : []).map((p) => massIn(p?.moq)?.mt).filter((n) => n > 0);
  return least.length ? Math.min(...least) : null;
}
/** The buyer asks for less than the minimum. A packing list was held to it when it was sent. */
export function underMinimum(i, d = detailsOf(i)) {
  if (!(i?.minimum > 0) || i.bundle?.length) return false;
  const asked = lineOfLead(i) === 'pack' ? d.pieces : d.tons;
  return asked !== null && asked < i.minimum;
}
/** What staff should see before they read on. */
export const flagChips = (i, d = detailsOf(i)) => [underMinimum(i, d) && 'Under minimum', d.sample && 'Wants a sample'].filter(Boolean);

/** The buyer's terms as short chips: volume, Incoterm and port, shipment window. */
export function termChips(i) {
  const d = detailsOf(i);
  return [d.volume, d.incoterm && d.incoterm !== 'Other' ? `${d.incoterm}${d.port && !/Djibouti/i.test(d.incoterm) ? ` ${d.port}` : ''}` : d.port, d.window].filter(Boolean);
}

const STRONG = 70, FAIR = 40;
/**
 * Lead score out of 100 with the reason for every point, so it can be trusted or ignored. Each
 * line has its own: a cafe ordering boxes is not judged by an importer's measures. The weights are
 * a judgement (work order WO-7), to be compared with won and lost deals once there are enough.
 */
export function scoreOf(i) {
  const d = detailsOf(i), company = String(i.company || '').trim(), under = underMinimum(i, d);
  const generic = GENERIC.test(i.product || '');
  const companyCheck = (pts) => [pts, !!company, company ? 'Company named' : 'No company name', 'company name'];
  const minimum = lineOfLead(i) === 'pack' ? int(i.minimum) : mt(i.minimum);
  // [points, passed, label shown on the lead, name used when it is missing]
  const checks = lineOfLead(i) === 'pack' ? packChecks() : [
    [25, !!d.volume && !under, under ? `Volume under the minimum (${d.volume}, minimum ${minimum})` : d.volume ? `Volume given (${d.volume})` : 'No volume given', 'volume'],
    [15, !!(d.port || d.market), d.port ? `Destination given (${d.port})` : d.market ? `Market from ${d.market.from} (${d.market.name})` : 'No destination or market', 'destination or market'],
    [15, !!d.domain && !d.freeMail, d.domain ? (d.freeMail ? 'Personal email address' : 'Business email domain') : 'No email domain', 'business email'],
    [10, !!d.when, d.when ? `Shipment window given (${d.when})` : 'No shipment window', 'shipment window'],
    [10, !!phoneOf(i)?.e164, i.phone ? (phoneOf(i)?.e164 ? 'Phone with country code' : 'Phone without country code') : 'No phone', 'phone with country code'],
    companyCheck(10),
    [10, !generic, generic ? 'No specific product' : 'Specific product', 'specific product'],
    [5, !!d.incoterm, d.incoterm ? `Incoterm given (${d.incoterm})` : 'No Incoterm', 'Incoterm'],
  ];
  let score = checks.reduce((n, [pts, ok]) => n + (ok ? pts : 0), 0);
  const rows = checks.map(([pts, ok, label, gap]) => ({ pts, ok, label, gap }));
  // too small an order is never more than fair, however well it is written
  if (under && score >= STRONG) { rows.push({ pts: STRONG - 1 - score, ok: true, label: 'Under the minimum, so never more than fair' }); score = STRONG - 1; }
  return { score, band: score >= STRONG ? 'strong' : score >= FAIR ? 'fair' : 'thin', checks: rows, details: d };

  function packChecks() {
    const list = Array.isArray(i.bundle) ? i.bundle : [], sum = list.reduce((n, b) => n + (Number(b?.qty) || 0), 0);
    const named = list.length || i.design?.template || !generic, sized = list.some((b) => b?.size || b?.dims) || !!i.design || measuresIn(i.message);
    const art = !!i.design || (Array.isArray(i.files) ? i.files : []).some((f) => f?.source === 'client');
    const phone = phoneOf(i), reached = !!phone && (!!phone.e164 || /^0[1-9]\d{8}$/.test(phone.call)); // a local landline can be called, too
    const quantity = sum ? int(sum) : d.volume;
    return [
      [20, !!named, named ? (list.length > 1 ? `${list.length} products named` : 'Specific product') : 'No specific product', 'specific product'],
      [25, !!quantity && !under, under ? `Quantity under the minimum (${quantity}, minimum ${minimum})` : quantity ? `Quantity given (${quantity})` : 'No quantity given', 'quantity'],
      [15, sized, sized ? 'Size or design given' : 'No size or design', 'size or design'],
      [15, reached, reached ? 'Phone that can be called' : phone ? 'Phone number not clear' : 'No phone', 'phone number'],
      [10, art, art ? 'Logo, artwork or design sent' : 'No logo or artwork yet', 'logo or artwork'],
      [10, !!(d.place || d.when), d.place || d.when ? `Delivery given (${[d.place, d.when].filter(Boolean).join(', ')})` : 'No delivery place or date', 'delivery place or date'],
      companyCheck(5),
    ];
  }
}
export const BAND_LABEL = { strong: 'Strong lead', fair: 'Fair lead', thin: 'Thin lead' };
/** The score as staff read it, with its key: "Score 90", the reasons, and what the bands mean. */
export const scoreLabel = (sc) => `Score ${sc.score}`;
export const pointsOf = (c) => (!c.ok ? '0' : c.pts < 0 ? `−${-c.pts}` : `+${c.pts}`);
export const scoreReasons = (sc) => sc.checks.map((c) => `${pointsOf(c)} ${c.label}`);
export const BAND_KEY = 'Out of 100: strong from 70, fair from 40, thin below 40.';

/**
 * The enquiry a wide screen opens first instead of an empty pane: the oldest of
 * those in view still waiting to be accepted (or handed out), or null.
 */
export function oldestWaiting(list, waiting) {
  let best = null;
  for (const l of list) if (waiting(l) && (!best || Date.parse(l.createdAt) < Date.parse(best.createdAt))) best = l;
  return best?.id ?? null;
}

/* ---------- the figures' definitions: one place, used by every screen and Ask the data ---------- */
const DAY = 86400000;
const HOUR = 3600000;
const timesOf = (list, keep) => (Array.isArray(list) ? list : []).filter((x) => x && keep(x)).map((x) => Date.parse(x.at)).filter(Number.isFinite);
const earliest = (times) => (times.length ? Math.min(...times) : null);

/** What tells a buyer something. Accepting, handing over, archiving and saving a quote do not: the buyer hears nothing.
 *  'first' is the conversation an enquiry added by hand started with (WO-14). A call nobody answered is not one (SX-7). */
export const CONTACT_TYPES = new Set(['reply', 'call', 'whatsapp', 'email', 'meeting', 'quote-sent', 'first']);
// Enquiries from before the workspace (September 2026) have no timeline to log a call in, and their
// stage moves carry no name. There, moving the enquiry to Contacted was how a contact was written down.
const writtenAsStage = (x) => x.status === 'contacted' && !x.by;
const contactTimes = (i, from = -Infinity) => [...timesOf(i?.activity, (a) => CONTACT_TYPES.has(a.type)), ...timesOf(i?.history, writtenAsStage)].filter((t) => t >= from);

/** When the buyer was first contacted (ms): the first logged reply, call, WhatsApp, email or meeting, or null. */
export const firstContactAt = (i) => earliest(contactTimes(i));
/** Nobody holds it any more (released, moved, handed back, WO-13): back to New while nobody has spoken to the buyer, else it keeps its stage. */
export const stageWhenLetGo = (i) => (i?.status === 'read' && firstContactAt(i) === null ? 'new' : i?.status);
/** Hours from arrival to that first contact, or null while nobody has contacted the buyer. */
export function contactHours(i) {
  const at = firstContactAt(i);
  return at === null ? null : Math.max(0, (at - Date.parse(i.createdAt)) / HOUR);
}

/** When someone first took the enquiry (ms): accepted, handed out, or moved on by hand; never by closing it. */
const IN_HAND = ['read', 'contacted', 'quoted'];
export const takenAt = (i) => earliest([
  ...timesOf(i?.activity, (a) => a.type === 'accepted' || a.type === 'assigned'),
  ...timesOf(i?.history, (x) => IN_HAND.includes(x.status)),
  ...timesOf([i?.assignee], () => true),
]);
/** Hours from arrival to accepted, or null while nobody has taken it. */
export function takenHours(i) {
  const at = takenAt(i);
  return at === null ? null : Math.max(0, (at - Date.parse(i.createdAt)) / HOUR);
}

/** When this person got the enquiry they hold (ms); an older record without the moment counts from its arrival. */
export function gotAt(i, id) {
  const held = i?.assignee?.id === id ? Date.parse(i.assignee.at) : NaN;
  return Number.isFinite(held) ? held : timesOf(i?.activity, (a) => a.type === 'accepted' && a.by?.id === id).at(-1) ?? Date.parse(i?.createdAt);
}
/** Hours from that moment to the next contact, or null. Their own contact just before counts as at once: logging a call is one way of taking an enquiry. */
export function contactHoursFrom(i, id) {
  const got = gotAt(i, id);
  if (timesOf(i?.activity, (a) => CONTACT_TYPES.has(a.type) && a.by?.id === id).some((t) => t <= got)) return 0;
  const at = earliest(contactTimes(i, got));
  return at === null ? null : (at - got) / HOUR;
}

/**
 * Buyers contacted within 24 hours, over every enquiry at least 24 hours old, so one that nobody
 * answered lowers the share. { inTime, of, share (0 to 1, or null), notYet, takenMedian (hours) }.
 * Website enquiries only: a client who called or came in was spoken to at once, and counting them
 * would make the team look faster than it is (WO-14).
 */
export function contactFigure(all, now = Date.now(), { since = (i) => Date.parse(i.createdAt), after = contactHours } = {}) {
  const list = all.filter(fromWebsite), due = list.filter((i) => now - since(i) >= DAY);
  const inTime = due.filter((i) => { const h = after(i); return h !== null && h < 24; }).length;
  return { inTime, of: due.length, share: due.length ? inTime / due.length : null, notYet: due.filter((i) => after(i) === null).length, takenMedian: median(list.map(takenHours)) };
}
/** The same for one person: the enquiries they hold, counted from when they got each one. */
export const personFigure = (list, id, now = Date.now()) => contactFigure(list.filter((i) => i.assignee?.id === id), now, { since: (i) => gotAt(i, id), after: (i) => contactHoursFrom(i, id) });
/** The words under the figure: "55 of 239. 138 not contacted yet. Taken after 1 min (median)." */
export const contactNote = (f) => [
  f.of ? `${int(f.inTime)} of ${int(f.of)}.` : 'No enquiry here is a day old yet.',
  f.notYet ? `${int(f.notYet)} not contacted yet.` : '',
  f.takenMedian === null ? '' : `Taken after ${hours(f.takenMedian)} (median).`].filter(Boolean).join(' ');

/** How long buyers waited for their first contact, as rows; the last two are the ones still waiting. Website enquiries only, as above. */
export function contactSpeed(list, now = Date.now()) {
  const waits = list.filter(fromWebsite).map((i) => [contactHours(i), now - Date.parse(i.createdAt)]);
  return [
    ...RESPONSE_BUCKETS.map((b) => ({ label: b.label, value: waits.filter(([h]) => h !== null && b.test(h)).length })),
    { label: 'Not contacted yet', value: waits.filter(([h, age]) => h === null && age >= DAY).length },
    { label: 'Under a day old, not contacted yet', value: waits.filter(([h, age]) => h === null && age < DAY).length },
  ];
}

/** When an enquiry was won or lost (ms): the last time it entered the stage it is in, else its arrival. */
export const closedAt = (i) => stageSince(i);
/** The enquiries won (or lost) in a period: by the day they were closed, whenever they arrived. */
export function closedIn(list, status, days, offset = 0, now = Date.now()) {
  const end = now - offset * DAY, start = end - days * DAY;
  return list.filter((i) => { const t = i.status === status ? closedAt(i) : NaN; return t > start && t <= end; });
}

/* ---------- how an enquiry ended (lib/outcome-rules.js checks what staff say) ---------- */

export const LOST_REASONS = { price: 'Price', minimum: 'Minimum order too high', time: 'Delivery time', quality: 'Quality or documents', other: 'Chose another supplier', buyer: 'No answer from the buyer', us: 'No answer from us', unreal: 'Not a real request' };
export const NO_REASON = 'No reason recorded'; // closed before the website asked
/** What staff said when they closed it, or null: closed before the website asked, or opened again since. */
export const outcomeOf = (i) => (i?.outcome && i.outcome.status === i.status ? i.outcome : null);
/** What an enquiry is worth: { currency, total }. The agreed amount of a win, null when staff said they do not know it yet; else its newest quote. */
export const worthOf = (i) => { const o = outcomeOf(i); return o?.status === 'won' ? o.amount : latestQuote(i); };
/** The next order this buyer is likely to place: { weeks, on (a day), copied: the timeline's line when it was copied as a new enquiry, or null }, or null. */
export function reorderOf(i) {
  const r = outcomeOf(i)?.reorder;
  return r ? { ...r, copied: (Array.isArray(i.activity) ? i.activity : []).find((a) => a?.type === 'copied' && a.on === r.on) || null } : null;
}
/** How many of these wins have no value: they are named, never counted as 0. */
export const withoutValue = (list) => list.filter((i) => i.status === 'won' && !(Number(worthOf(i)?.total) > 0)).length;
export const noValueNote = (n) => (n ? `${int(n)} won without a value` : '');

/** Why these were lost: [{ reason, label, count }], the most frequent first, "No reason recorded" last. */
export function whyLost(list) {
  const n = {};
  for (const i of list) if (i.status === 'lost') { const r = outcomeOf(i)?.reason; const k = Object.hasOwn(LOST_REASONS, r || '') ? r : ''; n[k] = (n[k] || 0) + 1; }
  return Object.entries(n).map(([reason, count]) => ({ reason, label: LOST_REASONS[reason] || NO_REASON, count })).sort((a, b) => !a.reason - !b.reason || b.count - a.count);
}
/** The same for each product that was asked for: [{ product, lost, why }], the most lost first. */
export function whyLostByProduct(list) {
  const by = new Map();
  for (const i of list) if (i.status === 'lost') for (const p of productsAsked(i)) by.set(p, [...(by.get(p) || []), i]);
  return [...by].map(([product, l]) => ({ product, lost: l.length, why: whyLost(l) })).sort((a, b) => b.lost - a.lost || a.product.localeCompare(b.product));
}
/** Lost or put away since a moment (ms) although nobody ever contacted the buyer. A buyer who bought was answered, whatever was logged. */
export const closedUnanswered = (list, since, now = Date.now()) => list.filter((i) => ['lost', 'archived'].includes(i.status) && contactHours(i) === null && closedAt(i) >= since && closedAt(i) <= now);

/* A quote is saved first and sent after that. Only a quote that reached the buyer counts as sent:
   the mail server took the email with it, or staff said that they sent it another way. */
const versionsOf = (i) => (Array.isArray(i?.quotes) && i.quotes.length ? i.quotes : i?.quote ? [i.quote] : []);
const logged = (i, keep) => (Array.isArray(i?.activity) ? i.activity : []).filter((a) => a && keep(a) && Number.isFinite(Date.parse(a.at)));
/**
 * When this quote of an enquiry went to the buyer: { at (ms), by, how }, or null while it is only
 * saved. The quote says so itself (sent). One from before the website knew the difference has no
 * "sent" at all: it counts as sent with the first email to the buyer logged after it.
 */
export function sentOf(i, q) {
  if (q && 'sent' in q) { const at = Date.parse(q.sent?.at); return Number.isFinite(at) ? { at, by: q.sent.by || null, how: q.sent.how || 'email' } : null; }
  // a reply written since then says itself which quote was in it (quote: its number, or null)
  const from = Date.parse(q?.at), mail = logged(i, (a) => ((a.type === 'reply' && !('quote' in a)) || a.type === 'email') && Date.parse(a.at) >= from).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0];
  return mail ? { at: Date.parse(mail.at), by: mail.by || null, how: mail.type === 'reply' ? 'email' : 'mailbox' } : null;
}
/** An enquiry's first quote that was sent: { at (ms), by, how }, or null. Later versions are corrections of it, not more quotes. */
export function firstSent(i) {
  // quotes from before versions were kept are on the timeline only; a newer line there says "saved" and nothing more
  const all = [...versionsOf(i), ...logged(i, (a) => a.type === 'quote' && !a.saved)];
  return all.map((q) => sentOf(i, q)).filter(Boolean).sort((a, b) => a.at - b.at)[0] || null;
}
/** The newest version of the quote that the buyer has, or null. */
export const sentQuote = (i) => versionsOf(i).filter((q) => sentOf(i, q)).at(-1) || null;
/** The newest version of the quote, sent or not, or null. */
export const latestQuote = (i) => i?.quote || versionsOf(i).at(-1) || null;
/** The quote of this enquiry that is saved and was not sent, or null. */
export const unsentQuote = (i) => { const q = latestQuote(i); return q && !sentOf(i, q) ? q : null; };
/** Open enquiries whose quote is saved and was not sent: what is left to send or to settle. */
export const unsentOf = (list) => list.filter((i) => STAGES.some((s) => s.open && s.id === i.status) && unsentQuote(i));

/** The enquiries quoted in a period: each once, on the day its first quote was sent, whatever the number of versions. */
export function quotedIn(list, days, offset = 0, now = Date.now()) {
  const end = now - offset * DAY, start = end - days * DAY;
  return list.filter((i) => { const q = firstSent(i); return q !== null && q.at > start && q.at <= end; });
}
/** Totals of these enquiries by currency: { USD: 92500, ETB: 120000 }. quoteOf: what an enquiry counts with, its worth or sentQuote. */
export function valueByCurrency(list, quoteOf = worthOf) {
  const sums = {};
  for (const i of list) {
    const q = quoteOf(i);
    if (!(Number(q?.total) > 0)) continue;
    const c = /^[A-Z]{3}$/.test(q.currency || '') ? q.currency : 'unknown';
    sums[c] = (sums[c] || 0) + Number(q.total);
  }
  return sums;
}
export const ageHours = (i) => (Date.now() - Date.parse(i.createdAt)) / 3600000;

/** When an enquiry entered the stage it is in now: its last move there, else its arrival. */
/** Of these enquiries, the ones that moved into their stage in the last `within` ms, the newest
 *  move first, at most `max` (the pipeline shows them after a column's most urgent cards). */
export function recentMoves(list, now = Date.now(), { within = 86400000, max = 5 } = {}) {
  return list.map((l) => [l, stageSince(l)]).filter(([, at]) => now - at < within)
    .sort((a, b) => b[1] - a[1]).slice(0, max).map(([l]) => l);
}

export function stageSince(i) {
  const hist = Array.isArray(i?.history) ? i.history : [];
  for (let k = hist.length - 1; k >= 0; k--) {
    const at = Date.parse(hist[k]?.at);
    if (hist[k]?.status === i.status && Number.isFinite(at)) return at;
  }
  return Date.parse(i?.createdAt);
}

/** Open enquiries in each open stage: how many, and the typical and longest days they have spent in it. */
export function stageWaits(list, now = Date.now()) {
  return STAGES.filter((s) => s.open).map((s) => {
    const days = list.filter((i) => i.status === s.id).map((i) => (now - stageSince(i)) / 86400000).filter(Number.isFinite);
    return { id: s.id, label: s.label, count: days.length, medianDays: days.length ? median(days) : null, oldestDays: days.length ? Math.max(...days) : null };
  });
}

/** The same with a row for each line in every stage: an export deal takes months, an order of bags days. */
export function stageWaitsByLine(list, now = Date.now()) {
  const [agri, pack] = ['agri', 'pack'].map((line) => stageWaits(list.filter((i) => lineOfLead(i) === line), now).map((r) => ({ ...r, line })));
  return agri.flatMap((r, k) => [r, pack[k]]);
}

/** Age bands for open enquiries, oldest first (days since they arrived). */
export const AGE_BANDS = [
  { label: 'Over 4 weeks', from: 28 },
  { label: '1 to 4 weeks', from: 7 },
  { label: '1 to 7 days', from: 1 },
  { label: 'Under a day', from: 0 },
];
/** How many open enquiries fall in each age band, oldest first. */
export function ageBands(list, now = Date.now()) {
  const open = new Set(STAGES.filter((s) => s.open).map((s) => s.id));
  const counts = AGE_BANDS.map((b) => ({ ...b, count: 0 }));
  for (const i of list) {
    if (!open.has(i.status)) continue;
    const d = (now - Date.parse(i.createdAt)) / 86400000;
    if (!Number.isFinite(d)) continue;
    counts.find((b) => d >= b.from).count++;
  }
  return counts;
}

export const RESPONSE_BUCKETS = [
  { label: 'Under 1 hour', test: (h) => h < 1 },
  { label: '1 to 4 hours', test: (h) => h >= 1 && h < 4 },
  { label: '4 to 24 hours', test: (h) => h >= 4 && h < 24 },
  { label: '1 to 3 days', test: (h) => h >= 24 && h < 72 },
  { label: 'Over 3 days', test: (h) => h >= 72 },
];

export const median = (arr) => {
  const v = arr.filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

/** The enquiries that arrived in the `days` ending `offset` days before `now`. */
export function inPeriod(list, days, offset = 0, now = Date.now()) {
  const end = now - offset * 86400000, start = end - days * 86400000;
  return list.filter((i) => { const t = Date.parse(i.createdAt); return t > start && t <= end; });
}
