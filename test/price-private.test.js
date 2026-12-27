// Packaging prices are for our quotes only (the owner, 20 Dec 2026, WO-21). The packaging
// team keeps a "Price for our quotes" with the day it was last confirmed; the packaging team
// and the manager see it, and the quote uses it, marked "Check this price" after 30 days.
// No public answer has it: every public GET route of the wiring is asked here. The built
// pages, structured data, llms.txt and sitemap are checked by the pipeline (steps 9 and 11).
// Runs the real app on a temporary DATA_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-price-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
process.env.ADMIN_LOGIN_RATE_PER_MIN = '1000';
process.env.GENERAL_RATE_PER_MIN = '1000';
process.env.INQUIRY_RATE_PER_MIN = '1000';

const { app } = await import('../server.js');
const { withoutPrices } = await import('../lib/packaging-rules.js');
const { catalogueNote, priceToCheck, quoteLines, PRICE_FRESH_DAYS } = await import('../lib/quote-rules.js');

let server, base;
const UA = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36';
test.before(async () => { await new Promise((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => { server?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const req = (method, p, { token, body } = {}) => fetch(base + p, {
  method,
  headers: { 'User-Agent': UA, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
  body: body !== undefined ? JSON.stringify(body) : undefined,
});
const json = async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
const adminToken = async () => (await (await req('POST', '/api/admin/login', { body: { password: process.env.ADMIN_PASSWORD } })).json()).token;
async function member(admin, { name, email, role }) {
  const password = 'member-password-123';
  const r = await req('POST', '/api/admin/team', { token: admin, body: { member: { name, email, role, password } } });
  assert.equal(r.status, 200, JSON.stringify(await json(r.clone())));
  return (await (await req('POST', '/api/team/login', { body: { email, password } })).json()).token;
}
const stored = (id) => JSON.parse(fs.readFileSync(path.join(tmp, 'packaging-products.json'), 'utf8')).find((p) => p.id === id);
// prices no other number on the site has, so finding one anywhere is finding the price
const PRICE = /1,?357\.25|8,?642\.75|pricePer1000|priceConfirmed/;
const DAY = 86400000;

test('the 30-day rule: a catalogue price older than 30 days, or undated, says "Check this price"', () => {
  const now = Date.parse('2026-12-20T12:00:00Z'), ago = (days) => new Date(now - days * DAY).toISOString();
  assert.equal(PRICE_FRESH_DAYS, 30);
  assert.equal(priceToCheck(ago(29), now), false);
  assert.equal(priceToCheck(ago(30), now), false, '30 days is still fresh');
  assert.equal(priceToCheck(ago(31), now), true);
  assert.equal(priceToCheck(null, now), true, 'a price never confirmed is checked');
  assert.equal(catalogueNote(12500, ago(5), now), 'Catalogue: ETB 12,500 per 1,000');
  assert.equal(catalogueNote(12500, '2026-11-01T09:00:00Z', now), 'Catalogue: ETB 12,500 per 1,000. Check this price: last confirmed 1 November 2026.');
  assert.equal(catalogueNote(12500, null, now), 'Catalogue: ETB 12,500 per 1,000. Check this price: the day it was last confirmed is not known.');
  assert.equal(catalogueNote(null, ago(40), now), '', 'no price, no note');
  // the quote's lines carry the day to the form
  const cat = [{ id: 'b', name: 'Burger boxes', family: 'food', pricePer1000: 9000, priceConfirmed: ago(3), sizes: [] }];
  const [line] = quoteLines({ line: 'pack', product: 'Burger boxes' }, cat);
  assert.deepEqual([line.price, line.confirmed], [9, ago(3)]);
  assert.equal(quoteLines({ line: 'pack', product: 'Burger boxes' }, [{ ...cat[0], pricePer1000: null }])[0].confirmed, null);
  // the form says it, and marks it (src/scripts/team/quote.js)
  const form = fs.readFileSync(new URL('../src/scripts/team/quote.js', import.meta.url), 'utf8');
  assert.match(form, /catalogueNote\(from\.per1000, from\.confirmed\)/);
  assert.match(form, /'\/api\/packaging-products\?scope=all'/, 'the quote reads the staff list, the only one with prices');
});

test('a product without its prices: none on the product or its sizes, and nothing else lost', () => {
  // undo: the numbers before the last save, kept for "Undo" (SX-3), prices among them
  const p = { id: 'x', name: 'X', minOrder: 5000, leadTimeDays: 9, pricePer1000: 1357.25, priceConfirmed: '2026-12-01', sizes: [{ id: 's', label: 'Small', minOrder: 2000, pricePer1000: 8642.75 }], undo: { by: 'm', pricePer1000: 1357.25, sizes: [{ id: 's', pricePer1000: 8642.75 }] } };
  const out = withoutPrices(p);
  assert.doesNotMatch(JSON.stringify(out), PRICE);
  assert.deepEqual([out.minOrder, out.leadTimeDays, out.sizes[0].minOrder, out.sizes[0].label], [5000, 9, 2000, 'Small']);
  assert.equal(p.sizes[0].pricePer1000, 8642.75, 'the record itself is left alone');
  const data = fs.readFileSync(new URL('../src/lib/site-data.ts', import.meta.url), 'utf8');
  assert.match(data, /withoutPrices\(normalise\(raw\)\)/, 'the pages are built from the catalogue without prices');
});

test('no public answer carries a packaging price; the packaging team and the manager still get it', async () => {
  const admin = await adminToken();
  const pack = await member(admin, { name: 'Dawit', email: 'dawit.private@example.com', role: 'pack' });
  const manager = await member(admin, { name: 'Mesfin', email: 'mesfin.private@example.com', role: 'manager' });
  const agri = await member(admin, { name: 'Hana', email: 'hana.private@example.com', role: 'agri' });
  const url = '/api/team/packaging-products/pk_pizza/minimums';
  const set = await json(await req('POST', url, { token: pack, body: { pricePer1000: '1,357.25', prices: { small: '8,642.75' }, minOrder: 3000, leadTimeDays: 11 } }));
  assert.equal(set.product.pricePer1000, 1357.25, 'the team saving it gets it back');
  assert.ok(Date.parse(set.product.priceConfirmed), 'dated when it is set');
  assert.equal(stored('pk_pizza').sizes.find((s) => s.id === 'small').pricePer1000, 8642.75);

  // every GET route of the wiring that a visitor can ask, without signing in
  const wiring = JSON.parse(fs.readFileSync(new URL('../boxes/wiring.json', import.meta.url), 'utf8'));
  const routes = Object.values(wiring.boxes).flatMap((b) => b.routes || [])
    .filter((r) => /^GET \/[^:*]*$/.test(r) && !/^GET \/\^/.test(r))
    .map((r) => r.slice(4));
  assert.ok(routes.includes('/api/packaging-products') && routes.length > 15, `the public routes were found: ${routes.join(', ')}`);
  // (the built pages are served from dist/, which this test does not build: pipeline step 9 checks a fresh build)
  for (const r of [...routes, '/api/packaging-products?scope=nothing']) {
    const body = await (await req('GET', r)).text();
    assert.doesNotMatch(body, PRICE, `no packaging price in GET ${r}`);
  }
  const pub = (await json(await req('GET', '/api/packaging-products'))).find((p) => p.id === 'pk_pizza');
  assert.deepEqual([pub.minOrder, pub.leadTimeDays], [3000, 11], 'the smallest order and the working days are public');

  // the staff lists: the packaging team (both), the manager (all), never the admin or the agriculture team
  for (const [token, scope] of [[pack, 'team'], [pack, 'all'], [manager, 'all']]) {
    const p = (await json(await req('GET', `/api/packaging-products?scope=${scope}`, { token }))).find((x) => x.id === 'pk_pizza');
    assert.equal(p.sizes.find((s) => s.id === 'small').pricePer1000, 8642.75, `scope=${scope}`);
    assert.ok(p.priceConfirmed, `scope=${scope} has the day`);
  }
  for (const [token, scope, who] of [[admin, 'all', 'admin'], [agri, 'all', 'agriculture'], [agri, 'team', 'agriculture'], [manager, 'team', 'manager (the studio list)'], [null, 'all', 'a visitor']]) {
    const r = await req('GET', `/api/packaging-products?scope=${scope}`, { token });
    assert.ok([401, 403].includes(r.status), `${who}, scope=${scope}: ${r.status}`);
    assert.doesNotMatch(await r.text(), PRICE);
  }
  // the manager's products screen reads the priced list; the admin's setup page does not
  const store = fs.readFileSync(new URL('../src/scripts/admin/store.js', import.meta.url), 'utf8');
  assert.match(store, /packagingPriced = \(\) => cached\('packaging:priced', \(\) => api\('\/api\/packaging-products\?scope=all'\)/);
  assert.match(fs.readFileSync(new URL('../src/scripts/team/manager/products.js', import.meta.url), 'utf8'), /store\.packagingPriced\(\)/);
  assert.doesNotMatch(fs.readFileSync(new URL('../src/scripts/admin/setup.js', import.meta.url), 'utf8'), /packagingPriced|scope=all/);
});

test('the day a price was confirmed: a change or "Still right" dates it, other saves keep it', async () => {
  const admin = await adminToken();
  const pack = await member(admin, { name: 'Selam', email: 'selam.private@example.com', role: 'pack' });
  const url = '/api/team/packaging-products/pk_fries/minimums';
  const old = '2026-10-01T08:00:00.000Z';
  const backdate = () => {
    const file = path.join(tmp, 'packaging-products.json'), list = JSON.parse(fs.readFileSync(file, 'utf8'));
    list.find((p) => p.id === 'pk_fries').priceConfirmed = old;
    fs.writeFileSync(file, JSON.stringify(list));
  };
  await req('POST', url, { token: pack, body: { pricePer1000: '1,357.25' } });
  backdate();
  await req('POST', url, { token: pack, body: { leadTimeDays: 8 } });
  assert.equal(stored('pk_fries').priceConfirmed, old, 'a lead time alone does not confirm the price');
  await req('POST', url, { token: pack, body: { pricePer1000: '1,357.25' } });
  assert.equal(stored('pk_fries').priceConfirmed, old, 'the same price sent again is not a confirmation');
  const still = await json(await req('POST', url, { token: pack, body: { confirmPrice: true } }));
  assert.notEqual(still.product.priceConfirmed, old, '"Still right" dates it today');
  assert.ok(Date.now() - Date.parse(still.product.priceConfirmed) < 60_000);
  backdate();
  await req('POST', url, { token: pack, body: { pricePer1000: '1,400' } });
  assert.notEqual(stored('pk_fries').priceConfirmed, old, 'a new price is a confirmed one');
  // the product form keeps it; clearing the price clears the day
  backdate();
  const full = (await json(await req('GET', '/api/packaging-products?scope=all', { token: pack }))).find((p) => p.id === 'pk_fries');
  assert.equal((await req('POST', '/api/team/packaging-products', { token: pack, body: { product: full } })).status, 200);
  assert.equal(stored('pk_fries').priceConfirmed, old);
  await req('POST', url, { token: pack, body: { pricePer1000: '' } });
  assert.equal('priceConfirmed' in stored('pk_fries'), false, 'no price, no day');
});

test('the public pages say no price: product page, packing list, llms.txt, and the Prices screen says why', () => {
  const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const list = read('src/scripts/packing-list.js');
  assert.doesNotMatch(list, /etb\(|priceFor|Estimate|estimate\(/, 'the packing list shows smallest orders, never an estimate in money');
  assert.doesNotMatch(read('src/pages/packaging.astro'), /plEstimate/);
  assert.doesNotMatch(read('src/lib/llms.ts'), /priceFrom|etb\(|per 1,000/, 'llms.txt names the smallest order instead');
  assert.doesNotMatch(read('src/scripts/pd-live.js'), /price: 'Price'/);
  const screen = read('src/scripts/team/minimums.js');
  assert.match(screen, /'Price for our quotes, per 1,000'/);
  assert.match(screen, /confirmPrice: true/);
  assert.match(read('src/components/team/views/Minimums.astro'), /Prices are for our quotes only: they never appear on the website/);
});
