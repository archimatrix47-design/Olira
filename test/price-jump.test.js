// SX-3: a price or minimum with a zero too many or too few is asked about once before it is saved,
// the save says what changed ("14,000 to 140,000"), and "Undo" puts back what was there, the day the
// price was confirmed too. Prices stay for our quotes only (WO-21). The real app on a temporary
// DATA_DIR; the screens are checked in the browser (olira-verify) and their wiring here.
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bigJump, changeWords } from '../lib/catalogue-facts.js';
import { toCsv, parseCsv } from '../lib/facts-csv.js';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-jump-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
process.env.ADMIN_LOGIN_RATE_PER_MIN = '1000';
process.env.GENERAL_RATE_PER_MIN = '1000';

const { app } = await import('../server.js');
let server, base;
const UA = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36';
test.before(async () => { await new Promise((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => { server?.close(); });
const call = async (method, p, token, body) => {
  const r = await fetch(base + p, { method, headers: { 'User-Agent': UA, ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
async function member(a, name, role) {
  const email = `${name.toLowerCase()}@example.com`, password = 'member-password-123';
  await call('POST', '/api/admin/team', a, { member: { name, email, role, password } });
  return (await call('POST', '/api/team/login', null, { email, password })).token;
}
const file = () => path.join(tmp, 'packaging-products.json');
const stored = (id) => JSON.parse(fs.readFileSync(file(), 'utf8')).find((p) => p.id === id);
const edit = (id, fn) => { const list = JSON.parse(fs.readFileSync(file(), 'utf8')); fn(list.find((p) => p.id === id)); fs.writeFileSync(file(), JSON.stringify(list)); };

test('more than twice or less than half is a jump; nothing to compare with is none', () => {
  assert.equal(bigJump(14000, 140000), true);
  assert.equal(bigJump(14000, 1400), true);
  assert.equal(bigJump(14000, 28000), false, 'twice is still believable');
  assert.equal(bigJump(14000, 7000), false, 'half too');
  assert.equal(bigJump(14000, 28001), true);
  assert.equal(bigJump(null, 140000), false);
  assert.equal(bigJump(14000, null), false, 'a price taken away is not a jump');
  assert.equal(changeWords(14000, 140000), '14,000 to 140,000');
  assert.equal(changeWords(null, 14000), 'set to 14,000');
  assert.equal(changeWords(14000, null), '14,000 removed');
});

test('both screens ask before they save a jump, and the save says what changed with Undo', () => {
  const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n'); // one line ending, whatever the checkout
  const minimums = read('src/scripts/team/minimums.js'), quote = read('src/scripts/team/quote.js');
  assert.match(minimums, /bigJump\(f\.saved\(\), READ\[f\.kind\]\(f\.input\.value\)\)/);
  assert.match(minimums, /confirmDialog\(\{ title: jumps\.length === 1 \? 'Is this number right\?'/);
  assert.match(minimums, /action: \['Undo', \(\) => undo\(undone\)\]/);
  assert.match(minimums, /\/minimums\/undo`/);
  assert.match(quote, /if \(!\(await pricesLookRight\(quote\)\)\) return;/);
  assert.match(quote, /bigJump\(ref, price\) && !asked\.has\(key\)/);
});

test('Undo puts back the numbers and the day the price was confirmed; once, by whoever saved, for 15 minutes', async () => {
  const a = (await call('POST', '/api/admin/login', null, { password: process.env.ADMIN_PASSWORD })).token;
  const dawit = await member(a, 'Dawit', 'pack'), selam = await member(a, 'Selam', 'pack'), hana = await member(a, 'Hana', 'agri');
  const url = '/api/team/packaging-products/pk_pizza/minimums';
  await call('POST', url, dawit, { pricePer1000: '14,000', minOrder: 5000, prices: { small: '9,000' } });
  const old = '2026-10-01T08:00:00.000Z';
  edit('pk_pizza', (p) => { p.priceConfirmed = old; });
  const saved = await call('POST', url, dawit, { pricePer1000: '140,000', minOrder: 50000, prices: { small: '9,000' } });
  assert.equal(saved.product.pricePer1000, 140000);
  assert.ok(!('undo' in saved.product), 'the answer has no undo record');
  // not the agriculture team, not a colleague, not nobody
  assert.equal((await call('POST', `${url}/undo`, hana, {})).status, 403);
  assert.equal((await call('POST', `${url}/undo`, selam, {})).status, 409);
  assert.equal((await call('POST', `${url}/undo`, null, {})).status, 401);
  const back = await call('POST', `${url}/undo`, dawit, {});
  assert.equal(back.status, 200);
  assert.deepEqual([back.product.pricePer1000, back.product.minOrder, back.product.sizes.find((s) => s.id === 'small').pricePer1000], [14000, 5000, 9000]);
  assert.equal(back.product.priceConfirmed, old, 'an old price does not look freshly checked');
  assert.equal(stored('pk_pizza').undo, undefined);
  assert.equal((await call('POST', `${url}/undo`, dawit, {})).status, 409, 'once');
  // after 15 minutes it is too late
  await call('POST', url, dawit, { pricePer1000: '15,000' });
  edit('pk_pizza', (p) => { p.undo.at = new Date(Date.now() - 16 * 60000).toISOString(); });
  assert.equal((await call('POST', `${url}/undo`, dawit, {})).status, 409);
  // the visitor's answer never carries the undo record or a price
  const pub = await (await fetch(`${base}/api/packaging-products`, { headers: { 'User-Agent': UA } })).text();
  assert.doesNotMatch(pub, /undo|pricePer1000|15,?000/);
});

test('a later save by anyone else, the product form or a spreadsheet, ends the Undo: it never puts back over their numbers', async () => {
  const a = (await call('POST', '/api/admin/login', null, { password: process.env.ADMIN_PASSWORD })).token;
  const hana = await member(a, 'Mekdes', 'pack'), dawit = await member(a, 'Yonas', 'pack');
  const url = '/api/team/packaging-products/pk_fries/minimums';
  // the product form: Hana saves a minimum, Yonas changes it in the product form
  await call('POST', url, hana, { minOrder: 4000 });
  const full = (await call('GET', '/api/packaging-products?scope=team', dawit));
  const form = (Array.isArray(full) ? full : Object.values(full)).find((p) => p?.id === 'pk_fries');
  assert.equal((await call('POST', '/api/team/packaging-products', dawit, { product: { ...form, minOrder: 6000 } })).status, 200);
  assert.equal(stored('pk_fries').undo, undefined, 'the product form drops it');
  const late = await call('POST', `${url}/undo`, hana, {});
  assert.equal(late.status, 409);
  assert.match(late.error, /saved again since, by you or a colleague/);
  assert.equal(stored('pk_fries').minOrder, 6000, 'Yonas\'s number stays');
  // the spreadsheet: Hana saves again, a spreadsheet changes this product's minimum
  await call('POST', url, hana, { minOrder: 4500 });
  assert.ok(stored('pk_fries').undo, 'Undo is there after her save');
  edit('pk_burger', (p) => { p.undo = { by: 'someone', at: new Date().toISOString(), minOrder: 1 }; });
  const dl = await fetch(`${base}/api/team/packaging-products/facts.csv`, { headers: { 'User-Agent': UA, Authorization: `Bearer ${dawit}` } });
  const rows = parseCsv(await dl.text());
  const row = rows.findIndex((r) => r[0] === 'pk_fries' && r[2] === '');
  rows[row][8] = '7000';
  const sheet = await call('POST', '/api/team/packaging-products/facts', dawit, { csv: toCsv(rows), apply: true });
  assert.equal(sheet.applied, true, JSON.stringify(sheet.errors));
  assert.equal(stored('pk_fries').undo, undefined, 'the spreadsheet drops it on the products it changes');
  assert.ok(stored('pk_burger').undo, 'and only on those');
  assert.equal((await call('POST', `${url}/undo`, hana, {})).status, 409);
  assert.equal(stored('pk_fries').minOrder, 7000);
  // the screen tells her what to do then
  assert.match(fs.readFileSync(new URL('../src/scripts/team/minimums.js', import.meta.url), 'utf8'), /x\.status === 409 \? ' Reload the page to see its numbers as they are now\.' : ''/);
});
