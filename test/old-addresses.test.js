// The WordPress site that stood on this domain is still listed by search engines and
// assistants (work order WO-2). Every old address must reach the page that replaced it in
// one step, the placeholder pages must answer "gone for good", and nothing else may change:
// an unknown address is still not found, and no address can send a visitor to another site.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-old-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';

const { MOVED, GONE, PICTURES } = await import('../lib/old-addresses.js');
const { app } = await import('../server.js');
let server, port;
test.before(async () => { await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); }); port = server.address().port; });
test.after(() => { server?.close(); });

/** One request, redirects not followed, the path sent exactly as written. */
const ask = (url, method = 'GET') => new Promise((resolve, reject) => {
  http.request({ host: '127.0.0.1', port, path: url, method }, (res) => {
    const chunks = []; res.on('data', (c) => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, to: res.headers.location, body: Buffer.concat(chunks).toString('utf8') }));
  }).on('error', reject).end();
});

// the list as the owner approved it, written out again: an entry that is dropped or changed fails here
const APPROVED = {
  '/our-farm': '/agriculture/#specTitle', '/farm': '/agriculture/#specTitle', '/processes': '/agriculture/#specTitle',
  '/quality-assurance': '/agriculture/#specTitle', '/about-us': '/agriculture/#specTitle',
  '/our-produce': '/agriculture/', '/sesame-seeds-processing-and-export': '/agriculture/', '/products': '/agriculture/',
  '/product-application': '/agriculture/cleaned-natural-sesame-seeds/', '/pulses-and-spices': '/agriculture/pulses-legumes/',
  '/spices': '/agriculture/premium-spices/', '/coffee': '/agriculture/ethiopian-coffee/',
  '/contact-us': '/agriculture/#contact', '/contact': '/agriculture/#contact',
};
const APPROVED_GONE = ['/testimonial', '/blog-post/olira-agro-industry', '/2024/01/31/hello-world', '/author/admin', '/category/uncategorized'];
const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
const DIST = path.join(ROOT, 'dist');

test('every old address moves for good to its new page in one step, with and without the last slash', async () => {
  assert.deepEqual(MOVED, APPROVED);
  for (const [from, to] of Object.entries(APPROVED)) for (const url of [from, `${from}/`]) {
    const r = await ask(url);
    assert.equal(r.status, 301, url);
    assert.equal(r.to, to, url);
  }
  assert.equal((await ask('/our-farm/', 'HEAD')).status, 301, 'a search engine that only asks for the headers');
});

test('the old share picture leads to the new one, which is there', async () => {
  assert.deepEqual(PICTURES, { '/og-image.png': '/og-home.jpg', '/og-image.webp': '/og-home.jpg' });
  for (const [from, to] of Object.entries(PICTURES)) {
    const r = await ask(`${from}?v=2`);
    assert.equal(r.status, 301, from); assert.equal(r.to, to, 'and nothing of the visitor\'s address goes along');
    assert.ok(fs.existsSync(path.join(ROOT, 'public', to)), `public${to}`);
    assert.equal(fs.existsSync(path.join(ROOT, 'public', from)), false, `${from}: the old file is gone`);
  }
});

test('the old placeholder pages are gone for good, with the normal not-found page', async () => {
  assert.deepEqual([...GONE], APPROVED_GONE);
  for (const from of APPROVED_GONE) for (const url of [from, `${from}/`]) {
    const r = await ask(url);
    assert.equal(r.status, 410, url);
    assert.equal(r.to, undefined, url);
    if (fs.existsSync(path.join(DIST, '404.html'))) assert.match(r.body, /We could not find that page/, url);
  }
});

test('every target is a page of this site, with its place on the page', (t) => {
  const products = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'products.json'), 'utf8'));
  const ids = new Set((Array.isArray(products) ? products : products.products).map((p) => p.id));
  const agriculture = fs.readFileSync(path.join(ROOT, 'src', 'pages', 'agriculture.astro'), 'utf8');
  for (const to of new Set(Object.values(MOVED))) {
    const [page, anchor] = to.split('#');
    const product = page.match(/^\/agriculture\/([a-z0-9-]+)\/$/)?.[1];
    if (product) assert.ok(ids.has(product), `${to}: the catalogue has no product with that address`);
    else assert.equal(page, '/agriculture/', to);
    if (anchor) assert.ok(agriculture.includes(`id="${anchor}"`), `${to}: the agriculture page has no #${anchor}`);
  }
  if (!fs.existsSync(path.join(DIST, 'index.html'))) return t.skip('no built site (npm run build): checked against the source only');
  for (const to of new Set(Object.values(MOVED))) {
    const [page, anchor] = to.split('#');
    const file = path.join(DIST, page, 'index.html');
    assert.ok(fs.existsSync(file), `${to} is not in the build`);
    if (anchor) assert.ok(fs.readFileSync(file, 'utf8').includes(`id="${anchor}"`), `${to}: no #${anchor} in the built page`);
  }
});

test('nothing else changes: unknown addresses are not found, and a visitor cannot steer the answer', async () => {
  for (const url of ['/our-farms/', '/contact-us/more/', '/products/none.webp', '/Contact-Us/', '/our-farm//', '/category/', '/2024/', '//our-farm/']) {
    const r = await ask(url);
    assert.equal(r.status, 404, url);
    assert.equal(r.to, undefined, url);
  }
  for (const url of ['/contact-us/?to=https://elsewhere.example/', '/coffee?next=//elsewhere.example', '/spices/?utm_source=old#x']) {
    const r = await ask(url);
    assert.equal(r.status, 301, url);
    assert.ok(Object.values(APPROVED).includes(r.to), `${url} went to ${r.to}`);
  }
  for (const to of Object.values(MOVED)) assert.match(to, /^\/agriculture\//, 'a place on this site, never another address');
});
