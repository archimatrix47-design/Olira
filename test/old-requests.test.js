// The Privacy page says: "We keep a request for 3 years after our last contact with you, then delete it."
// (WO-25). A person does the deleting: the manager gets a list of what is due, ticks and deletes. Nothing
// is due before 2029, so the tests of the rule put the clock forward, and those of the server put the
// dates back. What must hold: the last contact is the newest date in the request, a buyer who came back
// keeps the earlier requests, only the manager may look and delete, what is not due is never deleted
// whatever is asked, an order is marked, and a deleted request takes its files and the AI worker's drafts along.
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dueToDelete, newestDate } from '../lib/old-requests.js';
import { KEEP_YEARS } from '../lib/privacy.js';

const NOW = Date.parse('2032-06-15T09:00:00Z');
const EDGE = 2032 - KEEP_YEARS; // 15 June of this year is the first day still kept
const on = (day) => `${day}T08:00:00.000Z`;
const request = (id, day, more = {}) => ({ id, createdAt: on(day), name: `Buyer ${id}`, email: `${id.slice(-6)}@gmail.com`, phone: '', line: 'pack', status: 'lost', activity: [], history: [], ...more });
const dueIds = (requests, customers = [], now = NOW) => dueToDelete({ requests, customers, now }).map((x) => x.id);

/* ---------- the rule ---------- */

test('a request is due the day after its last contact turned the age on the Privacy page', () => {
  assert.equal(KEEP_YEARS, 3, 'the page, this list and the tests read the same number');
  assert.deepEqual(dueIds([request('a', `${EDGE}-06-14`), request('b', `${EDGE}-06-15`), request('c', `${EDGE}-06-16`)]), ['a']);
  assert.deepEqual(dueIds([request('b', `${EDGE}-06-15`)], [], NOW + 86400000), ['b'], 'and the next one a day later');
  assert.deepEqual(dueIds([request('a', '2026-04-01')], [], Date.parse('2026-12-28T09:00:00Z')), [], 'nothing today');
});

test('every kind of contact, and every plan, counts: the newest date in the request', () => {
  const old = `${EDGE - 2}-01-10`, late = `${EDGE}-09-01`;
  const kept = {
    'a call': { activity: [{ type: 'call', at: on(late) }] },
    'the buyer answered': { activity: [{ type: 'answered', at: on(late) }] },
    'an email from us': { activity: [{ type: 'reply', at: on(late), to: 'a@example.com' }] },
    'a change of stage': { history: [{ at: on(late), status: 'lost' }] },
    'a quote': { quotes: [{ number: 'P-1', at: on(late) }] },
    'a quote sent': { quote: { at: on(old), sent: { at: on(late) } } },
    'a step of the map': { map: { at: on(old), steps: [{ name: 'Print', state: 'done', at: on(late) }] } },
    'a payment on the map': { map: { steps: [{ money: { on: late } }] } },
    'a delivery day in the outcome': { status: 'won', outcome: { delivery: late } },
    'a next step': { nextStep: { on: late, at: on(old) } },
    'a file': { files: [{ id: 'f', at: on(late) }] },
  };
  for (const [what, more] of Object.entries(kept)) assert.deepEqual(dueIds([request('a', old, more)]), [], what);
  // what the AI worker noted by itself is no contact, and words or numbers are no dates
  assert.deepEqual(dueIds([request('a', old, { activity: [{ type: 'ai-note', at: on(late), text: 'x' }] })]), ['a']);
  assert.deepEqual(dueIds([request('a', old, { message: `Call me on ${late}, order 20320901`, quantity: 1977955200000 })]), ['a']);
  assert.equal(newestDate({ createdAt: 'yesterday', name: 'x' }), 0);
  // a request without any date says nothing about its age: it is not in the list
  assert.deepEqual(dueIds([request('a', old, { createdAt: '' })]), []);
});

test('the promise is about the buyer: whoever wrote again keeps the earlier requests', () => {
  const first = request('a', '2027-01-10', { status: 'won', email: 'abebe@example.com', phone: '0944 555 666' });
  assert.deepEqual(dueIds([first, request('b', '2031-01-10', { phone: '+251 944 555 666' })]), [], 'the same phone number, typed another way');
  assert.deepEqual(dueIds([first, request('b', '2031-01-10', { email: 'Abebe@example.com' })]), [], 'the same email address');
  assert.deepEqual(dueIds([first, request('b', '2031-01-10', { name: first.name })]), ['a'], 'the same name proves nothing');
});

