// White-hat round 3 (27 Dec 2026): each finding, tried again on the whole server with made-up
// accounts and enquiries. SEC-12 an enquiry that moves while an email to the client is being sent;
// SEC-13 a list where one word belongs; SEC-14 how many emails "Send to a colleague" sends; SEC-15 one
// rule for giving a step to someone else. SEC-16 (many steps "Not needed") is in map-rules.test.js.
// And a file name in Amharic. The mail server is a pretend one on this computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeSmtp } from './fake-smtp.js';

let slow = null; // while set, the mail server waits for it before it says "kept"
const smtp = await fakeSmtp({ before: async () => { await slow; } });
for (const key of ['NODE_ENV', 'PORT', 'SMTP_FROM_NAME', 'CORS_ORIGINS', 'SITE_URL', 'SITE_ENV', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'TEAM_REPLY_RATE_PER_MIN']) process.env[key] = '';
process.env.NODE_ENV = 'test';
Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_USER: 'robot@example.com', SMTP_PASSWORD: 'pretend', RECIPIENT_EMAIL: 'inbox@example.com' });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-wh3-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
process.env.ADMIN_LOGIN_RATE_PER_MIN = '1000';
process.env.GENERAL_RATE_PER_MIN = '1000';
let n = 0;
const enquiry = (over = {}) => ({ id: `inq_${++n}_${String(n).padStart(6, '0')}`, createdAt: new Date(Date.now() - 86400000).toISOString(), status: 'read', name: `Buyer ${n}`, email: `buyer${n}@example.com`, product: 'Kraft paper bags', line: 'pack', message: '5,000 paper bags', ...over });
const MOVED = enquiry(), LEFT = enquiry(), STAYS = enquiry(), WORDS = enquiry(), SENDS = enquiry(), PASS = enquiry(), NAMES = enquiry();
fs.writeFileSync(path.join(tmp, 'inquiries.json'), JSON.stringify([MOVED, LEFT, STAYS, WORDS, SENDS, PASS, NAMES]));

const { app } = await import('../server.js');
const UA = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36';
let server, base, admin;
// a sign-in holds for one address, so everyone has their own; the limits a minute count by address
const PASSWORD = 'member-password-123', people = {}, tok = {}, at = { none: '10.1.1.1' };
const addressOf = (token) => at[Object.keys(tok).find((k) => tok[k] === token)] || at.none;
const call = async (method, p, token, body, from = addressOf(token)) => {
  const form = body instanceof FormData;
  const r = await fetch(base + p, { method, headers: { 'User-Agent': UA, 'X-Forwarded-For': from, ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && !form && { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : form ? body : JSON.stringify(body) });
  const text = await r.text(); let j = {}; try { j = JSON.parse(text); } catch { /* not JSON */ }
  return { http: r.status, text, ...j };
};
const act = (who, l, body, more = '') => call('POST', `/api/team/inquiries/${l.id}${more}`, tok[who], body);
const get = async (who, l) => (await call('GET', '/api/team/inquiries', tok[who])).text.includes(l.id);
const stored = (l) => JSON.parse(fs.readFileSync(path.join(tmp, 'inquiries.json'), 'utf8')).find((x) => x.id === l.id);
const stepOf = (r, name) => (r.inquiry || r).map.steps.find((s) => s.name === name);
const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));
/** A mail server that has the email and does not answer yet: { arrived(), answer() }. */
function hold() { let go; slow = new Promise((r) => { go = r; }); const had = smtp.mails.length; return { arrived: async () => { for (let i = 0; i < 200 && smtp.mails.length === had; i++) await settle(10); assert.ok(smtp.mails.length > had, 'the email is on its way'); }, answer: () => { slow = null; go(); } }; }

test.before(async () => {
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/admin/login', null, { password: process.env.ADMIN_PASSWORD })).token;
  for (const [k, role] of [['hana', 'pack'], ['dawit', 'pack'], ['sara', 'pack'], ['lily', 'pack'], ['abebe', 'agri'], ['meron', 'manager']]) {
    people[k] = (await call('POST', '/api/admin/team', admin, { member: { name: k, email: `${k}@example.com`, role, password: PASSWORD } })).member;
    at[k] = `10.1.2.${Object.keys(at).length}`;
    tok[k] = (await call('POST', '/api/team/login', null, { email: `${k}@example.com`, password: PASSWORD }, at[k])).token;
    assert.ok(tok[k], `${k} signs in`);
  }
});
test.after(async () => { server?.close(); server?.closeAllConnections?.(); await smtp.close(); });

const REPLY = { subject: 'Your bags', body: 'Thank you, here is our answer.', copyMe: false };

