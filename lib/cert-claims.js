// Certificates named in running text (WO-15). A certification is taken off the list, the FAQ
// and the search data when it ends or is hidden (lib/certificates.js); a selling point, a
// sentence or a fact that names it must go with it. This is the one rule for all of them:
//
//   words that name ISO 22000 (or another ISO number), GMP or HACCP are shown only while a
//   certification with that name is on the website.
//
// No Node imports: the server, the page build and the browser all use it. Nothing the teams
// typed is changed: their own screens still read the full text, and say what is left out.

const NAMED = [
  ['FSSC 22000', /\bFSSC[\s-]*22000\b/i],
  ['GMP', /\bc?GMP\b|\bgood manufacturing practices?\b/i],
  ['HACCP', /\bHACCP\b/i],
];

/** The certificates a text names, in one spelling each: ['ISO 22000', 'GMP']. */
export function certsNamed(text) {
  const t = String(text ?? '');
  const out = [...t.matchAll(/\bISO(?:\s*\/\s*IEC)?[\s/:-]*(\d{4,5})\b/gi)].map((m) => `ISO ${m[1]}`);
  for (const [name, re] of NAMED) if (re.test(t)) out.push(name);
  return [...new Set(out)];
}

/** Every certificate named by these certifications (hand in only the ones on the website). */
export const namesOf = (shown) => new Set((shown || []).flatMap((c) => certsNamed(c?.name)));

/** May this text be shown: does each certificate it names stand on the website? */
export const holds = (text, listed) => certsNamed(text).every((n) => listed.has(n));

/** "A", "A and B", "A, B and C". */
export const inWords = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** A text without the parts that name a missing certificate: sentences of a description, items of a list. */
const keepParts = (text, listed, parts, join) => (holds(text, listed) ? text : parts(String(text)).filter((s) => holds(s, listed)).join(join).trim());
const sentences = (t) => t.replace(/([.!?])\s+/g, '$1\n').split('\n');
const items = (t) => t.split(/\s*[,;]\s*/);

const SHORT = ['searchName', 'purity', 'moq'];
/**
 * A product as the website may show it: without the key points, sentences, specification values,
 * search name (the title then uses the product's own), purity and minimum that name a certificate which is not on the website. The same object when there is
 * nothing to leave out, so with every certificate in place nothing changes.
 */
export function withoutLapsed(p, listed) {
  if (!p || typeof p !== 'object') return p;
  const out = { ...p };
  if (Array.isArray(p.specs)) out.specs = p.specs.filter((s) => holds(s, listed));
  if (typeof p.description === 'string') out.description = keepParts(p.description, listed, sentences, ' ');
  if (p.spec && typeof p.spec === 'object') {
    out.spec = Object.fromEntries(Object.entries(p.spec).map(([k, v]) => [k, keepParts(v, listed, items, ', ')]).filter(([, v]) => v !== ''));
  }
  for (const k of SHORT) if (typeof p[k] === 'string' && !holds(p[k], listed)) out[k] = '';
  const same = SHORT.every((k) => out[k] === p[k]) && (out.specs || []).length === (p.specs || []).length && out.description === p.description
    && (!p.spec || Object.keys(p.spec).every((k) => p.spec[k] === out.spec[k]));
  return same ? p : out;
}

/** What a product names that is not on the website: ['ISO 22000'], or [] when all is in order. Its name too, which stays as it is until the team corrects it. */
export function lapsedIn(p, listed) {
  const texts = [p?.name, ...SHORT.map((k) => p?.[k]), ...(Array.isArray(p?.specs) ? p.specs : []), p?.description, ...Object.values(p?.spec || {})];
  return [...new Set(texts.flatMap(certsNamed))].filter((n) => !listed.has(n));
}
