// The company's own facts, shown on the home page and in the agriculture
// specification sheet from this one list, so the two can never differ. They are
// the site's original copy; change them here, and only to facts the company can
// show (CLAUDE.md: claims must be true).
import { listedCerts, certifications } from './site-data';
import { holds, certsNamed } from '../../lib/cert-claims.js';
import { onWebsite } from '../../lib/certificates.js';

export const SINCE = 2008;

/** claim: the certificates a fact names ("ISO 22000|GMP"), for the page to take it off the day one ends (src/scripts/cert-claims.js). */
export interface Fact { label: string; value: string; note: string; claim?: string }
// the food-safety fact names only what is listed now (WO-15): with all three certificates, the original line
const organic = certifications.some((c) => onWebsite(c) && /\borganic\b/i.test(c.name));
const options = [listedCerts.has('GMP') && 'GMP', organic && 'organic options'].filter(Boolean).join(' and ');
const FACTS: Fact[] = [
  { label: 'Established', value: String(SINCE), note: 'Founded by two agronomists with 50+ years combined' },
  { label: 'Capacity', value: '20 MT', note: 'Sesame processed per day in Burayu' },
  { label: 'Purity', value: '99.95%', note: 'Purity every sesame lot must reach' },
  { label: 'Food safety', value: 'ISO 22000', note: `Food safety certified${options ? `, with ${options}` : ''}` },
];
/** The facts to show: one that names a certificate only while that certificate is on the website. */
export const FACILITY_FACTS: Fact[] = FACTS.filter((f) => holds(`${f.value} ${f.note}`, listedCerts))
  .map((f) => { const named = certsNamed(`${f.value} ${f.note}`); return named.length ? { ...f, claim: named.join('|') } : f; });
