// The share pictures (WO-16): one per product page, 1200 x 630 and under 150 kB, made only when
// something on them changed; a picture that cannot be made shows the line's picture instead, so
// no page points at a file that is not there. And the square logo: the same file, with space.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import sharp from 'sharp';
import { photoFile, pictureOf, shareFile, mainPicture, makeShares, LINE_PICTURE, SHARE_SIZE } from '../lib/share-picture.js';

const read = (p) => fs.readFileSync(path.resolve(p), 'utf8').replace(/\r/g, '');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-share-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** A built site with the line's pictures and a list to make. */
function dist(list) {
  const d = fs.mkdtempSync(path.join(tmp, 'dist-'));
  fs.mkdirSync(path.join(d, 'share'));
  for (const f of Object.values(LINE_PICTURE)) fs.copyFileSync(path.resolve('public', f), path.join(d, f));
  fs.writeFileSync(path.join(d, 'share', 'pictures.json'), JSON.stringify(list));
  return d;
}
const entry = (name, line, picture) => ({ file: shareFile({ slug: name.toLowerCase().replace(/[^a-z]+/g, '-'), name, line, picture }), line, name, picture });

test('only our own photos, and only files that are there', () => {
  const up = path.join(tmp, 'uploads', 'products');
  fs.mkdirSync(up, { recursive: true }); fs.writeFileSync(path.join(up, 'a.webp'), 'x');
  const uploads = path.join(tmp, 'uploads');
  assert.equal(photoFile('/uploads/products/a.webp', uploads), path.join(up, 'a.webp'));
  assert.ok(photoFile('/products/photos/coffee.webp'));
  fs.writeFileSync(path.join(tmp, 'secret.png'), 'x'); // there, but beside the uploads
  for (const bad of ['/uploads/../secret.png', '/uploads/products/gone.webp', '/uploads/../server.js', '/uploads/products/../../secret.png', '/logo.png', 'https://example.com/a.png', '/api/x.png', null, {}]) assert.equal(photoFile(bad, uploads), null, String(bad));
  // its own photo, else the site's own 3D picture of that product, else none
  assert.equal(pictureOf({ id: 'pk_twisted', image: '/images/packaging/products/twisted-handle-bag-v3.webp' }), '/images/packaging/products/twisted-handle-bag-v3.webp');
  assert.equal(pictureOf({ id: 'pk_pizza', image: null }), '/images/lineup/pk_pizza-olira.webp');
  assert.equal(pictureOf({ id: 'pk_pizza', image: '/uploads/packaging/gone.webp' }), '/images/lineup/pk_pizza-olira.webp', 'a photo that is gone is not used');
  assert.equal(pictureOf({ id: 'pk_none', image: null }), null);
  assert.equal(pictureOf({ id: '../x', image: null }), null);
});

test('a new name, line or photo is a new address; nothing changed, the same address', () => {
  const p = { slug: 'coffee', name: 'Ethiopian Coffee', line: 'agri', picture: '/products/photos/coffee.webp' };
  const f = shareFile(p);
  assert.match(f, /^coffee-[0-9a-f]{10}\.jpg$/);
  assert.equal(shareFile({ ...p }), f);
  for (const other of [{ name: 'Coffee' }, { line: 'pack' }, { picture: '/products/photos/spices.webp' }, { picture: null }]) assert.notEqual(shareFile({ ...p, ...other }), f, JSON.stringify(other));
});

