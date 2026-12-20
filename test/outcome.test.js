// How an enquiry ended (work order WO-10): the reason for Lost, what was agreed for Won, the
// question before a colleague's enquiry is closed, the ones nobody answered, and the buyer who is
// likely to order again. Rules: lib/outcome-rules.js and lib/lead-rules.js; routes: lib/workspace.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { registerWorkspace } from '../lib/workspace.js';
import { fileLeadStore } from '../lib/lead-store.js';
import { checkOutcome, realDay } from '../lib/outcome-rules.js';
import { LOST_REASONS, worthOf, valueByCurrency, withoutValue, whyLost, whyLostByProduct, closedUnanswered, reorderOf, productsAsked } from '../lib/lead-rules.js';
import { progress, monthOf } from '../lib/targets-progress.js';
import { buildAiLog } from '../lib/ai-log.js';
import { answer } from '../lib/ask-rules.js';

const DAY = 86400000, NOW = Date.now(), ago = (d) => new Date(NOW - d * DAY).toISOString();
const HANA = { id: 'hana', name: 'Hana' }, DAWIT = { id: 'dawit', name: 'Dawit' }, MERON = { id: 'meron', name: 'Meron' };
const visits = { series: [], views: 0, uniques: 0, inquiries: 0, pages: {}, referrers: {}, devices: {}, productClicks: {}, channels: {}, campaigns: {}, langs: {}, countries: {}, entries: {}, heat: {}, events: {}, funnel: {}, eng: {}, leaves: 0, engaged: 0, secs: 0, vitals: {} };
const logOf = (inquiries) => buildAiLog({ now: Date.now(), days: 30, cur: visits, prev: visits, inquiries });
const won = (id, o = {}) => ({ id, name: id, createdAt: ago(9), line: 'pack', product: 'Pizza boxes', status: 'won', history: [{ status: 'won', at: new Date(monthOf(NOW).start + 60000).toISOString() }], ...o });
const lost = (id, reason, o = {}) => ({ id, name: id, createdAt: ago(9), line: 'pack', product: 'Pizza boxes', status: 'lost', history: [{ status: 'lost', at: ago(0.001) }], ...(reason && { outcome: { status: 'lost', reason } }), ...o });

/* ---------- the rules ---------- */

test('Lost needs a reason from the list; the line of text is short and clean', () => {
  for (const bad of [undefined, null, {}, 'price', { reason: '' }, { reason: 'too expensive' }, { reason: 'toString' }, { reason: ['price'] }]) assert.equal(checkOutcome('lost', bad, 'pack').code, 'reason_needed', JSON.stringify(bad));
  assert.deepEqual(Object.keys(LOST_REASONS).length, 8);
  for (const reason of Object.keys(LOST_REASONS)) assert.deepEqual(checkOutcome('lost', { reason }, 'agri'), { outcome: { status: 'lost', reason } });
  const { note } = checkOutcome('lost', { reason: 'price', note: `  10% too high\u0000 ${'x'.repeat(400)}`, amount: 5 }, 'pack').outcome;
  assert.ok(note.startsWith('10% too high') && !note.includes('\u0000') && note.length <= 300);
});

