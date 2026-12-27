// "Search engines see this from tomorrow", or at the next update (WO-15): the product screens
// ask whether the nightly refresh of the pages is running, and only promise tomorrow while it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-refresh-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
process.env.ADMIN_LOGIN_RATE_PER_MIN = '1000';
process.env.GENERAL_RATE_PER_MIN = '1000';
const { app } = await import('../server.js');
const { nightlyRuns } = await import('../lib/health.js');

let server, base, token;
const req = (method, p, { token: t, body } = {}) => fetch(base + p, { method, headers: { 'User-Agent': 'Mozilla/5.0 Chrome/140', ...(t ? { Authorization: `Bearer ${t}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
test.before(async () => {
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const admin = (await (await req('POST', '/api/admin/login', { body: { password: process.env.ADMIN_PASSWORD } })).json()).token;
  await req('POST', '/api/admin/team', { token: admin, body: { member: { name: 'Pack S', email: 'pack.refresh@example.com', role: 'pack', password: 'member-password-12' } } });
  token = (await (await req('POST', '/api/team/login', { body: { email: 'pack.refresh@example.com', password: 'member-password-12' } })).json()).token;
});
test.after(() => server?.close());

test('it counts as running for two days after its last good run', () => {
  const now = Date.parse('2026-12-27T09:00:00Z');
  assert.equal(nightlyRuns({ at: '2026-12-27T01:00:00Z' }, now), true);
  assert.equal(nightlyRuns({ at: '2026-12-25T09:30:00Z' }, now), true, 'one missed night');
  assert.equal(nightlyRuns({ at: '2026-12-25T01:00:00Z' }, now), false, 'two missed nights');
  for (const s of [null, {}, { at: 'x' }, { at: '2027-01-01T00:00:00Z' }]) assert.equal(nightlyRuns(s, now), false, JSON.stringify(s));
});

test('the staff ask it, nobody else', async () => {
  assert.equal((await req('GET', '/api/team/pages-refresh')).status, 401);
  assert.deepEqual(await (await req('GET', '/api/team/pages-refresh', { token })).json(), { nightly: false }, 'never run: at the next update');
  fs.writeFileSync(path.join(tmp, 'nightly-status.json'), JSON.stringify({ at: new Date().toISOString() }));
  assert.deepEqual(await (await req('GET', '/api/team/pages-refresh', { token })).json(), { nightly: true });
});

test('both product screens say it beside Save, and promise nothing before they know', async () => {
  for (const [view, js] of [['AgriProducts', 'agri-products'], ['PackProducts', 'pack-products']]) {
    const html = fs.readFileSync(new URL(`../src/components/team/views/${view}.astro`, import.meta.url), 'utf8');
    assert.match(html, /<p class="hint" data-pages-refresh>Search engines see this at the next update\.<\/p>\s*<div class="a-actions a-savebar">/, view);
    assert.match(fs.readFileSync(new URL(`../src/scripts/team/${js}.js`, import.meta.url), 'utf8'), /^\s+pagesRefresh\(\);$/m, js);
  }
  // it stands outside a field, so it needs the small grey look of a hint by name
  // an explanation is small and grey wherever it stands, not only inside a field (31 were not, 27 Dec 2026)
  assert.match(fs.readFileSync(new URL('../src/styles/admin.css', import.meta.url), 'utf8'), /(^|\n)\.hint, \.a-field \.hint \{ font-size: \.8125rem; color: var\(--ink-2\)/);
});

test('the line follows the answer, and stays careful when there is none', async (t) => {
  const { pagesRefresh, REFRESH_LINE } = await import('../src/scripts/team/pages-refresh.js');
  const el = { textContent: '' };
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(answer), { status, headers: { 'Content-Type': 'application/json' } }));
  globalThis.document ||= {}; globalThis.document.querySelectorAll = () => [el];
  let answer = { nightly: true }, status = 200;
  await pagesRefresh(); assert.equal(el.textContent, 'Search engines see this from tomorrow.');
  answer = { nightly: false }; await pagesRefresh(); assert.equal(el.textContent, REFRESH_LINE.update);
  answer = { error: 'x' }; status = 500; await pagesRefresh(); assert.equal(el.textContent, 'Search engines see this at the next update.');
});
