// What a quote is made of: the lines it opens with, its number, how long it is valid, and the words
// on its paper. Shared by the form, the printed sheet and the server. No page and no Node imports.
import { detailsOf, lineOfLead, GENERIC } from './lead-rules.js';
import { priceFor, etb, priceToCheck } from './catalogue-facts.js';
import { dayKey } from './format.js';
import { PAPER, vatRows, payable, howToAccept, NOT_AN_INVOICE, lineAmount } from './vat.js';

/** As many lines as a packing list can hold (lib/packaging-rules.js), so none is left out. */
export const MAX_QUOTE_LINES = 20;
export const CURRENCIES = ['USD', 'EUR', 'ETB']; // of a quote, and of the amount agreed on it

const words = (v) => (v === null || v === undefined ? '' : String(v).trim());
const amount = (n, most) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: most });
export const money = (currency, n) => `${words(currency)} ${amount(n, 2)}`.trim();
/** A price for one piece may have more decimals: ETB 12,345.67 per 1,000 is ETB 12.34567 each. */
export const unitMoney = (currency, n) => `${words(currency)} ${amount(n, 5)}`.trim();

/** A number of print colours in words: "Plain", "2 colours", "To discuss". */
export const coloursText = (c) => (c === 0 ? 'Plain' : Number.isInteger(c) ? `${c} colour${c === 1 ? '' : 's'}` : 'To discuss');
/** Bags are counted in bags, everything else in pieces. */
export const unitFor = ({ family, name } = {}) => (family === 'bags' || /\bbags?\b/i.test(name || '') ? 'bags' : 'pieces');

const measures = (s) => (s?.w && s?.h ? `${[s.w, s.d, s.h].filter(Boolean).join(' x ')} cm` : '');

/**
 * The lines a new quote opens with, from what the buyer sent: one per product of the packing list,
 * then the studio design when its product is not on that list, or else the product they named.
 * products: the packaging catalogue, for the prices and the measurements (an empty list leaves them
 * out). A product without a price in the catalogue has an empty price: none is ever made up.
 */
export function quoteLines(l, products = []) {
  const d = detailsOf(l), byId = (id) => products.find((p) => p.id === id);
  if (lineOfLead(l) !== 'pack') return [{ item: GENERIC.test(words(l.product)) ? '' : words(l.product), detail: '', qty: d.tons ?? '', unit: 'MT', price: '' }];
  const priced = (p, sizeId) => {
    // without a size, a price that depends on the size is not filled in
    const per1000 = p && (sizeId || !(p.sizes || []).some((s) => s.pricePer1000)) ? priceFor(p, sizeId) : null;
    // the day the team last confirmed the product's prices (WO-21), for "Check this price"
    return { price: piecePrice(per1000), per1000, confirmed: per1000 ? p.priceConfirmed || null : null };
  };
  const list = Array.isArray(l.bundle) ? l.bundle : [];
  const lines = list.map((b) => ({
    item: words(b.name), detail: [b.size, b.dims, Number.isInteger(b.colours) ? coloursText(b.colours).toLowerCase() : ''].map(words).filter(Boolean).join(', '),
    qty: b.qty ?? '', unit: unitFor(b), ...priced(byId(b.productId), b.sizeId),
  }));
  const design = l.design?.template && !list.some((b) => b.productId === l.design.template) ? l.design : null;
  if (design) {
    const p = byId(design.template), size = p?.sizes?.find((s) => s.id === design.size);
    const name = words(p?.name || design.templateName || (GENERIC.test(words(l.product)) ? '' : l.product));
    const label = words(size?.label) || words(design.size).replace(/^./, (c) => c.toUpperCase()).replace(/-/g, ' ');
    lines.push({ item: name, detail: [label, measures(size)].filter(Boolean).join(', '), qty: list.length ? '' : d.pieces ?? '', unit: unitFor({ family: p?.family, name }), ...priced(p, design.size) });
  }
  if (lines.length) return lines.slice(0, MAX_QUOTE_LINES);
  const name = GENERIC.test(words(l.product)) ? '' : words(l.product), p = name ? products.find((x) => words(x.name).toLowerCase() === name.toLowerCase()) : null;
  return [{ item: name, detail: '', qty: d.pieces ?? '', unit: name ? unitFor({ family: p?.family, name }) : 'pieces', ...priced(p, null) }];
}
/** The catalogue keeps a price per 1,000, a quote has one per piece: ETB 12,500 per 1,000 is 12.5 each. '' without a price. */
export const piecePrice = (per1000) => (per1000 ? Math.round(per1000 * 100) / 100000 : '');
// the 30-day rule lives beside the prices (lib/catalogue-facts.js), so the Prices screen says the same
export { PRICE_FRESH_DAYS, priceToCheck } from './catalogue-facts.js';
const longDay = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Addis_Ababa' });
/** What the form says beside a price that came from the catalogue, and "Check this price" when it is old or undated. */
export const catalogueNote = (per1000, confirmed = null, now = Date.now()) => {
  if (!per1000) return '';
  const said = `Catalogue: ${etb(per1000)} per 1,000`;
  if (!priceToCheck(confirmed, now)) return said;
  return `${said}. Check this price: ${Number.isFinite(Date.parse(confirmed || '')) ? `last confirmed ${longDay(confirmed)}` : 'the day it was last confirmed is not known'}.`;
};