test('an order is marked, also when it was put away later; the oldest contact comes first', () => {
  const list = dueToDelete({ now: NOW, requests: [
    request('lost', '2028-03-01'), request('won', '2028-02-01', { status: 'won' }),
    request('away', '2028-01-01', { line: 'agri', status: 'archived', history: [{ status: 'won', at: on('2028-01-02') }, { status: 'archived', at: on('2028-01-03') }] }),
  ] });
  assert.deepEqual(list.map((x) => [x.id, x.line, x.order, x.last.slice(0, 10)]), [['away', 'agri', true, '2028-01-03'], ['won', 'pack', true, '2028-02-01'], ['lost', 'pack', false, '2028-03-01']]);
  assert.match(list[1].ref, /^P-20280201-/);
  // the list is for deleting, so it carries no name, email address or phone number of a request
  assert.deepEqual(Object.keys(list[0]).sort(), ['id', 'kind', 'last', 'line', 'order', 'ref', 'status']);
});

test('customers from the spreadsheet follow the same rule; one without a date is not in the list', () => {
  const customer = (id, at, more = {}) => ({ id, name: `Customer ${id}`, phone: '', email: `${id}@gmail.com`, line: 'agri', at, ...more });
  const list = dueToDelete({ now: NOW, requests: [request('r', '2031-05-01', { phone: '0911 222 333' })], customers: [customer('old', on('2027-01-05'), { company: 'Old Cafe' }), customer('none', undefined), customer('back', on('2027-01-05'), { phone: '0911222333' })] });
  assert.deepEqual(list, [{ kind: 'customer', id: 'old', line: 'agri', last: on('2027-01-05'), name: 'Old Cafe' }]);
});

