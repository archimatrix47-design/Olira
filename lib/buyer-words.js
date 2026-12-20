// Reading what a buyer typed into the message: an amount, a number of pieces, a delivery place or
// date, whether a sample is wanted. Hints for the lead score, the chips and the reply templates
// (lib/lead-rules.js); the form's own fields always come first. Where the words are not clear the
// answer is "not given": the staff read the message anyway. No page and no Node imports.
// The patterns count how far they look ({0,14} and not *), so a stranger's long message stays quick.

/** "1,200" and "1.200" are twelve hundred; "2.5" and "2,5" are two and a half. */
export function numberIn(s) {
  const t = String(s || '').replace(/[.,]+$/, '');
  if (/^\d{1,3}([.,]\d{3})+$/.test(t)) return Number(t.replace(/[.,]/g, ''));
  if (/^\d{1,3}(,\d{3})+\.\d+$/.test(t)) return Number(t.replace(/,/g, ''));
  const n = Number(t.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

const MASS = /(\d[\d,.]{0,14})\s{0,4}(metric\s{0,4}tons?|mts?|tonnes?|tons?|kgs?|kilos?|kilograms?|quintals?)\b/gi;
const inTons = (unit) => (/^k/i.test(unit) ? 0.001 : /^q/i.test(unit) ? 0.1 : 1);
// "25 kg bags", "packed in 50 kg" and "1 kg sample" say how it is packed or tried, not how much is wanted
const PACKING_NEXT = /^\s*(?:net\s+|new\s+|each\b|per\b|\/|or\b|and\b)?\s*(?:(?:pp|paper|jute|poly\w*|kraft|vacuum|woven|plastic|food[- ]grade|\d+\s*kgs?)\s+)*(?:bags?|sacks?|packs?|packing|packaging|packets?|cartons?|boxes|pouch\w*|tins?|bales?|each)\b/i;
const PACKING_BEFORE = /\b(?:packed|packing|packaging|bags?|sacks?)\s*(?:in|of|:|is)?\s*(?:\d+\s*(?:or|and|\/)\s*)?$/i;
const SAMPLE_NEXT = /^\s*(?:of\s+)?(?:\w+\s+){0,2}samples?\b/i, SAMPLE_BEFORE = /\bsamples?\s*(?:of|is|:|size|about|around)?\s*$/i;

/** The amount wanted, in metric tons: { mt, text }, the largest one named, or null. */
export function massIn(text) {
  const t = String(text || '');
  let best = null;
  for (const m of t.matchAll(MASS)) {
    const before = t.slice(Math.max(0, m.index - 30), m.index), after = t.slice(m.index + m[0].length, m.index + m[0].length + 60);
    if (/^k/i.test(m[2]) && (PACKING_NEXT.test(after) || PACKING_BEFORE.test(before))) continue;
    if (SAMPLE_NEXT.test(after) || SAMPLE_BEFORE.test(before)) continue;
    const n = numberIn(m[1]);
    if (!(n > 0)) continue;
    const mt = n * inTons(m[2]);
    if (!best || mt > best.mt) best = { mt, text: `${m[1].replace(/[.,]+$/, '')} ${/^mt/i.test(m[2]) ? 'MT' : m[2].toLowerCase()}` };
  }
  return best;
}

const PIECES = /(\d[\d,.]{0,14})\s{0,4}(k\b)?\s{0,4}((?:[a-z-]{1,20}\s{1,4}){0,2}?)(bags?|pcs|pieces?|units?|box(?:es)?|cartons?|packets?|pouch(?:es)?|sachets?|cups?|trays?|envelopes?)\b/gi;
const NOT_A_COUNT = /^(?:kgs?|grams?|gr?|ml|l|lit(?:re|er)s?|cm|mm|m|inch(?:es)?|x|colou?rs?|types?|kinds?|sizes?|different|percent|birr|etb|days?|weeks?|months?|years?)\b/i;
/** The number of pieces wanted: { n, text }, the largest one named, or null. */
export function piecesIn(text) {
  let best = null;
  for (const m of String(text || '').matchAll(PIECES)) {
    if (NOT_A_COUNT.test(m[3])) continue;
    const n = numberIn(m[1]) * (m[2] ? 1000 : 1);
    if (n > 0 && (!best || n > best.n)) best = { n, text: `${m[1].replace(/[.,]+$/, '')}${m[2] ? ',000' : ''} ${m[4].toLowerCase()}` };
  }
  return best;
}

const TOWNS = /\b(?:addis(?:\s+abab?a)?|adama|nazret|nazareth|bishoftu|debre\s*zeit|bahir\s*dar|hawassa|awassa|mek+ell?e|dire\s*dawa|gondar|jimma|dessie|kombolcha|harar|jijiga|shashem?ane|arba\s*minch|debre\s*(?:birhan|markos)|burayu|sebeta|legetafo|sululta|modjo|mojo|asella|nekemte|hosaena|wolaita|sodo|axum|adigrat|bole|merkato|piassa|kazanchis|sarbet|megenagna)\b/i;
const SENT_TO = /\b(?:deliver(?:y|ed)?|ship(?:ped|ping|ment)?|send(?:ing)?)\b[^.\n;]{0,25}?\b(?:to|in|at)\s+(\p{Lu}[^.,;\n]{1,40})/u;
/** Where it should go, in the buyer's words, or ''. */
export function placeIn(text) {
  const t = String(text || '');
  return (t.match(SENT_TO)?.[1] || t.match(TOWNS)?.[0] || '').trim();
}

const MONTH = 'january|february|march|april|june|july|august|september|october|november|december|jan|feb|apr|jun|jul|aug|sept?|oct|nov|dec|meskerem|tikimt|hidar|tahsas|yekatit|megabit|miyazya|ginbot|hamle|nehase';
const WHEN = new RegExp([
  `(?:(?:by|before|until|end of|beginning of|start of|early|mid|late|in|for|around)\\s+(?:the\\s+)?)?(?:\\d{1,2}(?:st|nd|rd|th)?\\s+)?\\b(?:${MONTH})\\b(?:\\s+\\d{1,4})?`,
  '(?:by|before|in|end of|early|mid|late)\\s+may\\b(?:\\s+\\d{1,4})?|\\bmay\\s+\\d{1,4}\\b', // "may" is also a verb
  '\\b(?:next|this|coming)\\s+(?:week|month)\\b',
  '\\b(?:within|in|after)\\s+(?:a|an|one|two|three|four|five|six|\\d{1,3})\\s+(?:days?|weeks?|months?)\\b',
  '\\b(?:by|before|on|next)\\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\\b',
  '\\b\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}\\b',
  '\\b(?:urgent(?:ly)?|asap|as soon as possible|tomorrow)\\b',
].join('|'), 'i');
/** When it is needed, in the buyer's words, or ''. */
export const whenIn = (text) => (String(text || '').match(WHEN)?.[0] || '').trim();

/** Measurements such as "25 x 11 x 32 cm" in the message. */
export const measuresIn = (text) => /\d{1,4}(?:[.,]\d{1,2})?\s{0,3}(?:cm|mm)?\s{0,3}[x×*]\s{0,3}\d/i.test(String(text || ''));

/** How it should be packed, in the buyer's words ("25 kg bags", "packed in 50 kg"), or ''. */
export const packingIn = (text) => (String(text || '').match(/\b\d{1,4}\s{0,3}kgs?\s{1,3}(?:[a-z]{1,10}\s{1,3}){0,2}(?:bags?|sacks?|cartons?|packs?)\b|\b(?:packed|packing)\s{1,3}(?:in|of|:)?\s{0,3}\d{1,4}\s{0,3}kgs?\b|\bin bulk\b/i)?.[0] || '');
/** The message says how it is printed: a number of colours, full colour, or plain. */
export const coloursIn = (text) => /\b(?:\d|one|two|three|four|full|single)[\s-]{1,3}colou?rs?\b|\b(?:plain|unprinted|no print(?:ing)?|without print(?:ing)?)\b/i.test(String(text || ''));

/** The message asks for a sample: not "no sample needed", and not one that they already have. */
export function wantsSample(text) {
  const t = String(text || '');
  return [...t.matchAll(/\bsamples?\b/gi)].some((m) => {
    const before = t.slice(Math.max(0, m.index - 30), m.index), after = t.slice(m.index + m[0].length, m.index + m[0].length + 30);
    return !/\b(?:no|not|without|don'?t|never)\b[^.!?\n]*$/i.test(before) && !/^[^.!?\n]*\b(?:received|arrived|approved|was|were|is (?:good|fine|ok))\b/i.test(after);
  });
}