test('SEC-12: an enquiry that moves while the email is being sent goes to the other team free, and nothing of it comes back', async () => {
  const mail = hold(), sending = act('hana', MOVED, REPLY, '/reply');
  await mail.arrived();
  assert.equal((await act('meron', MOVED, { to: 'agri' }, '/move')).http, 200);
  assert.equal((await act('abebe', MOVED, { type: 'note', text: 'Margin for this one is 12 percent' }, '/activity')).http, 200);
  mail.answer();
  const r = await sending;
  assert.equal(r.http, 200, 'the email did leave');
  assert.deepEqual([r.inquiry, r.success], [null, true]);
  assert.match(r.warning, /^The email was sent\. Meanwhile .+ went to the other team, so it is no longer in your list\.$/);
  assert.ok(!r.text.includes('Margin'), 'no word of what the other team wrote');
  const now = stored(MOVED);
  assert.deepEqual([now.line, now.assignee], ['agri', undefined], 'nobody holds it');
  assert.ok(now.activity.some((a) => a.type === 'reply' && a.by.name === 'hana'), 'the timeline says what was sent');
  assert.equal(await get('hana', MOVED), false);
  assert.equal((await act('abebe', MOVED, { assign: 'me' })).http, 200, 'agriculture can accept it');
});

test('SEC-12: someone who is switched off while the email is being sent does not hold the enquiry', async () => {
  const mail = hold(), sending = act('sara', LEFT, REPLY, '/reply');
  await mail.arrived();
  assert.equal((await call('POST', '/api/admin/team', admin, { member: { id: people.sara.id, name: 'sara', email: 'sara@example.com', role: 'pack', active: false } })).http, 200);
  mail.answer();
  const r = await sending;
  assert.equal(r.inquiry, null);
  assert.equal(stored(LEFT).assignee, undefined);
  assert.equal((await act('dawit', LEFT, { assign: 'me' })).http, 200);
});

test('SEC-12: an email about an enquiry that stayed still makes the sender its holder', async () => {
  const r = await act('hana', STAYS, REPLY, '/reply');
  assert.deepEqual([r.http, r.inquiry.assignee.name, r.warning], [200, 'hana', undefined]);
});

test('SEC-13: one word is text, never a list with that word in it, and nothing is a server error', async () => {
  let r = await act('hana', WORDS, {}, '/map');
  const was = JSON.stringify(stored(WORDS).map), paid = stepOf(r, 'Paid'), step = (body) => act('hana', WORDS, body, `/map/steps/${paid.id}`);
  for (const state of [['done'], ['skip'], ['work'], { toString: 1 }, 1, null, true]) assert.equal((await step({ state })).http, 400, JSON.stringify(state));
  for (const amount of [{ toString: 1 }, [5], true, { valueOf: 1 }]) assert.equal((await step({ state: 'done', anyway: true, money: { amount, currency: 'ETB', on: '2026-12-24' } })).http, 409, JSON.stringify(amount));
  assert.equal(JSON.stringify(stored(WORDS).map), was, 'the map is as it was');
  for (const type of [['note'], ['call'], { toString: 1 }]) assert.equal((await act('hana', WORDS, { type, text: 'Called' }, '/activity')).http, 400, JSON.stringify(type));
  assert.deepEqual([stored(WORDS).status, stored(WORDS).assignee], ['read', undefined], 'no contact was logged');
  // the manager's editor
  const patterns = (await call('GET', '/api/team/request-patterns', tok.meron)).patterns.pack;
  for (const odd of [{ tick: ['quote'] }, { tick: { toString: 1 } }, { pay: ['paid'] }, { pay: { toString: 1 } }]) {
    const steps = patterns.steps.map((s, i) => (i ? s : { ...s, ...odd }));
    r = await call('POST', '/api/team/request-patterns/pack', tok.meron, { steps, rev: patterns.rev });
    assert.equal(r.http, 400, JSON.stringify(odd));
  }
  // the other places where one word is asked for
  assert.equal((await call('POST', '/api/team/new-enquiry', tok.hana, { way: ['phone'], name: 'Buyer', phone: '+251 900 000 000', message: 'Bags' })).http, 400);
  assert.equal((await call('POST', '/api/admin/team', admin, { member: { name: 'x', email: 'x@example.com', role: ['manager'], password: PASSWORD } })).http, 400);
});

