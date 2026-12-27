// "Name buyers search for" (WO-15): the export team's own words for the title and the
// text of a search result. Empty, nothing changes; filled in, only those two lines do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { packTitle, agriTitle, agriLead } from '../src/lib/meta-text.js';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-search-name-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
process.env.ADMIN_LOGIN_RATE_PER_MIN = '1000';
process.env.GENERAL_RATE_PER_MIN = '1000';
const { app } = await import('../server.js');
const { SEARCH_NAME_MAX } = await import('../lib/agri-products.js');

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const listOf = (j) => (Array.isArray(j) ? j : j.products);
const EXPORTS = listOf(JSON.parse(read('data/products.json'))), PACK = listOf(JSON.parse(read('data/packaging-products.json')));

let server, base, token;
test.before(async () => {
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const admin = (await (await req('POST', '/api/admin/login', { body: { password: process.env.ADMIN_PASSWORD } })).json()).token;
  await req('POST', '/api/admin/team', { token: admin, body: { member: { name: 'Agri S', email: 'agri.search@example.com', role: 'agri', password: 'member-password-12' } } });
  token = (await (await req('POST', '/api/team/login', { body: { email: 'agri.search@example.com', password: 'member-password-12' } })).json()).token;
});
test.after(() => server?.close());
const req = (method, p, { token: t, body } = {}) => fetch(base + p, { method, headers: { 'User-Agent': 'Mozilla/5.0 Chrome/140', ...(t ? { Authorization: `Bearer ${t}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
const save = async (product) => { const r = await req('POST', '/api/products', { token, body: { product } }); return { status: r.status, ...(await r.json()) }; };
const P = { id: 'b9-natural-sesame', name: 'B9 Natural Sesame', category: 'Sesame', description: 'A test product.' };

test('every product page has its own title, 60 characters at most', () => {
  const titles = [...EXPORTS.map(agriTitle), ...PACK.map((p) => packTitle(p.name))];
  assert.equal(titles.length, EXPORTS.length + PACK.length);
  assert.equal(new Set(titles).size, titles.length, 'no two the same');
  for (const t of titles) assert.ok(t.length <= 60, `${t} (${t.length})`);
});

test('the search name makes the title, and an empty one changes nothing', () => {
  for (const p of EXPORTS) assert.equal(agriTitle({ ...p, searchName: '' }), agriTitle(p));
  assert.equal(agriTitle({ ...P, searchName: 'White Humera sesame seeds' }), 'White Humera sesame seeds from Ethiopia | Olira Agro');
  assert.equal(agriTitle({ ...P, searchName: 'Ethiopian white sesame seeds' }), 'Ethiopian white sesame seeds | Olira Agro');
  assert.ok(agriTitle({ ...P, searchName: 'x'.repeat(SEARCH_NAME_MAX) }).length <= 60, 'the longest one still fits');
  assert.equal(agriLead(P), 'B9 Natural Sesame from Ethiopia');
  assert.equal(agriLead({ ...P, searchName: 'White sesame' }), 'White sesame from Ethiopia');
  assert.equal(agriLead({ ...P, searchName: 'Ethiopian white sesame' }), 'Ethiopian white sesame');
});

test('only the title and the search text use it: the page keeps the product\'s name', () => {
  const page = read('src/pages/agriculture/[slug].astro');
  assert.match(page, /title=\{agriTitle\(p\)\}/);
  assert.match(page, /metaDescription=\{clipDescription\(`\$\{agriLead\(p\)\}/);
  assert.doesNotMatch(page, /searchName/, 'nowhere else on the page');
  for (const f of ['src/components/site/ProductPage.astro', 'src/lib/seo.ts', 'src/lib/llms.ts', 'src/pages/agriculture.astro']) assert.doesNotMatch(read(f), /searchName/, f);
});

test('the team saves it: one line, short, its own, and kept by a form that leaves it out', async () => {
  let r = await save({ ...P, id: undefined, searchName: '  White\nHumera   sesame ' });
  assert.equal(r.product.id, P.id, 'a new product gets its id from its name');
  assert.equal(r.product.searchName, 'White Humera sesame');
  r = await save({ ...P, description: 'Changed.' });
  assert.equal(r.product.searchName, 'White Humera sesame', 'kept');
  r = await save({ ...P, searchName: 'x'.repeat(SEARCH_NAME_MAX + 1) });
  assert.equal(r.status, 400); assert.equal(r.field, 'searchName');
  r = await save({ ...P, id: undefined, name: 'B9 Other', searchName: 'white humera sesame' });
  assert.equal(r.status, 400, 'two pages with one title would compete'); assert.match(r.error, /B9 Natural Sesame already uses that name/);
  r = await save({ ...P, searchName: '' });
  assert.ok(!('searchName' in r.product), 'cleared, and no empty field left behind');
});

test('the team\'s form shows it, sends it and shows the server\'s refusal beside it', () => {
  const view = read('src/components/team/views/AgriProducts.astro'), js = read('src/scripts/team/agri-products.js');
  assert.match(view, /<label for="pSearchName">Name buyers search for \(optional\)<\/label>/);
  assert.match(view, new RegExp(`name="searchName" maxlength="${SEARCH_NAME_MAX}"`));
  assert.match(js, /searchName: field\('searchName'\)\.value\.trim\(\)/);
  assert.match(js, /field\('searchName'\)\.value = p\.searchName \|\| ''/);
  assert.match(js, /x\.field === 'searchName'/);
});
