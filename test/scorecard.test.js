// WO-18: the business week by week. One made-up week is counted by hand here and must come out the
// same on the Scorecard, in the Report and from Ask the data; weeks run Monday to Sunday in Addis
// Ababa; an empty week is 0 and an unknown figure is never one; no name comes out of the server.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import './first-password.js';
import { spanOf, weekSpan, monthSpan, quarterSpan, yearSpan, daySpan, lastDays, before, spansBack, daysText, spanName, kindOf, readSpan } from '../lib/periods.js';
import { periodFigures, stageAt, quotedWaitingAt, moneyText } from '../lib/period-figures.js';
import { buyerTimes, repeatIn } from '../lib/buyer-match.js';
import { scorecardOf, waitingNow, registerScorecard, COLUMNS } from '../lib/scorecard.js';
import { answer } from '../lib/ask-rules.js';
import { buildAiLog } from '../lib/ai-log.js';
import { fakePage } from './fake-page.js';

const HOUR = 3600000, DAY = 24 * HOUR, realFetch = globalThis.fetch; // fakePage puts its own in place
let shift = 0; // whole weeks, so that the same week can stand just before today for the screens
const addis = (day, time = '12:00') => new Date(Date.parse(`${day}T${time}:00+03:00`) + shift * DAY).toISOString();
const NOW = Date.parse(addis('2026-12-24', '15:00')); // a Thursday
let n = 0;
const lead = (day, o = {}) => ({ id: `inq_${++n}`, name: `Buyer ${n}`, company: `Company ${n}`, email: `buyer${n}@example${n}.com`, phone: '', message: '', line: 'agri', product: 'Ethiopian Coffee', status: 'new', createdAt: addis(day), ...o });
const STAFF = { id: 'tm_hana', name: 'Hana T' };
const act = (type, day, time) => ({ type, at: addis(day, time), by: STAFF });
const moved = (status, day, time) => ({ status, at: addis(day, time), by: STAFF });
const quote = (day, total, currency = 'USD') => ({ number: `Q-${++n}`, at: addis(day), currency, total, sent: { at: addis(day, '13:00'), by: STAFF, how: 'email' } });

test('a week runs from Monday to Sunday and a day from midnight to midnight in Addis Ababa', () => {
  const w = weekSpan(NOW);
  assert.deepEqual([w.from, w.to, w.days, w.soFar], ['2026-12-21', '2026-12-27', 7, true]);
  assert.equal(new Date(w.start).toISOString(), '2026-12-20T21:00:00.000Z', 'Monday 00:00 in Addis Ababa is Sunday 21:00 UTC');
  assert.deepEqual([weekSpan(NOW, 1).from, weekSpan(NOW, 1).to, weekSpan(NOW, 1).soFar], ['2026-12-14', '2026-12-20', false]);
  // the last minute of a Sunday and the first of a Monday, whatever the zone of the computer
  assert.equal(weekSpan(Date.parse('2026-12-20T20:59:59Z')).from, '2026-12-14');
  assert.equal(weekSpan(Date.parse('2026-12-20T21:00:00Z')).from, '2026-12-21');
  assert.deepEqual([monthSpan(NOW, 1).from, monthSpan(NOW, 1).to, monthSpan(NOW, 12).from, monthSpan(NOW, 10).to], ['2026-11-01', '2026-11-30', '2025-12-01', '2026-02-28']);
  assert.deepEqual([quarterSpan(NOW).from, quarterSpan(NOW).to, quarterSpan(NOW, 4).from], ['2026-10-01', '2026-12-31', '2025-10-01']);
  assert.deepEqual([yearSpan(NOW, 1).from, yearSpan(NOW, 1).to], ['2025-01-01', '2025-12-31']);
  assert.deepEqual([daySpan(NOW).from, daySpan(NOW, 1).to], ['2026-12-24', '2026-12-23']);
  assert.deepEqual(spansBack('week', 8, NOW).map((s) => s.from).at(0), '2026-11-02');
  assert.deepEqual([before(weekSpan(NOW, 1)).from, before(monthSpan(NOW, 0)).to, before(lastDays(30, NOW)).end], ['2026-12-07', '2026-11-30', NOW - 30 * DAY]);
});

