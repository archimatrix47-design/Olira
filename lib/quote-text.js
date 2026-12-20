// BOX quote-pdf: which letters the PDF of a quote can write, and in what order. Pure, so the quote
// form (src/scripts/team/quote.js) and the server (lib/quote-pdf.js) give the same answer before
// anything is sent. The font files in lib/fonts hold Latin letters (also Turkish and Polish),
// Cyrillic, Amharic and Arabic. Any other writing (Chinese, Greek...) is named to the staff member,
// who can type it in Latin letters; it is never printed as empty boxes.
import { quoteSheet } from './quote-rules.js';

const inAny = (c, list) => list.some(([a, b = a]) => c >= a && c <= b);
// what each font file can write and we use (test/quote-pdf.test.js checks this against the files)
const FONTS = [
  ['latin', [[0x20, 0x7e], [0xa1, 0xac], [0xae, 0xff], [0x131], [0x152, 0x153], [0x2bb, 0x2bc], [0x2013, 0x2014], [0x2018, 0x201a], [0x201c, 0x201e], [0x2022], [0x2026], [0x2032, 0x2033], [0x2039, 0x203a], [0x2044], [0x20ac], [0x2122], [0x2191], [0x2193], [0x2212]]],
  ['latin-ext', [[0x100, 0x130], [0x132, 0x148], [0x14a, 0x151], [0x154, 0x1c3], [0x1c5, 0x233], [0x1e00, 0x1e9b], [0x1e9d, 0x1e9f], [0x1ef2, 0x1eff], [0x20a0, 0x20ab], [0x20ad, 0x20af], [0x20b1, 0x20b5], [0x20b8, 0x20ba], [0x20bc, 0x20bf], [0x2113]]],
  ['cyrillic', [[0x400, 0x45f], [0x490, 0x491], [0x4b0, 0x4b1], [0x2116]]],
  ['ethiopic', [[0x1200, 0x1248], [0x124a, 0x124d], [0x1250, 0x1256], [0x1258], [0x125a, 0x125d], [0x1260, 0x1288], [0x128a, 0x128d], [0x1290, 0x12b0], [0x12b2, 0x12b5], [0x12b8, 0x12be], [0x12c0], [0x12c2, 0x12c5], [0x12c8, 0x12d6], [0x12d8, 0x1310], [0x1312, 0x1315], [0x1318, 0x135a], [0x1360, 0x137c], [0x1380, 0x1399]]],
];
const ARABIC = [[0x620, 0x65f], [0x66e, 0x6d3], [0x6d5], [0x750, 0x77f]], JOINER = [[0x200c, 0x200d]], ARABIC_MARK = [[0x60c], [0x61b], [0x61f]], ARABIC_DIGIT = [[0x660, 0x669], [0x6f0, 0x6f9]];
export const PDF_FONTS = { ...Object.fromEntries(FONTS), arabic: [...ARABIC, ...JOINER, ...ARABIC_MARK, ...ARABIC_DIGIT] };

const fontOf = (ch) => { const c = ch.codePointAt(0); return FONTS.find(([, ranges]) => inAny(c, ranges))?.[0] || null; };
const hasArabic = (s) => [...s].some((ch) => inAny(ch.codePointAt(0), PDF_FONTS.arabic) && !inAny(ch.codePointAt(0), JOINER));

/** One line of text as the paper gets it: one form of each letter, no invisible marks, plain spaces. */
export const paperText = (v) => {
  const s = String(v ?? '').normalize('NFC').replace(/\s/g, ' ').replace(/[\u00ad\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '');
  return hasArabic(s) ? s : s.replace(/[\u200c\u200d]/g, '');
};

/** A word as [{ font, text }], each piece in one font; null when a letter in it has no font. */
function pieces(word) {
  const out = [];
  for (const ch of word) {
    const font = fontOf(ch), last = out.at(-1);
    if (!font) return null;
    if (last?.font === font) last.text += ch; else out.push({ font, text: ch });
  }
  return out;
}

// Arabic runs from right to left: the pieces of a word change places, brackets turn round, and a
// number keeps its own order. The letters inside a piece are joined and ordered by the font itself.
const TURNED = { '(': ')', ')': '(', '«': '»', '»': '«' };
function arabicPieces(word) {
  const digits = (ch) => /\d/.test(ch) || inAny(ch.codePointAt(0), ARABIC_DIGIT);
  if ([...word].every(digits)) {
    if (/^\d+$/.test(word)) return [{ font: 'latin', text: word }];
    // the Arabic font turns whatever it is given round, and a number is read from left to right
    return /\d/.test(word) ? null : [{ font: 'arabic', text: [...word].reverse().join('') }];
  }
  const out = [];
  for (const ch of word) {
    const c = ch.codePointAt(0), last = out.at(-1);
    if (inAny(c, ARABIC) || inAny(c, JOINER)) { if (last?.letters) last.text += ch; else out.push({ font: 'arabic', text: ch, letters: true }); }
    else if (inAny(c, ARABIC_MARK)) out.push({ font: 'arabic', text: ch });
    else if (/[.,:\-–/&'"()«»]/.test(ch)) out.push({ font: 'latin', text: TURNED[ch] || ch });
    else return null; // a Latin letter, or a number stuck to a word: the right order is not ours to guess
  }
  return out.reverse().map(({ font, text }) => ({ font, text }));
}

/**
 * The words of one line, ready to be drawn: { rtl, words: [{ text, pieces }] }, the words in reading
 * order and the pieces of each from left to right; or null when the line cannot be written right:
 * a letter without a font, or Arabic and other letters in one line.
 */
export function lineWords(v) {
  const s = paperText(v), rtl = hasArabic(s);
  const words = s.split(' ').filter(Boolean).map((text) => ({ text, pieces: rtl ? arabicPieces(text) : pieces(text) }));
  return words.some((w) => !w.pieces) ? null : { rtl, words };
}
export const writable = (v) => String(v ?? '').split('\n').every((line) => lineWords(line) !== null);

/** The parts of a quote that the PDF cannot write, as words for the staff member, or []. */
export function unwritable(l, q, by = '') {
  const s = quoteSheet(l, q, {}, by), quoted = (k) => `"${k}"`;
  return [
    ["the buyer's name", q.toName || l.name], ['the company name', q.toCompany || l.company], ["the buyer's email address", l.email],
    ...s.rows.flatMap((r, i) => [[`the product on line ${i + 1}`, r.item], [`the details on line ${i + 1}`, r.detail], [`the unit on line ${i + 1}`, r.qty]]),
    ...(s.extra ? [['the name of the other charge', s.extra.label]] : []),
    ...s.terms.map(([k, v]) => [quoted(k), v]), ['the notes', s.notes], ['the name under "Prepared by"', s.foot],
  ].filter(([, text]) => !writable(text)).map(([part]) => part);
}
/** "The PDF cannot write the company name. Type it in Latin letters..." */
export const cannotWrite = (parts) => `The PDF cannot write ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}. Type ${parts.length > 1 ? 'them' : 'it'} in Latin letters in the quote, or use "Print or save as PDF".`;
