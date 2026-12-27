// SX-8: a client's mockup never goes out with "YOUR BRAND" on it unasked. When the packaging team
// chooses a client, the bag starts with the client's company name and an empty second line; if a
// sample text is still there at "Save to the enquiry" (or a download for a client), the screen asks
// "The sample text YOUR BRAND is still on the bag". The visitor's studio keeps its samples.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { defaultDesign, isSample, sampleLeft, nameForBag } from '../src/scripts/mockup/engine.js';

test('the sample texts are known, however they are written', () => {
  const d = defaultDesign();
  assert.deepEqual([d.text1, d.text2], ['YOUR BRAND', 'yourbrand.com'], 'the visitor\'s studio starts as before');
  assert.equal(sampleLeft(d), 'YOUR BRAND');
  assert.equal(sampleLeft({ ...d, text1: 'Cafe Abebe' }), 'yourbrand.com');
  assert.equal(sampleLeft({ ...d, logo: {}, text1: 'Cafe Abebe' }), 'yourbrand.com');
  assert.equal(sampleLeft({ ...d, text1: ' your brand ', text2: '' }), 'your brand');
  // the dashed "YOUR LOGO" box is printed while there is no logo
  assert.equal(sampleLeft({ ...d, text1: 'Cafe Abebe', text2: '' }), 'YOUR LOGO');
  const logo = {};
  assert.equal(sampleLeft({ ...d, logo, text1: 'Cafe Abebe', text2: '' }), '');
  assert.equal(sampleLeft({ ...d, mode: 'artwork' }), '', 'a full artwork prints no text');
  assert.ok(isSample('YOURBRAND.COM') && !isSample('Your brand new cafe'));
});

test('choosing a client puts their company on the bag; saving with a sample text asks first', () => {
  const src = fs.readFileSync(new URL('../src/scripts/team/mockups.js', import.meta.url), 'utf8');
  assert.match(src, /if \(!state\.text1\.trim\(\) \|\| isSample\(state\.text1\) \|\| state\.text1 === filledWith\) \{\r?\n\s*const fit = nameForBag\(l\.company\);\r?\n\s*state\.text1 = filledWith = fit\.text;/); // the name cut at a whole word (coordinator's repair)
  assert.match(src, /if \(isSample\(state\.text2\)\) state\.text2 = '';/);
  assert.match(src, /: `The sample text \$\{left\} is still on the bag\./);
  assert.match(src, /The sample box YOUR LOGO is still on the bag: no logo has been added\./);
  assert.match(src, /const btn = e\.currentTarget;\s+if \(!\(await sampleChecked\(\)\)\) return;/, 'Save to the enquiry asks');
  assert.equal((src.match(/if \(current && await sampleChecked\(\)\) saveBlob/g) || []).length, 2, 'both downloads ask');
  // the website's studio is left as it is
  assert.doesNotMatch(fs.readFileSync(new URL('../src/scripts/pack.js', import.meta.url), 'utf8'), /sampleChecked|sampleLeft/);
});

test('a company name too long for the bag is cut at a whole word, and the team is told beside the field', () => {
  assert.deepEqual(nameForBag('Example Ethiopian Coffee Roasters'), { text: 'Example Ethiopian', cut: true });
  assert.deepEqual(nameForBag('Cafe Abebe'), { text: 'Cafe Abebe', cut: false });
  assert.deepEqual(nameForBag('  Selam   Bakery & Sons PLC '), { text: 'Selam Bakery', cut: true }, 'no "&" left hanging');
  assert.deepEqual(nameForBag('Habesha Breweries, Addis'), { text: 'Habesha Breweries', cut: true });
  assert.deepEqual(nameForBag('Supercalifragilisticexpialidocious Ltd'), { text: 'Supercalifragilist', cut: true }, 'one word longer than the line: cut where it must be');
  assert.deepEqual(nameForBag(''), { text: '', cut: false });
  for (const n of ['Example Ethiopian Coffee Roasters', 'Selam Bakery & Sons PLC', 'A B C D E F G H I J K L M N']) assert.ok(nameForBag(n).text.length <= 18, n);
  const src = fs.readFileSync(new URL('../src/scripts/team/mockups.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\.slice\(0, 18\)/);
  assert.match(src, /const fit = nameForBag\(l\.company\);/);
  assert.match(src, /nameNote\(fit\.cut \? `\$\{String\(l\.company\)\.trim\(\)\} is too long for the bag: check the name\.` : ''\);/);
  assert.match(src, /state\.text1 = e\.target\.value; nameNote\(''\);/, 'the note goes once the team types');
  const view = fs.readFileSync(new URL('../src/components/team/views/Mockups.astro', import.meta.url), 'utf8');
  assert.match(view, /id="tmText1" maxlength="18" autocomplete="off" aria-describedby="tmText1Note"><p class="hint t-name-note" id="tmText1Note" aria-live="polite" hidden><\/p>/);
});
