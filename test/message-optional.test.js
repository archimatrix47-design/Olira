// The message is optional on the server exactly where the form says it is (checkField in
// src/scripts/common.js). Until 19 Dec 2026 a packing list sent without a message was
// refused and lost, although the form had stopped asking for one (review board, BA-1).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-message-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
process.env.GENERAL_RATE_PER_MIN = '1000';

const { app } = await import('../server.js');
let server, base;
test.before(async () => { await new Promise((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => { server?.close(); });
const UA = 'Mozilla/5.0 (Windows NT 10.0) Chrome/140 Safari/537.36';
const send = (body) => fetch(`${base}/api/inquiry`, { method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Quiet Buyer', email: 'quiet@example.com', ...body }) });
const saved = () => { try { return JSON.parse(fs.readFileSync(path.join(tmp, 'inquiries.json'), 'utf8')); } catch { return []; } };

test('a packing list, a studio design or a chosen export product is enough without a message, and is saved', async () => {
  const product = (await (await fetch(`${base}/api/packaging-products`, { headers: { 'User-Agent': UA } })).json()).find((p) => p.sizes?.length);
  const cases = [
    ['packing list', { product: 'Packaging', line: 'pack', bundle: [{ productId: product.id, sizeId: product.sizes[0].id, qty: 500000 }] }],
    ['studio design', { product: 'Packaging', line: 'pack', design: JSON.stringify({ template: product.id, text1: 'BRAND' }) }],
    ['a named product', { product: 'Humera sesame', line: 'agri' }],
  ];
  for (const [label, body] of cases) {
    const before = saved().length;
    const r = await send(body);
    assert.equal(r.status, 200, `${label}: ${await r.clone().text()}`);
    assert.equal(saved().length, before + 1, `${label}: the enquiry is saved`);
  }
});

test('the form asks for a message wherever the server does: Other and Several products', () => {
  const form = fs.readFileSync(new URL('../src/scripts/common.js', import.meta.url), 'utf8');
  const rule = form.slice(form.indexOf('if (el.dataset.optionalWith)'), form.indexOf("if (el.name === 'volumeMt'"));
  for (const value of ['Other', 'Several products']) assert.match(rule, new RegExp(`other === '${value}'\\) return 'Tell us`), `the form lets "${value}" through without a message`);
});

test('with nothing to go on, the server still asks what the buyer needs, in words', async () => {
  const before = saved().length;
  for (const body of [
    { product: 'Packaging', line: 'pack' },
    { product: 'Packaging', line: 'pack', design: '{}' }, // an empty design says nothing
    { product: 'Packaging', line: 'pack', message: '   ' },
    { product: 'Other', line: 'agri' },
    { product: 'Several products', line: 'agri', volumeMt: '20' },
    { product: '', line: 'agri' },
  ]) {
    const r = await send(body);
    assert.equal(r.status, 400, JSON.stringify(body));
    const j = await r.json();
    assert.equal(j.field, 'message');
    assert.match(j.error, /Tell us what you need/);
  }
  assert.equal(saved().length, before, 'nothing was saved');
});