test('a period has the name a person gives it, and one from outside is checked', () => {
  assert.deepEqual([weekSpan(NOW), weekSpan(NOW, 1), monthSpan(NOW, 1), monthSpan(NOW, 2), quarterSpan(NOW), yearSpan(NOW, 1), yearSpan(NOW, 2), daySpan(NOW), daySpan(NOW, 1), daySpan(NOW, 3), lastDays(30, NOW), lastDays(365, NOW)].map((s) => spanName(s, NOW)),
    ['this week so far', 'last week', 'last month', 'October 2026', 'this quarter so far', 'last year', '2024', 'today so far', 'yesterday', '21 Dec 2026', 'the last 30 days', 'the last 12 months']);
  assert.deepEqual([daysText(weekSpan(NOW, 1)), daysText(spanOf('2026-11-30', '2026-12-06', NOW)), daysText(spanOf('2025-12-29', '2026-01-04', NOW))], ['14 to 20 Dec 2026', '30 Nov to 6 Dec 2026', '29 Dec 2025 to 4 Jan 2026']);
  assert.deepEqual(['2026-12-14 2026-12-20', '2026-12-01 2026-12-10'].map((x) => kindOf(spanOf(...x.split(' '), NOW))), ['week', 'days']);
  assert.equal(readSpan('2026-12-14', '2026-12-20', { now: NOW }).span.days, 7);
  for (const [from, to] of [['2026-02-30', '2026-03-02'], ['2026-12-20', '2026-12-14'], ['2027-01-04', '2027-01-10'], ['2020-01-01', '2026-01-01'], [['2026-12-14'], '2026-12-20'], [undefined, undefined], [{}, {}]]) assert.ok(readSpan(from, to, { now: NOW }).error, JSON.stringify([from, to]));
});

/** One week, 14 to 20 December 2026, with something on both sides of its edges. */
function madeUpWeek() {
  const same = { email: 'again@returning.example', company: 'Returning Buyer Trading' };
  return [
    // before the week: an enquiry of a buyer who writes again, quoted in the week, and one won in the week
    lead('2026-11-10', { ...same, status: 'lost', history: [moved('lost', '2026-11-20')], outcome: { status: 'lost', reason: 'price' } }),
    lead('2026-12-01', { status: 'quoted', quotes: [quote('2026-12-15', 40000)], history: [moved('quoted', '2026-12-15')], activity: [act('reply', '2026-12-01', '13:00')] }),
    lead('2026-12-02', { status: 'won', quotes: [quote('2026-12-04', 90000)], history: [moved('quoted', '2026-12-04'), moved('won', '2026-12-18')], outcome: { status: 'won', amount: { currency: 'USD', total: 92500 } } }),
    lead('2026-12-03', { line: 'pack', product: 'Pizza boxes', status: 'won', history: [moved('won', '2026-12-16')], outcome: { status: 'won', amount: null } }),
    // the first and the last minute of the week
    lead('2026-12-14', { ...same, createdAt: addis('2026-12-14', '00:00'), activity: [act('call', '2026-12-14', '09:00')], came: { channel: 'search', source: 'google.com' } }),
    lead('2026-12-20', { createdAt: addis('2026-12-20', '23:59'), activity: [act('reply', '2026-12-23')] }),
    // in the week: quoted at once, a caller, lost for two reasons
    lead('2026-12-15', { line: 'pack', product: 'Pizza boxes', status: 'quoted', quotes: [quote('2026-12-17', 120000, 'ETB')], history: [moved('quoted', '2026-12-17')], activity: [act('reply', '2026-12-15', '14:00')] }),
    lead('2026-12-16', { line: 'pack', source: 'call', status: 'lost', history: [moved('lost', '2026-12-17')], outcome: { status: 'lost', reason: 'minimum' } }),
    // a quote that is only saved is no quote out
    lead('2026-12-17', { status: 'contacted', quotes: [{ number: 'Q-x', at: addis('2026-12-18'), currency: 'USD', total: 5, sent: null }], history: [moved('contacted', '2026-12-17')], activity: [act('call', '2026-12-17', '16:00')] }),
    // one minute before the week, and in the one after it
    lead('2026-12-13', { createdAt: addis('2026-12-13', '23:59') }),
    lead('2026-12-21', { createdAt: addis('2026-12-21', '00:00') }),
  ];
}
const BY_HAND = {
  received: 5, website: 4, contacted: { count: 3, of: 4, share: 0.75, notYet: 0 },
  quoted: 2, quotedValue: { USD: 40000, ETB: 120000 }, quotedWithoutValue: 0, quoteRate: { quoted: 1, of: 5, share: 0.2 },
  won: 2, wonValue: { USD: 92500 }, wonWithoutValue: 1, lost: 1, winRate: 2 / 3, topLost: { count: 1, labels: ['Minimum order too high'] }, lostReasons: [{ label: 'Minimum order too high', count: 1 }],
  quotedWaiting: 2, repeatBuyers: 1,
};