test('Won needs an amount in a real currency, or the word that nobody knows it yet; days and weeks must be real', () => {
  const ok = { amount: 120500.456, currency: 'ETB' };
  assert.deepEqual(checkOutcome('won', ok, 'pack').outcome, { status: 'won', amount: { currency: 'ETB', total: 120500.46 }, delivery: null });
  for (const bad of [{}, { amount: 0, currency: 'ETB' }, { amount: -5, currency: 'ETB' }, { amount: 0.001, currency: 'ETB' }, { amount: '100', currency: 'ETB' }, { amount: NaN, currency: 'ETB' }, { amount: 2e12, currency: 'ETB' }, { amount: 5, currency: 'GBP' }, { amount: 5 }, { unknown: 'yes' }]) assert.equal(checkOutcome('won', bad, 'pack').code, 'amount_needed', JSON.stringify(bad));
  assert.equal(checkOutcome('won', { unknown: true, amount: 5, currency: 'ETB' }, 'pack').outcome.amount, null);
  const day = new Date(NOW + 30 * DAY).toISOString().slice(0, 10);
  assert.equal(checkOutcome('won', { ...ok, delivery: day, weeks: 8 }, 'pack').outcome.weeks, 8);
  assert.equal(checkOutcome('won', { ...ok, delivery: '', weeks: '' }, 'agri').outcome.delivery, null);
  for (const delivery of ['2027-02-30', '2027-13-01', '1999-01-01', '2099-01-01', '15/01/2027', 'soon', 20270115]) assert.equal(checkOutcome('won', { ...ok, delivery }, 'pack').code, 'bad_date', String(delivery));
  assert.equal(realDay('2028-02-29'), true);
  for (const weeks of [0, -1, 1.5, 105, '8']) assert.equal(checkOutcome('won', { ...ok, weeks }, 'pack').code, 'bad_weeks', String(weeks));
  assert.equal(checkOutcome('won', { ...ok, weeks: 8 }, 'agri').code, 'bad_weeks', 'a next order is expected for packaging only');
});

test('a win is worth what was agreed, not its quote; one without a known amount is named, never 0', () => {
  const quote = { currency: 'ETB', total: 65000, at: ago(5) };
  const agreed = won('a', { quote, outcome: { status: 'won', amount: { currency: 'ETB', total: 60000 } } });
  const open = won('b', { quote, outcome: { status: 'won', amount: null } }), before = won('c', { quote }), bare = won('d');
  assert.deepEqual([worthOf(agreed).total, worthOf(open), worthOf(before).total, worthOf(bare)], [60000, null, 65000, null]);
  assert.equal(worthOf({ ...agreed, status: 'contacted' }).total, 65000, 'opened again: what was agreed no longer holds');
  const list = [agreed, open, before, bare];
  assert.deepEqual([valueByCurrency(list), withoutValue(list)], [{ ETB: 125000 }, 2]);
  const t = progress(list, { wonValue: 1 }, 'pack', NOW).wonValue;
  assert.deepEqual([t.done, t.won, t.withoutValue, t.otherCurrency], [125000, 4, 2, 0]);
  assert.equal(progress([won('e', { outcome: { status: 'won', amount: { currency: 'USD', total: 10 } } })], {}, 'pack', NOW).wonValue.otherCurrency, 1);
  const e = logOf(list).enquiries;
  assert.deepEqual([e.won, e.wonValueByCurrency, e.wonWithoutValue], [4, { ETB: 125000 }, 2]);
  const say = (l) => answer('How much did we win?', { log: logOf(l), leads: l, members: [], overdue: [] }).lines.join(' ');
  assert.match(say(list), /4 enquiries won .* Value won: ETB 125,000\. 2 won without a value: nobody has written down the agreed amount\./);
  assert.match(say([bare]), /1 won without a value/);
});

test('why we lose: the most frequent first, by product too, and "No reason recorded" for what was closed before', () => {
  const list = [lost('1', 'price'), lost('2', null), lost('3', 'time'), lost('4', 'price', { product: 'Cake boxes' }), won('5'), lost('6', 'price', { status: 'contacted' }), lost('7', null), lost('8', 'nonsense')];
  assert.deepEqual(whyLost(list).map((r) => `${r.label} ${r.count}`), ['Price 2', 'Delivery time 1', 'No reason recorded 3']);
  assert.deepEqual(whyLostByProduct(list).map((p) => [p.product, p.lost, p.why[0].label]), [['Pizza boxes', 5, 'Price'], ['Cake boxes', 1, 'Price']]);
});

