import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EU_COFFEE, isCoffee, euAskHref, askedEu } from '../src/scripts/eu-coffee.js';

// WO-24 (owner, 20 Dec 2026): "Are you an EU importer?" on the coffee page, beside coffee in the
// export form, and in the export questions. The EU deforestation rules start on 30 December 2026.
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const products = JSON.parse(read('data/products.json'));

test("the owner's words, and no promise that Olira complies", () => {
  assert.equal(EU_COFFEE.question, 'Are you an EU importer?');
  assert.ok(EU_COFFEE.answer.startsWith('Ask us before ordering coffee for the EU'));
  for (const t of Object.values(EU_COFFEE)) {
    assert.doesNotMatch(t, /complian|complies|comply|deforestation.free|guarantee|certified/i, t);
    assert.doesNotMatch(t, /[\u2013\u2014]/, 'no long dashes in page copy');
  }
});

test('only coffee gets the question', () => {
  const coffee = products.filter(isCoffee);
  assert.ok(coffee.length >= 1, 'the range has a coffee');
  assert.ok(products.filter((p) => !isCoffee(p)).length >= 5, 'and other products without it');
  assert.equal(isCoffee({ name: 'Cleaned Natural Sesame Seeds', category: 'Oilseeds' }), false);
  assert.equal(isCoffee({ name: 'Coffee bags', category: 'Packaging' }), true, 'by name too');
});

test('the button leads to the export form with coffee chosen and the EU noted', () => {
  assert.equal(euAskHref('ethiopian-coffee'), '/agriculture/?ask=ethiopian-coffee&eu=1#contact');
  const list = [{ id: 'ethiopian-coffee', name: 'Ethiopian Coffee', category: 'Coffee' }, { id: 'sesame', name: 'Sesame', category: 'Oilseeds' }];
  assert.equal(askedEu('?ask=ethiopian-coffee&eu=1', list), true);
  assert.equal(askedEu('?ask=sesame&eu=1', list), false, 'not for another product');
  assert.equal(askedEu('?ask=ethiopian-coffee', list), false);
  assert.equal(askedEu('?eu=1', list), false);
});

test('the coffee page, the form and the questions are wired to the same words', () => {
  const page = read('src/pages/agriculture/[slug].astro');
  assert.match(page, /notice=\{isCoffee\(p\) \? \{ question: EU_COFFEE\.question, answer: EU_COFFEE\.answer, href: euAskHref\(p\.id\)/);
  const card = read('src/components/site/ProductPage.astro');
  assert.match(card, /<details class="pd-notice">\s*<summary>\{p\.notice\.question\}<\/summary>/);
  const form = read('src/components/site/InquiryForm.astro');
  assert.match(form, /<details class="pd-notice form-notice" data-eu-coffee hidden>\s*<summary>\{EU_COFFEE\.question\}<\/summary>\s*<p>\{EU_COFFEE\.answer\}<\/p>/);
  const script = read('src/scripts/agri.js');
  assert.match(script, /euBox\.hidden = !RAW\.some\(\(x\) => x\.name === productSel\.value && isCoffee\(x\)\)/);
  assert.match(script, /if \(askedEu\(location\.search, RAW\)\) \{ prefill\(EU_COFFEE\.note\)/);
  const seo = read('src/lib/seo.ts');
  assert.match(seo, /products\.some\(isCoffee\) \? \[\{ q: EU_COFFEE\.faqQuestion, a: EU_COFFEE\.answer \}\]/);
});

test('the link inside the answer is at least 24 px high on a phone', () => {
  // the crawl measured 208 x 20 px; 3 px above and below makes it about 26 without moving the line
  const rule = read('src/styles/site.css').match(/\.pd-notice p a \{([^}]*)\}/);
  assert.ok(rule, 'the rule for the link exists');
  const pad = rule[1].match(/padding-block:\s*(\d+(?:\.\d+)?)px/);
  assert.ok(pad && Number(pad[1]) >= 2, 'the link has padding above and below');
});
