// Names and contact details, taken out of what the AI worker is given and put back on a person's
// screen (WO-37). While the admin's switch "names and contact details" is off, the client's name,
// company, email addresses, phone numbers, web addresses and chat names become codes, in every text
// that came from outside: the message, the product they typed, file names, notes in the timeline.
// A code stands for a field of the enquiry ([CLIENT NAME]), so nothing has to be kept beside the
// draft: the real words are read from the enquiry when a person opens it, and a corrected name is
// put back as corrected.
//
// Recognising is never complete: a name written in an unusual way can get through, and the admin's
// page says so. Pure, without Node; only the server runs it.
import { phoneMark } from './lead-rules.js';
import { accountsIn, asciiDigits } from './other-account.js';

export const CODES = {
  '[CLIENT NAME]': 'the client\'s name', '[CLIENT COMPANY]': 'the client\'s company', '[CLIENT EMAIL]': 'the client\'s email address', '[CLIENT PHONE]': 'the client\'s phone number',
  '[OTHER EMAIL]': 'another email address in their text', '[OTHER PHONE]': 'another phone number in their text', '[WEB ADDRESS]': 'a web address in their text', '[CHAT NAME]': 'a chat name in their text',
  '[BANK ACCOUNT]': 'a bank account or tax number, which nobody gives you', '[COLLEAGUE]': 'one of our own people', '[YOUR NAME]': 'the person at Olira who will send it: sign with this',
};
const LONGEST = 6000;
const ANY_CODE = /\[(?:CLIENT|OTHER|WEB|CHAT|BANK|COLLEAGUE|YOUR)[ A-Z]*\]/i;

/** Letters that are not seen: spaces of no width, joiners, marks that turn the direction. A word can hide behind them. */
export const UNSEEN = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]|\udb40[\udc00-\udfff]/g;
/** A text in one form: no unseen letters, every letter and digit in its plain shape. */
export const plainText = (v) => String(v ?? '').replace(UNSEEN, '').normalize('NFKC');
// the same length as the text: each letter without its accent, in lower case
const fold = (s) => { let out = ''; for (const c of Array.from({ length: s.length }, (_, k) => s[k])) out += (c.normalize('NFD')[0] || c).toLowerCase()[0] || c; return out; };
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* ---------- numbers, addresses, links: used by the codes and by the checks on answers ---------- */

