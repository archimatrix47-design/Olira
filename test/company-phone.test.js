// SX-4: the company's numbers, which every Call and WhatsApp button dials. Two fields on the
// admin's Company details, checked by their digits (here and on the server: a number with digits
// missing is never saved), shown as visitors will see them, and a save can be undone. The numbers
// still reach a visitor only through POST /api/contact/reveal. Runs the real app on a temporary DATA_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { companyPhone } from '../lib/company-phone.js';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-cphone-'));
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
  const r = await fetch(base + p, { method, headers: { 'User-Agent': UA, Origin: base, ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = {}; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, text, ...json };
};
const stored = () => JSON.parse(fs.readFileSync(path.join(tmp, 'contact-details.json'), 'utf8'));
const digits = (s) => String(s).replace(/\D/g, '');

test('a number is read the way it is typed and checked by its digits', () => {
  const seen = (t) => companyPhone(t).shown;
  for (const t of ['0911234567', '+251 911 234 567', '251911234567', '911234567', '+251 (0)911 234 567', '00251 911 234 567']) assert.equal(seen(t), '+251 911 234 567', t);
  assert.equal(seen('011 123 4567'), '+251 11 123 4567', 'a fixed line in Addis');
  assert.equal(seen('0044 20 7946 0000'), '+44 20 7946 0000', 'another country, as typed');
  assert.match(companyPhone('+251 91 123 456').problem, /8 digits after \+251; a number in Ethiopia has 9/);
  assert.match(companyPhone('+251 911 234 5678').problem, /10 digits after \+251/);
  assert.match(companyPhone('12345').problem, /Start with \+251/);
  assert.match(companyPhone('+1 202').problem, /8 to 15/);
  assert.match(companyPhone('call 0911234567').problem, /only digits/);
  assert.equal(companyPhone('').problem, 'Type the number.');
});

test('the server refuses a number with digits missing, names it, and saves nothing', async () => {
  const a = (await call('POST', '/api/admin/login', null, { password: process.env.ADMIN_PASSWORD })).token;
  const good = { phones: ['+251 911 000 101', '+251 11 000 0102'], emails: ['info@example.com'] };
  assert.equal((await call('POST', '/api/contact-details', a, good)).status, 200);
  const main = await call('POST', '/api/contact-details', a, { ...good, phones: ['+251 911 000 10', '+251 11 000 0102'] });
  assert.equal(main.status, 400);
  assert.equal(main.field, 'phoneMain');
  assert.match(main.error, /^The main sales number: This number has 8 digits after \+251/);
  const office = await call('POST', '/api/contact-details', a, { ...good, phones: ['+251 911 000 101', '0110'] });
  assert.deepEqual([office.status, office.field], [400, 'phoneOffice']);
  assert.match(office.error, /^The office line:/);
  assert.deepEqual(stored().phones, good.phones, 'nothing was saved');
  // the old ways of writing a number still save as they are (the screen sends them spaced)
  assert.equal((await call('POST', '/api/contact-details', a, { ...good, phones: ['+251-900 00 34 56', ''] })).status, 200);
  assert.deepEqual(stored().phones, ['+251-900 00 34 56'], 'a blank office line is left out');
});

test('Undo puts back the details as they were: once, by the admin, within 15 minutes; never public', async () => {
  const a = (await call('POST', '/api/admin/login', null, { password: process.env.ADMIN_PASSWORD })).token;
  const before = { phones: ['+251 911 000 201', '+251 11 000 0202'], emails: ['sales@example.com'], address: { city: 'Addis Ababa' } };
  await call('POST', '/api/contact-details', a, before);
  const wrong = await call('POST', '/api/contact-details', a, { ...before, phones: ['+251 922 000 203'] });
  assert.equal(wrong.undo, true);
  // a visitor, a staff member or nobody cannot undo; a visitor never gets a number, before or after
  const pub = await call('GET', '/api/contact-details');
  for (const n of ['911000201', '110000202', '922000203']) assert.ok(!digits(pub.text).includes(n), `public answer leaks ${n}`);
  assert.equal((await call('POST', '/api/contact-details/undo', null, {})).status, 401);
  const back = await call('POST', '/api/contact-details/undo', a, {});
  assert.equal(back.status, 200);
  assert.deepEqual(stored().phones, before.phones);
  assert.equal(stored().address.city, 'Addis Ababa');
  assert.equal((await call('POST', '/api/contact-details/undo', a, {})).status, 409, 'once');
  const after = await call('GET', '/api/contact-details');
  assert.ok(!digits(after.text).includes('911000201'));
  // too late after 15 minutes
  await call('POST', '/api/contact-details', a, { ...before, phones: ['+251 922 000 204'] });
  const f = path.join(tmp, 'contact-details-undo.json'), u = JSON.parse(fs.readFileSync(f, 'utf8'));
  fs.writeFileSync(f, JSON.stringify({ ...u, at: new Date(Date.now() - 16 * 60000).toISOString() }));
  assert.equal((await call('POST', '/api/contact-details/undo', a, {})).status, 409);
  assert.deepEqual(stored().phones, ['+251 922 000 204']);
  // the reveal, the only way a visitor gets them, still works
  const reveal = await call('POST', '/api/contact/reveal', null, {});
  assert.equal(reveal.phones[0].href, 'tel:+251922000204');
});

test('the screen: two fields with a preview, Try it on the website and Undo after a save', () => {
  const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n'); // one line ending, whatever the checkout
  const view = read('src/components/admin/views/Company.astro'), script = read('src/scripts/admin/company.js');
  assert.match(view, /<label for="cPhoneMain">Main sales number<\/label>/);
  assert.match(view, /<label for="cPhoneOffice">Office line \(optional\)<\/label>/);
  assert.doesNotMatch(view, /id="cPhones"/, 'no more numbers on lines of one box');
  assert.match(view, />Try it on the website<\/a>/);
  assert.match(view, /id="companyUndo">Undo</);
  assert.doesNotMatch(view, /\+251 ?\d|\b0?9\d{2} ?\d{3} ?\d{3}\b/, 'no number in the page itself');
  assert.match(script, /out\.textContent = !p \? '' : p\.problem \|\| `Visitors see \$\{p\.shown\}`/);
  assert.match(script, /if \(p\?\.problem\) return fail\(\$\(input\), p\.problem\)/);
  assert.match(script, /title: 'Save without the office line\?'/);
  assert.match(script, /'\/api\/contact-details\/undo'/);
});