test('one made-up week, counted by hand', () => {
  const list = madeUpWeek();
  assert.deepEqual(periodFigures(list, weekSpan(NOW, 1), { now: NOW }), BY_HAND);
  // an empty week is counted: 0, and a share of nothing is null, never 0%
  const empty = periodFigures(list, weekSpan(NOW, 4), { now: NOW });
  assert.deepEqual([empty.received, empty.quoted, empty.won, empty.lost, empty.repeatBuyers, empty.quotedWaiting], [0, 0, 0, 0, 0, 0]);
  assert.deepEqual([empty.contacted.share, empty.quoteRate.share, empty.winRate, empty.topLost], [null, null, null, null]);
  assert.equal(moneyText(BY_HAND.quotedValue), 'USD 40,000 and ETB 120,000', 'side by side, never added');
});

test('what was quoted and waiting at the end of a past week is read from the history', () => {
  const l = lead('2026-12-01', { status: 'won', history: [moved('contacted', '2026-12-02'), moved('quoted', '2026-12-08'), moved('won', '2026-12-16')] });
  const at = (d) => Date.parse(addis(d, '23:59'));
  assert.deepEqual(['2026-11-30', '2026-12-01', '2026-12-03', '2026-12-08', '2026-12-13', '2026-12-16'].map((d) => stageAt(l, at(d))), [null, 'new', 'contacted', 'quoted', 'quoted', 'won']);
  assert.deepEqual([quotedWaitingAt([l], at('2026-12-13')), quotedWaitingAt([l], at('2026-12-20'))], [1, 0]);
  assert.equal(stageAt({ createdAt: addis('2026-01-01'), status: 'quoted' }, NOW), 'quoted', 'from before stages were written down');
});

test('repeat buyers: known by email or phone however it is typed, each once, never by a company name alone', () => {
  const span = weekSpan(NOW, 1), buyer = (day, o) => lead(day, { email: '', company: 'One Name PLC', ...o });
  const repeat = (list) => repeatIn(buyerTimes(list), span);
  assert.equal(repeat([buyer('2026-10-01', { phone: '0911 234 567' }), buyer('2026-12-15', { phone: '+251 911 234 567' }), buyer('2026-12-16', { phone: '911234567' })]), 1);
  assert.equal(repeat([buyer('2026-12-15', { phone: '0911 234 567' }), buyer('2026-12-16', { phone: '0911 234 567' })]), 1, 'twice in one week is again');
  assert.equal(repeat([buyer('2026-10-01', { phone: '0911 234 567' }), buyer('2026-12-15', { phone: '0922 765 432' })]), 0, 'the company name proves nothing');
  assert.equal(repeat([buyer('2026-12-15', { phone: '0911 234 567' }), buyer('2026-12-22', { phone: '0911 234 567' })]), 0, 'again only after the week');
});

