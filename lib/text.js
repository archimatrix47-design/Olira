// BOX site-basics (part): text that people type, made safe to keep. One home for the cleaners that
// stood in seven files (work order WO-20). They are not all the same, and saved values must come out as
// they always did, so each kind has its own name here; test/text.test.js compares them, sign by sign,
// with the copies they replaced. Nothing here needs the server: the pages may use this file too.
//
//               a tab or a new line   another control sign   two spaces    the ends
//   clean       stays                 goes                   stay          trimmed
//   oneLine     a space (a run: one)  goes                   stay          trimmed
//   tidy        a space               a space                become one    trimmed
//   spaced      a space               a space                stay          trimmed
//   joined      goes                  goes                   stay          trimmed
//
// All cut to `max` signs. What is not text (a number, a list, nothing) gives ''.
const ANY = /[\u0000-\u001f\u007f]/g, BUT_LINES = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const cleaner = (steps) => (v, max = Infinity) => (typeof v === 'string' ? steps(v).trim().slice(0, max) : '');

/** Text of several lines: a message, a note, a description. */
export const clean = cleaner((s) => s.replace(BUT_LINES, ''));
/** One line of text (a subject, a name that goes into a mail header): line breaks become spaces. */
export const oneLine = cleaner((s) => s.replace(/[\r\n\t]+/g, ' ').replace(BUT_LINES, ''));
/** One line with single spaces: names and values that are compared with each other. */
export const tidy = cleaner((s) => s.replace(ANY, ' ').replace(/\s+/g, ' '));
/** One line, each control sign a space of its own: the fields of a certificate. */
export const spaced = cleaner((s) => s.replace(ANY, ' '));
/** One line, control signs gone without a trace: the packaging catalogue and the partners. */
export const joined = cleaner((s) => s.replace(ANY, ''));
/** Text or a number, only cut: the fields of an agriculture product, kept exactly as typed. A list or an object is nothing. */
export const asTyped = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, max) : '');

/* ---------------- text put into a page or an email ---------------- */
const SIGNS = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;' };
/** Text as it may stand in HTML, also inside "" or '': all five signs that mean something there. Nothing gives ''. */
export const forHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => SIGNS[c]);

/* ---------------- short names: addresses, ids, file names ---------------- */
/** Small letters and digits, everything between them one dash, none at the ends. For text that is in small letters already. */
export const dashed = (v) => String(v ?? '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** The short name of any text: "Kraft Bags, 5 kg" is kraft-bags-5-kg. Text without a Latin letter or a digit gives '': the caller says what then, and how long it may be. */
export const shortName = (v) => dashed(String(v ?? '').toLowerCase());

/* ---------------- numbers, money and dates in words ---------------- */
/** A number with its thousands apart: 1,200.5. At most `most` decimals, and none that are zero. */
export const num = (n, most = 3) => Number(n).toLocaleString('en-US', { maximumFractionDigits: most });
/** What something is worth, in whole units: "USD 40,000". A quote's own amounts are exact: money() of lib/quote-rules.js. */
export const wholeMoney = (currency, n) => `${currency} ${num(Math.round(n))}`;
/** "20 December 2026", for a day (2026-12-20, the same day everywhere) or a moment (the day it was in Addis Ababa). No date gives ''. */
export function dateInWords(v) {
  const t = v ? new Date(v).getTime() : NaN, day = /^\d{4}-\d{2}-\d{2}$/.test(v || '');
  return Number.isNaN(t) ? '' : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: day ? 'UTC' : 'Africa/Addis_Ababa' });
}
/** "20 December", for a day of about now. */
export const dayAndMonth = (key) => new Date(`${key}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });

/* ---------------- email addresses ---------------- */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** An email address, checked safely: the length first (an address is at most 254 characters),
 *  because the pattern takes time that grows with the square of a long input, and Node runs it
 *  on its only thread (a 1 MB "address" froze the server for minutes, white-hat 23 Nov 2026). */
export const isEmail = (v) => typeof v === 'string' && v.length <= 254 && EMAIL.test(v);
