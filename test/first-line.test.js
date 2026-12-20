// The first words of the agriculture page and the home page's green panel (work order WO-28,
// the owner's Go of 20 Dec 2026): Ethiopia, not "the highlands" (Humera sesame grows in the
// lowlands), and a line that only Olira can say. The owner struck "20 MT of sesame a day"
// from that line; "more than 50 countries" waits for the manager's list and is not touched here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const text = (html) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

test('the agriculture page opens with Ethiopia and the Burayu line, as approved', () => {
  const page = read('src/pages/agriculture.astro');
  const hero = page.slice(page.indexOf('<section class="ag-hero"'), page.indexOf('</section>', page.indexOf('<section class="ag-hero"')));
  assert.equal(text(hero.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)[1]), 'Agricultural exports from Ethiopia.');
  const subs = [...hero.matchAll(/<p class="sub[^"]*">([\s\S]*?)<\/p>/g)].map((m) => text(m[1]));
  assert.equal(subs.length, 2, 'the introduction, and one line under it');
  assert.match(subs[0], /^Humera sesame, pulses, spices and specialty coffee, cleaned, sorted and tested at our facility in Burayu, and shipped to importers in more than 50 countries\.$/, 'the introduction is kept as it was');
  assert.equal(subs[1], 'Cleaned, hulled and roasted at our own facility in Burayu.');
  assert.doesNotMatch(hero, /highlands|20 MT|a day/i, 'no highlands, and no daily tonnage in the first screen');
});

test('the home page\'s green panel says Ethiopia too', () => {
  const door = read('src/pages/index.astro').match(/<article class="door door-agri"[\s\S]*?<\/article>/)[0];
  assert.equal(text(door.match(/<p class="sub">([\s\S]*?)<\/p>/)[1]), 'Humera sesame, pulses, spices and coffee from Ethiopia.');
  assert.doesNotMatch(door, /highlands/i);
});
