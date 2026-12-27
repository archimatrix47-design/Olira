// The sitemap's dates (WO-15): each page carries the day its product was last saved, so the
// agriculture products now keep that day, as the packaging products do. The built sitemap
// itself is read by the pipeline (step 9).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-sitemap-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
process.env.ADMIN_LOGIN_RATE_PER_MIN = '1000';
process.env.GENERAL_RATE_PER_MIN = '1000';
const { app } = await import('../server.js');

let server, base, token;
const req = (method, p, { token: t, body } = {}) => fetch(base + p, { method, headers: { 'User-Agent': 'Mozilla/5.0 Chrome/140', ...(t ? { Authorization: `Bearer ${t}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
test.before(async () => {
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const admin = (await (await req('POST', '/api/admin/login', { body: { password: process.env.ADMIN_PASSWORD } })).json()).token;
  await req('POST', '/api/admin/team', { token: admin, body: { member: { name: 'Agri S', email: 'agri.sitemap@example.com', role: 'agri', password: 'member-password-12' } } });
  token = (await (await req('POST', '/api/team/login', { body: { email: 'agri.sitemap@example.com', password: 'member-password-12' } })).json()).token;
});
test.after(() => server?.close());
const stored = () => JSON.parse(fs.readFileSync(path.join(tmp, 'products.json'), 'utf8'));
const recent = (iso) => Math.abs(Date.now() - Date.parse(iso)) < 60000;

test('a save dates its own product, and no other', async () => {
  const p = stored()[0];
  assert.equal(p.updatedAt, undefined, 'the defaults carry no date');
  assert.equal((await req('POST', '/api/products', { token, body: { product: { ...p, updatedAt: '2020-01-01T00:00:00Z' } } })).status, 200);
  const list = stored();
  assert.ok(recent(list.find((x) => x.id === p.id).updatedAt), 'the server\'s own clock, not the form\'s');
  assert.equal(list.filter((x) => x.updatedAt).length, 1);
  await req('POST', '/api/products/order', { token, body: { ids: list.map((x) => x.id).reverse() } });
  assert.equal(stored().filter((x) => x.updatedAt).length, 1, 'a new order is not a new product text');
  const pub = await (await req('GET', '/api/products')).json();
  assert.ok(pub.every((x) => !('updatedAt' in x)), 'the public list does without it, as packaging\'s does');
});

test('an imported spreadsheet dates the products it changed', async () => {
  const csv = await (await req('GET', '/api/products/facts.csv', { token })).text();
  const lines = csv.split('\r\n'), i = lines.findIndex((l) => l.startsWith('ethiopian-coffee,'));
  lines[i] = lines[i].replace('5 MT', '7 MT');
  const r = await (await req('POST', '/api/products/facts', { token, body: { csv: lines.join('\r\n'), apply: true } })).json();
  assert.equal(r.applied, true, JSON.stringify(r));
  const list = stored();
  assert.ok(recent(list.find((x) => x.id === 'ethiopian-coffee').updatedAt));
  assert.equal(list.find((x) => x.id === 'premium-spices').updatedAt, undefined);
});

test('the sitemap has no priorities and no "today" on every page', () => {
  const src = fs.readFileSync(new URL('../src/pages/sitemap.xml.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /priority:|<priority>|new Date\(/);
  assert.match(src, /loc: agriUrl\(p\), saved: savedDay\(p\)/);
  assert.match(src, /loc: packUrl\(p\), saved: savedDay\(packagingSaves\[p\.id\]\)/);
  assert.match(src, /\$\{p\.saved \? `/, 'no date at all when none is known');
});
