// White-hat round 2 (27 Dec 2026): each finding, tried again on the whole server with made-up
// accounts and enquiries. SEC-4 an old order opened the enquiry that moved to the other team; SEC-6 a
// closed enquiry came back to someone who left; SEC-9 guesses of one's own password; SEC-10 days that
// do not exist; SEC-11 a sign-out reaches every copy of the server. SEC-5 (the second tab) is in
// drafts.test.js, SEC-7 and SEC-8 (what outside AI readers get) in ai-log.test.js. No mail leaves
// this computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { clientIp } from '../lib/site-basics.js';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-wh2-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
process.env.ADMIN_LOGIN_RATE_PER_MIN = '1000';
process.env.GENERAL_RATE_PER_MIN = '1000';
const day = (n) => new Date(Date.now() + n * 86400000).toISOString();
const enquiry = (id, over = {}) => ({ id, createdAt: day(-3), status: 'read', name: `Buyer ${id}`, email: `${id}@example.com`, product: 'Pizza boxes', line: 'pack', message: 'A price, please.', ...over });
fs.writeFileSync(path.join(tmp, 'inquiries.json'), JSON.stringify(['inq_1_aaaaaa', 'inq_2_bbbbbb', 'inq_3_cccccc', 'inq_4_dddddd', 'inq_5_eeeeee'].map((id) => enquiry(id))));