const visits = (o = {}) => () => ({ uniques: 200, channels: { search: 50, direct: 150 }, sourcesFrom: null, ...o });

test('the scorecard: eight weeks beside each other, for each line and together, the last one so far', () => {
  const list = madeUpWeek(), s = scorecardOf(list, { now: NOW, visitsOf: visits(), firstTracked: '2026-11-09', waiting: { '2026-12-20': { agri: 3, pack: 1 } } });
  assert.equal(s.columns.length, COLUMNS);
  assert.deepEqual(s.columns.slice(-2), [{ from: '2026-12-14', to: '2026-12-20', soFar: false }, { from: '2026-12-21', to: '2026-12-27', soFar: true }]);
  const { waiting, visitors, sources, ...week } = s.lines.all.at(-2);
  assert.deepEqual(week, BY_HAND, 'the same as counted by hand');
  assert.deepEqual([waiting, visitors], [4, 200]);
  assert.deepEqual(sources, { direct: { visits: 150, enquiries: 0 }, search: { visits: 50, enquiries: 1 } });
  for (const k of ['received', 'quoted', 'won', 'lost', 'website', 'quotedWaiting']) assert.equal(s.lines.agri.at(-2)[k] + s.lines.pack.at(-2)[k], s.lines.all.at(-2)[k], `${k}: the two lines make the whole`);
  assert.deepEqual([s.lines.agri.at(-2).waiting, s.lines.pack.at(-2).waiting], [3, 1]);
  assert.deepEqual(s.lines.pack.at(-2).wonValue, {}); assert.equal(s.lines.pack.at(-2).wonWithoutValue, 1, 'a value nobody typed in is said, not counted as 0');
  // the running week counts what is late now, as on the Follow-ups screen
  const late = waitingNow(list, { now: NOW });
  assert.equal(s.lines.all.at(-1).waiting, late.agri + late.pack);
  // not known: no count was written down, or the visits were not counted yet. Null, never 0
  assert.equal(s.lines.all[0].waiting, null); assert.equal(s.lines.all[0].visitors, null, 'the week began before the first counted day'); assert.equal(s.lines.all[0].sources, null);
  assert.equal(s.lines.all[1].visitors, 200);
  assert.equal(s.lines.all[0].received, 0, 'and an empty week is still 0');
  const early = scorecardOf(list, { now: NOW, visitsOf: visits({ sourcesFrom: '2026-12-26' }), firstTracked: '2026-01-01' });
  assert.deepEqual([early.lines.all.at(-2).visitors, early.lines.all.at(-2).sources, early.notes.sourcesSince], [200, null, '2026-12-26'], 'the visitors are right, by source they are not yet');
  const m = scorecardOf(list, { by: 'month', now: NOW });
  assert.deepEqual([m.columns[0].from, m.columns.at(-1).to, m.lines.all.at(-1).received], ['2026-05-01', '2026-12-31', 10]);
});

/** The made-up week as last week, whatever today is: { list, from, to }. */
function asLastWeek() {
  const last = weekSpan(Date.now(), 1);
  shift = Math.round((last.start - weekSpan(NOW, 1).start) / DAY);
  try { return { list: madeUpWeek(), from: last.from, to: last.to }; } finally { shift = 0; }
}

