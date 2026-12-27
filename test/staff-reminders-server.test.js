// WO-12 through the real app, with a pretend mail server on this computer: handing over sends
// exactly one email to the right person (one per person for many), "anything new?" counts only
// what each may see, and every new route checks the role on the server.
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeSmtp } from './fake-smtp.js';

const smtp = await fakeSmtp();
for (const key of ['NODE_ENV', 'PORT', 'SMTP_FROM_NAME', 'CORS_ORIGINS', 'SITE_URL', 'SITE_ENV', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) process.env[key] = '';
// every mail setting given, so nothing comes from a .env: only the pretend server is reached
Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_USER: 'robot@example.com', SMTP_PASSWORD: 'pretend', RECIPIENT_EMAIL: 'inbox@example.com' });
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-remind-srv-'));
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
test.after(async () => { server?.close(); await smtp.close(); });
const call = async (method, p, token, body) => {
  const r = await fetch(base + p, { method, headers: { 'User-Agent': UA, ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
const admin = async () => (await call('POST', '/api/admin/login', null, { password: process.env.ADMIN_PASSWORD })).token;
async function member(a, name, role) {
  const email = `${name.toLowerCase()}@example.com`, password = 'member-password-123';
  const m = (await call('POST', '/api/admin/team', a, { member: { name, email, role, password } })).member;
  return { ...m, email, token: (await call('POST', '/api/team/login', null, { email, password })).token };
}
const listed = () => JSON.parse(fs.readFileSync(path.join(tmp, 'inquiries.json'), 'utf8'));
async function arrive(product, line, message = 'A price, please.') {
  await call('POST', '/api/inquiry', null, { name: 'Test Buyer', email: 'buyer@example.com', message, product, line });
  return listed()[0];
}
const settle = () => new Promise((r) => setTimeout(r, 400)); // the email leaves after the answer
const handed = (to) => smtp.mails.filter((m) => m.to.includes(to) && /handed you/.test(m.subject));

let a, abebe, dawit, hana, boss;
test.before(async () => {
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  a = await admin();
  abebe = await member(a, 'Abebe', 'agri');
  dawit = await member(a, 'Dawit', 'agri');
  hana = await member(a, 'Hana', 'pack');
  boss = await member(a, 'Meron', 'manager');
});

test('handing over sends exactly one email, to the right person, with the request, the time left and a link', async () => {
  const rec = await arrive('Humera sesame', 'agri', 'Forty tons of sesame to Mersin, shipment in March.');
  await settle();
  smtp.clear();
  assert.equal((await call('POST', `/api/team/inquiries/${rec.id}`, boss.token, { assign: abebe.id })).status, 200);
  await settle();
  assert.equal(smtp.mails.length, 1, 'one email in all');
  const [mail] = handed(abebe.email);
  assert.deepEqual(mail.to, [abebe.email]);
  assert.equal(mail.subject, 'Meron handed you an enquiry: Humera sesame');
  assert.match(mail.body, /Forty tons of sesame to Mersin/);
  assert.match(mail.body, /buyer not contacted yet: (Today by|[A-Z][a-z]{2} \d+ [A-Z][a-z]{2}, by) \d\d:\d\d/);
  assert.match(mail.body, new RegExp(`/team/agriculture/#inbox\\?lead=${rec.id}`));

  // taking one yourself, or a team member accepting, sends none
  smtp.clear();
  const other = await arrive('Pulses', 'agri');
  await settle();
  smtp.clear();
  await call('POST', `/api/team/inquiries/${other.id}`, boss.token, { assign: 'me' });
  await call('POST', `/api/team/inquiries/${other.id}`, boss.token, { assign: 'none' });
  await call('POST', `/api/team/inquiries/${other.id}`, dawit.token, { assign: 'me' });
  await settle();
  assert.equal(smtp.mails.length, 0);
});

test('many handed out at once: one email per person; a client who telephoned is handed over like any other', async () => {
  const ids = [];
  for (const p of ['Sesame A', 'Sesame B', 'Sesame C']) ids.push((await arrive(p, 'agri')).id);
  // a client who telephoned, written down by the manager: no email address
  const phoned = await call('POST', '/api/team/new-enquiry', boss.token, { line: 'agri', name: 'Walk-in Client', phone: '0911 000 000', product: 'Pulses', note: 'Came to the office asking about pulses.', way: 'visit' });
  assert.equal(phoned.status, 200, JSON.stringify(phoned));
  await settle();
  smtp.clear();
  assert.equal((await call('POST', '/api/team/hand-out', boss.token, { ids: [...ids, phoned.inquiry.id], to: dawit.id })).status, 200);
  await settle();
  assert.equal(smtp.mails.length, 1);
  assert.equal(smtp.mails[0].subject, 'Meron handed you 4 enquiries');
  assert.deepEqual(smtp.mails[0].to, [dawit.email]);
  assert.match(smtp.mails[0].body, /Walk-in Client/);
  // written down by the manager for Hana: she hears of it as of any hand-over
  smtp.clear();
  assert.equal((await call('POST', '/api/team/new-enquiry', boss.token, { line: 'pack', name: 'Fair Visitor', phone: '0911 000 002', product: 'Pizza boxes', note: 'Met at the fair.', way: 'fair', holder: hana.id })).status, 200);
  await settle();
  assert.deepEqual(smtp.mails.map((m) => [m.to, m.subject]), [[[hana.email], 'Meron handed you an enquiry: Pizza boxes']]);
  // back to nobody: no email
  smtp.clear();
  await call('POST', '/api/team/hand-out', boss.token, { ids, to: 'none' });
  await settle();
  assert.equal(smtp.mails.length, 0);
});

test('the admin\'s one switch stops the hand-over email too', async () => {
  const rec = await arrive('Coffee', 'agri');
  await settle();
  smtp.clear();
  assert.equal((await call('POST', '/api/admin/reminders', a, { on: false })).on, false);
  await call('POST', `/api/team/inquiries/${rec.id}`, boss.token, { assign: abebe.id });
  await settle();
  assert.equal(smtp.mails.length, 0);
  assert.equal((await call('POST', '/api/admin/reminders', a, { on: true })).on, true);
  assert.deepEqual(await call('GET', '/api/admin/reminders', a), { status: 200, on: true, lastRun: null, problem: null, failures: [] });
  // what the cron job noted: the admin's screen names it
  fs.writeFileSync(path.join(tmp, 'reminders-sent.json'), JSON.stringify({ lastRun: '2027-01-04T10:30:00.000Z', problem: 'no_mail_account', failures: [{ to: ['abebe@exmaple.com'], error: 'Recipient address rejected' }], told: {}, 'waited:x': '2027-01-04T10:30:00.000Z' }));
  const r = await call('GET', '/api/admin/reminders', a);
  assert.equal(r.problem, 'no_mail_account');
  assert.deepEqual(r.failures, [{ to: ['abebe@exmaple.com'], error: 'Recipient address rejected' }]);
  assert.ok(!('waited:x' in r) && !('told' in r), 'only what the screen shows');
  fs.rmSync(path.join(tmp, 'reminders-sent.json'));
});

test('anything new: a small count of what each may see, from the moment the list was loaded', async () => {
  const since = (await call('GET', '/api/team/inquiries', abebe.token)).at;
  assert.ok(Date.parse(since), 'the list says when it was loaded');
  const news = async (t) => call('GET', `/api/team/news?since=${encodeURIComponent(since)}`, t);
  assert.equal((await news(abebe.token)).fresh, 0);
  await new Promise((r) => setTimeout(r, 5));
  await arrive('Niger seed', 'agri');
  assert.equal((await news(abebe.token)).fresh, 1);
  assert.equal((await news(boss.token)).fresh, 1);
  assert.equal((await news(hana.token)).fresh, 0, 'packaging hears nothing of agriculture');
  const r = await news(abebe.token);
  assert.deepEqual(Object.keys(r).sort(), ['at', 'fresh', 'status', 'toAccept'], 'numbers only, no names');
  assert.ok(r.toAccept >= 1);
  // one moved to packaging is new to packaging
  const moved = listed()[0];
  await call('POST', `/api/team/inquiries/${moved.id}`, abebe.token, { assign: 'me' });
  await call('POST', `/api/team/inquiries/${moved.id}/move`, abebe.token, { to: 'pack' });
  assert.equal((await news(hana.token)).fresh, 1);
  // one Abebe wrote down himself is not news to him
  const before = (await news(abebe.token)).fresh;
  assert.equal((await call('POST', '/api/team/new-enquiry', abebe.token, { line: 'agri', name: 'Phoned Client', phone: '0911 000 001', product: 'Sesame', note: 'Rang about sesame.', way: 'call' })).status, 200);
  assert.equal((await news(abebe.token)).fresh, before);
  assert.equal((await news(dawit.token)).fresh, before + 1);
});

test('each new route checks the role on the server', async () => {
  for (const [m, p, b] of [['GET', '/api/team/news?since=2026-01-01'], ['GET', '/api/team/reminders'], ['POST', '/api/team/reminders', { morning: false }]]) {
    assert.equal((await call(m, p, null, b)).status, 401, `nobody ${p}`);
    assert.ok([401, 403].includes((await call(m, p, a, b)).status), `admin ${p}`);
  }
  for (const [m, p, b] of [['GET', '/api/admin/reminders'], ['POST', '/api/admin/reminders', { on: false }]]) {
    assert.equal((await call(m, p, null, b)).status, 401, `nobody ${p}`);
    for (const t of [abebe.token, boss.token]) assert.ok([401, 403].includes((await call(m, p, t, b)).status), `staff ${p}`);
  }
  assert.equal((await call('GET', '/api/admin/reminders', a)).on, true, 'the switch was not touched');
  // each person switches their own morning email, and only that
  assert.equal((await call('POST', '/api/team/reminders', abebe.token, { morning: 'no' })).status, 400);
  assert.equal((await call('POST', '/api/team/reminders', abebe.token, { morning: false })).morning, false);
  assert.equal((await call('GET', '/api/team/reminders', abebe.token)).morning, false);
  assert.equal((await call('GET', '/api/team/reminders', dawit.token)).morning, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'reminders.json'), 'utf8')).morningOff, [abebe.id]);
  // Dawit's choice does not change Abebe's, and the other way round
  await call('POST', '/api/team/reminders', dawit.token, { morning: false });
  await call('POST', '/api/team/reminders', abebe.token, { morning: true });
  assert.equal((await call('GET', '/api/team/reminders', dawit.token)).morning, false);
  assert.equal((await call('GET', '/api/team/reminders', abebe.token)).morning, true);
});