test('SEC-14: the same step to the same person is one email in ten minutes, and there is a limit a minute', async () => {
  await act('lily', SENDS, { assign: 'me' });
  const s = stepOf(await act('lily', SENDS, {}, '/map'), 'Printing');
  smtp.clear();
  for (let i = 1; i <= 20; i++) assert.equal((await act('lily', SENDS, { to: people.dawit.id, step: s.id, days: i }, '/map/send')).http, 200, `press ${i}`);
  await settle();
  assert.deepEqual(smtp.mails.map((m) => m.to), [['dawit@example.com']], 'twenty presses, one email');
  assert.equal(stepOf(stored(SENDS), 'Printing').days, 20, 'and the last number of days is kept');
  assert.equal((await act('lily', SENDS, { to: people.dawit.id, step: s.id, days: 21 }, '/map/send')).http, 429);
  assert.equal((await act('lily', SENDS, { who: { kind: 'holder' } }, `/map/steps/${s.id}`)).http, 429, 'the other way to give a step counts with it');
  assert.equal((await act('lily', SENDS, { state: 'work' }, `/map/steps/${s.id}`)).http, 200, 'the work itself is not limited');
});

test('SEC-15: a step of someone else is passed on by them, by who holds the request, or by the manager, on both roads', async () => {
  assert.equal((await act('meron', PASS, { assign: people.hana.id })).http, 200);
  const s = stepOf(await act('hana', PASS, {}, '/map'), 'Printing'), other = stepOf(stored(PASS), 'Checked');
  const give = (who, to, step = s) => act(who, PASS, { who: { kind: 'person', id: people[to].id }, days: 2 }, `/map/steps/${step.id}`);
  await settle(); smtp.clear(); // the email of the hand-over is not counted here
  // dawit neither holds the request nor does the step
  let r = await give('dawit', 'dawit');
  assert.equal(r.http, 403);
  assert.equal(r.error, 'hana holds this request. Ask them, or the manager, to give the step to someone else.');
  assert.equal((await act('dawit', PASS, { to: people.dawit.id, step: s.id, days: 2 }, '/map/send')).http, 403, 'the same answer on the other road');
  assert.deepEqual(stepOf(stored(PASS), 'Printing').who, s.who, 'unchanged');
  assert.equal((await act('dawit', PASS, { days: 3 }, `/map/steps/${s.id}`)).http, 200, 'its days may be set by the team');
  assert.equal((await act('dawit', PASS, { who: s.who, days: 4 }, `/map/steps/${s.id}`)).http, 200, 'and naming who does it already is no change');
  // the holder gives it, and the colleague hears of it by one email, as with "Send to a colleague"
  assert.equal((await give('hana', 'dawit')).http, 200);
  await settle();
  assert.deepEqual(smtp.mails.map((m) => [m.to[0], m.subject]), [['dawit@example.com', 'hana sent you a step: Printing']]);
  // now it is dawit's: he passes it on; once it is meron's, he does not
  assert.equal((await give('dawit', 'meron')).http, 200);
  r = await give('dawit', 'dawit');
  assert.equal(r.http, 403);
  assert.equal(r.error, 'meron does this step and hana holds the request. Ask one of them, or the manager, to give the step to someone else.');
  assert.equal((await give('meron', 'hana', other)).http, 200, 'the manager may always');
  // a new step for a colleague: they hear of it too
  await settle(); smtp.clear();
  assert.equal((await act('hana', PASS, { name: 'Colour proof', who: { kind: 'person', id: people.dawit.id }, days: 1, docs: [] }, '/map/steps')).http, 200);
  await settle();
  assert.deepEqual(smtp.mails.map((m) => m.subject), ['hana sent you a step: Colour proof']);
});

test('a file keeps its name in Amharic letters, from staff and from the client', async () => {
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const fd = new FormData(); fd.append('file', new Blob([PNG], { type: 'image/png' }), 'ደረሰኝ ቁጥር 7.png'); fd.append('kind', 'document');
  const r = await act('hana', NAMES, fd, '/files');
  assert.deepEqual(r.inquiry.files.map((f) => f.name), ['ደረሰኝ ቁጥር 7.png']);
  const down = await fetch(`${base}/api/team/inquiries/${NAMES.id}/files/${r.file}`, { headers: { 'User-Agent': UA, 'X-Forwarded-For': at.hana, Authorization: `Bearer ${tok.hana}` } });
  await down.arrayBuffer();
  assert.ok(down.headers.get('content-disposition').includes(`filename*=UTF-8''${encodeURIComponent('ደረሰኝ ቁጥር 7.png')}`));
  const form = new FormData();
  for (const [k, v] of Object.entries({ name: 'Almaz', email: 'almaz@example.com', message: 'A price for printed bags, please.', product: 'Kraft paper bags', line: 'pack' })) form.append(k, v);
  form.append('consent', '1'); form.append('files', new Blob([PNG], { type: 'image/png' }), 'አርማ é.png');
  const sent = await call('POST', '/api/inquiry', null, form);
  assert.equal(sent.http, 200, sent.text);
  const rec = JSON.parse(fs.readFileSync(path.join(tmp, 'inquiries.json'), 'utf8')).find((x) => x.name === 'Almaz');
  assert.deepEqual(rec.files.map((f) => f.name), ['አርማ é.png']);
});