test('the Scorecard, the Report and Ask the data say the same about the same week, number by number', async (t) => {
  // on a day in the middle of a week: on a Monday the last buyer of last week still has some of their 24 hours
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const { list, from, to } = asLastWeek();
  const page = fakePage({ '/api/team/inquiries': { inquiries: list }, '/api/team/manager/scorecard': scorecardOf(list, { visitsOf: visits(), firstTracked: '2026-01-01', waiting: { [to]: { agri: 3, pack: 1 } } }) });
  const screen = await import('../src/scripts/team/manager/scorecard.js'), { rowsOf, notesOf } = screen;
  (await import('../src/scripts/admin/store.js')).invalidate('');
  page.set('input[name="scBy"]:checked', 'week'); page.set('input[name="scLine"]:checked', 'all');
  await screen.show({ params: new URLSearchParams() });
  const cell = Object.fromEntries(page.rows('#scTable').slice(1).map((r) => [r[0], r.at(-2)]));
  // counted by hand above; the words are the ones on the screen
  assert.deepEqual(cell, {
    'Enquiries received': '5 4 website', 'Buyers contacted within 24 hours': '75% 3 of 4', 'Waiting now': '4', 'Enquiries quoted': '2 USD 40,000 ETB 120,000', 'Quote rate': '20% 1 of 5',
    Won: '2 USD 92,500 1 without a value', 'Win rate': '67% 2 of 3', 'Most lost for': 'Minimum order too high 1 of 1', 'Quoted and waiting': '2', 'Repeat buyers': '1',
    'Website enquiries per 100 visitors': '2 4 of 200', Direct: '0 0 of 150', 'Search engines': '2 1 of 50',
  });
  page.set('input[name="reportLine"]:checked', 'all');
  page.at(`#report?from=${from}&to=${to}`);
  await (await import('../src/scripts/team/manager/report.js')).show({ params: new URLSearchParams({ from, to }) });
  assert.equal(page.text('#toasts'), '');
  const kpis = page.text('#enKpis'), deals = page.text('#enDeals');
  assert.match(kpis, /^Enquiries 5 /); assert.match(kpis, /Buyers contacted within 24 hours 75% .*3 of 4\./); assert.match(kpis, /Win rate 67% 2 won, 1 lost this period/);
  assert.match(deals, /^Enquiries quoted 2 USD 40,000 and ETB 120,000 Quote rate 20% 1 of the 5 that arrived have been quoted since Won 2 USD 92,500, 1 without a value Quoted and waiting 2 At the end of \S+ \S+ Repeat buyers 1 /);
  assert.match(page.text('#enLost'), /Minimum order too high 1/);
  assert.equal(page.rows('#enVolume').length, 8, 'the seven days of that week and the heading');

  // Ask the data, for the same week in words (WO-18); its log is for the same days
  const empty = { series: [], uniques: 200, views: 400, pages: {}, productClicks: {}, channels: { direct: 150, search: 50 }, events: {}, heat: {}, referrers: {}, campaigns: {}, entries: {}, eng: {}, vitals: {}, devices: {}, countries: {}, langs: {}, funnel: {} };
  const week = weekSpan(Date.now(), 1), log = buildAiLog({ now: week.until, judged: Date.now(), days: 7, cur: empty, prev: empty, inquiries: list });
  const ask = (q, more) => answer(q, { leads: list, log, products: [{ id: 'pz', name: 'Pizza boxes', line: 'pack' }], ...more }).lines.join(' ');
  assert.match(ask('How many enquiries last week?'), /^5 enquiries last week \(.*: 3 agriculture and 2 packaging\. How they came: Website 4, Phone call 1\./);
  assert.match(ask('How many buyers were contacted within 24 hours last week?'), /^3 of 4 buyers who wrote last week .* \(75%\) were contacted within 24 hours/);
  assert.match(ask('How much did we win last week?'), /2 enquiries won and 1 lost, a win rate of 67%, .* Value won: USD 92,500\. 1 won without a value: .* 2 enquiries quoted, worth USD 40,000 and ETB 120,000\./);
  assert.match(ask('How many quotes last week?'), /^2 enquiries quoted last week .*Of the 5 that arrived last week \(.*\), 1 \(20%\) has been quoted since\. 2 enquiries were quoted and waiting on the buyer at the end of it\./);
  assert.match(ask('Why did we lose last week?'), /1 enquiry lost, most for: Minimum order too high \(1 of 1\)\./);
  assert.match(ask('How many repeat buyers last week?'), /1 repeat buyer, who wrote and had written before\./);
  assert.match(ask('How many enquiries per 100 visitors last week?'), /: 2 website enquiries for every 100 visitors \(4 of 200\)\./);
  assert.deepEqual([log.enquiries.received, log.enquiries.won, log.enquiries.lost, log.enquiries.quotes.sent, log.enquiries.contactedWithin24Hours.count], [5, 2, 1, 2, 3], 'and the log a connected model reads');
  // one line, and one product in it
  assert.match(ask('How many packaging enquiries last week?'), /^2 packaging enquiries last week/);
  assert.match(ask('How much did we win for pizza boxes last week?'), /1 enquiry for Pizza boxes won and 0 lost/);

  // a week with nothing in it reads 0; what nobody counted reads "Not known", with the reason
  const old = scorecardOf([], { firstTracked: null }), rows = Object.fromEntries(rowsOf(old, 'all').map((r) => [r.key, r.cells[0]]));
  for (const k of ['received', 'quoted', 'won', 'quotedWaiting', 'repeatBuyers']) assert.deepEqual([rows[k].text, rows[k].unknown], ['0', undefined], k);
  for (const k of ['waiting', 'per100']) assert.deepEqual([rows[k].text, rows[k].unknown], ['Not known', true], k);
  assert.match(notesOf(old, 'all').join(' '), /late when a week ended is written down each night, from now on\..*No visitors have been counted yet/);
  // more enquiries than visitors is no rate
  const few = rowsOf(scorecardOf(list, { visitsOf: visits({ uniques: 2 }), firstTracked: '2026-01-01' }), 'all').find((r) => r.key === 'per100').cells.at(-2);
  assert.deepEqual([few.text, few.small], ['Under-counted', ['4 of 2']]);
});

test('no name of a buyer or of staff leaves with it', () => {
  const list = madeUpWeek().map((l) => ({ ...l, assignee: { ...STAFF, at: l.createdAt } }));
  const text = JSON.stringify(scorecardOf(list, { now: NOW, visitsOf: visits(), firstTracked: '2026-01-01' }));
  for (const secret of ['Buyer 1', 'Company 1', 'Returning Buyer', 'Hana', '@', 'inq_', 'Q-']) assert.ok(!text.includes(secret), secret);
});

test('late follow-ups are written down when a day is over, once, and only until noon', async () => {
  const data = {}, routes = {};
  let list = [lead('2026-12-01')];
  const box = registerScorecard({ get: (p, ...h) => { routes[p] = h; } }, { dataDir: '/x', readJsonFile: () => data.file ?? null, writeJsonFile: (f, d) => { data.file = structuredClone(d); return true; }, logError() {}, roleAuth: () => () => {}, leads: { all: async () => list }, aggregateAnalytics: visits(), firstTracked: () => null });
  assert.equal(await box.noteWaiting(Date.parse(addis('2026-12-24', '13:00'))), false, 'in the afternoon they have been worked on');
  assert.equal(data.file, undefined);
  assert.equal(await box.noteWaiting(Date.parse(addis('2026-12-24', '04:00'))), true);
  assert.deepEqual(data.file, { waiting: { '2026-12-23': { agri: 1, pack: 0 } } });
  list = [];
  assert.equal(await box.noteWaiting(Date.parse(addis('2026-12-24', '05:00'))), false, 'once: a later look never changes it');
  assert.equal(data.file.waiting['2026-12-23'].agri, 1);
  await box.noteWaiting(Date.parse(addis('2028-02-01', '04:00')));
  assert.deepEqual(Object.keys(data.file.waiting), ['2028-01-31'], 'kept 400 days');
});

test('the manager only: a team and the admin are refused on the server', async () => {
  for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-score-'));
  Object.assign(process.env, { NODE_ENV: 'test', DATA_DIR: tmp, UPLOADS_DIR: path.join(tmp, 'uploads'), EMAIL_CONFIG_PATH: path.join(tmp, 'email-config.json'), INTEGRATIONS_CONFIG_PATH: path.join(tmp, 'integrations-config.json'), JWT_SECRET: 'test_secret_that_is_at_least_32_chars_long', ADMIN_PASSWORD: 'test_admin_password_123', ADMIN_LOGIN_RATE_PER_MIN: '1000', GENERAL_RATE_PER_MIN: '1000' });
  const { app } = await import('../server.js');
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); }), base = `http://127.0.0.1:${server.address().port}`;
  const call = async (p, token, body) => { const r = await realFetch(base + p, { method: body ? 'POST' : 'GET', headers: { Origin: base, 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
  try {
    const admin = (await call('/api/admin/login', null, { password: process.env.ADMIN_PASSWORD })).token, url = '/api/team/manager/scorecard';
    assert.equal((await call(url)).status, 401);
    assert.equal((await call(url, admin)).status, 403);
    for (const role of ['agri', 'pack', 'manager']) {
      await call('/api/admin/team', admin, { member: { name: `One ${role}`, email: `${role}@example.com`, role, password: 'a-long-test-password' } });
      const token = (await call('/api/team/login', null, { email: `${role}@example.com`, password: 'a-long-test-password' })).token;
      const r = await call(url, token);
      assert.equal(r.status, role === 'manager' ? 200 : 403, role);
      if (role !== 'manager') continue;
      assert.deepEqual([r.by, r.columns.length, r.lines.all.at(-1).received], ['week', 8, 0]);
      assert.equal((await call(`${url}?by=month`, token)).by, 'month');
      for (const bad of ['?by=year', '?by=week&by=month', '?by[a]=1', '?by=']) assert.equal((await call(url + bad, token)).status, 400, bad);
      // Ask the data reads the visits of exactly those days; a period from outside is checked
      const wk = weekSpan(Date.now(), 1), own = await call(`/api/team/manager/ai-log?from=${wk.from}&to=${wk.to}`, token);
      assert.deepEqual([own.status, own.period, own.previousPeriod], [200, { days: 7, from: wk.from, to: wk.to }, { from: before(wk).from, to: before(wk).to }]);
      for (const bad of ['?from=2026-12-14', '?from=2026-02-30&to=2026-03-02', '?from[]=2026-12-14&to=2026-12-20', '?from=2020-01-01&to=2026-01-01', '?from=2999-01-01&to=2999-01-02']) assert.equal((await call(`/api/team/manager/ai-log${bad}`, token)).status, 400, bad);
    }
  } finally { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('where the eight do not fit, a whole number of them does, and a line says where the others are', () => {
  const css = fs.readFileSync(new URL('../src/styles/team.css', import.meta.url), 'utf8');
  // the columns are as wide as the card allows, so none is cut in the middle of a word at the edge of the first one
  const small = css.slice(css.indexOf('@container score (max-width: 951px)'), css.indexOf('/* on one sheet of paper'));
  assert.match(small, /--col: calc\(\(100cqw - var\(--first\)\) \/ var\(--seen\)\)/);
  assert.match(small, new RegExp(`width: calc\\(var\\(--first\\) \\+ ${COLUMNS} \\* var\\(--col\\)\\)`), 'the table is as wide as all its columns');
  assert.match(small, /thead th \{ width: var\(--col\); scroll-snap-align: start; \}/);
  assert.match(css, /\.t-score-more \{ display: none; \}/);
  assert.match(small, /\.t-score-more \{ display: block;/);
});
