// The FAQ answers that come from facts the teams type in (WO-15, points 5 and 6): samples,
// payment terms and lead time of the exports, the smallest order and the lead time of the
// packaging. A question appears only once a team has entered the fact for a product, and
// the answer repeats what it entered. Read at build by src/lib/seo.ts, for the page, its
// search data and llms-full.txt alike.
import { inWords } from '../../lib/cert-claims.js';
import { cleanSpec } from '../../lib/agri-spec.js';
import { knownRows } from '../../lib/catalogue-facts.js';

/** A sentence starts with a capital, also when its first word is a group's name. */
export const capital = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** "1 product", "6 products". */
export const counted = (n) => `${n} product${n === 1 ? '' : 's'}`;

/**
 * The answer from [product, value] pairs, products with the same value together:
 * "Every product: LC at sight." or "Premium Spices and Ethiopian Coffee: 1 kg. Ask us about
 * the other products." '' when no product has a value. total: how many products there are.
 */
export function byValue(pairs, total) {
  const groups = new Map();
  for (const [name, value] of pairs) {
    const v = String(value || '').trim().replace(/\.+$/, '');
    if (!v) continue;
    const key = v.toLowerCase();
    if (!groups.has(key)) groups.set(key, { v, names: [] });
    groups.get(key).names.push(name);
  }
  if (!groups.size) return '';
  const named = [...groups.values()].reduce((n, g) => n + g.names.length, 0);
  if (groups.size === 1 && named === total && total > 1) return `Every product: ${[...groups.values()][0].v}.`;
  return `${[...groups.values()].map((g) => `${inWords(g.names)}: ${g.v}.`).join(' ')}${named < total ? ' Ask us about the other products.' : ''}`;
}

const asked = (q, a) => (a ? [{ q, a }] : []);

/** The exports' answers, from the specification the agriculture team keeps (lib/agri-spec.js). */
export function exportAnswers(products) {
  const of = (key) => byValue(products.map((p) => [p.name, cleanSpec(p.spec)[key]]), products.length);
  return [
    ...asked('Do you send samples?', of('samples')),
    ...asked('What are the payment terms?', of('payment')),
    ...asked('What is the lead time?', of('leadTime')),
  ];
}

/** The packaging's answers, from Minimum orders and lead times: the same words as on each product's page. */
export function packAnswers(products) {
  const of = (label, words) => byValue(products.map((p) => { const row = knownRows(p).rows.find(([k]) => k === label); return [p.name, row && words(row[1])]; }), products.length);
  return [
    ...asked('What is the smallest order?', of('Minimum order', (v) => `${v[0].toLowerCase()}${v.slice(1)} units`)),
    ...asked('How long does an order take?', of('Ready in', (v) => `${v} from artwork approval`)),
  ];
}
