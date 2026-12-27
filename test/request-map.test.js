// The request map (WO-39) on the whole server, with made-up accounts and enquiries: who may see and
// change a map and a pattern, the map that starts when an order is won, documents that are files of the
// same enquiry only, the steps a person says are done, "Undo", and a client without an email address
// taken from won to paid. The rules without a server are in map-rules.test.js. No mail leaves this computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-map-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
process.env.ADMIN_LOGIN_RATE_PER_MIN = '1000';
process.env.GENERAL_RATE_PER_MIN = '1000';
const ago = (n) => new Date(Date.now() - n * 86400000).toISOString();
let n = 0;
const enquiry = (over = {}) => ({ id: `inq_${++n}_${String(n).padStart(6, '0')}`, createdAt: ago(3), status: 'contacted', name: `Buyer ${n}`, phone: '+251 900 000 000', product: 'Kraft paper bags', line: 'pack', message: '5,000 paper bags', ...over });
const FIRST = enquiry(), OLD = enquiry({ status: 'won', history: [{ status: 'won', at: ago(40) }] }), AGRI = enquiry({ line: 'agri', product: 'Sesame' }), LOST = enquiry(), UNDONE = enquiry(), RACE = enquiry(), FILES = enquiry(), MOVES = enquiry(), SENT = enquiry(), PLAY = enquiry({ email: '' }), BAD = enquiry(), PLAIN = enquiry();
fs.writeFileSync(path.join(tmp, 'inquiries.json'), JSON.stringify([FIRST, OLD, AGRI, LOST, UNDONE, RACE, FILES, MOVES, SENT, PLAY, BAD, PLAIN]));

