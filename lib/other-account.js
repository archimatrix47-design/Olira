// BOX tax-and-bank: does a text that goes to a buyer name a bank account other than Olira's own
// (white-hat SEC-30)? Olira's bank details stand on the PDF of a quote by themselves, so another account
// in the notes, the terms or an email is a mistake or worse. The server asks once before it goes out, and
// tells the managers when it does. It cannot prevent anything: it makes sure that somebody looks.
// Pure. Order numbers, dates, amounts, quote numbers and phone numbers ask nothing.

const signs = (v) => String(v || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
const plain = (t) => String(t ?? '').normalize('NFKC').replace(/[\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\u00a0/g, ' ');

// words an account number stands beside, and the ones for sending money to a phone
const ACCOUNT = /\b(?:accounts?|acct?s?|a\/c|bank(?:ing|s)?|iban|swift|bic|beneficiary|deposits?|remit(?:tance)?)\b|ሂሳብ|ሒሳብ|አካውንት|ባንክ/i;
const SEND = /\b(?:pay(?:ments?|able)?\s+(?:it\s+|this\s+|now\s+)?(?:to|into|via|through)|(?:transfer|send)(?:red|s)?\s+(?:\S+\s+){0,4}(?:to|into)|tele\s?birr|m-?pesa|cbe\s?birr)\b|ቴሌ\s?ብር|ክፈሉ|ይክፈሉ/i;
const NEAR = 90; // letters before the number, and half of that after it

// what looks like a long number and is not an account
const NOT_ONE = [
  /\bQ-\d{8}-[A-Z0-9]{4}(?:-[A-Z]{1,2})?/gi, // a quote's number
  /\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b/g, // a day
  /\b\d{4}\.\d{2}(?:\.\d{2,4})?\b(?!\s*\d)/g, // a customs (HS) code
  /\b(?:USD|EUR|ETB|birr)\s?\d[\d, ]*(?:\.\d+)?/gi, // an amount, before and after its unit
  /\b\d[\d, ]*(?:\.\d+)?\s?(?:USD|EUR|ETB|birr|kg|kgs|mt|tons?|tonnes?|pcs|pieces|bags|boxes|sheets|copies|mm|cm|gsm|%)(?![a-z])/gi,
  /\b(?:order|invoice|po|p\.o\.|ref(?:erence)?|lot|batch|container|b\/l|booking|tin|tax|vat)(?:\s*(?:number|no\.?|nr\.?|#))?\s*[:#]?\s*[A-Z]{0,4}[-/]?\d[\d/-]*/gi, // a number that says what it is
];
const NUMBER = /\b(?:[A-Z]{2}\d{2}(?:[ -]?[0-9A-Z]{2,4}){3,8}|\d(?:[ ./-]{0,2}\d){7,33})\b/gi;
// some banks' account numbers begin with 00, so such a number is a phone only when a word before it says so
const CALL = /(?:\b(?:tel(?:ephone)?|phone|mobile|cell|call|whatsapp|telegram|fax)\b|ስልክ)[^\d]{0,20}$/i;
const isPhone = (raw, before) => { const n = raw.replace(/\D/g, ''); return /\+$/.test(before) || /^(?:251|0)(?:[79]\d|11)\d{7}$/.test(n) || (/^00[1-9]\d{8,12}$/.test(n) && CALL.test(before)); };

/** true when the text names an account number that is not one of `known` (the accounts on quotes now). */
export function namesOtherAccount(text, known = []) {
  const own = new Set(known.map(signs));
  let t = plain(text);
  for (const re of NOT_ONE) t = t.replace(re, (m) => ' '.repeat(m.length));
  for (const m of t.matchAll(NUMBER)) {
    if (own.has(signs(m[0])) || signs(m[0]).replace(/\D/g, '').length < 8) continue;
    const before = t.slice(Math.max(0, m.index - NEAR), m.index), around = `${before} ${t.slice(m.index + m[0].length, m.index + m[0].length + NEAR / 2)}`;
    if (SEND.test(around) || (!isPhone(m[0], before) && ACCOUNT.test(around))) return true;
  }
  return false;
}

/** Everything a buyer reads that staff typed freely into a quote. */
export const quoteWords = (q) => [...(q?.items || []).flatMap((it) => [it.item, it.detail]), q?.extraLabel, ...Object.values(q?.terms || {}), q?.notes, q?.toName, q?.toCompany].filter((x) => typeof x === 'string' && x).join('\n');

/** The question before it is saved or sent. have: whether Olira's own bank details stand on quotes now. */
export const askOtherAccount = (have, sending) => `This names a bank account or a payment number that is not Olira's. ${have ? 'Olira\'s bank details stand on the PDF of the quote by themselves.' : 'Olira\'s bank details stand on the PDF of a quote as soon as the accountant has typed them in and a manager has confirmed them.'} ${sending ? 'Send' : 'Save'} this anyway? The managers are told.`;
