// Ask the data, the reading half (lib/ask-rules.js answers): what a question in plain words names.
// The period (today, yesterday, last week, November, this year, the last 3 months), the business
// line, a product of the catalogues, a country and a person of the teams. No AI model: words are
// compared with lists the website has. A period that is named and cannot be read is said, never
// replaced in silence. Pure: the browser and the tests use it.
import { countryName, dayKey, isDay, WEEKDAYS } from './format.js';
import { lineOfLead, marketOf, productsAsked } from './lead-rules.js';
import { addDays, daySpan, weekSpan, monthSpan, quarterSpan, yearSpan, lastDays, spanOf, spanName, daysText, kindOf, MONTH_NAMES } from './periods.js';

export const norm = (q) => ` ${String(q || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
/** True when any of the word stems starts a word in the question. */
export const has = (q, ...stems) => stems.some((s) => q.includes(` ${s}`));

/* ---------- the period ---------- */

const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, thirty: 30, ninety: 90 };
const COUNT = `(\\d{1,3}|${Object.keys(NUMBERS).join('|')})`;
const numberOf = (w) => NUMBERS[w] || Number(w);
const MONTH = MONTH_NAMES.flatMap((m, k) => [[m.toLowerCase(), k], [m.slice(0, 3).toLowerCase(), k]]).concat([['sept', 8]]);
const MONTH_RE = `(${MONTH.map(([w]) => w).sort((a, b) => b.length - a.length).join('|')})`;
const monthNo = (w) => MONTH.find(([m]) => m === w)[1];
const LONGEST = 365;
const two = (n) => String(n).padStart(2, '0');
// words for a time that this cannot place on the calendar
const UNPLACED = ['weekend', 'fortnight', 'decade', 'spring', 'summer', 'autumn', 'winter', 'season', 'harvest', 'christmas', 'easter', 'ramadan', 'holidays', 'morning', 'afternoon', 'evening', 'tonight', 'last hour', 'past hour', 'recently'];

/**
 * The period a question names: { span } (lib/periods.js), or { unread: the word } when it names one that
 * cannot be read, or null when it names none. Weeks run Monday to Sunday, "this month" from the
 * first, all in Addis Ababa time, as on the Scorecard; "the last 30 days" ends now.
 */
export function periodIn(question, now = Date.now()) {
  const q = norm(question), today = dayKey(now), year = Number(today.slice(0, 4));
  const m = (re) => q.match(new RegExp(` ${re}(?= )`));
  const since = has(q, 'since '), upTo = (span) => ({ span: since ? spanOf(span.from, today, now) : span });
  const next = m('(next|coming) (week|month|quarter|year|days|weeks|months)') || m('(tomorrow)');
  if (next) return { unread: next[0].trim(), future: true };
  let x;
  if (m('day before yesterday')) return upTo(daySpan(now, 2));
  if (m('yesterday')) return upTo(daySpan(now, 1));
  if (m('today')) return { span: daySpan(now) };
  if ((x = m(`${COUNT} (day|week|month|quarter|year)s? ago`))) {
    const back = numberOf(x[1]), f = { day: daySpan, week: weekSpan, month: monthSpan, quarter: quarterSpan, year: yearSpan }[x[2]];
    return upTo(f(now, back));
  }
  // "the last 3 months"; "within 2 days" is how fast, not when
  if ((x = m(`(?:last|past|previous) ${COUNT} (day|week|month|year)s?`)) || (x = m('(7|seven|30|thirty|90|ninety|365) (day)s?')) || (x = m('(3|three|12|twelve) (month)s?'))) {
    const n = numberOf(x[1]), days = x[2] === 'day' ? n : x[2] === 'week' ? n * 7 : x[2] === 'year' ? n * 365 : n === 12 ? 365 : n * 30;
    if (!m(`within ${x[1]} ${x[2]}s?`)) {
      if (!(days >= 1 && days <= LONGEST)) return { unread: x[0].trim(), long: true };
      // 7, 30, 90 and 365 as on the other screens, up to this moment; any other number is whole days, today included
      return { span: [7, 30, 90, 365].includes(days) ? lastDays(days, now) : spanOf(addDays(today, 1 - days), today, now) };
    }
  }
  // a day or a month by name: the last one that has begun, when no year is given
  const named = (y, month, day) => (day ? `${y}-${two(month + 1)}-${two(day)}` : `${y}-${two(month + 1)}-01`);
  const latest = (month, day, y) => (y ? Number(y) : named(year, month, day) > today ? year - 1 : year);
  if ((x = m(`(\\d{1,2})(?: ?(?:st|nd|rd|th))?(?: of)? ${MONTH_RE}(?: (20\\d\\d))?`)) || (x = m(`${MONTH_RE} (\\d{1,2})(?: ?(?:st|nd|rd|th))?(?: (20\\d\\d))?`))) {
    const first = /^\d/.test(x[1]), day = Number(first ? x[1] : x[2]), month = monthNo(first ? x[2] : x[1]), key = named(latest(month, day, x[3]), month, day);
    if (isDay(key) && key <= today) return upTo(spanOf(key, key, now));
    return { unread: x[0].trim(), future: isDay(key) };
  }
  // "may" and "march" are words of their own: only as "in May", "May 2026", "last May"
  if ((x = m(`(?:in|for|of|during|since|last|from|and|about) ${MONTH_RE}(?: (20\\d\\d))?`)) || (x = m(`${MONTH_RE} (20\\d\\d)`)) || ((x = m(MONTH_RE)) && !['may', 'march', 'mar'].includes(x[1]))) {
    const month = monthNo(x[1]), begun = named(latest(month, 0, x[2]), month, 0);
    // "last December", said in December, is a year ago
    const key = !x[2] && has(q, `last ${x[1]}`) && begun.slice(0, 7) === today.slice(0, 7) ? named(year - 1, month, 0) : begun;
    if (key > today) return { unread: x[0].trim(), future: true };
    const s = monthSpan(Date.parse(`${key}T09:00:00Z`));
    return upTo(spanOf(s.from, s.to, now));
  }
  if ((x = m('q([1-4])(?: (20\\d\\d))?')) || (x = m('(first|second|third|fourth) quarter(?: of)?(?: (20\\d\\d))?'))) {
    const k = Number(x[1]) || ['first', 'second', 'third', 'fourth'].indexOf(x[1]) + 1, y = latest((k - 1) * 3, 0, x[2]), key = named(y, (k - 1) * 3, 0);
    if (key > today) return { unread: x[0].trim(), future: true };
    const s = quarterSpan(Date.parse(`${key}T09:00:00Z`));
    return upTo(spanOf(s.from, s.to, now));
  }
  const weekday = WEEKDAYS.findIndex((d) => m(`${d.toLowerCase()}(?:s|nes|rs|ur)?day`));
  if (weekday >= 0) { const back = (new Date(`${today}T00:00:00Z`).getUTCDay() - weekday + 7) % 7; return upTo(daySpan(now, has(q, 'last ') && !back ? 7 : back)); }
  for (const [word, f, rolling] of [['week', weekSpan, 7], ['month', monthSpan, 30], ['quarter', quarterSpan, 90], ['year', yearSpan, 365]]) {
    if (m(`past ${word}`)) return { span: lastDays(rolling, now) };
    if (m(`(?:last|previous) ${word}`)) return upTo(f(now, 1));
    if (m(`${word}(?:ly|s)?`) || (word === 'year' && m('annual(?:ly)?'))) return { span: f(now) };
  }
  if ((x = m('(20\\d\\d)'))) return Number(x[1]) > year ? { unread: x[1], future: true } : upTo(spanOf(`${x[1]}-01-01`, `${x[1]}-12-31`, now));
  const word = UNPLACED.find((w) => has(q, w));
  return word ? { unread: word } : null;
}

/** The period as a part of a sentence: "in the last 30 days", "last week (14 to 20 Dec 2026)", "in November 2026", "on 21 Dec 2026". One that is not over is said up to today. */
export function duringText(s, now = Date.now()) {
  const name = spanName(s, now);
  if (s.rolling) return `in ${name}`;
  const kind = kindOf(s);
  if (/^(this|last|today|yesterday)/.test(name)) return `${name} (${daysText(s.soFar ? { from: s.from, to: dayKey(now) } : s)})`;
  if (kind === 'month' || kind === 'year') return `in ${name}`;
  return kind === 'day' ? `on ${name}` : `from ${name}`;
}

/* ---------- the business line, a product, a country, a person ---------- */

/** The business line a question names: 'agriculture', 'packaging' or null for both. */
export function lineOfQuestion(question) {
  const q = norm(question);
  const agri = has(q, 'agri', 'sesame', 'pulse', 'spice', 'coffee', 'export', 'bean', 'seed');
  const pack = has(q, 'packag', 'bag', 'box', 'pouch', 'foil', 'print', 'sachet', 'carton');
  return agri === pack ? null : agri ? 'agriculture' : 'packaging';
}
export const LINE_KEY = { agriculture: 'agri', packaging: 'pack' };

// "boxes" and "box", "pulses" and "pulse" come out the same; what is left need not be a word
const singular = (w) => (/(x|s|ch|sh)es$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w).replace(/(?<=..)e$/, '');
const words = (s) => [...new Set(norm(s).trim().split(' ').filter((w) => w && !['and', 'the', 'of', 'for', 'with'].includes(w)).map(singular))];
// words that many products share, or that mean something else: they never name a product alone
const SHARED = new Set(['box', 'bag', 'paper', 'pouch', 'packet', 'food', 'product', 'custom', 'printed', 'print', 'seed', 'natural', 'cleaned', 'premium', 'ethiopian', 'bottom', 'handle', 'stand', 'up', 'v', 'zip'].map(singular));
const KINDS = ['box', 'bag', 'pouch', 'packet'].map(singular); // "boxes" are all of the boxes
/**
 * The catalogue products a question names: [{ id, name, line }]. All words of a name ("pizza box"
 * is Pizza boxes), or one that says which product it is ("sesame"); with several, the best fit.
 * A kind alone ("boxes") is every product of that kind.
 */
export function productsIn(question, products = []) {
  const said = new Set(words(question));
  const fits = products.filter((p) => p?.name).map((p) => { const own = words(p.name), hit = own.filter((w) => said.has(w)); return { p, own, hit, whole: hit.length === own.length && hit.length > 0 }; });
  const whole = fits.filter((f) => f.whole && !(f.own.length === 1 && SHARED.has(f.own[0])));
  // "wide flat handle bags" is that one, not Flat handle bags too
  if (whole.length) return whole.filter((f) => !whole.some((g) => g !== f && g.own.length > f.own.length && f.own.every((w) => g.own.includes(w)))).map((f) => f.p);
  const part = fits.filter((f) => f.hit.some((w) => !SHARED.has(w))), most = Math.max(0, ...part.map((f) => f.hit.length));
  if (part.length) return part.filter((f) => f.hit.length === most).map((f) => f.p);
  // "paper bags" are the bags that are not foil; "handle bags" the ones with a handle
  const kind = fits.filter((f) => f.hit.some((w) => KINDS.includes(w)) && !(said.has('paper') && f.own.includes('foil'))).map((f) => ({ ...f, n: f.hit.filter((w) => w !== 'paper').length })), top = Math.max(0, ...kind.map((f) => f.n));
  return kind.filter((f) => f.n === top).map((f) => f.p);
}

let countries = null;
const ALSO = { usa: 'US', 'united states': 'US', america: 'US', uk: 'GB', england: 'GB', britain: 'GB', uae: 'AE', emirates: 'AE', dubai: 'AE', holland: 'NL', turkey: 'TR', saudi: 'SA', congo: 'CD' };
/** The country a question names, as its two letters, or null. */
export function countryIn(question) {
  if (!countries) {
    const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    countries = new Map(Object.entries(ALSO));
    for (const a of A) for (const b of A) { const n = countryName(a + b); if (n && n !== a + b && !/unknown|outlying|pseudo/i.test(n)) { const k = norm(n).trim(); if (!countries.has(k)) countries.set(k, a + b); } }
  }
  const q = norm(question);
  let best = null;
  for (const [name, cc] of countries) if (q.includes(` ${name} `) && (!best || name.length > best.name.length)) best = { name, cc };
  return best?.cc || null;
}

const inTeams = (members) => (members || []).filter((m) => m.role === 'agri' || m.role === 'pack');
/** The person of the teams a question names, or null. */
export const memberIn = (question, members) => { const q = norm(question); return inTeams(members).find((m) => m.name && m.name.toLowerCase().split(/\s+/).some((part) => part.length > 2 && has(q, part))) || null; };

/** Everything at once: { period, line, products, country, person }. products and members: the site's own lists. */
export function readQuestion(question, { products = [], members = [], now = Date.now() } = {}) {
  const named = productsIn(question, products), lines = [...new Set(named.map((p) => p.line))];
  const own = lineOfQuestion(question);
  return { period: periodIn(question, now), line: named.length && lines.length === 1 ? { agri: 'agriculture', pack: 'packaging' }[lines[0]] : own, products: named, country: countryIn(question), person: memberIn(question, members) };
}

/** The enquiries of a list that this question is about: of the line, product and country it names, held by the person it names. */
export function askedAbout(list, { line = null, products: named = [], country = null, person = null }, products = []) {
  const names = new Set(named.map((p) => p.name));
  return list.filter((l) => (!line || lineOfLead(l) === LINE_KEY[line]) && (!names.size || productsAsked(l, products).some((n) => names.has(n)))
    && (!country || marketOf(l)?.cc === country) && (!person || l.assignee?.id === person.id));
}
