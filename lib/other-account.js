// BOX tax-and-bank: does a text that goes to a buyer name a bank account other than Olira's own
// (white-hat SEC-30)? Olira's bank details stand on the PDF of a quote by themselves, so another account
// in the notes, the terms or an email is a mistake or worse. The server asks once before it goes out, and
// tells the managers when it does. It cannot prevent anything: it makes sure that somebody looks.
// Pure. Order numbers, dates, amounts, quote numbers, parcels and phone numbers ask nothing. A number as long
// as an account's (10 to 16 digits) asks whatever stands around it, unless it is a phone number, stands in a
// link or says what it is ("barcode 629...", round 8): a list of words for paying never ends.

const signs = (v) => String(v || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
// digits of other scripts, each block from its zero on; the Ethiopic ones begin with one
const ZEROS = [0x660, 0x6f0, 0x7c0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xe50, 0xed0, 0xf20, 0x1040, 0x17e0, 0x1810, 0x1368];
/** The same text with every digit as 0 to 9, and as long as before. */
export const asciiDigits = (t) => String(t ?? '').replace(/[\p{Nd}\u1369-\u1371]/gu, (c) => { if (c <= '9') return c; const n = c.codePointAt(0), zero = ZEROS.find((z) => n >= z && n <= z + 9); return zero ? String(n - zero) : c; });
const plain = (t) => asciiDigits(String(t ?? '').normalize('NFKC').replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '').replace(/[\u2028\u2029]/g, '\n').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\u00a0/g, ' '));

// words an account number stands beside, in the languages our buyers write; and the ones for sending money to a phone
const ACCOUNT = /\b(?:accounts?|acct?s?|a\/c|bank(?:ing|s)?|iban|swift|bic|beneficiary|deposits?|remit(?:tance)?|comptes?|bancaire|cuentas?|conto|konto|banco|banque|wallet)\b|[ሂሒኂ][ሳሣ]ብ|አካ[ውዉ]ን[ትቱ]|ባንክ|حساب|بنك|مصرف|账户|账号|帐户|帳戶|银行|銀行/i;
const SEND = /\b(?:pay(?:ments?|able)?\s+(?:it\s+|this\s+|now\s+)?(?:to|into|via|through)|(?:transfer|send)(?:red|s)?\s+(?:\S+\s+){0,4}(?:to|into)|tele\s?birr|m-?pesa|cbe\s?birr)\b|ቴሌ\s?ብር|ክፈሉ|ይክፈሉ/i;
const MONEY = '(?:USD|EUR|ETB|GBP|AED|CNY|birr|br|ብር|\\$|€)';
const NEAR = 90, FAR = 300; // letters before the number, and half of that after it; further for a number as long as an account's