/* ---------- numbers and versions ---------- */

const letters = (n) => (n > 26 ? letters(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + ((n - 1) % 26));
const place = (suffix) => [...suffix].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
/** The number of the next version: Q-20261220-QEH1, then Q-20261220-QEH1-B, then -C. quotes: the earlier ones, the latest last. */
export function nextNumber(quotes, first) {
  const numbers = (quotes || []).map((q) => words(q?.number)).filter(Boolean);
  if (!numbers.length) return first;
  const split = (n) => { const m = n.match(/^(.+)-([A-Z]{1,2})$/); return m ? [m[1], place(m[2])] : [n, 1]; };
  const [base] = split(numbers.at(-1)), same = numbers.map(split).filter(([b]) => b === base);
  // quotes from before versions had their own number can share one: they count as that many versions
  return `${base}-${letters(Math.max(same.length, ...same.map(([, n]) => n)) + 1)}`;
}

const content = (q) => JSON.stringify([q.currency, (q.items || []).map((it) => [words(it.item), words(it.detail), Number(it.qty), words(it.unit), Number(it.price)]), Number(q.extra) || 0, q.extra ? words(q.extraLabel) : '', q.validUntil || '',
  ['incoterm', 'port', 'payment', 'shipment', 'packing', 'leadTime'].map((k) => words(q.terms?.[k])), words(q.notes), words(q.toName), words(q.toCompany), words(q.vat?.kind), words(q.vat?.rate)]);
/** How staff can have sent a quote without this website. */
export const SENT_ANOTHER_WAY = { whatsapp: 'WhatsApp', telegram: 'Telegram', hand: 'By hand', mailbox: 'My own mailbox' };
/** Two quotes that say the same to the buyer: saving again without a change makes no new version. */
export const sameQuote = (a, b) => !!a && !!b && content(a) === content(b);

/* ---------- how long it is valid ---------- */

/** "Expires in 2 days", "Expires tomorrow", "Expires today", "Expired", or '' with more than a week to go or no date. */
/** "Renew for 7 days" (WO-11): the same quote, valid a week from today in Addis Ababa, to save as a new version. The choice about VAT stays; the server works it out with the rate of that day. */
export function renewedQuote(q, now = Date.now()) {
  const day = new Date(now + 3 * 3600000 + 7 * 86400000).toISOString().slice(0, 10);
  return { currency: q.currency, items: q.items, extra: q.extra || 0, extraLabel: q.extraLabel || '', validUntil: day, terms: q.terms || {}, notes: q.notes || '', toName: q.toName || '', toCompany: q.toCompany || '', vat: q.vat?.kind || '' };
}

export function expiryNote(validUntil, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil || '')) return '';
  const days = Math.round((Date.parse(validUntil) - Date.parse(dayKey(now))) / 86400000);
  if (Number.isNaN(days) || days > 7) return '';
  return days < 0 ? 'Expired' : days === 0 ? 'Expires today' : days === 1 ? 'Expires tomorrow' : `Expires in ${days} days`;
}
/** A date in words: "20 December 2026". A day without a time is that day everywhere. */
export function longDate(v) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(v || ''), t = v ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? '' : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: day ? 'UTC' : 'Africa/Addis_Ababa' });
}

