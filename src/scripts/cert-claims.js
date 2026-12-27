// Between two builds of the pages a certificate can end or be taken off. What names it (the
// "Food safety, ISO 22000" fact, a product's key point: data-cert-claim, set by the build) leaves
// the page with it. What comes back, or a line built without it, waits for the next build.
import { $$, getJSON } from './common.js';
import { namesOf } from '../../lib/cert-claims.js';

let asked = null;
/** The certifications as they stand now, asked for once per page. */
export const certifications = () => (asked ||= getJSON('/api/certifications'));

const claims = $$('[data-cert-claim]');
if (claims.length) {
  certifications().then((all) => {
    if (!Array.isArray(all)) return;
    const listed = namesOf(all.filter((c) => c.status !== 'expired' && c.status !== 'hidden'));
    for (const el of claims) if (!el.dataset.certClaim.split('|').every((n) => listed.has(n))) el.remove();
  });
}
