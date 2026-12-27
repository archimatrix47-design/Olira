// BOX tax-and-bank: what the accountant types in, checked: the VAT registration, the rate, the tax
// number, and the bank details of each currency. Pure: the page and the server use the same words
// and the same checks. Nothing here has a value of its own: no rate and no number is ever filled in.
import { writable } from './quote-text.js';

/** The currencies of a quote, as the page names them. */
export const BANK_CURRENCIES = { USD: 'US dollars', EUR: 'Euros', ETB: 'Ethiopian birr' };
/** field: [what it is called, the most letters, must it be there] */
export const BANK_FIELDS = {
  bank: ['Bank', 80, true],
  branch: ['Branch', 80, false],
  name: ['Name on the account', 100, true],
  account: ['Account number', 40, true],
  swift: ['SWIFT code', 11, false],
};

const words = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const signs = (v) => words(v).replace(/[^0-9A-Za-z]/g, '');
/** What the logs may hold of a number: its last four signs. */
export const lastFour = (v) => signs(v).slice(-4);

/** Bank details from the form: { value } or { error, field }. */
export function checkBank(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { error: 'Type in the bank details.', field: 'bank' };
  const value = {};
  for (const [k, [label, most, needed]] of Object.entries(BANK_FIELDS)) {
    if (b[k] != null && typeof b[k] !== 'string') return { error: `${label}: this has to be text.`, field: k };
    value[k] = words(b[k]);
    if (needed && !value[k]) return { error: `${label} is empty.`, field: k };
    if (value[k].length > most) return { error: `${label} can have ${most} letters at most.`, field: k };
    if (!writable(value[k])) return { error: `${label}: the PDF of a quote cannot write these letters. Type it in Latin or Amharic letters.`, field: k };
  }
  if (!/^[0-9A-Za-z][0-9A-Za-z /.-]*$/.test(value.account) || signs(value.account).length < 6) return { error: 'Account number: digits (and letters, for an IBAN), at least 6.', field: 'account' };
  value.swift = value.swift.toUpperCase().replace(/ /g, '');
  if (value.swift && !/^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(value.swift)) return { error: 'SWIFT code: 8 or 11 letters and digits, or leave it empty.', field: 'swift' };
  return { value };
}
export const sameBank = (a, b) => (!a && !b) || (!!a && !!b && Object.keys(BANK_FIELDS).every((k) => (a[k] || '') === (b[k] || '')));
/** Bank details as they stand on the quote and on the page: [[name, value]], without what is empty. */
export const bankLines = (v) => (v ? Object.entries(BANK_FIELDS).map(([k, [label]]) => [label, v[k] || '']).filter(([, x]) => x) : []);

/** The tax form: { value: { registered (true, false or null: not said), rate (a number or null), taxNumber } } or { error, field }. */
export function checkTax(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { error: 'Type in the tax details.', field: 'registered' };
  if (![true, false, null].includes(b.registered ?? null)) return { error: 'Say whether Olira is registered for VAT.', field: 'registered' };
  if (b.rate != null && !['string', 'number'].includes(typeof b.rate)) return { error: 'The rate has to be a number.', field: 'rate' };
  if (b.taxNumber != null && typeof b.taxNumber !== 'string') return { error: 'The tax number has to be text.', field: 'taxNumber' };
  // digits only: one person saves it, and it stands in the head of every new quote (white-hat SEC-29)
  const registered = b.registered ?? null, typed = String(b.rate ?? '').replace(/[\s%]/g, '').replace(',', '.'), taxNumber = words(b.taxNumber);
  if (registered && typed && !(/^\d{1,2}(\.\d{1,2})?$/.test(typed) && Number(typed) > 0)) return { error: 'The rate is a percentage above 0 and below 100, with two decimals at most.', field: 'rate' };
  if (taxNumber && (!/^[0-9][0-9 /-]{0,29}$/.test(taxNumber) || signs(taxNumber).length < 6 || signs(taxNumber).length > 15)) return { error: 'Tax number: 6 to 15 digits. Spaces, "-" and "/" are fine, letters are not.', field: 'taxNumber' };
  // without the registration there is no rate: a rate left behind would look as if it counted
  return { value: { registered, rate: registered && typed ? Number(typed) : null, taxNumber } };
}