// what looks like a long number and is not an account. An amount has nine digits at most, or its thousands apart.
const AMOUNT = '(?:[1-9]\\d{0,2}(?:[, ]\\d{3}){1,3}|\\d{1,9})(?:\\.\\d{1,5})?(?![\\d]|[ ,./_*-]\\d)';
const NOT_ONE = [
  /\bQ-\d{8}-[A-Z0-9]{4}(?:-[A-Z]{1,2})?/gi, // a quote's number
  /\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b|\b20\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\b/g, // a day
  /\b\d{4}\.\d{2}(?:\.\d{2,4})?\b(?!\s*\d)/g, // a customs (HS) code
  new RegExp(`(?<![\\p{L}])${MONEY}\\s?${AMOUNT}`, 'giu'), // an amount, before and after its unit
  new RegExp(`(?<![\\d.,])${AMOUNT}\\s?(?:${MONEY}|kgs?|mt|tons?|tonnes?|quintals?|pcs|pieces|bags|boxes|sheets|copies|mm|cm|gsm|%)(?![\\p{L}])`, 'giu'),
  /(?<![\d.])-?\d{1,3}\.\d{4,8}\s?,\s?-?\d{1,3}\.\d{4,8}(?![\d.])/g, // a place on the map
  /(?<![\d.,])[1-9]\d{0,2}(?:,\d{3}){1,3}(?:\.\d+)?(?![\d,])|(?<![\d.,])\d{1,9}\.\d{2}(?![\d.])|(?<!\d|\d )[1-68]\d{0,2}(?: \d{3}){2}(?! ?\d)/g, // an amount alone: 12,345,678 or 12345678.00 or 12 345 678
];
// a file by its name ("artwork 20261227123045.pdf")
const FILE = /(?<!(?:acc(?:oun)?t|a\/c|iban|[ሳሣ]ብ)[^\p{L}\d]{0,4}(?:no\.?\s*|number\s*)?)(?<![\p{L}\p{N}_-])[\p{L}\d_-]{1,120}\.(?:pdf|ai|eps|svg|psd|cdr|indd|png|jpe?g|webp|heic|tiff?|docx?|xlsx?|csv|zip|dxf|3dm|step|mp4)(?![\p{L}\p{N}])/giu;
const LINK = /\b(?:https?:\/\/|www\.)\S+/gi;
// a number that says what it is; not when it calls itself an account just before ("bank account, order 1000...")
const SAYS_WHAT = /(?<!(?:acc(?:oun)?t|a\/c|iban|[ሳሣ]ብ)[^\p{L}\d]{0,4}(?:no\.?\s*|number\s*)?)(?<![\p{L}\p{N}])(?:order|invoice|proforma|pi|po|p\.\s?o\.|ref(?:erence)?|lot|batch|container|b\/l|bill of lading|booking|tin|tax|vat|l\/?c|letters? of credit(?: l\/?c)?|hs|licen[cs]e|registration|declaration|(?:bar|qr)[ -]?code|ean(?:-?13|-?8)?|gtin|upc|isbn|sku|item|article|serial|permit|contract|agreement|quotation|quote|certificates?(?:\s+of\s+\p{L}+)?|phyto(?:sanitary)?(?:\s+certificate)?|fumigation(?:\s+certificate)?|ico|vessel|voyage|imo|flight|seal|plate|passport|dhl|ems|ups|fedex|aramex|awb|waybill|parcel|tracking|shipment)(?:\s{0,3}(?:registration|number|no\.?|nr\.?|code|id|box|is|was|#|:))*\s{0,3}[A-Z]{0,4}[-/ ]?\d(?:[\d/ -]*\d)?/giu;
const NUMBER = /\b[A-Z]{2}\d{2}(?:[ -]?[0-9A-Z]{2,4}){3,8}\b|(?<!\d)\d(?:(?:[\s./_*()-]{0,3}|,)\d){7,33}(?!\d)/gi;
// some banks' account numbers begin with 00, so such a number is a phone only when a word before it says so
const CALL = /(?:\b(?:tel(?:ephone)?|phone|mobile|cell|call|whatsapp|telegram|fax)\b|ስልክ)[^\d]{0,20}$/i;
const isPhone = (raw, before) => { const n = raw.replace(/\D/g, ''); return /\+\(?$/.test(before) || /^(?:251|0)(?:[79]\d|11)\d{7}$/.test(n) || (/^(?:00)?[1-9]\d{7,12}$/.test(n) && CALL.test(before)); };

/** "HS 1000000009999" and "P.O. Box 1000000009999": such numbers are never that long. */
const tooLong = (m) => { const n = m.replace(/\D/g, '').length; return (/^hs/i.test(m) && n > 10) || (/box/i.test(m) && !/box\s*order/i.test(m) && /^p/i.test(m) && n > 7); };

/** Every number in a text that looks like an account: [{ index, text }]. A text already in its plain form keeps its places. */
export function accountsIn(text) {
  let t = plain(text);
  const out = [], blank = (m) => ' '.repeat(m.length);
  for (const re of NOT_ONE) t = t.replace(re, blank);
  t = t.replace(FILE, blank).replace(SAYS_WHAT, (m) => (tooLong(m) ? m : blank(m)));
  const links = [...t.matchAll(LINK)].map((m) => [m.index, m.index + m[0].length]);
  for (const m of t.matchAll(NUMBER)) {
    const n = m[0].replace(/\D/g, '').length, end = m.index + m[0].length;
    if (n < 8) continue;
    const long = n >= 10 && n <= 16, near = long ? FAR : NEAR;
    const before = t.slice(Math.max(0, m.index - NEAR), m.index), after = t.slice(end, end + NEAR / 2);
    const around = `${t.slice(Math.max(0, m.index - near), m.index)} ${t.slice(end, end + near / 2)}`;
    const alone = long && !links.some(([a, b]) => m.index >= a && m.index < b);
    if (SEND.test(`${before} ${after}`) || (!isPhone(m[0], before) && (alone || ACCOUNT.test(around)))) out.push({ index: m.index, text: m[0] });
  }
  return out;
}
/** true when the text names an account number that is not one of `known` (the accounts on quotes now). */
export function namesOtherAccount(text, known = []) {
  const own = new Set(known.map(signs));
  return accountsIn(text).some((m) => !own.has(signs(m.text)));
}

/** Everything a buyer reads on a quote that somebody typed freely. to: the enquiry, for the name and the company on the paper. */
export const quoteWords = (q, to = {}) => [...(q?.items || []).flatMap((it) => [it.item, it.detail, it.unit]), q?.extraLabel, ...Object.values(q?.terms || {}), q?.notes, q?.toName || to.name, q?.toCompany || to.company, q?.by?.name].filter((x) => typeof x === 'string' && x).join('\n');

/** The question before it is saved or sent. have: whether Olira's own bank details stand on quotes now. */
export const LOOKS_LIKE = 'This has a number in it that looks like a bank account or a payment number, and it is not Olira\'s. If it is something else, write in front of it what it is, for example "barcode" or "permit no.".';
export const askOtherAccount = (have, sending) => `${LOOKS_LIKE} ${have ? 'Olira\'s bank details stand on the PDF of the quote by themselves.' : 'Olira\'s bank details stand on the PDF of a quote as soon as the accountant has typed them in and a manager has confirmed them.'} ${sending ? 'Send' : 'Save'} this anyway? The managers are told.`;
