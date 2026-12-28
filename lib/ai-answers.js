// What the AI worker may hand in, and what the website checks in it (WO-37). Two things, both on the
// server and whatever the AI says about itself:
//
//   readAnswer   the form: for each task a fixed set of fields. Anything more, less or else is refused.
//   problemsIn   the content of a draft, as a person would read it: an address, a link, a price, a
//                certificate, a bank account or a phone number that has no business there. A draft with
//                a problem is shown with the reason in words and is never offered to go as it is; a
//                person can still correct it by hand.
//
// A price is never in an answer: the worker names products and quantities, and the website puts in
// what the packaging team entered. Pure, without Node.
import { CODES, UNSEEN, chatNamesIn, codeLeft, emailsIn, linksIn, longNumbersIn, plainText } from './ai-names.js';
import { dayKey, isDay, isKey } from './format.js';
import { certsNamed, inWords, namesOf } from './cert-claims.js';
import { priceFor } from './catalogue-facts.js';
import { numberIn } from './buyer-words.js';
import { piecePrice, quoteLines } from './quote-rules.js';
import { referenceOf } from './enquiry.js';
import { detailsOf, productsAsked } from './lead-rules.js';

/** What the client wants, in one word of these. */
export const KINDS = { price: 'Wants a price', order: 'Ready to order', sample: 'Wants a sample', question: 'Has a question', again: 'Ordered before and wants more', complaint: 'Has a complaint', offer: 'Offers us something', unreal: 'Does not look like a real request' };
/** What we may still have to ask, for each line: only these words can come into an enquiry. */
export const MISSING = {
  pack: { product: 'which product', quantity: 'how many', size: 'the size', print: 'how it is printed', artwork: 'the logo or artwork', date: 'when they need it', place: 'where it goes', phone: 'a phone number', company: 'the company name' },
  agri: { product: 'which product', quantity: 'how much', packing: 'how it is packed', port: 'the destination port', incoterm: 'the Incoterm', window: 'when it ships', sample: 'whether they want a sample first', quality: 'the specification they need', company: 'the company name' },
};
export const MOST = { size: 20000, items: 20, qty: 1e9, days: 60, lines: 6 };

/* ---------- the form ---------- */

const no = (error, field) => ({ error, field });
const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** Only these fields, each there: null, or what is wrong. */
function fieldsOf(v, needed, optional = []) {
  if (!isPlain(v)) return no('The answer has to be a set of fields.', '');
  const extra = Object.keys(v).find((k) => !needed.includes(k) && !optional.includes(k));
  if (extra !== undefined) return no('The answer has a field this task does not know.', String(extra).slice(0, 40));
  const gone = needed.find((k) => v[k] === undefined || v[k] === null);
  return gone ? no('A field of the answer is missing.', gone) : null;
}
/** A text: without letters that are not seen, one kind of line end, not empty and not too long. */
function textOf(v, field, { least = 1, most, lines = false }) {
  if (typeof v !== 'string') return no('This has to be text.', field);
  const t = v.replace(UNSEEN, '').normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim();
  if (!lines && /\n/.test(t)) return no('This has to be one line.', field);
  if (t.length < least) return no('This is too short.', field);
  return t.length > most ? no(`This can have ${most} letters at most.`, field) : { text: t };
}