const same = (m) => 'x'.repeat(m.length); // a letter for each sign, so what stands around keeps its place
/** Dates, which are not phone numbers: blanked before looking. */
const withoutDates = (t) => t.replace(/(?<!\p{Nd})(?:(?:19|20)\p{Nd}{2}([-/.])\p{Nd}{1,2}\1\p{Nd}{1,2}|\p{Nd}{1,2}([-/.])\p{Nd}{1,2}\2(?:19|20)\p{Nd}{2})(?!\p{Nd})/gu, same);
/** The same for amounts: "1 000 000" is one, "911 234 567" is not. */
const withoutAmounts = (t) => t
  .replace(/(?<![\p{Nd}+(,])[1-9]\p{Nd}{0,2}(?:,\p{Nd}{3})?,0{3}(?![\p{Nd},])/gu, same)
  .replace(/(?<![\p{Nd}+(]|\p{Nd}[ .-])[1-9](?:\p{Nd}{0,2}(?:([ .])\p{Nd}{3})?\1?|\p{Nd}{0,5})0{3}(?!\p{Nd}|[ .-]\p{Nd})/gu, same);
// "+251 911 234 000", "0911 234 000" and "911 234 000" are phone numbers, also when they end like an amount
const DIALLED = /(?<!\p{N}|\p{N}[.,])(?:\+[\s(]{0,2}\p{Nd}|\(?0)(?:[\s().,/_*|~+=\u2010-\u2015-]{0,3}\p{Nd}){6,}|(?<!\p{N}|\p{N}[ .,])[79]\p{Nd}{2}[ .-]?\p{Nd}{3}[ .-]?\p{Nd}{3}(?!\p{N}|[ .,-]\p{N})/gu;
const NUMBER = /(?<!\p{N})\+?\(?\p{Nd}(?:[\s().,/_\u2010-\u2015-]{0,3}\p{Nd}){6,}/gu;
const GAP = '[\\s().,/_\\u2010-\\u2015-]{0,3}';
/** A number we know, however it is spaced in a text: [{ index, text }]. more: digits that may stand before it, as a country code does. */
function known(text, number, more = 0) {
  const signs = String(number || '').replace(/[^0-9A-Za-z]/g, '');
  if (signs.length < 5) return [];
  return [...asciiDigits(text).matchAll(new RegExp(`(?<![\\p{N}])[+(]{0,2}(?:\\d${GAP}){0,${more}}${[...signs].join(GAP)}(?!\\p{N})`, 'giu'))].map((m) => ({ index: m.index, text: m[0] }));
}
const swapAll = (t, found, code) => found.reverse().reduce((s, m) => s.slice(0, m.index) + code + s.slice(m.index + m.text.length), t);
/** Phone numbers, account numbers and the like: seven digits or more, however they are spaced. [{ index, text }] */
export const longNumbersIn = (text, { but = [] } = {}) => {
  let t = String(text ?? '');
  for (const own of but.filter(Boolean)) t = t.replaceAll(own, same(own)); // our own reference and quote number
  t = withoutDates(t);
  const out = [];
  t = t.replace(DIALLED, (m, at) => { out.push({ index: at, text: m }); return same(m); });
  // a letter may stand right before a number: "Tel0911...", and in Amharic it often does
  return [...out, ...[...withoutAmounts(t).matchAll(NUMBER)].map((m) => ({ index: m.index, text: m[0] }))].sort((a, b) => a.index - b.index);
};
const EMAIL = /[^\s<>()[\],;:"'|]+@[^\s<>()[\],;:"'|@]+\.[\p{L}\p{N}-]{2,}/gu;
// "sara (at) example (dot) com", "sara at example dot com"
const EMAIL_IN_WORDS = /[\w.+-]+\s*(?:[([{]\s*(?:at|@)\s*[)\]}]|\s@\s|\bat\b(?=\s+[\w-]+\s*(?:[([{]\s*)?\bdot\b))\s*[\w-]+(?:\s*(?:[([{]\s*(?:dot|\.)\s*[)\]}]|\bdot\b|\.)\s*[\w-]+)+/gi;
/** Email addresses, also written out in words. */
export const emailsIn = (text) => [...new Set([...String(text ?? '').matchAll(EMAIL), ...String(text ?? '').matchAll(EMAIL_IN_WORDS)].map((m) => m[0].replace(/[.]+$/, '')))];
const FILE_END = /\.(?:pdf|jpe?g|png|svg|eps|webp|docx?|xlsx?)$/i;
const LINK = /\b(?:[a-zA-Z][a-zA-Z0-9+.-]{1,20}:\/\/|[wW]{3}\.)[^\s<>"')\]]+|\b(?:mailto|tel|javascript|data|sms|whatsapp|MAILTO|TEL):[^\s<>"')\]]+|(?<![@\p{L}\p{N}.-])(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+(?:[a-z]{2,24}|[A-Z]{2,24}|(?:Com|Net|Org|Info|Biz|Co|Io|Et|Me|Shop|Site|Online|Store|App|Xyz|Top|Link|Click)|\p{Script=Cyrillic}{2,10}|xn--[a-z0-9-]+)(?![\p{L}\p{N}@])(?:[/?#:][^\s<>"')\]]*)?/gu;
/** Web addresses, with or without http. "e.g." and "menu.pdf" are none. */
export const linksIn = (text) => [...String(text ?? '').matchAll(LINK)].map((m) => m[0].replace(/[.,;:!?]+$/, '')).filter((x) => !/^(?:[a-z]\.)+[a-z]{1,2}\.?$/i.test(x) && !(FILE_END.test(x) && !/[/:]/.test(x)));
export const chatNamesIn = (text) => [...String(text ?? '').matchAll(/(?<![\p{L}\p{N}.])@[\p{L}\p{N}_.]{3,}/gu)].map((m) => m[0]);

/* ---------- names ---------- */

// words of a company that say nothing about which company it is
const COMMON = new Set('and the for with from our your new trading trade general import imports importer export exports exporter group company limited ltd plc inc llc gmbh corp corporation co share sc restaurant hotel hotels cafe café coffee bakery pizza burger food foods packaging pack international global world business enterprise enterprises industry industries industrial farm farms agro agri agriculture agricultural organic product products service services solution solutions supermarket super market markets shop store stores house kitchen catering pharmacy hospital school university center centre ethiopia ethiopian addis ababa abeba africa african east north south west sesame bean beans spice spices oil seed seeds paper box boxes bag bags plastic print printing fresh best good first quality gold golden green white black red blue sun star royal city family example test buyer client customer'.split(' '));
// names that are also plain words: only with a capital letter
const ALSO_WORDS = new Set('will may mark rose grace hope bill art dawn june april august joy faith sunny summer price bell long young white black green brown king rich miles drew jack page sample order price best an as at be by do go he if in is it me my no of on or so to up us we am ali'.split(' '));
const ETHIOPIC = /[\u1200-\u137f]/;
const wordsIn = (v) => plainText(v).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** A pattern on the folded text for some words, whatever stands between them. */
function finderFor(words, { capital = false } = {}) {
  const joined = words.map((w) => escape(fold(w))).join('[\\s._\'’-]*');
  // in Amharic "for", "of" and "from" are written onto the name
  const [a, z] = words.some((w) => ETHIOPIC.test(w)) ? ['', ''] : ['(?<![\\p{L}\\p{N}])', '(?![\\p{L}\\p{N}])'];
  return { re: new RegExp(`${a}${joined}${z}`, 'gu'), capital };
}
function namePatterns(name) {
  const parts = wordsIn(name);
  return [
    ...(parts.length > 1 ? [finderFor(parts), finderFor([...parts].reverse())] : []),
    ...parts.filter((w) => w.length >= 2 && !/^\p{N}+$/u.test(w)).map((w) => finderFor([w], { capital: !ETHIOPIC.test(w) && (w.length === 2 || ALSO_WORDS.has(fold(w))) })),
  ];
}
function companyPatterns(company, email) {
  const parts = wordsIn(company), own = parts.filter((w) => (ETHIOPIC.test(w) ? w.length >= 3 : w.length >= 4) && !COMMON.has(fold(w)) && !/^\p{N}+$/u.test(w));
  // "habeshafoods" in info@habeshafoods.com, unless it is a mail service everybody uses
  const site = String(email || '').split('@')[1]?.split('.').slice(0, -1).filter((x) => x.length >= 5 && !/^(?:gmail|googlemail|yahoo|hotmail|outlook|live|icloud|proton(?:mail)?|yandex|zoho|rediffmail|example)$/i.test(x)) || [];
  return [...(parts.length ? [finderFor(parts)] : []), ...own.map((w) => finderFor([w], { capital: ALSO_WORDS.has(fold(w)) })), ...site.map((w) => finderFor([w]))];
}
function put(text, patterns, code) {
  let t = text;
  for (const { re, capital } of patterns) {
    const f = fold(t);
    let out = '', from = 0;
    for (const m of f.matchAll(re)) {
      const was = t.slice(m.index, m.index + m[0].length);
      if (!m[0] || (capital && !/^\p{Lu}/u.test(was))) continue;
      // a code that stands there already is left alone
      if (/\[[A-Z ]*$/.test(t.slice(0, m.index)) && /^[A-Z ]*\]/.test(t.slice(m.index + m[0].length))) continue;
      out += t.slice(from, m.index) + code; from = m.index + m[0].length;
    }
    t = out + t.slice(from);
  }
  return t.replaceAll(`${code} ${code}`, code);
}

/**
 * One text for the worker. see: the admin's switches; members: the staff, by name; secret: Olira's own
 * account and tax numbers. A name that got into the text in another way than these rules know stays: the
 * admin's page says so. Account numbers are taken out whatever the switches say.
 */
export function withCodes(text, rec, { see = {}, members = [], secret = [] } = {}) {
  let t = plainText(text).slice(0, LONGEST); // the patterns look back and forth: a text without end would keep the server busy
  if (!t) return '';
  for (const n of secret) t = swapAll(t, known(t, n), '[BANK ACCOUNT]');
  if (see.names !== true) {
    const tail = phoneMark(rec?.phone) || String(rec?.phone || '').replace(/\D/g, '');
    t = swapAll(t, known(t, tail.slice(-9), 5), '[CLIENT PHONE]');
  }
  t = swapAll(t, accountsIn(t), '[BANK ACCOUNT]');
  if (see.names !== true) {
    const mine = String(rec?.email || '').trim().toLowerCase(), phone = phoneMark(rec?.phone);
    for (const m of emailsIn(t)) t = t.replaceAll(m, m.toLowerCase() === mine ? '[CLIENT EMAIL]' : '[OTHER EMAIL]');
    for (const m of linksIn(t)) t = t.replaceAll(m, '[WEB ADDRESS]');
    for (const m of chatNamesIn(t)) t = t.replaceAll(m, '[CHAT NAME]');
    for (const m of longNumbersIn(t).reverse()) t = t.slice(0, m.index) + (phone && phoneMark(m.text) === phone ? '[CLIENT PHONE]' : '[OTHER PHONE]') + t.slice(m.index + m.text.length);
    t = put(t, companyPatterns(rec?.company, rec?.email), '[CLIENT COMPANY]');
    t = put(t, namePatterns(rec?.name), '[CLIENT NAME]');
  }
  if (see.staff !== true) t = put(t, members.flatMap((m) => namePatterns(m.name)), '[COLLEAGUE]');
  return t;
}
/** The same for a list or an object of texts, whatever stands in it: no field can be forgotten. */
export function allWithCodes(v, rec, how) {
  if (typeof v === 'string') return withCodes(v, rec, how);
  if (Array.isArray(v)) return v.map((x) => allWithCodes(x, rec, how));
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, allWithCodes(x, rec, how)])) : v;
}

/** A draft as a person reads it: the real words where the codes stood. A code with nothing behind it stays, and the check says so. */
export function withNames(text, rec, me) {
  const real = { '[CLIENT NAME]': rec?.name || rec?.company, '[CLIENT COMPANY]': rec?.company || rec?.name, '[CLIENT EMAIL]': rec?.email, '[CLIENT PHONE]': rec?.phone, '[YOUR NAME]': me?.name };
  let t = String(text ?? '');
  // one pass: a name that looks like a code is not read again
  t = t.replace(/\[(?:CLIENT (?:NAME|COMPANY|EMAIL|PHONE)|YOUR NAME)\]/gi, (code) => String(real[code.toUpperCase()] || '').trim() || code);
  return t;
}
export const codeLeft = (text) => ANY_CODE.exec(String(text ?? ''))?.[0] || '';
