// The typeface comes from our own server (WO-16): no page, public or staff, asks Google for
// anything on a first visit, so a slow or blocked Google never holds back the text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const files = (dir) => fs.readdirSync(path.join(ROOT, dir), { recursive: true }).map((f) => path.join(dir, String(f))).filter((f) => /\.(astro|js|ts|css|mjs)$/.test(f));

test('no page and no server rule names Google\'s font addresses', () => {
  for (const f of [...files('src'), ...files('lib'), 'server.js']) assert.doesNotMatch(read(f).replace(/\r/g, ''), /fonts\.(googleapis|gstatic)\.com/, f);
  const guards = read('lib/web-guards.js');
  assert.match(guards, /styleSrc: \["'self'", "'unsafe-inline'"\]/);
  assert.match(guards, /fontSrc: \["'self'"\]/, 'the policy lets no other site in for fonts');
});

test('every page shell loads our copy, the Latin file first', () => {
  for (const f of ['src/layouts/SiteLayout.astro', 'src/components/team/Workspace.astro', 'src/pages/admin.astro', 'src/pages/team/index.astro']) {
    const s = read(f);
    assert.match(s, /import InterFont from '[./]+(components\/)?site\/InterFont\.astro';/, f);
    assert.equal(s.split('<InterFont />').length, 2, `${f}: once`);
  }
  // any page with its own <head> and the site's styles must be one of these (the bare redirect of admin-integrations has none)
  const heads = files('src').filter((f) => f.endsWith('.astro') && /<head>/.test(read(f)) && /styles\/tokens\.css/.test(read(f)));
  assert.equal(heads.length, 4);
  for (const f of heads) assert.match(read(f), /<InterFont \/>/, `${f} has its own <head>`);
  const c = read('src/components/site/InterFont.astro');
  assert.match(c, /inter-latin-opsz-normal\.woff2\?url/);
  assert.match(c, /<link rel="preload" as="font" type="font\/woff2" href=\{latin\} crossorigin>/, 'without crossorigin a browser would load it twice');
});

test('the same typeface as before: family, weights, optical sizes and every alphabet', () => {
  const css = read('src/styles/inter.css').replace(/\r/g, '');
  const faces = [...css.matchAll(/@font-face \{([\s\S]*?)\}/g)].map((m) => m[1]);
  assert.equal(faces.length, 7);
  const own = fs.readFileSync(path.join(ROOT, 'node_modules/@fontsource-variable/inter/opsz.css'), 'utf8');
  for (const f of faces) {
    assert.match(f, /font-family: "Inter";.*font-display: swap; font-weight: 400 700;/, 'the pages\' styles name "Inter"');
    const file = f.match(/url\("@fontsource-variable\/inter\/(files\/(inter-[a-z-]+-opsz-normal)\.woff2)"\)/);
    assert.ok(file && fs.existsSync(path.join(ROOT, 'node_modules/@fontsource-variable/inter', file[1])), f);
    // the package's own list of characters for this file, so a new version cannot part from ours unseen
    const range = own.split(`/* ${file[2]} */`)[1].match(/unicode-range: ([^;]+);/)[1];
    assert.equal(f.match(/unicode-range: ([^;]+);/)[1].replace(/\s/g, ''), range.replace(/\s/g, ''), file[2]);
  }
  assert.match(read('package.json'), /"@fontsource-variable\/inter": "\d+\.\d+\.\d+"/, 'an exact version');
});

test('the letters the site writes are in the files: accents, dashes, quotes, arrows and signs', () => {
  const fontkit = createRequire(import.meta.url)('fontkit'); // comes with pdfkit
  const dir = path.join(ROOT, 'node_modules/@fontsource-variable/inter/files');
  const latin = fontkit.create(fs.readFileSync(path.join(dir, 'inter-latin-opsz-normal.woff2')));
  const ext = fontkit.create(fs.readFileSync(path.join(dir, 'inter-latin-ext-opsz-normal.woff2')));
  for (const ch of 'ABCXYZabcxyz0123456789éèêëçñöüßåøæàâîô’‘“”–—…·•×÷°±½€£%&@©®™′″‹›') assert.ok(latin.hasGlyphForCodePoint(ch.codePointAt(0)), `${ch} in the first file`);
  for (const ch of 'łŁşŞğĞčšžőűțș') assert.ok(ext.hasGlyphForCodePoint(ch.codePointAt(0)), `${ch} in the second file`);
});