/* ---------- the paper ---------- */

/** What stands under our name on the paper, from the public contact details and the branding: never a phone number. A quote keeps the address and the email of the day it was made (q.from). */
export const companyLines = (c, b) => ({
  email: (c?.emails || [])[0] || '', logo: b?.logo || '/logo.png',
  address: [c?.address?.line2, c?.address?.line1, c?.address?.poBox, [c?.address?.city, c?.address?.country].filter(Boolean).join(', ')].filter(Boolean),
});

/**
 * Everything on the paper of a quote, as words: what is empty is left out, so nothing on it can read
 * "null" or "undefined". company: { email, address: [lines], logo }, by: the email address under
 * "Prepared by" or ''. Company phone numbers are not part of it. A name the PDF cannot write may
 * stand on the quote in Latin letters (toName, toCompany).
 * A quote made since WO-30 (q.paper) also has the lines about VAT above its total, the tax number and
 * the bank details in force (own: { taxNumber, bank }, which the server gives only for the quote
 * itself), how to accept, and that it is not a tax invoice. An older one stays as it was.
 */
export function quoteSheet(l, q, company = {}, by = '', own = {}) {
  const pack = (q.line || lineOfLead(l)) === 'pack', t = q.terms || {}, since = q.paper >= PAPER;
  const { email, address } = q.from || company;
  const pairs = (rows) => rows.map(([k, v]) => [k, words(v)]).filter(([, v]) => v);
  return {
    business: pack ? 'Olira Packaging' : 'Olira Agro Industry',
    from: [...(address || []), email, since && own.taxNumber ? `Tax number ${own.taxNumber}` : ''].map(words).filter(Boolean),
    logo: words(company.logo),
    number: words(q.number),
    facts: pairs([['Number', q.number], ['Date', longDate(q.at || new Date().toISOString())]]),
    to: [q.toName || l.name, q.toCompany || l.company, l.email].map(words).filter(Boolean),
    rows: (q.items || []).map((it) => ({
      item: words(it.item), detail: words(it.detail), qty: `${Number(it.qty || 0).toLocaleString('en-US', { maximumFractionDigits: 4 })} ${words(it.unit)}`.trim(),
      price: unitMoney(q.currency, it.price), amount: money(q.currency, since ? lineAmount(it) : (it.qty || 0) * (it.price || 0)),
    })),
    extra: q.extra ? { label: words(q.extraLabel) || 'Other charges', amount: money(q.currency, q.extra) } : null,
    sums: since ? vatRows(q, (n) => money(q.currency, n)) : [],
    total: money(q.currency, payable(q)),
    terms: pairs([
      ['Incoterm', t.incoterm ? `${t.incoterm}${t.port && !/Djibouti|Addis/.test(t.incoterm) ? ` ${t.port}` : ''}` : ''],
      [pack ? 'Delivery to' : 'Destination', pack ? t.port : t.incoterm ? '' : t.port],
      ['Packing', t.packing], ['Shipment', t.shipment], ['Lead time', t.leadTime], ['Payment', t.payment], ['Valid until', longDate(q.validUntil)],
    ]),
    notes: words(q.notes),
    bank: since ? pairs(own.bank || []) : [],
    accept: since ? howToAccept(words(q.number)) : '',
    kind: since ? NOT_AN_INVOICE : '',
    foot: `Prepared by ${[words(q.by?.name) || 'Olira', words(by)].filter(Boolean).join(', ')}.`,
  };
}
