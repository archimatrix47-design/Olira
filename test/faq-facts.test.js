// The FAQ answers and dates that come from what the teams saved (WO-15): a question appears
// only once its fact is entered, the answer repeats it, and a page's date is its last save.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { capital, counted, byValue, exportAnswers, packAnswers } from '../src/lib/faq-facts.js';
import { savedDay, newestDay } from '../lib/freshness.js';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const listOf = (j) => (Array.isArray(j) ? j : j.products);

test('the first packaging answer starts with a capital, and one product is not "1 products"', () => {
  assert.equal(capital('paper bags (6 products)'), 'Paper bags (6 products)');
  assert.equal(capital(''), '');
  assert.equal(counted(1), '1 product'); assert.equal(counted(6), '6 products');
  assert.match(read('src/lib/seo.ts'), /What packaging does Olira make\?', a: `\$\{capital\(inWords\(families\.map\(.*counted\(f\.n\)/);
});

test('no fact entered, no question: with the defaults the FAQ reads as before', () => {
  assert.deepEqual(exportAnswers(listOf(JSON.parse(read('data/products.json')))), []);
  assert.deepEqual(packAnswers(listOf(JSON.parse(read('data/packaging-products.json')))), []);
  assert.deepEqual(exportAnswers([{ name: 'Sesame', spec: { samples: '   ', payment: 7 } }]), [], 'a blank is not a fact');
});

test('an entered fact is answered in the team\'s words, products with the same answer together', () => {
  const products = [
    { name: 'Sesame', spec: { samples: '1 kg, courier at cost', payment: 'LC at sight.', leadTime: '3 weeks from order' } },
    { name: 'Spices', spec: { samples: '1 KG, courier at cost', payment: 'LC at sight' } },
    { name: 'Coffee', spec: { samples: '500 g', payment: 'LC at sight' } },
  ];
  assert.deepEqual(exportAnswers(products), [
    { q: 'Do you send samples?', a: 'Sesame and Spices: 1 kg, courier at cost. Coffee: 500 g.' },
    { q: 'What are the payment terms?', a: 'Every product: LC at sight.' },
    { q: 'What is the lead time?', a: 'Sesame: 3 weeks from order. Ask us about the other products.' },
  ]);
  assert.equal(byValue([['Only one', 'LC']], 1), 'Only one: LC.', 'one product is named, not "every product"');
});

test('packaging: the smallest order and the lead time, as on the product\'s page', () => {
  const products = [
    { name: 'Pizza boxes', minOrder: 5000, leadTimeDays: 10, sizes: [{ id: 's', label: 'S', minOrder: 2000 }] },
    { name: 'Flat handle bags', minOrder: 5000, leadTimeDays: 1, sizes: [] },
    { name: 'Sachets', minOrder: null, leadTimeDays: null, sizes: [] },
  ];
  assert.deepEqual(packAnswers(products), [
    { q: 'What is the smallest order?', a: 'Pizza boxes: from 2,000 units. Flat handle bags: 5,000 units. Ask us about the other products.' },
    { q: 'How long does an order take?', a: 'Pizza boxes: 10 working days from artwork approval. Flat handle bags: 1 working day from artwork approval. Ask us about the other products.' },
  ]);
  assert.match(read('src/pages/packaging/[slug].astro'), /note: 'From artwork approval'/, 'the page counts from the same moment');
});

test('a page\'s day is its last save, in Addis Ababa, and none when none is known', () => {
  const now = Date.parse('2026-12-27T12:00:00Z');
  assert.equal(savedDay({ updatedAt: '2026-12-20T22:30:00.000Z' }, now), '2026-12-21', 'after midnight in Addis Ababa');
  for (const r of [{}, null, { updatedAt: 'soon' }, { updatedAt: 5 }, { updatedAt: '2027-01-05T00:00:00Z' }]) assert.equal(savedDay(r, now), '', JSON.stringify(r));
  assert.equal(newestDay([{ updatedAt: '2026-09-15T00:00:00Z' }, {}, { updatedAt: '2026-12-01T00:00:00Z' }], now), '2026-12-01');
  assert.equal(newestDay([{}], now), ''); assert.equal(newestDay(undefined, now), '');
});

test('the AI guide says when something was last saved, and nothing the manager has not confirmed', () => {
  const llms = read('src/lib/llms.ts');
  assert.match(llms, /const updated = newestDay\(\[\.\.\.products, \.\.\.Object\.values\(packagingSaves\), \.\.\.certifications\]\);/);
  assert.match(llms, /\$\{updated \? `\\n- Last updated: \$\{updated\}` : ''\}`;/);
  assert.doesNotMatch(llms, /20 MT/, 'the daily sesame figure waits for the manager (WO-22)');
});