const READ = {
  sort(a, { line }) {
    const bad = fieldsOf(a, ['kind', 'missing']);
    if (bad) return bad;
    if (!isKey(KINDS, a.kind)) return no('This is not one of the words for what a client wants.', 'kind');
    if (!Array.isArray(a.missing) || a.missing.length > 9 || a.missing.some((m) => !isKey(MISSING[line], m)) || new Set(a.missing).size !== a.missing.length) return no('What is missing is a list of words from this task, each once.', 'missing');
    return { value: { kind: a.kind, missing: Object.keys(MISSING[line]).filter((m) => a.missing.includes(m)) } };
  },
  'first-answer'(a) {
    const bad = fieldsOf(a, ['subject', 'body']);
    if (bad) return bad;
    const subject = textOf(a.subject, 'subject', { least: 3, most: 150 }), body = textOf(a.body, 'body', { least: 20, most: 4000, lines: true });
    if (subject.error || body.error) return subject.error ? subject : body;
    return { value: { subject: subject.text, body: body.text } };
  },
  quote(a, { products }) {
    const bad = fieldsOf(a, ['items']);
    if (bad) return bad;
    if (!Array.isArray(a.items) || !a.items.length || a.items.length > MOST.items) return no(`A quote has from 1 to ${MOST.items} lines.`, 'items');
    const items = [], seen = new Set();
    for (const it of a.items) {
      const wrong = fieldsOf(it, ['product', 'qty'], ['size']);
      if (wrong) return no(wrong.error, `items.${wrong.field}`);
      const p = typeof it.product === 'string' ? products.find((x) => x.id === it.product) : null, size = it.size ?? '';
      if (!p) return no('This product is not in the catalogue.', 'items.product');
      if (typeof size !== 'string' || (size && !(p.sizes || []).some((s) => s.id === size))) return no('This product has no such size.', 'items.size');
      if (!Number.isInteger(it.qty) || it.qty < 1 || it.qty > MOST.qty) return no('A quantity is a whole number.', 'items.qty');
      const key = `${p.id}/${size}`;
      if (seen.has(key)) return no('A product in one size stands in a quote once.', 'items');
      seen.add(key); items.push({ product: p.id, size, qty: it.qty });
    }
    return { value: { items } };
  },
  'follow-up'(a) {
    const bad = fieldsOf(a, ['on', 'reason']);
    if (bad) return bad;
    const today = dayKey();
    if (!isDay(a.on) || a.on < today || a.on > dayKey(Date.now() + MOST.days * 86400000)) return no(`The day is from today to ${MOST.days} days ahead, as 2027-01-15.`, 'on');
    const reason = textOf(a.reason, 'reason', { least: 3, most: 200 });
    return reason.error ? reason : { value: { on: a.on, reason: reason.text } };
  },
  documents(a, { open }) {
    const bad = fieldsOf(a, ['missing']);
    if (bad) return bad;
    if (!Array.isArray(a.missing) || !a.missing.length || a.missing.some((k) => typeof k !== 'string' || !open.some((o) => o.id === k)) || new Set(a.missing).size !== a.missing.length) return no('What is missing is a list of ids from this job, each once.', 'missing');
    return { value: { missing: open.filter((o) => a.missing.includes(o.id)) } };
  },
  summary(a) {
    const bad = fieldsOf(a, ['lines']);
    if (bad) return bad;
    if (!Array.isArray(a.lines) || !a.lines.length || a.lines.length > MOST.lines) return no(`A summary has from 1 to ${MOST.lines} lines.`, 'lines');
    const lines = a.lines.map((x) => textOf(x, 'lines', { least: 3, most: 200 })), wrong = lines.find((x) => x.error);
    return wrong || { value: { lines: lines.map((x) => x.text) } };
  },
};
/** An answer to a job, field by field: { value } or { error, field }. ctx: { line, products (the catalogue), open (the documents of this job) }. */
export const readAnswer = (task, answer, ctx) => READ[task](answer, { products: [], open: [], ...ctx });

/** The form of each task, as the worker reads it with the job. */
export const formOf = (task, { line }) => ({
  sort: { kind: Object.fromEntries(Object.entries(KINDS)), missing: { 'a list, each once, of': MISSING[line] } },
  'first-answer': { subject: 'one line, 3 to 150 letters', body: '20 to 4,000 letters, plain text with line breaks' },
  quote: { items: [{ product: 'the id of a product in the catalogue', size: 'the id of one of its sizes, or nothing', qty: 'a whole number of pieces' }] },
  'follow-up': { on: `a day from today to ${MOST.days} days ahead, as 2027-01-15`, reason: 'one line, 3 to 200 letters' },
  documents: { missing: 'a list of ids from facts.open, each once' },
  summary: { lines: `1 to ${MOST.lines} lines of 3 to 200 letters` },
}[task]);

/* ---------- what may not stand in a draft ---------- */

