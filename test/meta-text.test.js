import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipDescription, fitTitle } from '../src/lib/meta-text.js';

test('a short description is kept whole', () => {
  assert.equal(clipDescription('Paper bags printed with your logo.'), 'Paper bags printed with your logo.');
});

test('a long description ends at a full sentence', () => {
  const s = 'Cleaned Natural Sesame Seeds from Ethiopia, 99.95% purity, minimum order 10 MT. Premium Humera variety with 50%+ oil content and creamy color. 99.95% purity. Perfect for bakery, tahini and oil.';
  const out = clipDescription(s);
  assert.ok(out.length <= 155, out.length);
  assert.ok(out.endsWith('creamy color.'), out);
});

test('a sentence that ends early is not used: the description fills its line', () => {
  // the first sentence ends at 95 characters; stopping there wasted a third of the line
  const s = 'Flat handle bags made in Addis Ababa and printed with your logo, flexographic, up to 4 colours. Kraft paper bags with flat paper handles, for shops, bakeries and takeaway food, in three sizes.';
  assert.equal(s.indexOf('. ') + 1, 95);
  const out = clipDescription(s);
  assert.ok(out.length >= 110 && out.length <= 156, String(out.length));
  assert.ok(out.endsWith('…'), out);
});

test('without a late sentence end it stops at a word, with an ellipsis', () => {
  const s = 'Square bottom paper bags made in Addis Ababa and printed with your logo, up to four colours, for bakeries, restaurants, shops and pharmacies that want a strong bag with a flat base that stands';
  const out = clipDescription(s);
  assert.ok(out.length <= 156, out.length);
  assert.ok(out.endsWith('…') && !/\s…$/.test(out) && !/,…$/.test(out), out);
  assert.ok(s.startsWith(out.slice(0, -1)), 'cut, not changed');
});

test('titles fall back to a shorter form when the long one does not fit', () => {
  const name = 'Bakery and confectionery boxes';
  const t = fitTitle([`${name}, printed with your logo | Olira Packaging`, `${name} with your logo | Olira Packaging`, `${name} | Olira Packaging`]);
  assert.equal(t, 'Bakery and confectionery boxes | Olira Packaging');
  assert.equal(fitTitle(['Flat handle bags, printed with your logo | Olira Packaging', 'x']), 'Flat handle bags, printed with your logo | Olira Packaging');
});

/* WO-35: the titles buyers see in search results (headings on the pages do not change) */
import fs from 'node:fs';
import { packTitle, agriTitle } from '../src/lib/meta-text.js';
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const listOf = (j) => (Array.isArray(j) ? j : j.products);
// the titles as they were before WO-35, to keep where the new one is too long
const oldPack = (name) => fitTitle([`${name}, printed with your logo | Olira Packaging`, `${name} with your logo | Olira Packaging`, `${name} | Olira Packaging`]);
const oldAgri = (p) => fitTitle([`${p.name}, ${p.category ? `${p.category} from Ethiopia` : 'Ethiopian export'} | Olira Agro`, `${p.name} from Ethiopia | Olira Agro`, `${p.name} | Olira Agro`]);

test('the two section pages carry the approved titles', () => {
  assert.match(read('src/pages/packaging.astro'), /title="Printed paper bags and boxes, Addis Ababa \| Olira Packaging"/);
  assert.match(read('src/pages/agriculture.astro'), /title="Ethiopian sesame, pulses, spices and coffee \| Olira Agro"/);
  assert.match(read('src/pages/packaging/[slug].astro'), /title=\{packTitle\(p\.name\)\}/);
  assert.match(read('src/pages/agriculture/[slug].astro'), /title=\{agriTitle\(p\)\}/);
});

test('a packaging product names the city when it fits, and keeps its old title when it does not', () => {
  assert.equal(packTitle('Pizza boxes'), 'Pizza boxes with your logo, Addis Ababa | Olira Packaging');
  assert.equal(packTitle('Bakery and confectionery boxes'), oldPack('Bakery and confectionery boxes'));
  for (const { name } of listOf(JSON.parse(read('data/packaging-products.json')))) {
    const t = packTitle(name);
    if (t.length > 60 || !t.includes('Addis Ababa')) assert.equal(t, oldPack(name), name);
    assert.ok(t.length <= 60 || t === oldPack(name), `${t} (${t.length})`);
  }
});

test('an export product never says a word twice', () => {
  assert.equal(agriTitle({ name: 'Ethiopian Coffee', category: 'Coffee' }), 'Ethiopian Coffee | Olira Agro');
  assert.equal(agriTitle({ name: 'Premium Spices', category: 'Spices' }), 'Premium Spices from Ethiopia | Olira Agro');
  assert.equal(agriTitle({ name: 'Mechanically Hulled Seeds', category: 'Sesame' }), 'Mechanically Hulled Seeds, Sesame from Ethiopia | Olira Agro');
  for (const p of listOf(JSON.parse(read('data/products.json')))) {
    const t = agriTitle(p);
    const words = t.replace(' | Olira Agro', '').toLowerCase().match(/[a-z]+/g).map((w) => w.replace(/n$/, '')); // Ethiopian = Ethiopia
    const twice = words.filter((w, i) => w.length > 3 && words.indexOf(w) !== i);
    assert.deepEqual(twice, [], t);
    assert.ok(t.length <= 60 || t === oldAgri(p), `${t} (${t.length})`);
  }
});
