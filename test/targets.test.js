// Monthly targets: only the manager sets them, each team reads its own line, and
// progress is counted from the enquiries for the current month.
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanTargets, registerTargets, thisMonth } from '../lib/targets.js';
import { fakePage } from './fake-page.js';
import { progress, monthOf } from '../lib/targets-progress.js';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-targets-'));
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
test.before(async () => { await new Promise((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => server?.close());
const req = (method, p, { token, body } = {}) => fetch(base + p, { method, headers: { 'User-Agent': 'Mozilla/5.0 Chrome/140', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
const admin = async () => (await (await req('POST', '/api/admin/login', { body: { password: process.env.ADMIN_PASSWORD } })).json()).token;
async function member(role, email) {
  await req('POST', '/api/admin/team', { token: await admin(), body: { member: { name: `${role} t`, email, role, password: 'member-password-12' } } });
  return (await (await req('POST', '/api/team/login', { body: { email, password: 'member-password-12' } })).json()).token;
}

test('targets are whole numbers or blank (self-check)', () => {
  const ok = cleanTargets({ agri: { enquiries: '30', quotes: 12, wonValue: '250,000', currency: 'USD' }, pack: { enquiries: '' } });
  assert.deepEqual(ok.targets.agri, { enquiries: 30, quotes: 12, wonValue: 250000, currency: 'USD', contacted: null });
  assert.deepEqual(ok.targets.pack, { enquiries: null, quotes: null, wonValue: null, currency: 'ETB', contacted: null }, 'blank is no target; packaging defaults to birr');
  for (const bad of ['-1', '2.5', 'lots']) assert.ok(cleanTargets({ agri: { enquiries: bad } }).error, bad);
  // the fourth figure (WO-29): a share of buyers contacted within 24 hours
  assert.equal(cleanTargets({ agri: { contacted: '80' } }).targets.agri.contacted, 80);
  for (const bad of ['101', '-5', 'most']) assert.match(cleanTargets({ agri: { contacted: bad } }).error || '', /0 to 100/, bad);
});

test('the manager sets the targets; each team reads its own line; nobody else', async () => {
  const mgr = await member('manager', 'mgr.tg@example.com'), agri = await member('agri', 'agri.tg@example.com'), pack = await member('pack', 'pack.tg@example.com');
  const body = { targets: { agri: { enquiries: 30, quotes: 12, wonValue: 250000, currency: 'USD' }, pack: { enquiries: 40, quotes: 20, wonValue: 900000, currency: 'ETB' } } };
  assert.equal((await req('POST', '/api/team/targets', { body })).status, 401);
  assert.equal((await req('POST', '/api/team/targets', { token: agri, body })).status, 403, 'a team cannot set them');
  assert.equal((await req('POST', '/api/team/targets', { token: await admin(), body })).status, 403, 'nor the admin');
  assert.equal((await req('POST', '/api/team/targets', { token: mgr, body: { targets: { agri: { enquiries: 'lots' } } } })).status, 400);
  assert.equal((await req('POST', '/api/team/targets', { token: mgr, body })).status, 200);
  const a = await (await req('GET', '/api/team/targets', { token: agri })).json();
  assert.deepEqual(Object.keys(a.targets), ['agri'], 'the agriculture team sees its own line only');
  assert.equal(a.targets.agri.enquiries, 30);
  const k = await (await req('GET', '/api/team/targets', { token: pack })).json();
  assert.deepEqual(Object.keys(k.targets), ['pack']);
  const m = await (await req('GET', '/api/team/targets', { token: mgr })).json();
  assert.deepEqual(Object.keys(m.targets).sort(), ['agri', 'pack']);
});

test('targets month by month: each month its own, empty until set; a team reads its line of the month (WO-29)', async () => {
  // far ahead: the targets of a month that is over cannot be changed (WO-18)
  const mgr = await member('manager', 'mgr.tm@example.com'), agri = await member('agri', 'agri.tm@example.com');
  const feb = { agri: { enquiries: 20, quotes: 8, wonValue: 50000, currency: 'USD', contacted: 90 }, pack: { enquiries: 30 } };
  assert.equal((await req('POST', '/api/team/targets', { token: agri, body: { month: '2098-02', targets: feb } })).status, 403);
  assert.equal((await req('POST', '/api/team/targets', { token: mgr, body: { month: '2098-13', targets: feb } })).status, 400, 'a real month');
  assert.equal((await req('POST', '/api/team/targets', { token: mgr, body: { month: '2098-02', targets: { agri: { contacted: 120 } } } })).status, 400, 'a share up to 100');
  assert.equal((await req('POST', '/api/team/targets', { token: mgr, body: { month: '2098-02', targets: feb } })).status, 200);
  const got = await (await req('GET', '/api/team/targets?month=2098-02', { token: mgr })).json();
  assert.equal(got.own, true);
  assert.equal(got.targets.agri.contacted, 90);
  assert.ok(got.months.includes('2098-02'));
  const jan = await (await req('GET', '/api/team/targets?month=2098-01', { token: mgr })).json();
  assert.equal(jan.own, false, 'January has none of its own');
  assert.notEqual(jan.targets.agri.contacted, 90, 'and does not borrow February\'s');
  const team = await (await req('GET', '/api/team/targets?month=2098-02', { token: agri })).json();
  assert.deepEqual(Object.keys(team.targets), ['agri']);
  assert.equal(team.targets.agri.enquiries, 20);
  assert.equal(team.months, undefined, 'the list of months is the manager\'s');
});

test('the fourth figure: buyers contacted within 24 hours, a share against its target', () => {
  const now = new Date(2026, 9, 16, 12).getTime(), oct = (d, h = 10) => new Date(2026, 9, d, h).toISOString();
  const leads = [
    { line: 'pack', createdAt: oct(2), status: 'contacted', activity: [{ type: 'call', at: oct(2, 12) }] },
    { line: 'pack', createdAt: oct(5), status: 'contacted', activity: [{ type: 'call', at: oct(8) }] },
    { line: 'pack', createdAt: oct(16, 11), status: 'new' }, // not a day old: not counted yet
  ];
  const p = progress(leads, { contacted: 80 }, 'pack', now);
  assert.deepEqual([p.contacted.done, p.contacted.target, p.contacted.of, p.contacted.onPace], [50, 80, 2, false]);
  assert.equal(progress(leads, {}, 'pack', now).contacted.target, null, 'empty until set');
  assert.equal(progress([], { contacted: 80 }, 'pack', now).contacted.done, null, 'nothing to measure yet');
});

test('progress counts this month: enquiries, enquiries quoted, value won in the currency', () => {
  const now = Date.UTC(2026, 9, 16, 9); // 16 October, 12:00 in Addis Ababa: half way
  const oct = (d) => new Date(Date.UTC(2026, 9, d, 7)).toISOString(), sep = new Date(Date.UTC(2026, 8, 28, 7)).toISOString();
  const leads = [
    { line: 'agri', createdAt: oct(2), status: 'won', quote: { currency: 'USD', total: 92500 }, history: [{ status: 'won', at: oct(10) }], activity: [{ type: 'quote', at: oct(5) }, { type: 'reply', at: oct(5) }] },
    { line: 'agri', createdAt: oct(8), status: 'quoted', activity: [{ type: 'quote', at: oct(9) }, { type: 'reply', at: oct(9) }, { type: 'quote', at: oct(12) }, { type: 'reply', at: oct(12) }] },
    { line: 'agri', createdAt: sep, status: 'won', quote: { currency: 'EUR', total: 10000 }, history: [{ status: 'won', at: oct(3) }], activity: [{ type: 'quote', at: sep }, { type: 'reply', at: sep }] },
    { line: 'agri', createdAt: oct(20), status: 'new' }, // after "now"
    { line: 'pack', createdAt: oct(3), status: 'new' },
  ];
  const p = progress(leads, { enquiries: 6, quotes: 4, wonValue: 100000, currency: 'USD' }, 'agri', now);
  assert.equal(p.enquiries.done, 2, 'two agriculture enquiries arrived this month by now');
  assert.equal(p.quotes.done, 2, 'two enquiries quoted this month: the second one\'s corrected version is not another quote, and September\'s does not count');
  assert.equal(p.wonValue.done, 92500);
  assert.equal(p.wonValue.won, 2);
  assert.equal(p.wonValue.otherCurrency, 1, 'a win in euros is counted apart, not added at the wrong rate');
  const half = monthOf(now).elapsed;
  assert.ok(half > 0.45 && half < 0.55);
  assert.equal(p.enquiries.onPace, false, '2 of 6 by mid month is behind');
  assert.equal(p.quotes.onPace, true, '2 of 4 by mid month is on pace');
  assert.equal(progress(leads, {}, 'agri', now).enquiries.target, null, 'no target set');
});

test('the month of the targets is the one in Addis Ababa, whatever the zone of the server', () => {
  // 31 December 22:30 UTC is already 2027 in Addis Ababa
  const m = monthOf(Date.parse('2026-12-31T22:30:00Z'));
  assert.deepEqual([m.name, new Date(m.start).toISOString()], ['January 2027', '2026-12-31T21:00:00.000Z']);
  assert.equal(monthOf(Date.parse('2026-12-31T20:30:00Z')).name, 'December 2026');
});

/** The targets box alone, with a clock and a store of its own. */
function box(file, leads) {
  const routes = {}, state = { file };
  const made = registerTargets({ get: (p, ...h) => { routes[`GET ${p}`] = h.at(-1); }, post: (p, ...h) => { routes[`POST ${p}`] = h.at(-1); } },
    { dataDir: '/x', readJsonFile: (f, d) => (state.file ? structuredClone(state.file) : d), writeJsonFile: (f, d) => { state.file = structuredClone(d); return true; }, audit() {}, roleAuth: () => () => {}, leads: { all: async () => leads } });
  return { ...made, state, call: async (key, r) => { const out = { status: 200 }; await routes[key]({ query: {}, user: { id: 'm', role: 'manager' }, ...r }, { set() {}, status(c) { out.status = c; return this; }, json(b) { out.body = b; } }); return out; } };
}

test('last month\'s targets and result are written down once and never worked out again with a new target (WO-18)', async () => {
  const at = (day, h = 9) => new Date(Date.UTC(2026, 10, day, h)).toISOString(); // November 2026
  const leads = [
    { line: 'agri', createdAt: at(3), status: 'won', quote: { currency: 'USD', total: 40000, at: at(4), sent: { at: at(4) } }, history: [{ status: 'won', at: at(20) }], activity: [{ type: 'call', at: at(3, 12) }] },
    { line: 'agri', createdAt: at(30, 20), status: 'contacted', activity: [{ type: 'call', at: new Date(Date.UTC(2026, 11, 1, 9)).toISOString() }] },
    { line: 'agri', createdAt: new Date(Date.UTC(2026, 11, 1, 5)).toISOString(), status: 'new' },
  ];
  const b = box({ agri: { enquiries: 4, quotes: 1, wonValue: 50000, currency: 'USD', contacted: 50 }, pack: {}, updatedAt: '2026-10-20T08:00:00Z', by: 'm' }, leads);
  assert.equal(await b.keepResults(Date.parse('2026-12-01T10:00:00Z')), 2, 'on the first day of a month the last one is still too young to judge: only the two before it');
  assert.equal(b.state.file.results['2026-11'], undefined);
  assert.equal(await b.keepResults(Date.parse('2026-12-02T10:00:00Z')), 1);
  const kept = b.state.file.results['2026-11'];
  assert.deepEqual([kept.lines.agri.enquiries.done, kept.lines.agri.enquiries.target, kept.lines.agri.quotes.done, kept.lines.agri.wonValue.done, kept.lines.agri.contacted.done, kept.lines.agri.contacted.of], [2, 4, 1, 40000, 100, 2], 'counted to the last moment of the month, its last day judged too');
  assert.equal(kept.targets.agri.enquiries, 4);
  // a new target, and an enquiry that changes later, leave it as it was
  assert.equal((await b.call('POST /api/team/targets', { body: { targets: { agri: { enquiries: 1 }, pack: {} } } })).status, 200);
  leads[0].status = 'lost'; leads.pop();
  assert.equal(await b.keepResults(Date.parse('2026-12-20T10:00:00Z')), 0);
  assert.deepEqual(b.state.file.results['2026-11'], kept);
  // the targets for every month were changed after the month ended: which ones held is not known, and that is said
  const late = box({ agri: { enquiries: 9 }, pack: {}, updatedAt: '2026-12-01T08:00:00Z' }, leads);
  await late.keepResults(Date.parse('2026-12-02T10:00:00Z'));
  assert.deepEqual([late.state.file.results['2026-11'].targets, late.state.file.results['2026-11'].lines.agri.enquiries.target], [null, null]);
});

test('the targets of a month that is over cannot be changed, and a new target for every month leaves the old one with it', async () => {
  const last = thisMonth(Date.parse(`${thisMonth()}-01T00:00:00Z`) - 86400000 * 3), b = box({ agri: { enquiries: 7 }, pack: {}, updatedAt: '2026-01-05T08:00:00Z', by: 'm' }, []);
  const r = await b.call('POST /api/team/targets', { body: { month: last, targets: { agri: { enquiries: 1 }, pack: {} } } });
  assert.equal(r.status, 409); assert.match(r.body.error, /is over\. Its targets and its result stay as they were\./);
  await b.call('POST /api/team/targets', { body: { targets: { agri: { enquiries: 12 }, pack: {} } } });
  assert.deepEqual([b.targetsFor(last).agri.enquiries, b.targetsFor(thisMonth()).agri.enquiries], [7, 12]);
  for (const month of [[thisMonth()], { a: 1 }, 5]) assert.equal((await b.call('POST /api/team/targets', { body: { month, targets: {} } })).status, 400);
});

test('the Targets screen shows the kept result of a month that is over, and nothing to fill in', async () => {
  const last = thisMonth(Date.parse(`${thisMonth()}-01T00:00:00Z`) - 86400000 * 3), row = (done, target) => ({ done, target, share: null, expected: null, onPace: true });
  const line = { parts: { all: 11, website: 11, other: 0 }, enquiries: row(11, 20), quotes: row(3, 3), wonValue: { ...row(500, null), currency: 'USD', won: 1, otherCurrency: 0, withoutValue: 0 }, contacted: { ...row(72, 80), of: 11 } };
  const page = fakePage({ '/api/team/targets': { targets: { agri: { enquiries: 999 }, pack: {} }, own: true, months: [], result: { keptAt: '2026-12-02T10:00:00Z', targets: { agri: {} }, lines: { agri: line, pack: line } }, before: null }, '/api/team/inquiries': { inquiries: [] } });
  const { session } = await import('../src/scripts/team/session.js');
  Object.assign(session, { user: { id: 'm' }, oversees: true, line: 'manager', members: [] });
  page.set('#tgMonth', last);
  await (await import('../src/scripts/team/manager/targets-screen.js')).show();
  const text = page.text('#tgNow');
  assert.match(text, /, the result Written down on 2 Dec 2026, against the targets of that month\. A new target does not change it\./);
  assert.match(text, /Enquiries received 11 of 20 .*Below the target/); assert.match(text, /Quotes sent 3 of 3 .*Reached/); assert.match(text, /500 USD, no target set/);
  assert.doesNotMatch(text, /999/, 'never against today\'s target');
  assert.equal(page.text('#tgForm'), '');
  assert.equal(page.text('#toasts'), '');
});
