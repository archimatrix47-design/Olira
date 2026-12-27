// The manager's dashboard says "Won, not yet paid" and "Due this week" (WO-10 point 3, on the map of
// WO-39): the amounts staff typed, summed by currency and never mixed; each number is the number of
// rows its link opens; a won order that cannot say whether it is paid is named, not counted as paid.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakePage } from './fake-page.js';

fakePage();
const { orderLines, ordersCard } = await import('../src/scripts/team/manager/orders-card.js');
const { workRows } = await import('../src/scripts/team/in-work.js');
const { mapFrom, setState, weekEnd } = await import('../lib/map-rules.js');
const { DEFAULT_WEEK: week } = await import('../lib/working-time.js');

const STEPS = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'data', 'request-patterns.json'), 'utf8')).pack.steps.map((s) => ({ ...s, docs: [] }));
const HANA = { id: 'hana', name: 'Hana' }, NOW = Date.parse('2026-12-30T09:00:00+03:00'); // a Wednesday
let n = 0;
/** A won order with its first `done` steps done at `at`; the fifth is the deposit (4 working days). */
function order(name, { at = '2026-12-28T10:00:00+03:00', done = 4, deposit, amount, ...over } = {}) {
  const rec = { id: `inq_${++n}_x`, createdAt: at, status: 'won', line: 'pack', name, product: 'Paper bags', assignee: HANA, outcome: { status: 'won', amount: amount || null }, map: mapFrom(STEPS, { line: 'pack', by: HANA, now: Date.parse(at), newId: () => `s_${++n}` }), ...over };
  for (const s of rec.map?.steps.slice(0, done) || []) assert.deepEqual(setState(rec, s, { state: 'done', ...(s.pay && { money: s.pay === 'deposit' ? { ...deposit, on: '2026-12-28' } : { amount: 9, currency: 'ETB', on: '2026-12-28' } }) }, HANA, Date.parse(at)), {});
  return rec;
}
const list = [
  order('Cafe', { amount: { currency: 'ETB', total: 120000 } }), // deposit due Friday 1 January
  order('Hotel', { done: 5, deposit: { amount: 30000, currency: 'ETB' }, amount: { currency: 'ETB', total: 60000 } }),
  order('Exporter', { done: 6, deposit: { amount: 2000, currency: 'USD' }, amount: { currency: 'USD', total: 8000 } }),
  order('No value', { at: '2026-12-22T10:00:00+03:00' }), // due Saturday 26 December: late
  order('Paid', { done: 9, deposit: { amount: 77777, currency: 'ETB' }, amount: { currency: 'ETB', total: 99999 } }),
  order('Before the maps', { map: undefined }),
  { ...order('Open', { done: 3 }), status: 'quoted', outcome: undefined },
];
const names = (show, now = NOW) => workRows(list, { show }, { now, week }).map((r) => r.rec.name).sort();

test('the week ends on Sunday at midnight in Addis Ababa', () => {
  const end = Date.parse('2027-01-04T00:00:00+03:00');
  for (const t of ['2026-12-28T00:00:00+03:00', '2026-12-30T09:00:00+03:00', '2027-01-03T23:59:59+03:00']) assert.equal(weekEnd(Date.parse(t)), end, t);
  assert.equal(weekEnd(end), Date.parse('2027-01-11T00:00:00+03:00'));
});

test('won, not yet paid: worth and deposits by currency, without the paid one; a win without a value is said', () => {
  const l = orderLines(list, { now: NOW, week });
  assert.equal(l.unpaid.count, 4);
  assert.equal(l.unpaid.text, 'Worth ETB 180,000 and USD 8,000, 1 without a value. Deposits received: ETB 30,000 and USD 2,000.');
  assert.equal(l.unknown, '1 won order has no step for the last payment on a map, so it is not counted here. ');
  assert.equal(orderLines([list[3]], { now: NOW, week }).unpaid.text, 'It has no value yet. No deposit received yet.');
  // the last payment in two parts, one of them in: not paid yet, and not a deposit
  const parts = order('Two parts', { done: 9, deposit: { amount: 100, currency: 'ETB' } });
  parts.map.steps.push({ ...structuredClone(parts.map.steps[8]), id: 'second', state: 'todo', money: undefined, after: [parts.map.steps[8].id] });
  assert.match(orderLines([parts], { now: NOW, week }).unpaid.text, /Deposits received: ETB 100\.$/);
});

test('due this week: the late ones too, not next week\'s; the first one by name, with its day', () => {
  const l = orderLines(list, { now: NOW, week });
  assert.deepEqual(names('week'), ['Cafe', 'Hotel', 'No value']);
  assert.equal(l.due.late, 1);
  assert.match(l.due.text, /^1 late\. First: No value\. Step: Deposit \(waiting for the client\)\. Late since Sat 26 Dec, 12:30\.$/);
  assert.equal(orderLines([list[0]], { now: Date.parse('2026-12-21T09:00:00+03:00'), week }).due.count, 0, 'its day is in a later week');
  assert.equal(orderLines([], { now: NOW, week }).due.text, 'No step has its day this week.');
});

test('each number is the number of rows that its link opens', () => {
  const l = orderLines(list, { now: NOW, week });
  assert.deepEqual(names('unpaid'), ['Cafe', 'Exporter', 'Hotel', 'No value']);
  assert.equal(names('unpaid').length, l.unpaid.count);
  assert.equal(names('week').length, l.due.count);
  const hrefs = [];
  (function walk(e) { if (e.attrs?.href) hrefs.push(e.attrs.href); for (const k of e.children || []) walk(k); })({ children: ordersCard(list, { now: NOW, week }) });
  assert.deepEqual(hrefs, ['#work?show=unpaid', '#work?show=week']);
  const screen = fs.readFileSync(path.join(import.meta.dirname, '..', 'src/components/team/views/InWork.astro'), 'utf8');
  for (const v of ['client', 'unpaid', 'week']) assert.ok(screen.includes(`<option value="${v}">`), v);
});