const { app } = await import('../server.js');
const UA = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36';
let server, base, admin;
const call = async (method, p, token, body) => {
  const form = body instanceof FormData;
  const r = await fetch(base + p, { method, headers: { 'User-Agent': UA, ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && !form && { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : form ? body : JSON.stringify(body) });
  const text = await r.text(); let j = {}; try { j = JSON.parse(text); } catch { /* not JSON */ }
  return { http: r.status, text, ...j };
};
const PASS = 'member-password-123', people = {}, tok = {};
const lead = (who, l, body, more = '') => call('POST', `/api/team/inquiries/${l.id}${more}`, tok[who], body);
const map = (who, l, body = {}, more = '') => lead(who, l, body, `/map${more}`);
const stepOf = (r, name) => (r.inquiry || r).map.steps.find((s) => s.name === name);
const setStep = (who, l, s, body) => map(who, l, body, `/steps/${s.id}`);
const putDoc = (who, l, s, body, k = 0) => map(who, l, { doc: s.docs[k]?.id, ...body }, `/steps/${s.id}/docs`);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const upload = async (who, l, name) => { const fd = new FormData(); fd.append('file', new Blob([PNG], { type: 'image/png' }), name); fd.append('kind', 'document'); return call('POST', `/api/team/inquiries/${l.id}/files`, tok[who], fd); };
const today = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);

test.before(async () => {
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/admin/login', null, { password: process.env.ADMIN_PASSWORD })).token;
  for (const [k, role] of [['hana', 'pack'], ['dawit', 'pack'], ['abebe', 'agri'], ['meron', 'manager'], ['tigist', 'manager']]) {
    people[k] = (await call('POST', '/api/admin/team', admin, { member: { name: k, email: `${k}@example.com`, role, password: PASS } })).member;
    tok[k] = (await call('POST', '/api/team/login', null, { email: `${k}@example.com`, password: PASS })).token;
  }
});
test.after(() => server?.close());

test('the patterns: a team reads its own line\'s and never changes one, the manager reads and changes both, the admin gets none', async () => {
  assert.deepEqual(Object.keys((await call('GET', '/api/team/request-patterns', tok.hana)).patterns), ['pack']);
  assert.deepEqual(Object.keys((await call('GET', '/api/team/request-patterns', tok.abebe)).patterns), ['agri']);
  const both = (await call('GET', '/api/team/request-patterns', tok.meron)).patterns;
  assert.deepEqual(Object.keys(both), ['agri', 'pack']);
  assert.equal(both.pack.checked, null, 'the first version, to be checked by the team');
  const same = { steps: both.pack.steps, rev: both.pack.rev };
  for (const who of ['hana', 'abebe']) for (const more of ['', '/right']) assert.equal((await call('POST', `/api/team/request-patterns/pack${more}`, tok[who], same)).http, 403);
  assert.equal((await call('GET', '/api/team/request-patterns', admin)).http, 403);
  assert.equal((await call('POST', '/api/team/request-patterns/pack', admin, same)).http, 403);
  assert.equal((await call('GET', '/api/team/request-patterns')).http, 401);
  assert.equal((await call('POST', '/api/team/request-patterns/constructor', tok.meron, same)).http, 404);
  const right = await call('POST', '/api/team/request-patterns/pack/right', tok.meron, { rev: both.pack.rev });
  assert.equal(right.patterns.pack.checked.by.name, 'meron');
  // the other manager still has the page from before open: told, and nothing is undone
  const late = await call('POST', '/api/team/request-patterns/pack', tok.tigist, same);
  assert.equal(late.http, 409);
  assert.equal(late.patterns.pack.rev, 1);
  const circle = structuredClone(both.pack.steps); circle[0].after = [circle[2].id];
  const no = await call('POST', '/api/team/request-patterns/pack', tok.meron, { steps: circle, rev: 1 });
  assert.equal(no.http, 400);
  assert.match(no.error, /cannot wait for itself/);
  assert.equal((await call('GET', '/api/team/request-patterns', tok.meron)).patterns.pack.steps[0].after, 'above', 'nothing was saved');
});

test('a map starts by itself when the order is won, and a change of the pattern does not touch it', async () => {
  const won = await lead('hana', FIRST, { status: 'won', outcome: { amount: 85000, currency: 'ETB' } });
  assert.equal(won.http, 200);
  assert.equal(won.inquiry.map.steps.length, 9);
  const kept = JSON.stringify(won.inquiry.map);
  const p = (await call('GET', '/api/team/request-patterns', tok.meron)).patterns.pack;
  const steps = [{ id: 'new-1', name: 'Only step', who: { kind: 'client' }, days: 1, docs: ['One paper'], after: 'above' }];
  assert.equal((await call('POST', '/api/team/request-patterns/pack', tok.meron, { steps, rev: p.rev })).http, 200);
  const now = (await call('GET', '/api/team/inquiries', tok.hana)).inquiries.find((l) => l.id === FIRST.id);
  assert.equal(JSON.stringify(now.map), kept, 'the running map is as it was');
  const other = await map('hana', PLAIN);
  assert.deepEqual(other.inquiry.map.steps.map((s) => s.name), ['Only step'], 'a new one follows the changed pattern');
  assert.equal((await map('hana', PLAIN)).unchanged, true, 'started once');
  // back to the first version, for the tests below
  const back = (await call('GET', '/api/team/request-patterns', tok.meron)).patterns.pack;
  assert.equal((await call('POST', '/api/team/request-patterns/pack', tok.meron, { steps: p.steps, rev: back.rev })).http, 200);
});

test('an order won before the maps existed has none until someone presses "Start the map"', async () => {
  const list = (await call('GET', '/api/team/inquiries', tok.hana)).inquiries;
  assert.equal(list.find((l) => l.id === OLD.id).map, undefined);
  // correcting its amount starts nothing
  assert.equal((await lead('hana', OLD, { status: 'won', outcome: { amount: 5, currency: 'ETB' } })).inquiry.map, undefined);
  const r = await map('hana', OLD);
  assert.equal(r.inquiry.map.steps.length, 9);
  assert.ok(Date.now() - Date.parse(r.inquiry.map.at) < 60000, 'its days count from today');
  assert.equal(stepOf(r, 'Order confirmed').state, 'todo', 'its signed quote is missing');
});

test('SEC: the other line gets the same 404 on every map route, the admin and strangers get nothing', async () => {
  const started = await map('hana', FIRST);
  const s = stepOf(started, 'Artwork received'), before = JSON.stringify(started.inquiry.map);
  const tries = [['', {}], ['/steps', { name: 'Mine' }], [`/steps/${s.id}`, { state: 'client' }], [`/steps/${s.id}/docs`, { doc: s.docs[0].id, note: 'x' }], ['/undo', {}], ['/send', { to: people.abebe.id, step: s.id, days: 1 }]];
  for (const [more, body] of tries) {
    const r = await map('abebe', FIRST, body, more);
    assert.equal(r.http, 404, `agriculture on ${more || '/map'}`);
    assert.deepEqual(JSON.parse(r.text), { error: 'Enquiry not found.' });
    assert.equal((await call('POST', `/api/team/inquiries/${FIRST.id}/map${more}`, admin, body)).http, 403, `the admin on ${more || '/map'}`);
    assert.equal((await call('POST', `/api/team/inquiries/${FIRST.id}/map${more}`, null, body)).http, 401);
    assert.equal((await map('abebe', { id: 'inq_no_such' }, body, more)).text, r.text, 'the same as for one that is not there');
  }
  const now = (await call('GET', '/api/team/inquiries', tok.hana)).inquiries.find((l) => l.id === FIRST.id);
  assert.equal(JSON.stringify(now.map), before);
  assert.equal((await map('meron', FIRST, { state: 'client' }, `/steps/${s.id}`)).http, 200, 'the manager works both lines');
});

test('a document is a file of this enquiry: one of another enquiry is refused, and removing it opens the step', async () => {
  let r = await map('hana', FILES);
  const s = stepOf(r, 'Artwork received');
  const foreign = await upload('hana', FIRST, 'other.png');
  assert.equal(foreign.http, 200);
  const no = await putDoc('hana', FILES, s, { file: foreign.file });
  assert.equal(no.http, 400);
  assert.match(no.error, /not on this request/);
  const up = await upload('hana', FILES, 'Logo.png');
  assert.ok(up.inquiry.files.some((f) => f.id === up.file), 'the route says which file it kept');
  assert.equal((await putDoc('hana', FILES, s, { file: up.file })).http, 200);
  r = await setStep('hana', FILES, s, { state: 'done', anyway: true });
  assert.equal(stepOf(r, 'Artwork received').state, 'done');
  const gone = await call('DELETE', `/api/team/inquiries/${FILES.id}/files/${up.file}`, tok.dawit);
  assert.equal(gone.http, 200);
  assert.equal(stepOf(gone, 'Artwork received').state, 'work', 'open again');
  assert.equal(stepOf(gone, 'Artwork received').docs[0].file, undefined, 'missing again');
  const line = gone.inquiry.map.log.at(-1);
  assert.deepEqual([line.by.name, line.from, line.to], ['dawit', 'done', 'work'], 'the history says who');
});

test('"Undo" of Won takes the map it started with it; a map someone worked on since keeps the move', async () => {
  assert.equal((await lead('hana', UNDONE, { status: 'won', outcome: { unknown: true } })).inquiry.map.steps.length, 9);
  const back = await lead('hana', UNDONE, {}, '/undo');
  assert.equal(back.inquiry.map, undefined);
  assert.equal(back.inquiry.status, 'contacted');
  const again = await lead('hana', UNDONE, { status: 'won', outcome: { unknown: true } });
  await setStep('dawit', UNDONE, stepOf(again, 'Printing'), { state: 'work' });
  const no = await lead('hana', UNDONE, {}, '/undo');
  assert.equal(no.http, 409);
  assert.equal(no.inquiry.map.steps.length, 9);
  // one that ran before the order was won stays, without the website's own tick
  await map('hana', SENT);
  const s = stepOf(await map('hana', SENT), 'Order confirmed');
  await putDoc('hana', SENT, s, { note: 'Signed on paper' });
  assert.equal(stepOf(await lead('hana', SENT, { status: 'won', outcome: { unknown: true } }), 'Order confirmed').by.name, 'The website');
  const kept = await lead('hana', SENT, {}, '/undo');
  assert.equal(kept.http, 200);
  assert.equal(stepOf(kept, 'Order confirmed').state, 'todo');
  assert.equal(kept.inquiry.map.log.at(-1).title, 'Order confirmed: Signed quote added');
});

test('two people on one step: the second is told, and what is lost rests', async () => {
  const s = stepOf(await map('hana', RACE), 'Printing');
  assert.equal((await setStep('dawit', RACE, s, { state: 'work', was: 'todo' })).http, 200);
  const late = await setStep('hana', RACE, s, { state: 'skip', reason: 'Plain', was: 'todo' });
  assert.equal(late.http, 409);
  assert.match(late.error, /dawit changed this step/);
  await map('hana', LOST);
  assert.equal((await lead('hana', LOST, { status: 'lost', outcome: { reason: 'price' } })).http, 200);
  const no = await setStep('hana', LOST, stepOf(await map('hana', LOST), 'Printing'), { state: 'work' });
  assert.equal(no.http, 409);
  assert.match(no.error, /This request is Lost/);
});

test('send to a colleague: a step to someone of the line or a manager; a whole request only by the manager', async () => {
  const s = stepOf(await map('hana', SENT), 'Printing');
  assert.equal((await lead('hana', SENT, { assign: 'me' })).http, 200);
  assert.equal((await map('hana', SENT, { to: people.abebe.id, step: s.id, days: 2 }, '/send')).http, 400, 'the other line cannot do it: they may not see the request');
  assert.equal((await map('hana', SENT, { to: people.dawit.id, step: s.id }, '/send')).http, 200, 'it has its 4 days from the pattern');
  assert.equal((await map('hana', SENT, { to: people.dawit.id, step: s.id, days: 4 }, '/send')).http, 409, 'they do it already');
  const checked = stepOf(await map('hana', SENT), 'Checked');
  assert.match((await map('hana', SENT, { to: people.dawit.id, step: checked.id }, '/send')).error, /how many working days/);
  const r = await map('hana', SENT, { to: people.meron.id, step: checked.id, days: 1 }, '/send');
  assert.deepEqual(stepOf(r, 'Checked').who, { kind: 'person', id: people.meron.id, name: 'meron' });
  assert.equal((await map('hana', SENT, { to: people.dawit.id }, '/send')).http, 403, 'a whole request is handed out by a manager');
  const whole = await map('meron', SENT, { to: people.dawit.id }, '/send');
  assert.equal(whole.inquiry.assignee.name, 'dawit');
  // now dawit holds it and meron does the step: hana may not pass it on
  assert.equal((await map('hana', SENT, { to: people.hana.id, step: checked.id, days: 1 }, '/send')).http, 403);
});

test('names, reasons and notes are kept as the plain text they are, and a day that does not exist is refused', async () => {
  await map('hana', BAD);
  const evil = '<img src=x onerror=alert(1)>';
  const r = await map('hana', BAD, { name: evil, who: { kind: 'role', name: '<b>Press</b>' }, docs: [evil], after: null }, '/steps');
  assert.equal(r.http, 200);
  assert.equal(r.inquiry.map.steps[0].name, evil, 'text: the page, the email and the print write it as text');
  const pay = stepOf(r, 'Paid');
  await putDoc('hana', BAD, pay, { note: 'R-1' });
  for (const on of ['2026-13-45', '2026-02-30', 'soon', null, { $gt: '' }]) assert.equal((await setStep('hana', BAD, pay, { state: 'done', anyway: true, money: { amount: 1, currency: 'ETB', on } })).http, 409);
  for (const body of [{ state: 'constructor' }, { state: '__proto__' }, { state: {} }, { who: { kind: 'person', id: people.abebe.id } }, { days: 1e9 }]) assert.equal((await setStep('hana', BAD, pay, body)).http, 400, JSON.stringify(body));
  assert.equal((await map('hana', BAD, { state: 'work' }, '/steps/constructor')).http, 404);
});

test('a caller without an email address, from won to paid, step by step', async () => {
  let r = await lead('hana', PLAY, { status: 'won', outcome: { amount: 85000, currency: 'ETB' } });
  assert.equal(r.inquiry.email, '');
  const money = { Deposit: { amount: 25000, currency: 'ETB', on: today }, Paid: { amount: 60000, currency: 'ETB', on: today } };
  for (const name of r.inquiry.map.steps.map((s) => s.name)) {
    const s = stepOf(r, name);
    if (s.state === 'done') continue;
    for (const d of s.docs) r = await map('hana', PLAY, { doc: d.id, note: `${d.name}, seen` }, `/steps/${s.id}/docs`);
    // the last document of "Order confirmed" was all the website waited for
    if (stepOf(r, name).state === 'done') { assert.equal(name, 'Order confirmed'); continue; }
    r = await setStep('hana', PLAY, s, { state: 'done', was: 'todo', ...(money[name] && { money: money[name] }) });
    assert.equal(r.http, 200, `${name}: ${r.error}`);
  }
  assert.ok(r.inquiry.map.steps.every((s) => s.state === 'done'));
  assert.deepEqual(r.inquiry.map.steps.filter((s) => s.money).map((s) => [s.pay, s.money.amount]), [['deposit', 25000], ['paid', 60000]]);
});