const { app } = await import('../server.js');
const { registerAdminAuth } = await import('../lib/admin-auth.js');
const UA = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36';
let server, base, admin;
const copies = [];
const call = async (method, p, token, body) => {
  const r = await fetch(base + p, { method, headers: { 'User-Agent': UA, ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let j = {}; try { j = JSON.parse(text); } catch { /* not JSON */ }
  return { http: r.status, text, ...j };
};
const PASS = 'member-password-123', people = {}, tok = {};
const member = async (key, role) => {
  people[key] = (await call('POST', '/api/admin/team', admin, { member: { name: key, email: `${key}@example.com`, role, password: PASS } })).member;
  tok[key] = (await call('POST', '/api/team/login', null, { email: `${key}@example.com`, password: PASS })).token;
  assert.ok(tok[key], `${key} signs in`);
};
const act = (who, id, body, more = '') => call('POST', `/api/team/inquiries/${id}${more}`, tok[who], body);
test.before(async () => {
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/admin/login', null, { password: process.env.ADMIN_PASSWORD })).token;
  for (const [k, role] of [['hana', 'pack'], ['dawit', 'pack'], ['abebe', 'agri'], ['meron', 'manager']]) await member(k, role);
});
test.after(() => { server?.close(); for (const s of copies) s.close(); });

test('SEC-4: the next order of an old one, moved to the other team since, is not shown to the old team', async () => {
  const id = 'inq_1_aaaaaa';
  await act('hana', id, { assign: 'me' });
  assert.equal((await act('hana', id, { status: 'won', outcome: { amount: 9000, currency: 'ETB', weeks: 8 } })).http, 200);
  const made = (await act('hana', id, {}, '/again')).made;
  assert.ok(made?.id, 'the next order is made');
  // still the packaging team's: pressing again opens it
  assert.equal((await act('hana', id, {}, '/again')).made.id, made.id);
  assert.equal((await act('hana', made.id, { to: 'agri' }, '/move')).http, 200);
  assert.equal((await act('abebe', made.id, { assign: 'me' })).http, 200);
  assert.equal((await act('abebe', made.id, { type: 'note', text: 'PRIVATE to agriculture' }, '/activity')).http, 200);
  const r = await act('hana', id, {}, '/again');
  assert.equal(r.http, 200);
  assert.equal(r.made, undefined);
  assert.ok(!/PRIVATE to agriculture|abebe/.test(r.text), 'neither the note nor who holds it');
  assert.match(r.movedOn || '', /^[AP]-/, 'its reference, to ask the other team about');
  assert.match((await act('meron', id, {}, '/again')).text, /PRIVATE to agriculture/, 'the manager sees both lines');
});

test('SEC-6: an enquiry that opens again is never held by someone who left', async () => {
  // reopened, by a colleague and by the manager; and "Undo" of the manager's Lost
  for (const id of ['inq_2_bbbbbb', 'inq_3_cccccc', 'inq_4_dddddd']) assert.equal((await act('dawit', id, { assign: 'me' })).http, 200);
  for (const id of ['inq_2_bbbbbb', 'inq_3_cccccc']) assert.equal((await act('dawit', id, { status: 'lost', outcome: { reason: 'price' } })).http, 200);
  assert.equal((await act('meron', 'inq_4_dddddd', { status: 'lost', outcome: { reason: 'price' }, anyway: true })).http, 200);
  // while the holder is still here, both come back to them
  assert.equal((await act('meron', 'inq_2_bbbbbb', { status: 'contacted' })).inquiry.assignee.name, 'dawit');
  assert.equal((await act('dawit', 'inq_2_bbbbbb', { status: 'lost', outcome: { reason: 'price' } })).http, 200);
  assert.equal((await call('POST', '/api/admin/team', admin, { member: { ...people.dawit, active: false } })).http, 200);
  const byColleague = (await act('hana', 'inq_2_bbbbbb', { status: 'contacted' })).inquiry;
  assert.equal(byColleague.assignee?.name, 'hana', 'who reopens it has it, as with any enquiry nobody holds');
  const byManager = (await act('meron', 'inq_3_cccccc', { status: 'read' })).inquiry;
  assert.equal(byManager.assignee, undefined);
  assert.equal(byManager.status, 'new', 'waiting to be accepted');
  assert.ok(byManager.activity.some((a) => a.type === 'released' && a.text === 'dawit'), 'the timeline says who let go');
  const undone = (await act('meron', 'inq_4_dddddd', {}, '/undo')).inquiry;
  assert.deepEqual([undone.assignee, undone.status], [undefined, 'new']);
  assert.equal((await act('hana', 'inq_4_dddddd', { assign: 'me' })).http, 200, 'a colleague can accept it');
});

test('SEC-9: guesses of one\'s own password lock the form as they lock the sign-in, and are written down', async () => {
  const change = (current) => call('POST', '/api/team/password', tok.abebe, { current, next: 'another-password-456' });
  for (let i = 0; i < 6; i++) assert.equal((await change(`wrong-guess-${i}`)).http, 400);
  assert.equal((await change('wrong-guess-7')).http, 429);
  assert.equal((await change(PASS)).http, 429, 'the right one too, while it is locked');
  assert.match((await call('GET', '/api/admin/activity', admin)).text + fs.readdirSync(tmp).filter((f) => /audit/.test(f)).map((f) => fs.readFileSync(path.join(tmp, f), 'utf8')).join(''), /team_password_change_refused/);
});

test('SEC-10: a day that does not exist is refused in words, never a server error, and never saved', async () => {
  const quote = (validUntil) => act('hana', 'inq_5_eeeeee', { quote: { currency: 'ETB', items: [{ item: 'Pizza boxes', qty: 1000, unit: 'pcs', price: 14 }], validUntil } }, '/quote');
  const week = (await call('GET', '/api/team/work-week', tok.meron)).week;
  for (const bad of ['2027-13-45', '2027-02-30']) {
    assert.equal((await call('POST', '/api/team/away', tok.hana, { until: bad })).http, 400, `away until ${bad}`);
    assert.equal((await call('POST', '/api/team/work-week', tok.meron, { week: { ...week, holidays: [{ day: bad, name: 'No such day' }] } })).http, 400, `a holiday on ${bad}`);
    const declined = await call('POST', '/api/team/work-week', tok.meron, { week: { ...week, declined: [bad] } });
    assert.ok(declined.http < 500 && !declined.text.includes(bad), `a declined day ${bad}`);
    const q = await quote(bad);
    assert.equal(q.http, 400, `a quote valid until ${bad}`);
    assert.match(q.error, /valid until/i);
  }
  assert.equal((await quote(day(20).slice(0, 10))).http, 200);
});

test('SEC-11: a sign-out reaches every copy of the server on the same folder, and none forgets the other\'s', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-two-'));
  const copy = async () => {
    const box = express(); box.use(express.json()); box.get('/ip', (req, res) => res.json({ ip: clientIp(req) }));
    const auth = registerAdminAuth(box, { dataDir: dir, writeJsonFile: (f, v) => { fs.writeFileSync(f, JSON.stringify(v)); return true; }, audit: () => {}, logError: () => {}, makeRateLimiter: () => (_q, _r, next) => next() });
    const s = await new Promise((r) => { const x = box.listen(0, () => r(x)); });
    copies.push(s);
    return { ...auth, ip: (await (await fetch(`http://127.0.0.1:${s.address().port}/ip`)).json()).ip, out: (t) => fetch(`http://127.0.0.1:${s.address().port}/api/admin/logout`, { method: 'POST', headers: { Authorization: `Bearer ${t}`, 'User-Agent': UA } }) };
  };
  const one = await copy(), two = await copy();
  const token = (sid) => one.generateToken(one.ip, { role: 'agri', uid: 'abebe', pv: 1, sid });
  const [t1, t2, t3] = ['s1', 's2', 's3'].map(token), ok = (c, t) => c.verifyTokenDetailed(t).valid;
  assert.deepEqual([ok(one, t1), ok(two, t1)], [true, true]);
  assert.equal((await one.out(t1)).status, 200);
  assert.deepEqual([ok(one, t1), ok(two, t1)], [false, false], 'signed out in both');
  await two.out(t2);
  assert.deepEqual([ok(one, t2), ok(two, t1), ok(one, t3), ok(two, t3)], [false, false, true, true]);
  const later = await copy();
  assert.deepEqual([ok(later, t1), ok(later, t2), ok(later, t3)], [false, false, true], 'the file holds both');
});