test('closed without any answer: lost or put away this month, and nobody ever contacted the buyer', () => {
  const start = monthOf(NOW).start, at = new Date(Math.max(start + 1000, NOW - 1000)).toISOString(), closed = (o) => lost('x', 'us', { history: [{ status: 'lost', at }], ...o });
  const call = { activity: [{ type: 'call', at: ago(1) }] }, quiet = { activity: [{ type: 'accepted', at: ago(1) }, { type: 'note', at: ago(1) }, { type: 'quote', saved: true, at: ago(1) }] };
  const n = (...l) => closedUnanswered(l, start).length;
  assert.equal(n(closed()), 1);
  assert.equal(n(closed(quiet)), 1, 'accepting it, a note or a saved quote told the buyer nothing');
  assert.equal(n(closed({ status: 'archived', history: [{ status: 'archived', at }] })), 1);
  assert.equal(n(closed(call), won('w'), closed({ status: 'new', history: [] }), closed({ history: [{ status: 'lost', at: new Date(start - DAY).toISOString() }] })), 0, 'answered, won, open, and last month');
});

/* ---------- the server ---------- */

const readJsonFile = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJsonFile = (f, v) => { fs.writeFileSync(f, JSON.stringify(v)); return true; };
const servers = [];
test.after(() => { for (const s of servers) { s.closeAllConnections?.(); s.close(); } });
const QUOTE = { number: 'Q-1', at: ago(3), by: HANA, currency: 'ETB', items: [{ item: 'Pizza boxes', detail: 'Medium', qty: 3000, unit: 'pieces', price: 20 }], extra: 0, extraLabel: '', total: 60000, validUntil: '2026-12-30', terms: { port: 'Bole' }, notes: 'As last time.', line: 'pack', sent: { at: ago(3), by: HANA, how: 'hand' } };