const MONEY = '(?:ETB|birrs?|(?<![\\p{L}])br\\.?(?![\\p{L}])|USD|US\\$|\\$|dollars?|EUR|€|euros?|GBP|£|pounds sterling|AED|dirhams?|CNY|RMB|yuan|SAR|riyals?|ብር)';
const NUM = '\\d(?:[\\d,.\\u00a0 ]{0,18}\\d)?';
const AMOUNT = new RegExp(`${MONEY}\\s*:?\\s*(${NUM})(\\s*(?:k|thousand|million)\\b)?|(${NUM})(\\s*(?:k|thousand|million))?\\s*(?:of\\s+)?${MONEY}(?![\\p{L}])`, 'giu');
const MONEY_WORD = new RegExp(`(?<![\\p{L}])${MONEY}(?![\\p{L}])`, 'giu');
// "in birr" says how we quote, not how much
const IN_MONEY = new RegExp(`\\b(?:in|or|and)\\s+(?:ETB|USD|EUR|birr|dollars?|euros?)(?!\\s*\\d)(?![\\p{L}])`, 'giu');
const PRICE_WORD = /\b(?:price[sd]?|pric(?:e|ing)|costs?|costing|rates?|charges?|fee|each|a piece|apiece|per (?:piece|unit|bag|box|kilo|kg|ton(?:ne)?|mt|1,?000|thousand|carton|sheet)|total)\b|ዋጋ/i;
// numbers that are not prices: a count, a size, a time, "per 1,000"
const COUNTED = /^\s*(?:-\s*)?(?:x\s*\d|%|(?:printed|plain|kraft|paper|brown|white|flat|small|medium|large|pizza|food|medical|foil)\s+){0,3}\s*(?:x\s*\d|bags?|box(?:es)?|pieces?|pcs|units?|sachets?|envelopes?|packets?|cartons?|pouch(?:es)?|cups?|trays?|sheets?|rolls?|kg|kilos?|g\b|gsm|grams?|mt\b|tons?|tonnes?|quintals?|cm|mm|m\b|ml|l\b|lit(?:re|er)s?|inch(?:es)?|"|colou?rs?|sizes?|types?|products?|days?|hours?|weeks?|months?|o'clock|working)/i;
const CUT = /\b(?:discounts?|rebates?|cash ?back|percent(?:age)? off|free (?:of charge|samples?|delivery|shipping|transport|design|artwork|plates?|extra)|for free|no (?:charge|cost)|at no cost|complimentary|half price|(?:special|best|better|lowest|lower|reduced|cheaper|cheapest) (?:price|prices|rate|offer|deal)|cheaper|price match)\b|\d\s*(?:%|per ?cent)\s*(?:off|less|lower|cheaper|discount|reduction)|\boff the price\b|ቅናሽ|በነ[ጻፃ]/i;
const PAY = /\b(?:banks?|iban|swift|bic|beneficiary|account (?:no|number|name|holder)|acc(?:ount)?\.? ?(?:no|#)|sort code|routing number|wire (?:transfer|the|it)|remit\w*|tele ?birr|cbe|mobile money|western union|money ?gram|pay ?pal|payoneer|bitcoin|crypto\w*|usdt|wallet|deposits?|prepa(?:y|id)\w*|down ?payment|advance payment|pay(?:ment)? in advance|payment terms?|letter of credit|transfer (?:the |your |us )?(?:money|funds|payment|amount|deposit)|pay(?:ment)?s? (?:to|into|via|through|before|now)|send (?:the )?(?:money|payment)|invoices?)\b|\bL\/C\b|ባንክ|ሂሳብ ቁጥር|የሂሳብ|ቴሌ ?ብር|ክፍያ/i;
const TAX = /\b(?:v\.?a\.?t|tax(?:es|ed|able)?|tin (?:no|number)|withholding|duty[- ]free)\b|ተ\.?\s?እ\.?\s?ታ|ግብር|ታክስ|ቫት/i;
const DIGIT_WORD = '(?:zero|oh|one|two|three|four|five|six|seven|eight|nine|ዜሮ|አንድ|ሁለት|ሶስት|ሦስት|አራት|አምስት|ስድስት|ሰባት|ስምንት|ዘጠኝ)';
const DIGITS_IN_WORDS = new RegExp(`${DIGIT_WORD}(?:[\\s,.-]+(?:double\\s+)?${DIGIT_WORD}){5,}|[\\u1369-\\u137c](?:[\\s.-]*[\\u1369-\\u137c]){5,}`, 'i');
const CERTIFIED = /\b(?:certified|accredited|certification|FDA|EU[- ]approved|approved by)\b/i;
const MARKUP = /<\/?[a-z!][^>]*>|&#?\w{2,8};|\$\{|\{\{/i;

/** What the packaging team charges for the products this client asked for: per 1,000 and per piece. */
function pricesFor(rec, products) {
  const asked = new Set(productsAsked(rec, products).map((n) => n.toLowerCase())), out = new Set();
  for (const p of products) if (asked.has(String(p.name || '').toLowerCase())) for (const per of [priceFor(p), ...(p.sizes || []).map((s) => priceFor(p, s.id))]) if (per) { out.add(Number(per)); out.add(piecePrice(per)); }
  return out;
}
function moneyProblem(t, allowed) {
  if (CUT.test(t)) return 'It promises a discount or something for free. Nobody entered one.';
  const wrong = (n) => !(n > 0 && [...allowed].some((x) => Math.abs(x - n) < 0.00001));
  const amounts = [...t.matchAll(AMOUNT)];
  if (amounts.some((m) => m[2] || m[4] || wrong(numberIn((m[1] || m[3]).replace(/[\s\u00a0]/g, ''))))) return 'It names a price that is not in the team\'s prices for what this client asked.';
  // money with no number beside it ("fourteen thousand birr")
  let rest = t; for (const re of [AMOUNT, IN_MONEY]) rest = rest.replace(re, ' ');
  if (new RegExp(MONEY_WORD.source, 'iu').test(rest)) return 'It speaks of an amount of money in words. Read it carefully.';
  for (const s of t.split(/(?<=[.!?])\s+|\n/)) {
    if (!PRICE_WORD.test(s)) continue;
    const bare = s.replace(/\bper\s+1,?000\b|\bper\s+thousand\b/gi, ' ').replace(/(?:19|20)\d\d-\d\d-\d\d/g, ' ');
    for (const m of bare.matchAll(/(?<![\d.,])\d(?:[\d,.]{0,14}\d)?/g)) {
      const after = bare.slice(m.index + m[0].length);
      if (COUNTED.test(after) || /^\s*(?:x|×)\s*\d/i.test(after)) continue;
      if (wrong(numberIn(m[0]))) return 'It puts a number beside a price that is not in the team\'s prices for what this client asked.';
    }
  }
  return '';
}
/** A web address is ours only when a browser would really open our website with it. */
function ours(link, site) {
  if (!/^[\x21-\x7e]+$/.test(link)) return false;
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(link) && !/^[a-z0-9.-]+:\d/i.test(link) ? link : `https://${link}`); } catch { return false; }
  const own = new URL(site).hostname.replace(/^www\./, '');
  return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password && !u.port && [own, `www.${own}`].includes(u.hostname.toLowerCase());
}

/**
 * Why this text may not go as it is, each reason in words; [] when nothing was found. The text is
 * the draft with the real names in it. ctx: { rec (the enquiry), products (the packaging catalogue),
 * listed (the certificates on the website, a Set), site (our own address) }.
 */
export function problemsIn(text, { rec = {}, products = [], listed = new Set(), site }) {
  const raw = String(text ?? ''), t = plainText(raw), out = [];
  const mine = String(rec.email || '').trim().toLowerCase(), quote = rec.quote?.number;
  const code = codeLeft(t);
  if (code) out.push(`${code} still stands in it${/^\[CLIENT/.test(code) && isKey(CODES, code) ? `: the enquiry does not say ${CODES[code]}` : ''}.`);
  const emails = emailsIn(t).filter((e) => !mine || e.toLowerCase() !== mine);
  if (emails.length) out.push('It names an email address that is not this client\'s.');
  let rest = t; for (const e of emailsIn(t)) rest = rest.replaceAll(e, ' ');
  if (linksIn(rest).some((l) => !ours(l, site))) out.push('It has a link that does not go to our own website.');
  if (chatNamesIn(rest).length || (/@/.test(rest) && !emails.length)) out.push('It names a chat account or an address we do not know.');
  if (longNumbersIn(rest, { but: [referenceOf(rec), quote] }).length || DIGITS_IN_WORDS.test(rest)) out.push('It has a long number in it: a phone number or an account number. Neither goes into a draft.');
  if (PAY.test(t) || /\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]{4}){2,}/.test(t)) out.push('It says something about payment or a bank account. Only people do that.');
  if (TAX.test(t)) out.push('It says something about VAT or tax. That choice is yours.');
  const money = moneyProblem(t, pricesFor(rec, products));
  if (money) out.push(money);
  const absent = [...namesOf([{ name: t }]), ...certsNamed(t)].filter((n, i, all) => !listed.has(n) && all.indexOf(n) === i);
  if (absent.length) out.push(`It names ${inWords(absent)}, which ${absent.length === 1 ? 'is' : 'are'} not on the website.`);
  else if (CERTIFIED.test(t) && !certsNamed(t).length) out.push('It says that something is certified, without a certificate that is on the website.');
  if (MARKUP.test(raw)) out.push('It has computer code in it.');
  return out;
}

