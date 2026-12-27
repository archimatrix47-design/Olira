// WO-30: the accountant starts with nothing. The rule stands in one place (worksEnquiries in
// lib/staff-accounts.js), and it is proven here by walking every route of the running app with an
// accountant's token: refused everywhere, except on the few routes listed below. The real server on
// a temporary data folder, with a pretend mail server on this computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fakeSmtp } from './fake-smtp.js';

const smtp = await fakeSmtp();
for (const key of ['NODE_ENV', 'PORT', 'SMTP_FROM_NAME', 'CORS_ORIGINS', 'SITE_URL', 'SITE_ENV', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) process.env[key] = '';
Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_USER: 'robot@example.com', SMTP_PASSWORD: 'pretend', RECIPIENT_EMAIL: 'inbox@example.com' });
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-accountant-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
process.env.ADMIN_LOGIN_RATE_PER_MIN = '1000';
process.env.GENERAL_RATE_PER_MIN = '1000';

const { app } = await import('../server.js');
const { remindersDue } = await import('../lib/staff-reminders.js');
const { worksEnquiries, ROLES } = await import('../lib/staff-accounts.js');
let server, base;
const UA = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36';
const ask = async (method, p, token, body) => {
  const r = await fetch(base + p, { method, redirect: 'manual', headers: { 'User-Agent': UA, ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, text: await r.text() };
};
const call = async (...args) => { const r = await ask(...args); let j = {}; try { j = JSON.parse(r.text); } catch { /* not JSON */ } return { status: r.status, ...j }; };
const PASSWORD = 'member-password-123';
const signIn = async (email) => (await call('POST', '/api/team/login', null, { email, password: PASSWORD })).token;
async function member(name, role) {
  const email = `${name.toLowerCase()}@example.com`;
  const m = (await call('POST', '/api/admin/team', admin, { member: { name, email, role, password: PASSWORD } })).member;
  return { ...m, token: await signIn(email) };
}
const settle = () => new Promise((r) => setTimeout(r, 400)); // an email leaves after the answer
const listed = () => JSON.parse(fs.readFileSync(path.join(tmp, 'inquiries.json'), 'utf8'));
async function arrive(product, line) {
  await call('POST', '/api/inquiry', null, { name: 'Test Buyer', email: 'buyer@example.com', message: 'A price, please.', product, line });
  return listed()[0];
}

let admin, acc, hana, abebe, boss, lead;
test.before(async () => {
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/admin/login', null, { password: process.env.ADMIN_PASSWORD })).token;
  boss = await member('Meron', 'manager');
  hana = await member('Hana', 'pack');
  abebe = await member('Abebe', 'agri');
  await settle(); smtp.clear();
  acc = await member('Tigist', 'accountant');
  lead = await arrive('Pizza boxes', 'pack');
});
test.after(async () => { server?.close(); await smtp.close(); });

/* What an accountant's token opens. Everything else that asks who is calling answers 403. */
const OPEN_TO_THE_ACCOUNTANT = new Set([
  'GET /api/team/me', // who am I
  'POST /api/team/password', // their own password
  'GET /api/team/tax-and-bank', // their page
  'POST /api/team/tax-and-bank', // VAT registration, rate, tax number
  'POST /api/team/tax-and-bank/bank/:currency', // types bank details in; confirming them stays refused
]);
/* Not behind the staff guard at all: signing in and out, and what the public pages ask. */
const SIGNING = new Set(['POST /api/team/login', 'POST /api/admin/login', 'POST /api/admin/logout', 'GET /api/admin/verify']);

/* Read with an AI reader's key, or the AI worker's two (WO-37), never with a staff sign-in: to these a staff token is no key at all. */
const BY_KEY = new Set(['GET /api/ai/log', 'GET /api/ai/history', 'GET /api/ai/schema', 'GET /api/ai/jobs', 'POST /api/ai/jobs/:id']);

test('walked with an accountant\'s token, every staff and admin route answers 403, but the listed ones', async () => {
  const routes = app._router.stack.filter((l) => l.route).flatMap((l) => Object.keys(l.route.methods).map((m) => [m.toUpperCase(), l.route.path]));
  assert.ok(routes.length > 90, `the whole app is walked (${routes.length} routes)`);
  const real = (p) => (p instanceof RegExp ? '/google12345678.html' : `/${String(p).replace(/^\//, '')}`).replace('/api/admin/team/:id', `/api/admin/team/${hana.id}`).replace('/inquiries/:id', `/inquiries/${lead.id}`).replace(/:\w+(\([^)]*\))?\??/g, 'x1').replace(/\*/g, 'x1');
  const wrong = [], guarded = [];
  for (const [method, route] of routes) {
    const name = `${method} ${route}`;
    if (method === '_ALL' || SIGNING.has(name)) continue;
    const send = method === 'GET' || method === 'HEAD' ? undefined : {};
    const nobody = await ask(method, real(route), null, send);
    const staffAddress = /^\/api\/(team|admin)\//.test(String(route));
    if (![401, 403].includes(nobody.status)) {
      if (staffAddress) wrong.push(`${name}: open to nobody signed in (${nobody.status})`);
      // a public answer is the same one for them: being signed in as the accountant adds nothing
      if (method !== 'GET') continue;
      const theirs = await ask(method, real(route), acc.token);
      if (theirs.status !== nobody.status || /"email"|"phones"/.test(theirs.text) !== /"email"|"phones"/.test(nobody.text)) wrong.push(`${name}: another answer than a visitor's`);
      continue;
    }
    guarded.push(name);
    const r = await ask(method, real(route), acc.token, send);
    if (OPEN_TO_THE_ACCOUNTANT.has(name)) { if ([401, 403].includes(r.status)) wrong.push(`${name}: should be open to them (${r.status})`); continue; }
    if (BY_KEY.has(name)) { if (r.status !== 401 || (await ask(method, real(route), boss.token)).status !== 401) wrong.push(`${name}: a staff token opened it`); continue; }
    if (r.status !== 403) wrong.push(`${name}: ${r.status}, not 403`);
    else if (/"Forbidden"/.test(r.text)) wrong.push(`${name}: refused for the origin, not for the role`);
  }
  assert.deepEqual(wrong, []);
  assert.ok(guarded.length > 75, `the guarded routes were found (${guarded.length})`);
  for (const name of OPEN_TO_THE_ACCOUNTANT) assert.ok(guarded.includes(name), `${name} exists`);
  // nothing was changed on the way: the enquiry and the account are as they were
  assert.equal(listed().find((x) => x.id === lead.id).status, 'new');
  assert.equal((await call('GET', '/api/admin/team', admin)).members.length, 4);
});

test('a role added later starts with nothing too: only the three that work enquiries are let in', () => {
  assert.deepEqual(Object.keys(ROLES).filter((role) => worksEnquiries({ role })), ['agri', 'pack', 'manager']);
  for (const m of [null, {}, { role: 'constructor' }, { role: ['manager'] }, { role: 'driver' }]) assert.equal(worksEnquiries(m), false, JSON.stringify(m));
});

test('the accountant is in no list of colleagues, and nothing can be given to them', async () => {
  for (const who of [hana, abebe, boss]) {
    const me = await call('GET', '/api/team/me', who.token);
    assert.equal(me.members.length, 3);
    assert.ok(!me.members.some((m) => m.id === acc.id), `${who.name} is not offered the accountant`);
  }
  const mine = await call('GET', '/api/team/me', acc.token);
  assert.deepEqual([mine.user.role, mine.user.roleLabel, mine.members], ['accountant', 'Accountant', []]);
  // not even when somebody sends the id by hand
  const at = `/api/team/inquiries/${lead.id}`;
  assert.notEqual((await call('POST', at, boss.token, { assign: acc.id })).status, 200, 'handing over');
  assert.notEqual((await call('POST', '/api/team/hand-out', boss.token, { ids: [lead.id], to: acc.id })).status, 200, 'handing out');
  assert.notEqual((await call('POST', '/api/team/away', hana.token, { until: '2099-01-05', standIn: acc.id })).status, 200, 'standing in');
  assert.notEqual((await call('POST', '/api/team/new-enquiry', boss.token, { name: 'Caller', phone: '+251 900 000 001', way: 'call', line: 'pack', product: 'Boxes', text: 'Boxes', holder: acc.id })).status, 200, 'an enquiry added by hand');
  assert.equal((await call('POST', at, hana.token, { assign: 'me' })).status, 200);
  assert.equal((await call('POST', `${at}/map`, hana.token, {})).status, 200);
  const step = listed().find((x) => x.id === lead.id).map.steps.find((s) => !s.done);
  assert.notEqual((await call('POST', `${at}/map/send`, hana.token, { step: step.id, to: acc.id })).status, 200, 'a step of a map');
  const l = listed().find((x) => x.id === lead.id);
  assert.equal(l.assignee.id, hana.id);
  assert.ok(!JSON.stringify(l).includes(acc.id), 'the enquiry never names them');
});

test('they get none of the team\'s emails; the managers hear that the account was made', async () => {
  await settle();
  const told = smtp.mails.filter((m) => /accountant account was added/.test(m.subject));
  assert.deepEqual(told.map((m) => m.to), [['meron@example.com']]);
  assert.match(told[0].body, /only after a manager confirms them/);
  assert.ok(smtp.mails.some((m) => m.to.includes('hana@example.com')), 'the team was told of the new enquiry');
  assert.deepEqual(smtp.mails.filter((m) => m.to.includes('tigist@example.com')).map((m) => m.subject), []);
  // the reminders of the cron job: late enquiries everywhere, and still nothing for them
  const monday = Date.parse('2026-12-21T06:30:00Z'), old = '2026-12-14T06:00:00Z';
  const members = [acc, hana, abebe, boss].map((m) => ({ id: m.id, name: m.name, email: m.email, role: m.role, active: true }));
  const list = ['agri', 'pack'].map((line, i) => ({ id: `inq_${i}`, line, name: 'Buyer', status: 'read', createdAt: old, assignee: { id: acc.id, name: 'Tigist' }, activity: [] }));
  const mails = remindersDue({ now: monday, list, members, sent: {} });
  assert.ok(mails.some((m) => m.to.includes('meron@example.com')), 'the manager is reminded');
  assert.ok(!mails.some((m) => m.to.includes('tigist@example.com')), 'the accountant is not');
});

test('from a team to the accountant: what they hold is let go first, and their old session ends', async () => {
  const dawit = await member('Dawit', 'pack');
  const rec = await arrive('Paper bags', 'pack');
  assert.equal((await call('POST', `/api/team/inquiries/${rec.id}`, dawit.token, { assign: 'me' })).status, 200);
  await settle(); smtp.clear();
  const moved = await call('POST', '/api/admin/team', admin, { member: { id: dawit.id, name: 'Dawit', email: 'dawit@example.com', role: 'accountant', active: true } });
  assert.deepEqual([moved.status, moved.handedBack, moved.member.roleLabel], [200, 1, 'Accountant']);
  const l = listed().find((x) => x.id === rec.id);
  assert.equal(l.assignee ?? null, null, 'back in To accept');
  assert.match(JSON.stringify(l.activity), /Dawit: they do the accounts now/);
  await settle();
  assert.ok(smtp.mails.some((m) => m.to.includes('hana@example.com') && /went back to To accept/.test(m.subject)), 'the team is told');
  assert.deepEqual(smtp.mails.filter((m) => m.to.includes('dawit@example.com')).map((m) => m.subject), ['Your Olira staff account has another role now'], 'nothing of the team: they are not on it any more');
  assert.equal((await call('GET', '/api/team/inquiries', dawit.token)).status, 401, 'the old session is over');
  const now = await signIn('dawit@example.com');
  assert.equal((await call('GET', '/api/team/inquiries', now)).status, 403);
  // and back to the team: everything of the team is theirs again
  assert.equal((await call('POST', '/api/admin/team', admin, { member: { id: dawit.id, name: 'Dawit', email: 'dawit@example.com', role: 'pack', active: true } })).handedBack, 0);
  const again = await signIn('dawit@example.com');
  assert.equal((await call('GET', '/api/team/inquiries', again)).status, 200);
  assert.ok((await call('GET', '/api/team/me', hana.token)).members.some((m) => m.id === dawit.id));
});

test('the first password of an accountant opens only the step that asks for their own', async () => {
  await call('POST', '/api/admin/team', admin, { member: { name: 'Sara', email: 'sara@example.com', role: 'accountant', password: PASSWORD } });
  // past first-password.js, which stands in for the person in every fetch
  const first = await new Promise((resolve, reject) => {
    const r = http.request(`${base}/api/team/login`, { method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/json' } }, (res) => { let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => resolve(JSON.parse(t))); });
    r.on('error', reject);
    r.end(JSON.stringify({ email: 'sara@example.com', password: PASSWORD }));
  });
  assert.equal(first.member.mustChange, true);
  assert.equal((await call('GET', '/api/team/me', first.token)).status, 200);
  assert.equal((await call('GET', '/api/team/inquiries', first.token)).status, 403);
  const own = await call('POST', '/api/team/password', first.token, { current: PASSWORD, next: 'their-own-password-1' });
  assert.equal(own.status, 200);
  assert.equal((await call('GET', '/api/team/me', own.token)).user.mustChange, false);
  assert.equal((await call('GET', '/api/team/inquiries', own.token)).status, 403, 'and it opens nothing of the teams');
});
