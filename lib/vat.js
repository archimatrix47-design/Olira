// BOX tax-and-bank: VAT on a quote in birr (WO-30): added to the prices, included in them, or not at
// all. One place works it out, once, on the total and in whole cents, for the form, the server, the
// printed quote, the PDF and the text of the email. Pure, and it knows no rate of its own: that is a
// setting (lib/tax-and-bank.js), and a quote keeps the rate it was made with.
//
// On a quote: `total` is always the amount BEFORE VAT, because every figure counts it (pipeline,
// Report, Scorecard, targets), so the choice never makes sales look bigger. `vat` is what was chosen:
// { kind, rate, amount, gross }, and payable() is what the buyer pays. A quote with neither `paper`
// nor `vat` was made before all this: it opens, prints and counts as it did.

/** Asked on quotes in this currency only. */
export const VAT_CURRENCY = 'ETB';
/** A quote made since WO-30 says so: its paper has the VAT, how to accept, the tax number and the bank details. */
export const PAPER = 2;
export const VAT_KINDS = ['added', 'included', 'none'];
const isObject = (v) => !!v && typeof v === 'object';

/** "VAT 15% added", "VAT included", "VAT does not apply": what staff choose from. */
export const vatLabel = (kind, rate) => ({ added: rate ? `VAT ${rate}% added` : 'VAT added', included: 'VAT included', none: 'VAT does not apply' }[kind] || '');

/** Why VAT cannot be added or included now, or ''. terms: { registered, rate }, as the accountant entered them. */
export function whyNoVat(terms) {
  if (terms?.registered === false) return 'Olira is not registered for VAT, so VAT cannot be added or included.';
  if (terms?.registered !== true) return 'Nobody has entered yet whether Olira is registered for VAT, so VAT cannot be added or included. The accountant or a manager enters it under "Tax and bank details".';
  return Number(terms.rate) > 0 ? '' : 'The VAT rate is not entered yet, so VAT cannot be added or included. The accountant or a manager enters it under "Tax and bank details".';
}

/* ---------- to the cent ---------- */

const cents = (n) => BigInt(Math.round((Number(n) || 0) * 100)), birr = (c) => Number(c) / 100;
// a × by / of in whole cents, half a cent rounded up; whole numbers of any size stay exact
const share = (a, by, of) => (a * by * 2n + of) / (of * 2n);

const lineCents = (it) => share(BigInt(Math.round((Number(it?.qty) || 0) * 1e4)), BigInt(Math.round((Number(it?.price) || 0) * 1e5)), 10000000n); // 1e9 parts, 1e2 of them in cents
/** What one line comes to, in whole cents: what stands beside it on the paper. */
export const lineAmount = (it) => birr(lineCents(it));
/**
 * The total of a quote before anything is said about VAT: the amounts as they stand on the lines, and the
 * other charge. Each line is rounded first, so whoever adds up the paper gets its total, to the cent.
 */
export const quoteTotal = (items, extra = 0) => birr((items || []).reduce((n, it) => n + lineCents(it), 0n) + cents(extra));
/** What `typed` (the total of the prices as typed) comes to: { before, vat, total }. "included" is worked out backwards. */
export function workOut(typed, kind, rate) {
  const sum = cents(typed), part = BigInt(Math.round((Number(rate) || 0) * 100)), whole = 10000n; // 15% is 1500 of 10000
  if (kind === 'added') { const vat = share(sum, part, whole); return { before: birr(sum), vat: birr(vat), total: birr(sum + vat) }; }
  if (kind === 'included') { const vat = share(sum, part, whole + part); return { before: birr(sum - vat), vat: birr(vat), total: birr(sum) }; }
  return { before: birr(sum), vat: 0, total: birr(sum) };
}

/* ---------- on a quote ---------- */

/**
 * The choice as the form sends it: { total, vat } to keep on the quote (vat only when one was made and
 * the quote is in birr), or { error, code }. said: the word chosen, or nothing; shown: the rate on the
 * screen. The rate that counts is the one entered now.
 */
export function chooseVat(said, currency, typed, terms, shown = null) {
  if (isObject(said) || isObject(shown)) return { error: 'The choice about VAT cannot be read. Choose again.', code: 'vat' };
  if (currency !== VAT_CURRENCY || said === undefined || said === null || said === '') return { total: typed };
  if (!VAT_KINDS.includes(said)) return { error: 'Choose whether VAT is added, included or does not apply.', code: 'vat' };
  if (said === 'none') return { total: typed, vat: { kind: 'none' } };
  const why = whyNoVat(terms);
  if (why) return { error: why, code: 'vat' };
  if (shown !== null && Number(shown) !== terms.rate) return { error: `The VAT rate is ${terms.rate}% now. Look at the total again, then save.`, code: 'vat_rate' };
  const r = workOut(typed, said, terms.rate);
  return { total: r.before, vat: { kind: said, rate: terms.rate, amount: r.vat, gross: r.total } };
}

/** What the buyer pays: the total of the paper. */
export const payable = (q) => q?.vat?.gross ?? q?.total;
/** The sentence for every place where a manager or a colleague reads what quotes and wins are worth. */
export const VALUES_NOTE = 'Values are the amounts before VAT.';
/** Did this quote put VAT on its total, so that what the buyer pays is more than its value? */
export const hasVat = (q) => !!q?.vat?.rate;
const unchosen = (q) => q?.currency === VAT_CURRENCY && !q.vat;
/** A quote in birr without the choice: it stays a draft. Not sent, not printed, no PDF. */
export const waitsForVat = (q) => unchosen(q) && q.paper >= PAPER;
/** May not go out by email: the same, and a quote in birr from before the choice existed that was never sent. */
export const mailWaitsForVat = (q, sent) => unchosen(q) && (q.paper >= PAPER || !sent);
export const NEEDS_VAT = 'Choose about VAT in the quote first (added, included, or does not apply), and save it. Until then it cannot be sent, printed or made into a PDF.';

/** The lines above the total on the paper: [[name, amount]]. money: writes an amount in the quote's currency. */
export function vatRows(q, money) {
  const v = q?.vat;
  if (!v) return [];
  if (v.kind === 'none') return [['VAT', 'Does not apply']];
  return [['Before VAT', money(q.total)], [`VAT ${v.rate}%${v.kind === 'included' ? ', included in the prices' : ''}`, money(v.amount)]];
}
export const howToAccept = (number) => `To accept, reply to our email with the quote number (${number}).`;
export const NOT_AN_INVOICE = 'This is a quotation, not a tax invoice.';