async function desk(lead = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-outcome-')), errors = [];
  const leads = fileLeadStore({ file: path.join(dir, 'inquiries.json'), readJsonFile, writeJsonFile });
  await leads.add({ id: 'inq_1_aaaa', createdAt: ago(5), name: 'Sara Example', email: 'sara@example.com', phone: '0900 000 002', company: 'Example Cafe', line: 'pack', product: 'Pizza boxes', bundle: [{ productId: 'pizza', name: 'Pizza boxes', qty: 3000 }], status: 'read', assignee: { ...HANA, at: ago(4) }, ...lead });
  const roles = { hana: 'pack', dawit: 'pack', abebe: 'agri', meron: 'manager' }, names = { hana: 'Hana', dawit: 'Dawit', abebe: 'Abebe', meron: 'Meron' };
  const app = express(); app.use(express.json());
  registerWorkspace(app, { dataDir: dir, leads, audit: () => {}, logError: (w, e) => errors.push([w, e.message]), makeRateLimiter: () => (_q, _s, next) => next(), readTeam: () => ({ members: [] }), loadEmailConfig: () => ({}), sendEmail: async () => { throw new Error('no email in this test'); }, teamAuth: (req, _res, next) => { const id = req.headers['x-who']; req.user = { id, name: names[id], role: roles[id] }; next(); } });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  servers.push(server);
  const ask = async (who, what, body) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/team/inquiries${what}`, { method: body ? 'POST' : 'GET', headers: { 'x-who': who, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { http: r.status, ...(await r.json()) }; };
  return { leads, errors, now: () => leads.get('inq_1_aaaa'), all: () => leads.all(), close: (who, status, outcome, more = {}) => ask(who, '/inq_1_aaaa', { status, outcome, ...more }), again: (who) => ask(who, '/inq_1_aaaa/again', {}), ask };
}
const PRICE = { reason: 'price', note: 'Another printer was 10% cheaper.' }, DEAL = { amount: 60000, currency: 'ETB', delivery: new Date(NOW + 10 * DAY).toISOString().slice(0, 10), weeks: 8 };

test('closing without saying what happened is refused, and nothing changes', async () => {
  const d = await desk(), before = JSON.stringify(await d.now());
  assert.deepEqual([(await d.close('hana', 'lost')).code, (await d.close('hana', 'won')).code, (await d.close('hana', 'won', { amount: 0, currency: 'ETB' })).http], ['reason_needed', 'amount_needed', 400]);
  assert.equal(JSON.stringify(await d.now()), before);
  const r = await d.close('hana', 'lost', PRICE), l = r.inquiry;
  assert.deepEqual([r.http, l.status, l.outcome.reason, l.outcome.note, l.outcome.by], [200, 'lost', 'price', PRICE.note, HANA]);
  assert.deepEqual([l.activity.at(-1).type, l.activity.at(-1).reason, l.activity.at(-1).held], ['outcome', 'price', undefined]);
  // put right later: the day it was closed stays
  const at = l.history.at(-1).at, again = (await d.close('hana', 'lost', { reason: 'time' })).inquiry;
  assert.deepEqual([again.outcome.reason, again.outcome.note, again.history.at(-1).at, again.history.length, again.activity.at(-1).corrected], ['time', undefined, at, l.history.length, true]);
  // archiving asks nothing, and opening it again needs nothing
  assert.equal((await d.close('hana', 'contacted')).inquiry.status, 'contacted');
  assert.equal((await d.close('hana', 'archived')).inquiry.status, 'archived');
});

test('an enquiry closed before the website asked stays as it is until someone adds the reason', async () => {
  const d = await desk({ status: 'lost', history: [{ status: 'lost', at: ago(2) }] }), before = JSON.stringify(await d.now());
  assert.equal((await d.close('hana', 'lost')).http, 200, 'the same stage again asks nothing');
  assert.equal(JSON.stringify(await d.now()), before);
  assert.equal(whyLost([await d.now()])[0].label, 'No reason recorded');
  assert.equal(whyLost([(await d.close('dawit', 'lost', PRICE)).inquiry])[0].label, 'Price');
});

test('a colleague\'s enquiry is closed only by someone who was asked, and the timeline names them', async () => {
  for (const [who, status, outcome] of [['dawit', 'lost', PRICE], ['meron', 'won', DEAL], ['dawit', 'archived', undefined]]) {
    const d = await desk(), before = JSON.stringify(await d.now()), r = await d.close(who, status, outcome);
    assert.deepEqual([r.http, r.code], [409, 'held']);
    assert.match(r.error, /^Hana holds this enquiry now\./);
    assert.equal(JSON.stringify(await d.now()), before);
    const l = (await d.close(who, status, outcome, { anyway: true })).inquiry, a = l.activity.at(-1);
    assert.deepEqual([l.status, a.type, a.status, a.held, a.by.id, l.assignee.id], [status, 'outcome', status, 'Hana', who, 'hana']);
  }
  const own = await desk({ assignee: undefined, status: 'new' });
  assert.equal((await own.close('dawit', 'lost', PRICE)).http, 200, 'nobody holds it: no question');
});

test('amounts are for the line\'s team and the manager only; the other line gets neither the enquiry nor a way to close it', async () => {
  const d = await desk();
  await d.close('hana', 'won', DEAL);
  const seen = async (who) => JSON.stringify(await d.ask(who, ''));
  assert.match(await seen('hana'), /"total":60000/);
  assert.match(await seen('meron'), /"total":60000/);
  assert.doesNotMatch(await seen('abebe'), /60000|Sara/);
  assert.doesNotMatch(JSON.stringify([await d.close('abebe', 'lost', PRICE, { anyway: true }), await d.again('abebe')]), /60000|Sara/);
  assert.deepEqual([(await d.close('abebe', 'lost', PRICE)).http, (await d.again('abebe')).http, (await d.now()).status], [404, 404, 'won']);
});

test('what staff write about a closed enquiry never reaches the data log', async () => {
  const d = await desk();
  await d.close('hana', 'lost', { reason: 'other', note: 'Sara Example chose Competitor PLC, call 0900 000 002' });
  const log = JSON.stringify(logOf(await d.all()));
  for (const secret of ['Competitor', 'Sara', '0900', 'Example Cafe']) assert.equal(log.includes(secret), false, secret);
});

test('"Copy as a new quote" makes a new enquiry, and the won order stays byte for byte the same but for one line that names it', async () => {
  const d = await desk({ quote: QUOTE, quotes: [QUOTE] });
  assert.equal((await d.again('hana')).http, 400, 'not won yet');
  const l = (await d.close('hana', 'won', DEAL)).inquiry;
  assert.equal(l.outcome.reorder.on, new Date(Date.parse(DEAL.delivery) + 56 * DAY).toISOString().slice(0, 10), 'eight weeks after the delivery');
  const before = await d.now(), r = await d.again('hana'), after = await d.now();
  assert.equal(r.http, 200);
  const line = after.activity.pop();
  assert.equal(JSON.stringify(after), JSON.stringify(before));
  assert.deepEqual([line.type, line.lead, line.text, line.by], ['copied', r.made.id, r.made.ref, HANA]);
  // the new one: the same buyer, the old lines to start from, nothing quoted or sent yet
  const n = (await d.all()).find((x) => x.id === r.made.id);
  assert.deepEqual([n.name, n.email, n.phone, n.company, n.line, n.status, n.assignee.id], ['Sara Example', 'sara@example.com', '0900 000 002', 'Example Cafe', 'pack', 'read', 'hana']);
  assert.deepEqual([n.again.id, n.again.quote.items, n.again.quote.number, n.quote, n.outcome], ['inq_1_aaaa', QUOTE.items, undefined, undefined, undefined]);
  assert.match(n.id, /^inq_\w+$/);
  // a quote saved on the new one changes nothing on the old one: 60,000 stays 60,000
  await d.ask('hana', `/${n.id}/quote`, { quote: { ...QUOTE, items: [{ ...QUOTE.items[0], price: 25 }] } });
  assert.deepEqual(valueByCurrency((await d.all()).filter((x) => x.status === 'won')), { ETB: 60000 });
  // nor does a new quote on the won order itself
  await d.ask('hana', '/inq_1_aaaa/quote', { quote: { ...QUOTE, extra: 5000 } });
  assert.deepEqual([(await d.now()).quote.total, worthOf(await d.now()).total], [65000, 60000]);
  // a second press opens the same copy
  const twice = await d.again('dawit');
  assert.deepEqual([twice.unchanged, twice.made.id, (await d.all()).length], [true, n.id, 2]);
});

test('a manager\'s copy is handed out to nobody yet; when it cannot be stored, the order is not marked as copied', async () => {
  const d = await desk({ quote: QUOTE, quotes: [QUOTE] });
  await d.close('hana', 'won', DEAL);
  const add = d.leads.add;
  d.leads.add = async () => { throw new Error('disk full'); };
  assert.equal((await d.again('meron')).http, 503);
  d.leads.add = add;
  assert.equal(reorderOf(await d.now()).copied, null);
  const { made } = await d.again('meron');
  assert.deepEqual([made.status, made.assignee], ['new', undefined]);
  // other weeks are another expected order, and it can be copied again
  const l = (await d.close('hana', 'won', { ...DEAL, weeks: 20 })).inquiry;
  assert.equal(reorderOf(l).copied, null);
  assert.equal((await d.close('hana', 'won', { ...DEAL, weeks: null })).inquiry.outcome.reorder, undefined, 'nothing typed takes it away');
});

test('a client who did not come from the website, with only a name and a phone number, can be won, lost and copied', async () => {
  const bare = { email: undefined, product: undefined, bundle: undefined, company: undefined, message: undefined, name: 'Sara', phone: '0900 000 001' };
  const d = await desk(bare), l = (await d.close('hana', 'won', { ...DEAL, delivery: null })).inquiry;
  assert.deepEqual([l.status, l.outcome.amount.total, l.outcome.delivery], ['won', 60000, null]);
  assert.equal(l.outcome.reorder.on, new Date(NOW + 3 * 3600000 + 56 * DAY).toISOString().slice(0, 10), 'without a delivery date the weeks count from the day it was won');
  const { made } = await d.again('hana');
  assert.deepEqual([made.name, made.phone, made.email, made.again.quote], ['Sara', '0900 000 001', '', undefined]);
  const other = await desk(bare), gone = (await other.close('hana', 'lost', { reason: 'buyer' })).inquiry;
  assert.deepEqual([whyLost([gone])[0].label, whyLostByProduct([gone])[0].product, closedUnanswered([gone], monthOf().start).length], ['No answer from the buyer', productsAsked(gone)[0], 1]);
});
