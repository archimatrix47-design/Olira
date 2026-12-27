// Certificates named in running text (WO-15). A certification is taken off the list, the FAQ
// and the search data when it ends or is hidden (lib/certificates.js); a selling point, a
// sentence or a fact that names it must go with it. This is the one rule for all of them:
//
//   words that name ISO 22000 (or another ISO number), GMP, HACCP, "organic" or an export licence
//   are shown only while a certification with that name is on the website, however they are spelled.
//
// Halal, kosher and the like are nobody's certificate here yet: such words stay, and the team is
// asked whether there is one (asksIn).
//
// No Node imports: the server, the page build and the browser all use it (so no lookbehind, which
// older iPhones cannot read). Nothing the teams typed is changed: their own screens still read the
// full text, and say what is left out.

/** A text as this rule reads it: every dash is "-", "_" is a space, invisible characters are gone, "G.M.P." is "GMP", "ISO 22 000" is "ISO 22000". */
const plain = (text) => String(text ?? '').normalize('NFKC').replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, '')
  .replace(/[\u2010-\u2015\u2212\ufe58\ufe63]/g, '-').replace(/_+/g, ' ')
  .replace(/(\bISO[\s:/#-]*\d{1,2})\s(\d{3})(?!\d|\s*(?:kgs?|mt|tons?|tonnes?|pcs|pieces|bags|boxes)\b)/gi, '$1$2').replace(/\b(?:[a-z]\.\s?)+[a-z]\b\.?/gi, (m) => m.replace(/[.\s]/g, ''));

const ISO = /\bISO(?![a-z])(?:[\s/:()#-]|(?:IEC|TS|TR|EN|DIN|No\.?|Nr\.?|number|standard|certified|certificate|certification)(?![a-z]))*((?!(?:19|20)\d\d(?!\d))\d{4,5})(?!\d)/gi;
// "ISO 22000:2018 and 9001", but not "ISO 22000, 5000 kg"
const ISO_MORE = /^(?:\s*[:-]\s*(?:19|20)\d\d(?!\d))?\s*(?:,\s*and\b|and\b|or\b|[,/&+])\s*((?!(?:19|20)\d\d(?!\d))\d{4,5})(?!\d)(?!\s*(?!and\b|or\b|certif|compliant|approved|accredited|standard)[a-z])/i;
const NAMED = [
  ['ISO', (t) => /\bISO[\s-]+(?:certified|certification|certificate|accredited|approved)\b/i.test(t) && !isoNumbers(t).length],
  ['FSSC 22000', (t) => /\bFSSC[\s-]*22000\b/i.test(t)],
  ['GMP', (t) => /\bc?GMP\b|\bgood manufacturing practices?\b/i.test(t)],
  ['HACCP', (t) => /\bHACCP\b/i.test(t)],
  // the farming, not "organic matter 0.5%" in a specification
  ['Organic', (t) => /\borganic(?:ally)?\b(?!\s+(?:matter|acids?|fertili[sz]ers?|compost|manure|waste|impurit|materials?|compounds?|carbon|solvents?))/i.test(t.replace(/\bnon[\s-]?organic\w*/gi, ''))],
  ['Export licence', (t) => /\bexport[\s-]+(?:certified|licen[sc]ed?)\b/i.test(t)],
];
const ASKED = [
  ['Halal', /\bhal+al\b/i], ['Kosher', /\bkosher\b/i], ['BRC', /\bBRC(?:GS)?\b/i], ['Fairtrade', /\bfair[\s-]?trade\b/i],
  ['Rainforest Alliance', /\brainforest alliance\b/i], ['GlobalG.A.P.', /\bglobal\s?gap\b/i], ['FSC', /\bFSC\b/i],
  ['words in Amharic', /የተረጋገጠ|ሰር[ተቲ][ፍፊ][ኬክ]ት|ኦርጋኒክ|[ሀሃሐ]ላል|አይ\s?[.።]?\s?ኤስ\s?[.።]?\s?ኦ|ምስክር[\s-]?ወረቀት|ጂ\s?[.።]?\s?ኤም\s?[.።]?\s?ፒ/],
];

function isoNumbers(t) {
  const out = [];
  for (const m of t.matchAll(ISO)) {
    out.push(m[1]);
    for (let rest = t.slice(m.index + m[0].length), n; (n = rest.match(ISO_MORE)); rest = rest.slice(n[0].length)) out.push(n[1]);
  }
  return out;
}

/** The certificates a text names, in one spelling each: ['ISO 22000', 'GMP']. */
export function certsNamed(text) {
  const t = plain(text);
  return [...new Set([...isoNumbers(t).map((n) => `ISO ${n}`), ...NAMED.filter(([, says]) => says(t)).map(([name]) => name)])];
}
const askedNames = (text) => { const t = plain(text); return ASKED.filter(([, re]) => re.test(t)).map(([name]) => name); };

/** Every certificate named by these certifications (hand in only the ones on the website). "ISO certified" stands on any ISO number. */
export function namesOf(shown) {
  const names = (shown || []).flatMap((c) => [...certsNamed(c?.name), ...askedNames(c?.name)]);
  return new Set(names.some((n) => /^ISO \d/.test(n)) ? [...names, 'ISO'] : names);
}

/** May this text be shown: does each certificate it names stand on the website? */
export const holds = (text, listed) => certsNamed(text).every((n) => listed.has(n));

/** "A", "A and B", "A, B and C". */
export const inWords = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** A text without the parts that name a missing certificate: sentences of a description, items of a list. */
// each part is tried with what is kept so far: "ISO 22000, 9001" names two certificates, "9001" alone none
const keepParts = (text, listed, parts, join) => (holds(text, listed) ? text : parts(String(text)).reduce((kept, s) => (holds([...kept, s].join(join), listed) ? [...kept, s] : kept), []).join(join).trim());
/** The sentences of a text; "No. 22000" and "G.M.P. certified" are not two. */
function sentences(t) {
  const out = [];
  for (const s of t.replace(/([.!?])\s+/g, '$1\n').split('\n')) {
    if (out.length && /(?:^|[\s.(])(?:no|nr|[a-z])\.$/i.test(out[out.length - 1])) out[out.length - 1] += ` ${s}`; else out.push(s);
  }
  return out;
}
const items = (t) => t.split(/\s*[,;]\s*/);

const SHORT = ['searchName', 'purity', 'moq'];
/**
 * A product as the website may show it: without the key points, sentences, specification values,
 * search name (the title then uses the product's own), purity, minimum, category and words of a size
 * that name a certificate which is not on the website. The same object when there is nothing to
 * leave out, so with every certificate in place nothing changes.
 */
export function withoutLapsed(p, listed) {
  if (!p || typeof p !== 'object') return p;
  if (!lapsedIn({ ...p, name: '' }, listed).length) return p;
  const out = { ...p };
  if (Array.isArray(p.specs)) out.specs = p.specs.filter((s) => holds(s, listed));
  if (typeof p.description === 'string') out.description = keepParts(p.description, listed, sentences, ' ');
  if (p.spec && typeof p.spec === 'object') {
    out.spec = Object.fromEntries(Object.entries(p.spec).map(([k, v]) => [k, keepParts(v, listed, items, ', ')]).filter(([, v]) => v !== ''));
  }
  for (const k of SHORT) if (typeof p[k] === 'string' && !holds(p[k], listed)) out[k] = '';
  if (!holds(p.category, listed)) out.category = 'General'; // what the server gives a product without one
  if (Array.isArray(p.sizes)) out.sizes = p.sizes.map((s, i) => sizeWithout(s, i, listed));
  return out;
}
// a size keeps its place and its id: the buyer still chooses it
const sizeWithout = (s, i, listed) => ({ ...s, label: keepParts(s?.label, listed, items, ', ') || `Size ${i + 1}`, ...(s?.holds != null && { holds: keepParts(s.holds, listed, items, ', ') }) });

const wordsOf = (p) => [p?.name, p?.category, ...SHORT.map((k) => p?.[k]), ...(Array.isArray(p?.specs) ? p.specs : []), p?.description, ...Object.values(p?.spec || {}),
  ...(Array.isArray(p?.sizes) ? p.sizes : []).flatMap((s) => [s?.label, s?.holds])];
/** What a product names that is not on the website: ['ISO 22000'], or [] when all is in order. Its name too, which stays as it is until the team corrects it. */
export const lapsedIn = (p, listed) => [...new Set(wordsOf(p).flatMap(certsNamed))].filter((n) => !listed.has(n));
/** Words that sound like a certificate the website does not know ("Halal"): they stay, and the team is asked whether there is one. */
export const asksIn = (p, listed) => [...new Set(wordsOf(p).flatMap(askedNames))].filter((n) => !listed.has(n));