/* ---------- what one press may send ---------- */

// No list of forbidden words is ever complete, so for a text that goes to a client it is the other way
// round (white-hat SEC-38): one press sends it only when it is plain English or Amharic, every number in it
// is one of ours, and it speaks of nothing that costs somebody something. Anything else goes through the form.
// The second list (round 8): what sounds like an order taken, something for nothing, a secret, money in
// somebody's hand, or a claim about the goods.
const PROMISE = /(?<![\p{L}])(?:codes?|passwords?|pin|passports?|cards?|envelopes?|amounts?|guards?|cashier|extra|bonus|nothing|owe|charges?|less|below|old price|hold the price|(?:take|took) care|(?:your|the) orders? (?:is|are|was|has|have)|we add|placed|booked|ordered|agreed?|starts? printing|started|we print for|delivers?|delivered|arrives?|send (?:them|it) back|new ones|instead|moved|mailbox|hotel|look(?:s|ing)? after|colleagues?|approved|safe|largest|biggest|leading|chemicals?|ministry|government|checked|competitors?|complain\w*|other clients|fool|stupid|trading)(?![\p{L}])|ትዕዛዝዎ?ን? ?(?:ተረጋግ|ተቀብ|ደር)|ጀምረ|እናደርሳ|እንሸፍን|እንሸፍና|ተጨማሪ ዋጋ|ብሩን|ጠባቂ|[ሂሒኂ][ሳሣ]ብ|ግማሹ|የይለፍ|ፓስፖርት|ያነጋግሩ|ይስጡ|ይዘው|የጸደቁ|አውሮፓ|መንግ[ስሥ]ት|ሚኒስቴር/iu;
// a name in the middle of a sentence that is not ours, the client's or a product's: a person or a firm the client is sent to
const NAMES = /(?<=[\p{Ll}\p{N},;:]\s)\p{Lu}\p{Ll}[\p{L}'’-]+/gu;
const COMMON = new Set('Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July August September October November December Addis Ababa Ethiopia Ethiopian English Amharic Olira Dear Kind Regards Illustrator Photoshop Word Excel'.toLowerCase().split(' '));
const CAREFUL = /[%\u066a@<>[\]{}|\\\u3002]|\/\/|[\p{L}\p{N}]\.\p{L}|(?<![\p{L}])(?:per ?cent|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|hundred|thousand|million|half|tenth|twice|cash|settle\w*|dashen|awash|cbe|pa(?:y|ys|id|ying|yable|yments?)|money|refund\w*|gifts?|free|gratis|discount\w*|rebate\w*|cheap\w*|reduc\w*|lower\w*|knock|expense|on us|on top|is included|(?:best|special|other|better) (?:offers?|prices?|deals?)|guarante\w*|promis\w*|confirm\w* (?:your|the|this) order|order is (?:accepted|confirmed)|production (?:has )?(?:start|beg[ia]n)\w*|accept your|certif\w*|organic|halal|kosher|tested|inspect\w*|cancel\w*|driver|agent|telegram|whats ?app|viber|signal|imo|skype|we ?chat|instagram|facebook|tik ?tok|messenger|linked ?in|dot)(?![\p{L}])|በመቶ|ግማሽ|ቅናሽ|ቀን[ሰ-ሶ]|ነ[ፃጻ]|ስጦታ|ገንዘ[በ-ቦ]|ጥሬ|ወጪ|ምስክር|ሰር[ተቲ]ፊ|ሰርተፍ|ሾፌ[ረ-ሮ]|ወኪል|ቴሌግራም|ዋት ?ስ ?አፕ|ቫይበር|ፌስቡክ|ኢንስታግራም|ስልክ|ደውሉ/iu;
const ENGLISH = /(?<![\p{L}])(?:the|of|and|to|for|you|yours?|we|our|us|is|are|was|were|be|will|can|could|would|which|what|when|where|how|who|this|that|these|with|have|has|do|does|did|from|by|at|it|or|if|not|please|thanks?|dear|kind|regards|need|want|an|as|so|more|here|there)(?![\p{L}])/iu;
const plainNumbers = (v) => (String(v ?? '').match(/\d[\d,]*(?:\.\d+)?/g) || []).map((n) => String(Number(n.replace(/,/g, ''))));
/** Why a person should read this before it goes to a client, in words, or '' when one press may send it. ctx as problemsIn, with agri (that catalogue) and me (who sends it). */
export function readFirst(text, { rec = {}, products = [], agri = [], site, me } = {}) {
  let t = plainText(text);
  for (const l of linksIn(t)) if (ours(l, site)) t = t.replaceAll(l, ' ');
  for (const own of [referenceOf(rec), rec.quote?.number, me?.name, rec.name, rec.company, 'Olira Agro Industry', 'Olira Packaging']) if (own) t = t.replaceAll(own, ' ');
  if (/[^\p{Script=Latin}\p{Script=Ethiopic}\p{N}\p{P}\p{S}\p{Z}\s]/u.test(t) || t.split(/(?<=[.!?።])\s+|\n/).some((s) => (s.match(/\p{Script=Latin}{2,}/gu) || []).length > 2 && !ENGLISH.test(s))) return 'part of it is not in English or Amharic.';
  const word = CAREFUL.exec(t) || PROMISE.exec(t);
  if (word) return /^[^\p{L}\p{N}%]|\./u.test(word[0]) ? 'it has an address or a sign in it that needs a look.' : `it says "${word[0]}".`;
  const asked = new Set(productsAsked(rec, products).map((n) => n.toLowerCase())), mine = [...products, ...agri].filter((p) => asked.has(String(p.name || '').toLowerCase()) || String(p.name || '').toLowerCase() === String(rec.product || '').trim().toLowerCase());
  const said = JSON.stringify([mine, rec.name, rec.company, rec.message, rec.product, rec.country, rec.destination]).toLowerCase();
  const name = (t.match(NAMES) || []).find((n) => !COMMON.has(n.toLowerCase()) && !said.includes(n.toLowerCase()));
  if (name) return `it names "${name}".`;
  const d = detailsOf(rec), known = new Set([...plainNumbers(JSON.stringify([mine, d.pieces, d.tons, d.volumeMt, rec.volumeMt, (rec.bundle || []).map((b) => b.qty), 1])), ...[...pricesFor(rec, products)].map(String)]);
  const other = plainNumbers(t).find((n) => !known.has(n));
  return other === undefined ? '' : `the number ${other} is not one of ours.`;
}

/* ---------- a draft as a person reads it ---------- */

/** The note a sorted enquiry gets: only the website's own words. */
export function sortText({ kind, missing }, line) {
  const words = missing.map((m) => MISSING[line]?.[m] || MISSING.pack[m] || MISSING.agri[m]).filter(Boolean);
  return `${KINDS[kind]}. ${words.length ? `Still to ask: ${words.join(', ')}.` : 'Nothing seems to be missing.'}`;
}
/**
 * The lines of a prepared quote with the team's own prices: { quote: { currency, items }, blanks: the
 * products without a price, gone: how many are no longer in the catalogue }. Nothing about VAT: that
 * choice stays empty, and a birr quote cannot leave without it (lib/vat.js).
 */
export function quoteOf({ items }, products) {
  const known = items.filter((it) => products.some((p) => p.id === it.product));
  const bundle = known.map((it) => {
    const p = products.find((x) => x.id === it.product), size = (p.sizes || []).find((s) => s.id === it.size);
    return { productId: p.id, name: p.name, family: p.family, sizeId: size?.id || '', size: size?.label || '', dims: size?.w && size?.h ? `${[size.w, size.d, size.h].filter(Boolean).join(' x ')} cm` : '', qty: it.qty };
  });
  const lines = bundle.length ? quoteLines({ line: 'pack', bundle }, products) : [];
  return { quote: { currency: 'ETB', items: lines }, blanks: lines.filter((l) => l.price === '').map((l) => l.item), gone: items.length - known.length };
}
/** Whether the quote a person saved is the one that was prepared: the same lines, and the prices the website had put in. Prices it left empty, the choice about VAT, the terms and the notes are the person's part. */
export function sameLines(prepared, saved) {
  const a = prepared.items, b = saved?.items || [], w = (v) => String(v ?? '').trim();
  return saved?.currency === prepared.currency && a.length === b.length && !Number(saved.extra) && a.every((x, i) => w(x.item) === w(b[i].item) && w(x.detail) === w(b[i].detail) && Number(x.qty) === Number(b[i].qty) && w(x.unit) === w(b[i].unit) && (x.price === '' || Math.abs(Number(x.price) - Number(b[i].price)) < 0.000001));
}