test('the build: 1200 x 630 under 150 kB, made once, and a failed one keeps the line\'s picture', async () => {
  const list = [
    entry('Test Coffee & Spices of Ethiopia, Extra Long Name for a Picture', 'agri', '/products/photos/spices.webp'), // the heaviest photo
    entry('Test pizza boxes', 'pack', '/images/lineup/pk_pizza-olira.webp'),
    entry('Test bags w\u00edth \u0141 letters', 'pack', null),
    entry('\u1261\u1293', 'agri', '/products/photos/coffee.webp'), // letters the font does not have: no empty boxes
  ];
  const cache = path.join(tmp, 'cache'), says = [];
  const run = (cmd, args, o) => spawnSync(cmd, args, { ...o, env: { ...process.env, SHARE_CACHE: cache } });
  const d = dist(list);
  makeShares(d, { log: (m) => says.push(m), run });
  assert.match(says[0], /^share pictures: 3 made, 0 kept from before, 1 failed/);
  assert.match(says[0], /kept the line's picture for \u1261\u1293: no letter for/);
  for (const [i, x] of list.entries()) {
    const file = path.join(d, 'share', x.file), m = await sharp(fs.readFileSync(file)).metadata();
    assert.deepEqual([m.format, m.width, m.height], ['jpeg', SHARE_SIZE.width, SHARE_SIZE.height], x.name);
    assert.ok(fs.statSync(file).size < 150_000, `${x.name}: ${fs.statSync(file).size}`);
    assert.equal(fs.readFileSync(file).equals(fs.readFileSync(path.join(d, LINE_PICTURE[x.line]))), i === 3, `${x.name}: ${i === 3 ? 'the line\'s picture' : 'its own'}`);
  }
  assert.equal(fs.existsSync(path.join(d, 'share', 'pictures.json')), false, 'the list is not served');
  assert.deepEqual(fs.readdirSync(path.join(d, 'share')).filter((f) => f.endsWith('.tmp')), []);
  // the next night, nothing new: copied, not drawn
  const again = dist(list.slice(0, 3));
  makeShares(again, { log: (m) => says.push(m), run });
  assert.match(says[1], /^share pictures: 0 made, 3 kept from before, 0 failed/);
  assert.ok(fs.readFileSync(path.join(again, 'share', list[0].file)).equals(fs.readFileSync(path.join(d, 'share', list[0].file))));
});

test('a photo full of detail is made lighter until it is under 150 kB', async () => {
  const up = path.join(tmp, 'heavy');
  fs.mkdirSync(path.join(up, 'products'), { recursive: true });
  const n = 900, px = Buffer.alloc(n * n * 3); let s = 7;
  for (let i = 0; i < px.length; i++) { s = (s * 1103515245 + 12345) % 2147483648; px[i] = 8 + (s >> 16) % 240; }
  await sharp(px, { raw: { width: n, height: n, channels: 3 } }).webp({ quality: 95 }).toFile(path.join(up, 'products', 'grain.webp'));
  const was = process.env.UPLOADS_DIR; process.env.UPLOADS_DIR = up;
  try {
    const x = entry('Test grain', 'agri', '/uploads/products/grain.webp'), d = dist([x]), says = [];
    makeShares(d, { log: (m) => says.push(m), run: (c, a, o) => spawnSync(c, a, { ...o, env: { ...process.env, SHARE_CACHE: path.join(tmp, 'cache-2') } }) });
    assert.match(says[0], /^share pictures: 1 made/, says[0]);
    const size = fs.statSync(path.join(d, 'share', x.file)).size;
    assert.ok(size < 150_000 && size > 80_000, String(size));
  } finally { if (was === undefined) delete process.env.UPLOADS_DIR; else process.env.UPLOADS_DIR = was; }
});

test('even when the drawing cannot start, every page has a picture and the build goes on', () => {
  const list = [entry('Test A', 'agri', null), entry('Test B', 'pack', null)], says = [];
  const d = dist(list);
  makeShares(d, { log: (m) => says.push(m), run: () => ({ status: null, stdout: '', stderr: '', error: new Error('spawn ENOMEM') }) });
  for (const x of list) assert.ok(fs.readFileSync(path.join(d, 'share', x.file)).equals(fs.readFileSync(path.resolve('public', LINE_PICTURE[x.line]))));
  assert.match(says[0], /show their line's picture\. spawn ENOMEM/);
  makeShares(fs.mkdtempSync(path.join(tmp, 'empty-')), { log: (m) => says.push(m) });
  assert.match(says[1], /nothing to make/);
});

test('every build makes them, from the photos the teams uploaded', () => {
  assert.match(read('astro.config.mjs'), /'astro:build:done': \(\{ dir, logger \}\) => makeShares\(fileURLToPath\(dir\)/);
  assert.match(read('astro.config.mjs'), /integrations: \[sharePictures\]/);
  assert.match(read('scripts/deploy.sh'), /UPLOADS="\$HOME_DIR\/\$APP_NAME-uploads"\n/);
  assert.match(read('scripts/deploy.sh'), /DATA_DIR="\$DATA" UPLOADS_DIR="\$UPLOADS" SITE_ENV="\$SITE_ENV" \/bin\/sh "\$APP\/scripts\/build-pages\.sh"/);
  assert.match(read('scripts/nightly-build.sh'), /DATA_DIR="\$DATA" UPLOADS_DIR="\$APP-uploads" SITE_ENV/);
});

test('the main pages\' pictures: the right size, and a new one is a new address', async () => {
  for (const f of ['og-home.jpg', 'og-agriculture.jpg', 'og-packaging.jpg']) {
    const file = path.resolve('public', f), m = await sharp(file).metadata();
    assert.deepEqual([m.width, m.height], [1200, 630], f);
    assert.ok(fs.statSync(file).size < 150_000, f);
    assert.match(mainPicture(f), new RegExp(`^/${f.replace('.', '\\.')}\\?v=[0-9a-f]{10}$`));
  }
  const layout = read('src/layouts/SiteLayout.astro');
  assert.match(layout, /mainPicture\(ogImage\.slice\(1\)\)/);
  assert.match(layout, /<meta property="og:image" content=\{share\}>/); assert.match(layout, /<meta name="twitter:image" content=\{share\}>/);
});

test('the square logo is the logo file with clear space around it, nothing redrawn', async () => {
  const logo = await sharp(path.resolve('public/logo.png')).metadata();
  for (const [side, wide] of [[512, 432], [112, 96]]) {
    const file = path.resolve(`public/logo-${side}.png`), img = sharp(file), m = await img.metadata();
    assert.deepEqual([m.width, m.height, m.hasAlpha], [side, side, true]);
    const high = Math.round((logo.height * wide) / logo.width), left = Math.round((side - wide) / 2), top = Math.round((side - high) / 2);
    const px = await sharp(file).ensureAlpha().raw().toBuffer();
    const alpha = (x, y) => px[(y * side + x) * 4 + 3];
    for (let i = 0; i < side; i++) for (let e = 0; e < left - 1; e++) assert.equal(alpha(i, e) + alpha(i, side - 1 - e) + alpha(e, i) + alpha(side - 1 - e, i), 0, 'clear space on every side');
    // the middle, at the logo file's own size, is the logo file
    const on = (s) => s.flatten({ background: '#fff' }).raw().toBuffer();
    const back = await on(sharp(await sharp(file).extract({ left, top, width: wide, height: high }).png().toBuffer()).resize(logo.width, logo.height));
    const own = await on(sharp(path.resolve('public/logo.png')));
    const apart = back.reduce((n, v, i) => n + Math.abs(v - own[i]), 0) / own.length;
    assert.ok(apart < 4, `${side}: ${apart.toFixed(2)} of 255 apart`);
  }
  assert.match(read('src/lib/seo.ts'), /logo: \{ '@type': 'ImageObject', url: `\$\{SITE\}\/logo-512\.png`, width: 512, height: 512 \}/);
  assert.match(read('src/layouts/SiteLayout.astro'), /<link rel="icon" type="image\/png" sizes="112x112" href="\/logo-112\.png">\n<link rel="icon" type="image\/png" sizes="512x512" href="\/logo-512\.png">/);
});
