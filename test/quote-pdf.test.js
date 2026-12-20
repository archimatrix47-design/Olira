// A saved quote as a PDF (work order WO-9): the package it needs and the fonts it writes with, the
// paper itself, and who may ask for it. The drawing is in lib/quote-pdf.js, which letters it can
// write in lib/quote-text.js, the words on the paper in lib/quote-rules.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('..', import.meta.url);
const json = (f) => JSON.parse(fs.readFileSync(new URL(f, root), 'utf8'));
const FONTS = fs.readdirSync(new URL('lib/fonts/', root));

/* ---------- the package ---------- */

test('pdfkit and everything it brings is held at one exact version, also where the lock file is not read', () => {
  const pkg = json('package.json'), lock = json('package-lock.json').packages, EXACT = /^\d+\.\d+\.\d+$/;
  assert.match(pkg.dependencies.pdfkit, EXACT, 'an exact version, not a range');
  const held = pkg.overrides?.pdfkit || {};
  for (const [name, version] of Object.entries(held)) assert.match(version, EXACT, `${name}: ${version} is not one exact version`);
  // everything pdfkit brings, directly or through another package
  const brings = new Set(), walk = (name) => { for (const dep of Object.keys(lock[`node_modules/${name}`].dependencies || {})) if (!brings.has(dep)) { brings.add(dep); walk(dep); } };
  walk('pdfkit');
  assert.ok(brings.size >= 10, 'the lock file was read');
  assert.deepEqual(Object.keys(held).sort(), [...brings].sort(), 'each of them is held in "overrides", and nothing else');
  for (const [name, version] of [['pdfkit', pkg.dependencies.pdfkit], ...Object.entries(held)]) {
    const p = lock[`node_modules/${name}`];
    assert.equal(p.version, version, `${name} in the lock file`);
    assert.equal(p.license, 'MIT', `${name} may be used in a business`);
    assert.ok(!p.hasInstallScript, `${name} runs nothing when it is installed`);
    // the live server and the checks on GitHub run Node 20
    const least = /^>=\s*(\d+)(?:\.(\d+))?/.exec(p.engines?.node || '>=0');
    assert.ok(least && (Number(least[1]) < 20 || (Number(least[1]) === 20 && Number(least[2] || 0) <= 19)), `${name} runs on Node 20.19: ${p.engines?.node}`);
  }
});

test('only the font files that are needed, with their licence, and no font package', () => {
  const size = FONTS.filter((f) => f.endsWith('.woff')).reduce((n, f) => n + fs.statSync(new URL(`lib/fonts/${f}`, root)).size, 0);
  assert.ok(size > 400000 && size < 600000, `${size} bytes of fonts`);
  for (const [font, words] of [['inter', /Inter Project Authors/], ['noto-sans-ethiopic', /Noto Project Authors/], ['noto-sans-arabic', /Noto Project Authors/]]) {
    const licence = fs.readFileSync(new URL(`lib/fonts/LICENSE-${font}.txt`, root), 'utf8');
    assert.match(licence, words);
    assert.match(licence, /SIL OPEN FONT LICENSE/i);
    assert.ok(FONTS.some((f) => f.startsWith(font) && f.endsWith('.woff')));
  }
  const pkg = json('package.json');
  assert.deepEqual(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((n) => /font/i.test(n)), []);
});
