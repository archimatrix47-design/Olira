// WO-13 and SX-10 through the real app: who may move what, and what the admin's account changes
// do to the work a person holds. The real server on a temporary data folder, mail switched off.
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-moves-'));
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
const admin = async () => (await call('POST', '/api/admin/login', null, { password: process.env.ADMIN_PASSWORD })).token;
async function member(a, name, role) {
  const email = `${name.toLowerCase()}@example.com`, password = 'member-password-123';
  const m = (await call('POST', '/api/admin/team', a, { member: { name, email, role, password } })).member;
  return { ...m, token: (await call('POST', '/api/team/login', null, { email, password })).token };
}
const listed = () => JSON.parse(fs.readFileSync(path.join(tmp, 'inquiries.json'), 'utf8'));
async function arrive(product, line) {
  await call('POST', '/api/inquiry', null, { name: 'Test Buyer', email: 'buyer@example.com', message: 'A price, please.', product, line });
  return listed()[0];
}

test('every new route checks the role on the server; a team never sees the other line', async () => {
  const a = await admin();
  const abebe = await member(a, 'Abebe', 'agri'), hana = await member(a, 'Hana', 'pack'), boss = await member(a, 'Meron', 'manager');
  const rec = await arrive('Humera sesame', 'agri');
  const id = rec.id;
  // the admin runs the website, not the enquiries
  for (const [m, p, b] of [['POST', `/api/team/inquiries/${id}/move`, { to: 'pack' }], ['POST', '/api/team/hand-out', { ids: [id], to: abebe.id }], ['POST', `/api/team/inquiries/${id}/take-over`, {}], ['GET', '/api/team/away'], ['POST', '/api/team/away', { until: '2099-01-01' }]]) {
    assert.ok([401, 403].includes((await call(m, p, a, b)).status), `admin ${p}`);
    assert.equal((await call(m, p, null, b)).status, 401, `nobody ${p}`);
  }
  // staff never reach the admin's number
  for (const t of [abebe.token, boss.token]) assert.ok([401, 403].includes((await call('GET', `/api/admin/team/${abebe.id}/held`, t)).status));
  // packaging cannot touch agriculture's enquiry; a team member cannot hand out
  assert.equal((await call('POST', `/api/team/inquiries/${id}/move`, hana.token, { to: 'pack' })).status, 404);
  assert.equal((await call('POST', `/api/team/inquiries/${id}/take-over`, hana.token, {})).status, 404);
  assert.equal((await call('POST', '/api/team/hand-out', abebe.token, { ids: [id], to: abebe.id })).status, 403);
  assert.equal((await call('POST', `/api/team/inquiries/${id}/move`, abebe.token, { to: 'pack' })).status, 403, 'only what they hold');
  // accept, then move: two presses
  assert.equal((await call('POST', `/api/team/inquiries/${id}`, abebe.token, { assign: 'me' })).status, 200);
  assert.equal((await call('POST', `/api/team/inquiries/${id}/move`, abebe.token, { to: 'pack' })).status, 200);
  const packList = (await call('GET', '/api/team/inquiries', hana.token)).inquiries;
  const agriList = (await call('GET', '/api/team/inquiries', abebe.token)).inquiries;
  assert.ok(packList.some((x) => x.id === id && x.line === 'pack' && !x.assignee));
  assert.ok(!agriList.some((x) => x.id === id), 'agriculture no longer sees it');
});

test('the manager holds one ("I will take this one"); release goes back to New while nobody spoke to the buyer', async () => {
  const a = await admin();
  const boss = await member(a, 'Tigist', 'manager');
  const rec = await arrive('Pizza boxes', 'pack');
  const held = await call('POST', `/api/team/inquiries/${rec.id}`, boss.token, { assign: 'me' });
  assert.equal(held.status, 200);
  assert.deepEqual([held.inquiry.assignee.id, held.inquiry.status], [boss.id, 'read']);
  const freed = await call('POST', `/api/team/inquiries/${rec.id}`, boss.token, { assign: 'none' });
  assert.deepEqual([freed.inquiry.assignee, freed.inquiry.status], [undefined, 'new']);
  await call('POST', `/api/team/inquiries/${rec.id}`, boss.token, { assign: 'me' });
  await call('POST', `/api/team/inquiries/${rec.id}/activity`, boss.token, { type: 'call', text: 'Spoke to them' });
  const again = await call('POST', `/api/team/inquiries/${rec.id}`, boss.token, { assign: 'none' });
  assert.deepEqual([again.inquiry.assignee, again.inquiry.status], [undefined, 'contacted'], 'spoken to: it keeps its stage, and nobody has it');
});

test('switching off, moving to the other team and removing first count, then hand back: none of their open enquiries stays held', async () => {
  const a = await admin();
  const sara = await member(a, 'Sara', 'agri'), dawit = await member(a, 'Dawit', 'pack'), kebede = await member(a, 'Kebede', 'agri');
  const hold = async (m, product, line) => { const r = await arrive(product, line); await call('POST', `/api/team/inquiries/${r.id}`, m.token, { assign: 'me' }); return r.id; };
  const s1 = await hold(sara, 'Humera sesame', 'agri'), s2 = await hold(sara, 'Coffee', 'agri');
  assert.deepEqual(await call('GET', `/api/admin/team/${sara.id}/held`, a), { status: 200, open: 2, steps: 0 });
  const off = await call('POST', '/api/admin/team', a, { member: { id: sara.id, name: 'Sara', email: 'sara@example.com', role: 'agri', active: false } });
  assert.equal(off.handedBack, 2);
  for (const id of [s1, s2]) assert.equal(listed().find((x) => x.id === id).assignee, undefined);
  assert.deepEqual(await call('GET', `/api/admin/team/${sara.id}/held`, a), { status: 200, open: 0, steps: 0 });
  // moved to the other team
  const k1 = await hold(kebede, 'Humera sesame', 'agri');
  const moved = await call('POST', '/api/admin/team', a, { member: { id: kebede.id, name: 'Kebede', email: 'kebede@example.com', role: 'pack' } });
  assert.equal(moved.handedBack, 1);
  assert.equal(listed().find((x) => x.id === k1).assignee, undefined);
  // removed
  const d1 = await hold(dawit, 'Pizza boxes', 'pack');
  const gone = await call('DELETE', `/api/admin/team/${dawit.id}`, a);
  assert.equal(gone.handedBack, 1);
  const rec = listed().find((x) => x.id === d1);
  assert.equal(rec.assignee, undefined);
  assert.equal(rec.activity.at(-1).text, 'Dawit: their account was removed');
  // a plain save hands nothing back
  const k2 = await hold(await member(a, 'Lulit', 'pack'), 'Pizza boxes', 'pack');
  const lulit = listed().find((x) => x.id === k2).assignee;
  assert.equal((await call('POST', '/api/admin/team', a, { member: { id: lulit.id, name: 'Lulit B', email: 'lulit@example.com', role: 'pack' } })).handedBack, 0);
  assert.equal(listed().find((x) => x.id === k2).assignee.id, lulit.id);
});
