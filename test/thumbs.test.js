// Small copies of catalogue photos: only catalogue photos, only the set widths,
// made once and kept until the photo changes; anything else is a 404.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import sharp from 'sharp';
import { thumbUrl, thumbSet, thumbSrcset } from '../lib/thumb-url.js';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-thumbs-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
const { app } = await import('../server.js');

let server, base;
test.before(async () => { await new Promise((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => server?.close());

test('thumbnail addresses only for catalogue photos at the set widths (self-check)', () => {
  assert.equal(thumbUrl('/products/photos/coffee.webp', 120), '/thumb/120/products/photos/coffee.webp');
  assert.equal(thumbUrl('/uploads/packaging/bag-light-1.webp', 480), '/thumb/480/uploads/packaging/bag-light-1.webp');
  assert.equal(thumbUrl('/logo.png', 120), '/logo.png', 'not a catalogue photo: unchanged');
  assert.equal(thumbUrl('/products/photos/coffee.webp', 130), '/products/photos/coffee.webp', 'not a set width: unchanged');
  assert.equal(thumbUrl(null, 120), null);
  assert.equal(thumbSet('/products/photos/coffee.webp', 56), '/thumb/120/products/photos/coffee.webp 1x, /thumb/120/products/photos/coffee.webp 2x');
  assert.equal(thumbSrcset('/products/photos/coffee.webp'), '/thumb/240/products/photos/coffee.webp 240w, /thumb/480/products/photos/coffee.webp 480w, /thumb/640/products/photos/coffee.webp 640w, /thumb/960/products/photos/coffee.webp 800w');
  assert.equal(thumbSrcset('/logo.png'), null, 'not a catalogue photo: no srcset');
  assert.equal(thumbSet('/logo.png', 56), null);
});

test('a catalogue photo comes back as a small WebP, made once and kept', async () => {
  const r = await fetch(`${base}/thumb/120/products/photos/coffee.webp`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/webp');
  const buf = Buffer.from(await r.arrayBuffer());
  const meta = await sharp(buf).metadata();
  assert.equal(meta.width, 120);
  assert.ok(buf.length < fs.statSync(path.join(process.cwd(), 'public/products/photos/coffee.webp')).size / 5, 'much smaller than the photo');
  const cached = path.join(tmp, 'thumbs', '120', 'products__photos__coffee.webp.webp');
  assert.ok(fs.existsSync(cached), 'kept in DATA_DIR/thumbs');
  const t = fs.statSync(cached).mtimeMs;
  assert.equal((await fetch(`${base}/thumb/120/products/photos/coffee.webp`)).status, 200);
  assert.equal(fs.statSync(cached).mtimeMs, t, 'not made again');
});

// WO-16: the same address, a lighter file for a browser that reads AVIF
test('a browser that reads AVIF gets it from its second visit on, about half the weight', async () => {
  const url = `${base}/thumb/960/products/photos/spices.webp`, ask = (accept) => fetch(url, { headers: accept ? { Accept: accept } : {} });
  const CHROME = 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8';
  const first = await ask(CHROME);
  assert.equal(first.headers.get('content-type'), 'image/webp', 'nobody waits for the slow format');
  assert.match(first.headers.get('vary') || '', /Accept/, 'a shared cache keeps the two apart');
  const webp = Buffer.from(await first.arrayBuffer());
  const file = path.join(tmp, 'thumbs', '960', 'products__photos__spices.webp.avif');
  for (let i = 0; i < 200 && !fs.existsSync(file); i++) await new Promise((r) => setTimeout(r, 50));
  const second = await ask(CHROME), avif = Buffer.from(await second.arrayBuffer());
  assert.equal(second.headers.get('content-type'), 'image/avif');
  const m = await sharp(avif).metadata();
  assert.deepEqual([m.width, m.height], [800, 600], 'whole, never enlarged');
  assert.ok(avif.length < 60_000 && avif.length < webp.length * 0.65, `${avif.length} of ${webp.length}`);
  const old = await ask('image/webp,*/*');
  assert.equal(old.headers.get('content-type'), 'image/webp', 'a browser that does not read it never gets it');
  assert.equal((await ask('')).headers.get('content-type'), 'image/webp');
});

test('a product page asks for its photo before anything else', () => {
  const page = fs.readFileSync(new URL('../src/components/site/ProductPage.astro', import.meta.url), 'utf8');
  assert.match(page, /<link slot="head" rel="preload" as="image" href=\{p\.image\} imagesrcset=\{thumbSrcset\(p\.image\) \|\| undefined\} imagesizes=\{thumbSrcset\(p\.image\) \? PHOTO_SIZES : undefined\} fetchpriority="high">/);
  assert.match(page, /srcset=\{thumbSrcset\(p\.image\) \|\| undefined\} sizes=\{PHOTO_SIZES\}/, 'the same sizes, or a browser loads two');
});

test('anything else is a 404', async () => {
  for (const p of [
    '/thumb/130/products/photos/coffee.webp',     // not a set width
    '/thumb/120/products/photos/missing.webp',    // no such photo
    '/thumb/120/logo.png',                         // not a catalogue folder
    '/thumb/120/products/photos/..%2F..%2Fserver.js',
    '/thumb/120/uploads/packaging/..%2F..%2Fteam.json',
    '/thumb/99999/products/photos/coffee.webp',
  ]) {
    const r = await fetch(base + p);
    assert.equal(r.status, 404, p);
    assert.notEqual(r.headers.get('content-type'), 'image/webp', p);
  }
});

/** A real PNG of one clear colour, one bit a pixel: large to open, quick to make (the other tests run beside this one). */
function clearPng(width, height) {
  const crc = (buf) => { let c = ~0; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]); return Buffer.concat([u32(data.length), body, u32(crc(body))]); };
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', Buffer.concat([u32(width), u32(height), Buffer.from([1, 3, 0, 0, 0])])),
    chunk('PLTE', Buffer.from([0x18, 0x60, 0x78])), chunk('tRNS', Buffer.from([0])),
    chunk('IDAT', zlib.deflateSync(Buffer.alloc((Math.ceil(width / 8) + 1) * height), { level: 1 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('a picture over 50 megapixels is never opened to make a small copy', async () => {
  const dir = path.join(process.env.UPLOADS_DIR, 'packaging');
  fs.mkdirSync(dir, { recursive: true });
  const big = clearPng(8000, 6500); // 52 megapixels in a small file
  fs.writeFileSync(path.join(dir, 'enormous.png'), big);
  const r = await fetch(`${base}/thumb/120/uploads/packaging/enormous.png`, { redirect: 'manual' });
  assert.equal(r.status, 302, 'the page is sent to the photo itself');
  assert.equal(r.headers.get('location'), '/uploads/packaging/enormous.png');
  assert.ok(!fs.existsSync(path.join(tmp, 'thumbs', '120', 'uploads__packaging__enormous.png.webp')));
  // the packaging photo checks stand on their own too, without the check in the upload route before them
  const { isTransparentCutout, backgroundOf, sameShotScore } = await import('../lib/packaging.js');
  const small = await sharp({ create: { width: 80, height: 60, channels: 3, background: '#ffffff' } }).png().toBuffer();
  await assert.rejects(backgroundOf(big), /pixel limit/);
  await assert.rejects(sameShotScore(small, big), /pixel limit/);
  await assert.rejects(isTransparentCutout(big), /pixel limit/);
  assert.equal(await isTransparentCutout(clearPng(80, 60)), true, 'the same picture, small, is read');
  assert.equal((await backgroundOf(small)).tone, 'light', 'an ordinary photo is read as before');
});

test('in development the pages reach the API server for small photos too, or every card shows a broken image', () => {
  assert.match(thumbUrl('/products/photos/pulses.webp', 480), /^\/thumb\//, 'the cards ask /thumb/ for their photos');
  const config = fs.readFileSync(new URL('../astro.config.mjs', import.meta.url), 'utf8');
  for (const p of ['/api', '/thumb']) assert.match(config, new RegExp(`'${p}':\\s*\\{\\s*target: 'http://localhost:3000'`), `the dev server passes ${p} on to the API server`);
});