/* ---------- on the server ---------- */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-old-requests-'));
for (const key of ['PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL', 'SITE_ENV', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) process.env[key] = '';
Object.assign(process.env, {
  NODE_ENV: 'test', DATA_DIR: tmp, UPLOADS_DIR: path.join(tmp, 'uploads'), EMAIL_CONFIG_PATH: path.join(tmp, 'email-config.json'), INTEGRATIONS_CONFIG_PATH: path.join(tmp, 'integrations-config.json'),
  JWT_SECRET: 'test_secret_that_is_at_least_32_chars_long', ADMIN_PASSWORD: 'test_admin_password_123', ADMIN_LOGIN_RATE_PER_MIN: '1000', GENERAL_RATE_PER_MIN: '1000', INQUIRY_RATE_PER_MIN: '1000',
});
const { app } = await import('../server.js');
let base, server;
const PASSWORD = 'member-password-123', tokens = {};
const call = async (method, p, who, body) => {
  const r = await fetch(base + p, { method, headers: { ...(who ? { Authorization: `Bearer ${tokens[who]}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36' }, body: body ? JSON.stringify(body) : undefined });
  return { http: r.status, headers: r.headers, ...(await r.json().catch(() => ({}))) };
};
const LIST = '/api/team/manager/old-requests', DELETE = `${LIST}/delete`;

test.before(async () => {
  server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
  tokens.admin = (await call('POST', '/api/admin/login', '', { password: 'test_admin_password_123' })).token;
  for (const role of ['agri', 'pack', 'manager', 'accountant']) {
    await call('POST', '/api/admin/team', 'admin', { member: { name: `Tester ${role}`, email: `${role}@example.com`, role, password: PASSWORD } });
    tokens[role] = (await call('POST', '/api/team/login', '', { email: `${role}@example.com`, password: PASSWORD })).token;
    assert.ok(tokens[role], role);
  }
});
test.after(() => { server?.closeAllConnections?.(); server?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const ago = (years, days = 0) => { const d = new Date(Date.now() - days * 86400000); d.setUTCFullYear(d.getUTCFullYear() - years); return d.toISOString(); };
const write = (name, v) => fs.writeFileSync(path.join(tmp, name), JSON.stringify(v));
const A = 'inq_1000000000000_aaaaaa', WON = 'inq_1000000000001_bbbbbb', C = 'inq_1000000000002_cccccc', CALLED = 'inq_1000000000003_dddddd', NEW = 'inq_1000000000004_eeeeee';
const filesOf = (id) => path.join(tmp, 'client-files', id);
function seed() {
  const old = (id, more) => ({ ...request(id, '2020-01-01'), createdAt: ago(KEEP_YEARS, 30), ...more });
  write('inquiries.json', [old(A, { name: 'Secret Name', files: [{ id: 'fil_1', name: 'art.pdf', stored: 'fil_1.pdf' }] }), old(WON, { status: 'won' }), old(C), old(CALLED, { activity: [{ id: 'act_1', type: 'call', at: ago(1) }] }), old(NEW, { createdAt: ago(0, 3) })]);
  write('customers.json', [{ id: 'cus_aaaaaaaaaaaa', name: 'Gone Client', email: 'gone@gmail.com', line: 'agri', at: ago(KEEP_YEARS, 9) }, { id: 'cus_bbbbbbbbbbbb', name: 'New Client', email: 'new@gmail.com', line: 'agri', at: ago(1) }]);
}
const left = async () => (await call('GET', '/api/team/inquiries', 'manager')).inquiries.map((x) => x.id).sort();

test('only the manager sees the list and deletes', async () => {
  seed();
  for (const who of ['', 'admin', 'agri', 'pack', 'accountant']) {
    const http = who ? 403 : 401;
    assert.equal((await call('GET', LIST, who)).http, http, `${who || 'nobody'} looks`);
    assert.equal((await call('POST', DELETE, who, { requests: [C], customers: ['cus_aaaaaaaaaaaa'] })).http, http, `${who || 'nobody'} deletes`);
  }
  const list = await call('GET', LIST, 'manager');
  assert.deepEqual([list.http, list.headers.get('cache-control'), list.years, list.total], [200, 'no-store', KEEP_YEARS, 4]);
  assert.deepEqual(list.items.map((x) => [x.id, !!x.order]).sort(), [['cus_aaaaaaaaaaaa', false], [A, false], [WON, true], [C, false]]);
  assert.deepEqual(await left(), [A, WON, C, CALLED, NEW], 'looking deletes nothing');
});

test('a deleted request goes for good with its files; what is not due stays, whatever is asked', async () => {
  seed();
  for (const id of [A, CALLED]) { fs.mkdirSync(filesOf(id), { recursive: true }); fs.writeFileSync(path.join(filesOf(id), 'fil_1.pdf'), 'x'); }
  const draft = (lead) => ({ id: `d_${lead}`, lead, task: 'sort', line: 'pack', made: new Date().toISOString() });
  write('ai-drafts.json', { jobs: [draft(A)], drafts: [draft(A), draft(C)] });
  assert.equal((await call('POST', DELETE, 'manager', {})).http, 400, 'nothing ticked');
  assert.equal((await call('POST', DELETE, 'manager', { requests: Array.from({ length: 201 }, (_, i) => `inq_${i}`) })).http, 400, 'too many at once');
  const out = await call('POST', DELETE, 'manager', { requests: [A, CALLED, NEW, 'inq_nothing', '__proto__', 7, null], customers: ['cus_aaaaaaaaaaaa', 'cus_bbbbbbbbbbbb'] });
  assert.deepEqual([out.http, out.deleted, out.kept, out.total], [200, 2, 5, 2]);
  assert.deepEqual(await left(), [WON, C, CALLED, NEW], 'the one called last year and the new one stay');
  assert.deepEqual((await call('GET', '/api/team/customers', 'manager')).customers.map((c) => c.name), ['New Client']);
  assert.deepEqual([A, CALLED].map((id) => fs.existsSync(filesOf(id))), [false, true], 'the files go with the request');
  const book = JSON.parse(fs.readFileSync(path.join(tmp, 'ai-drafts.json'), 'utf8'));
  assert.deepEqual([book.jobs, book.drafts].map((l) => l.map((x) => x.lead)), [[], [C]], 'and so do the drafts of the AI worker');
  // noted one by one, and without the buyer
  await new Promise((r) => setTimeout(r, 200)); // the log is written in the background
  const notes = fs.readFileSync(path.join(tmp, 'admin-audit.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => ['inquiry_deleted', 'customer_removed'].includes(l.event));
  assert.deepEqual(notes.map((l) => [l.event, l.inquiry]), [['inquiry_deleted', A], ['customer_removed', undefined]]);
  assert.doesNotMatch(JSON.stringify(notes), /Secret Name|Gone Client|gmail\.com/);
  assert.equal((await call('POST', DELETE, 'manager', { requests: [A] })).deleted, 0, 'a second press finds nothing left');
});
