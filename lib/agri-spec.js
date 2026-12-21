// An agricultural product's specification: what an importer's quality team checks
// before asking for a sample. The agriculture team fills them in (Agriculture
// products); the product page shows them as a specification sheet, with the
// same values in its structured data and in llms-full.txt. One list for the
// server, the build and the editor. No Node imports: the browser uses it too.
export const SPEC_FIELDS = [
  { key: 'grade', label: 'Grade', hint: 'For example Export grade, whitish' },
  { key: 'moisture', label: 'Moisture', hint: 'For example 6% max' },
  { key: 'oil', label: 'Oil content', hint: 'For example 50% min' },
  { key: 'ffa', label: 'Free fatty acids (FFA)', hint: 'For example 1.5% max' },
  { key: 'admixture', label: 'Admixture', hint: 'For example 0.05% max' },
  // food-safety limit importers check against their market's rules (local review, C-6)
  { key: 'aflatoxin', label: 'Aflatoxin', hint: 'For example 4 ppb total max (EU limit)' },
  { key: 'cropYear', label: 'Crop year', hint: 'For example 2025/26' },
  { key: 'origin', label: 'Growing area', hint: 'For example Humera, Tigray' },
  // coffee buyers judge grade, region, crop year and process, not purity (WO-23)
  { key: 'process', label: 'Process', hint: 'For coffee, for example washed or natural' },
  { key: 'packing', label: 'Packing', hint: 'For example 25 or 50 kg PP bags' },
  { key: 'container', label: 'Container load', hint: 'For example 19 MT per 20 ft' },
  { key: 'documents', label: 'Documents supplied', hint: 'For example phytosanitary, certificate of origin, analysis' },
  { key: 'hsCode', label: 'HS code', hint: 'For example 1207.40 (sesame seeds)' },
  { key: 'leadTime', label: 'Lead time', hint: 'For example 3 weeks from order' },
  // the terms an importer asks about before a sample (fresh-eyes review FR-R16);
  // shown only once the team fills them in
  { key: 'terms', label: 'Trade terms', hint: 'For example FOB Djibouti, CFR on request' },
  { key: 'inspection', label: 'Testing and inspection', hint: 'For example lot analysis, SGS before shipment' },
  { key: 'samples', label: 'Samples', hint: 'For example 1 kg, courier at cost' },
  { key: 'payment', label: 'Payment terms', hint: 'For example LC at sight or CAD' },
];
const KEYS = new Set(SPEC_FIELDS.map((f) => f.key));

/** Known fields only, each a short single line of text; empty ones are left out. */
export function cleanSpec(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!KEYS.has(k) || typeof v !== 'string') continue;
    const t = v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (t) out[k] = t;
  }
  return out;
}

/** The filled-in fields in the list's order, as [label, value] rows. */
export const specRowsOf = (spec) => SPEC_FIELDS.filter((f) => spec?.[f.key]).map((f) => [f.label, spec[f.key]]);

const has = (v) => typeof v === 'string' && v.trim() !== '';
const kindOf = (p) => (/sesame/i.test(`${p?.category || ''} ${p?.name || ''}`) ? 'sesame' : /coffee/i.test(`${p?.category || ''} ${p?.name || ''}`) ? 'coffee' : 'other');

/** What a coffee buyer reads instead of a purity: grade, region (the growing area), crop year and process. */
export const COFFEE_FACTS = ['grade', 'origin', 'cropYear', 'process'];
/**
 * The purity as the pages show it, or '' for none. Coffee shows no purity once the agriculture
 * team has filled in its grade, region, crop year and process (the owner, 20 Dec 2026, WO-23):
 * coffee buyers read a purity as a mistake. The team's value stays in the record.
 */
export function purityOf(p) {
  if (!has(p?.purity)) return '';
  if (kindOf(p) === 'coffee' && COFFEE_FACTS.every((k) => has(p?.spec?.[k]))) return '';
  return p.purity.trim();
}

/**
 * The export facts an importer asks for before writing, by kind of product (WO-23). The
 * agriculture team sees which are still empty; only its own papers fill them in.
 */
export const EXPORT_FACTS = {
  sesame: ['moisture', 'oil', 'ffa', 'admixture', 'aflatoxin', 'cropYear', 'packing', 'container', 'documents', 'leadTime', 'terms', 'payment'],
  coffee: ['grade', 'origin', 'cropYear', 'process', 'packing', 'container', 'documents', 'leadTime', 'terms', 'payment'],
  other: ['moisture', 'admixture', 'cropYear', 'packing', 'container', 'documents', 'leadTime', 'terms', 'payment'],
};
const LABEL = Object.fromEntries(SPEC_FIELDS.map((f) => [f.key, f.label]));

/** Which export facts a product still lacks, as labels in the list's order ('' trimmed counts as empty). */
export const missingExportFacts = (p) => EXPORT_FACTS[kindOf(p)].filter((k) => !has(p?.spec?.[k])).map((k) => LABEL[k]);

/** The products still missing export facts, sesame first, then coffee, then the rest, each in the team's order. */
export function exportGaps(products = []) {
  const rank = { sesame: 0, coffee: 1, other: 2 };
  return products
    .map((p, i) => ({ p, i, missing: missingExportFacts(p) }))
    .filter((x) => x.missing.length)
    .sort((a, b) => rank[kindOf(a.p)] - rank[kindOf(b.p)] || a.i - b.i)
    .map(({ p, missing }) => ({ product: p, missing }));
}
