// The daily history (ai-log.jsonl): a day the server missed is filled in from the kept
// counts, older lines stay exactly as they are, and the log gives one enquiry total.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerAnalytics } from '../lib/analytics.js';
import { registerSiteLog } from '../lib/site-log.js';
import { dayKey } from '../lib/format.js';
import { weekSpan, before } from '../lib/periods.js';

process.env.NODE_ENV = 'test';
const DAY = 86400000;
const day = (n) => dayKey(Date.now() - n * DAY);
const addis = (key, time) => new Date(`${key}T${time}:00+03:00`).toISOString();

function site({ days, inquiries, history, targetsFor }) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-history-'));
  const file = path.join(dataDir, 'ai-log.jsonl');
  if (history) fs.writeFileSync(file, history);
  const app = { post() {}, get() {} }, pass = () => () => {}, errors = [];
  const shared = { dataDir, catalogue: () => [{ id: 'pk_pizza', name: 'Pizza boxes' }], agriProducts: () => [], leads: { all: async () => inquiries, status: async () => ({ ok: true }) }, logError: (where, e) => errors.push(`${where}: ${e.message}`) };
  const counts = registerAnalytics(app, { ...shared, readJsonFile: () => ({ days }), writeJsonFile: () => true, tokenSecret: 'x'.repeat(32), makeRateLimiter: pass, roleAuth: pass });
  const log = registerSiteLog(app, { ...shared, ...counts, distPath: dataDir, readJsonFile: () => null, listCertificates: () => [], runHealthChecks: () => ({ failing: [] }), targetsFor });
  return { log, file, errors, text: () => fs.readFileSync(file, 'utf8') };
}

// as the live site wrote it in November: the old name for the time to accept
const oldLine = JSON.stringify({ date: day(6), views: 7, visitors: 3, enquiries: 1, byLine: { agriculture: 1, packaging: 0 }, openPipeline: 9, firstResponseHoursMedian: 4, catalogueCompleteness: { packaging: 60, agriculture: 80 }, actions: {} });

test('a day the server missed is filled in, once, and older lines are never rewritten', async () => {
  const lastSaved = JSON.stringify({ date: day(2), views: 1, visitors: 1, enquiries: 0, openPipeline: 9 });
  const s = site({
    history: `${oldLine}\nnot a line\n${lastSaved}\n`,
    days: { [day(4)]: { views: 12, uniq: 5, fn: { visit: 5 }, events: { reveal_phone: 2 } }, [day(1)]: { views: 3, uniq: 2, fn: { visit: 2 } } },
    inquiries: [
      { id: 'a', createdAt: addis(day(4), '01:30'), line: 'pack', product: 'Pizza boxes', status: 'new' }, // half past one at night: still that day
      { id: 'b', createdAt: addis(day(4), '23:30'), product: 'Sesame', status: 'contacted' }, // an old record, without a line
      { id: 'c', createdAt: addis(day(3), '00:10'), line: 'pack', product: 'Pizza boxes', status: 'new' },
    ],
  });
  await s.log.fillHistory();
  assert.deepEqual(s.errors, []);
  const hist = s.log.history();
  assert.deepEqual(hist.map((h) => h.date), [day(6), day(5), day(4), day(3), day(2), day(1)], 'every day from the first line to yesterday, in order');
  assert.ok(s.text().startsWith(`${oldLine}\nnot a line\n${lastSaved}\n`), 'what was saved is only added to');
  const on = (n) => hist.find((h) => h.date === day(n));
  assert.deepEqual([on(4).views, on(4).visitors, on(4).enquiries, on(4).actions.reveal_phone], [12, 5, 2, 2]);
  assert.deepEqual(on(4).byLine, { agriculture: 1, packaging: 1 });
  assert.equal(on(3).enquiries, 1);
  assert.equal(on(4).filledIn, true);
  assert.equal(on(4).openPipeline, null, 'what was open that day is not known now, so it is not made up');
  assert.equal(on(4).catalogueCompleteness, null);
  assert.equal(on(1).filledIn, undefined, 'yesterday is saved as always');
  assert.equal(on(1).openPipeline, 3);
  assert.equal(on(6).firstResponseHoursMedian, 4, 'an old line reads as it was');
  const before = s.text();
  await s.log.fillHistory();
  assert.equal(s.text(), before, 'and nothing is added twice');
});

test('a history that has not begun starts with yesterday', async () => {
  const s = site({ days: { [day(30)]: { views: 5, uniq: 5 } }, inquiries: [] });
  await s.log.fillHistory();
  assert.deepEqual(s.log.history().map((h) => h.date), [day(1)]);
});

test('the log gives one enquiry total, from the list, not from the visitor counter', async () => {
  // the counter saw four, two of them since deleted from the list
  const s = site({ days: { [day(0)]: { views: 10, visitors: { a: 1, b: 1 }, inquiries: 4 } }, inquiries: ['a', 'b'].map((id) => ({ id, createdAt: new Date(Date.now() - 1000).toISOString(), line: 'pack', product: 'Pizza boxes', status: 'new' })) });
  const log = await s.log.buildLog({ days: 30 });
  assert.equal(log.enquiries.received, 2);
  assert.equal(log.traffic.totals.enquiries, 2);
  assert.equal(log.traffic.totals.enquiriesPer100Visitors, 100);
  assert.equal(log.traffic.daily.reduce((n, d) => n + d.enquiries, 0), 2);
});

test('the log holds this month\'s own targets, as the dashboard does, not the ones for every month (WO-18)', async () => {
  const asked = [], s = site({ days: {}, inquiries: [], targetsFor: (month) => { asked.push(month); return { agri: { enquiries: 20, contacted: 90 }, pack: {} }; } });
  const log = await s.log.buildLog({ days: 30 });
  assert.deepEqual(asked, [dayKey().slice(0, 7)]);
  assert.deepEqual([log.targets.agriculture.enquiries.target, log.targets.agriculture.contactedWithin24HoursPercent.target, log.targets.packaging], [20, 90, undefined]);
});

test('the log of a week counts the visits of exactly that week, and of the days so far (WO-18)', async () => {
  const now = Date.now(), last = weekSpan(now, 1), prev = before(last), current = weekSpan(now);
  const visits = (views) => ({ views, uniq: 1, fn: { visit: 1 } });
  const s = site({ inquiries: [], days: { [prev.from]: visits(1), [prev.to]: visits(10), [last.from]: visits(100), [last.to]: visits(1000), [current.from]: visits(10000) } });
  const log = await s.log.buildLog({ days: 7, span: last });
  assert.deepEqual([log.traffic.totals.views, log.traffic.previous.views, log.traffic.daily.length], [1100, 11, 7]);
  const far = await s.log.buildLog({ days: 7, span: current });
  assert.deepEqual([far.traffic.totals.views, far.traffic.previous.views], [10000, 1100]);
});
