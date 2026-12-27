// Small things of the staff's working day (staff review, SX-7 and SX-12): "Called, no answer" is
// written down but is not contact and comes back the next day; a second press of "Save quote" is
// ignored; "Undo" after a change of stage puts the enquiry back exactly as it was.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { registerWorkspace } from '../lib/workspace.js';
import { fileLeadStore } from '../lib/lead-store.js';
import { firstContactAt, contactFigure } from '../lib/lead-rules.js';
import { fakePage } from './fake-page.js';
import { DEFAULT_WEEK, WEEKDAYS, dayNumber } from '../lib/working-time.js';
import { renewedQuote } from '../lib/quote-rules.js';
import { dueOf } from '../lib/follow-rules.js';

const DAY = 86400000, NOW = Date.now(), ago = (d) => new Date(NOW - d * DAY).toISOString();
const readJsonFile = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJsonFile = (f, v) => { fs.writeFileSync(f, JSON.stringify(v)); return true; };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const realFetch = globalThis.fetch; // the screens' stand-in page replaces fetch
const servers = [];
test.after(() => { for (const s of servers) { s.closeAllConnections?.(); s.close(); } });

// a client added by hand: a name and a phone number, no email, no message, no reference
async function desk(lead = {}, { slow = 0 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-day-'));
  const real = fileLeadStore({ file: path.join(dir, 'inquiries.json'), readJsonFile, writeJsonFile });
  const leads = { ...real, get: async (id) => { const rec = await real.get(id); await pause(slow); return rec; } };
  await real.add({ id: 'inq_1_aaaa', createdAt: ago(2), name: 'Enat', email: '', phone: '0911 000 107', message: '', line: 'pack', product: 'Pizza boxes', status: 'read', source: 'call', assignee: { id: 'hana', name: 'Hana', at: ago(2) }, ...lead });
  const roles = { hana: 'pack', dawit: 'pack', meron: 'manager' };
  const app = express(); app.use(express.json());
  registerWorkspace(app, { dataDir: dir, leads, audit: () => {}, logError: () => {}, makeRateLimiter: () => (_q, _s, next) => next(), readTeam: () => ({ members: Object.entries(roles).map(([id, role]) => ({ id, name: id, role })) }), loadEmailConfig: () => ({}), sendEmail: async () => { throw new Error('no email here'); }, teamAuth: (req, _res, next) => { const id = req.headers['x-who']; req.user = { id, name: id, role: roles[id] }; next(); } });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  servers.push(server);
  const ask = async (who, what, body) => { const r = await realFetch(`http://127.0.0.1:${server.address().port}/api/team/inquiries/inq_1_aaaa${what}`, { method: 'POST', headers: { 'x-who': who, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { http: r.status, ...(await r.json()) }; };
  return { ask, now: () => real.get('inq_1_aaaa'), real };
}

test('SX-7: "Called, no answer" is kept, moves nothing, is not contact, and is back in Follow-ups the next day', async () => {
  const d = await desk();
  const r = await d.ask('hana', '/activity', { type: 'noanswer' });
  assert.deepEqual([r.http, r.inquiry.status, r.inquiry.activity.at(-1).type, r.inquiry.activity.at(-1).text], [200, 'read', 'noanswer', undefined]);
  assert.equal(firstContactAt(r.inquiry), null);
  const web = { ...r.inquiry, source: undefined, createdAt: ago(3) }; // as if it came through the website, so it is in the figure
  assert.deepEqual([contactFigure([web], NOW).inTime, contactFigure([web], NOW).of], [0, 1]);
  // a call that reached them still moves it, as before; a note still needs its words
  assert.equal((await d.ask('hana', '/activity', { type: 'note' })).http, 400);
  fakePage({});
  const { followupPlan, session } = await import('../src/scripts/team/session.js');
  // a week open every day, so the next working day is the next day whatever day the test runs (WO-11 counts working days)
  const always = { ...DEFAULT_WEEK, hours: Object.fromEntries(WEEKDAYS.map((x) => [x, ['00:00', '23:59']])) };
  Object.assign(session, { user: { id: 'hana' }, line: 'pack', oversees: false, week: always });
  const at = Date.parse(r.inquiry.activity.at(-1).at), sameDay = Math.min(at + 60000, (dayNumber(at) + 1) * DAY - 3 * 3600000 - 1);
  const kinds = (l, now) => followupPlan([l], now).map((f) => f.kind);
  assert.deepEqual(kinds(r.inquiry, sameDay), [], 'not again on the same day');
  assert.deepEqual(kinds(r.inquiry, at + 30 * 3600000), ['retry']);
  assert.equal(followupPlan([r.inquiry], at + 30 * 3600000)[0].label, 'Called, no answer: try again');
  const reached = (await d.ask('hana', '/activity', { type: 'call', text: 'Reached her at last.' })).inquiry;
  // reached: no more "try again" (what comes next is the usual quiet rule, days later)
  assert.equal(reached.status, 'contacted');
  assert.ok(!kinds(reached, at + 30 * 3600000).includes('retry'));
});

test('SX-12: two presses of "Save quote" at once make one version; the second press on the screen is ignored', async () => {
  const d = await desk({}, { slow: 40 });
  const QUOTE = { currency: 'ETB', items: [{ item: 'Pizza boxes', detail: 'Medium', qty: 3000, unit: 'pieces', price: 20 }], extra: 0, validUntil: new Date(NOW + 14 * DAY).toISOString().slice(0, 10), terms: {}, notes: '' };
  const [a, b] = await Promise.all([d.ask('hana', '/quote', { quote: QUOTE }), d.ask('hana', '/quote', { quote: QUOTE })]);
  assert.deepEqual([a.http, b.http], [200, 200]);
  assert.deepEqual([(await d.now()).quotes.length, (await d.now()).quote.number.endsWith('-B')], [1, false]);
  fakePage({});
  const { onePress } = await import('../src/scripts/admin/api.js');
  let calls = 0;
  const save = onePress(async () => { calls++; await pause(20); return calls; });
  assert.deepEqual(await Promise.all([save(), save(), save()]), [1, undefined, undefined]);
  assert.equal(await save(), 2, 'a later press is a new press');
  assert.equal(calls, 2);
});

test('SX-12: "Undo" puts the enquiry back as it was, only for who moved it, and not after anything else happened', async () => {
  const d = await desk();
  const before = await d.now();
  const lost = await d.ask('hana', '', { status: 'lost', outcome: { reason: 'price' } });
  assert.equal(lost.inquiry?.status, 'lost', JSON.stringify(lost));
  assert.equal((await d.ask('dawit', '/undo', {})).http, 409, 'not someone else\'s move');
  const back = await d.ask('hana', '/undo', {});
  assert.equal(back.http, 200);
  assert.deepEqual(await d.now(), before, 'byte for byte as before: stage, outcome, holder and timeline');
  assert.equal((await d.ask('hana', '/undo', {})).http, 409, 'once');
  // a manager closing a colleague's enquiry, then undoing it: the holder is still the colleague
  await d.ask('meron', '', { status: 'won', outcome: { unknown: true }, anyway: true });
  await d.ask('meron', '/undo', {});
  assert.deepEqual(await d.now(), before);
  // a move that also made Hana the holder: undone, nobody holds it again
  const free = await desk({ assignee: undefined, status: 'new' }), loose = await free.now();
  assert.equal((await free.ask('hana', '', { status: 'contacted' })).inquiry.assignee.id, 'hana');
  await free.ask('hana', '/undo', {});
  assert.deepEqual(await free.now(), loose);
  // anything else in between, and the move stands
  await d.ask('hana', '', { status: 'archived' });
  await d.ask('hana', '/activity', { type: 'note', text: 'Asked to wait.' });
  const late = await d.ask('hana', '/undo', {});
  assert.deepEqual([late.http, (await d.now()).status], [409, 'archived']);
  // and only for ten minutes
  const old = await d.now();
  old.undo = { ...old.undo, at: ago(1), to: 'archived', by: 'hana', h: old.history.length, a: old.activity.length };
  await d.real.put(old);
  assert.match((await d.ask('hana', '/undo', {})).error, /ten minutes/);
});

test('WO-11: an expired quote is renewed for 7 days as a new version, still to be sent', async () => {
  const yesterday = new Date(NOW + 3 * 3600000 - DAY).toISOString().slice(0, 10);
  const q = { number: 'Q-20261201-AAAA', currency: 'ETB', items: [{ item: 'Pizza box', detail: 'Small', qty: 1000, unit: 'pieces', price: 5 }], extra: 0, extraLabel: '', total: 5000, validUntil: yesterday, terms: { payment: 'Half in advance' }, notes: '', at: ago(10), by: { id: 'hana', name: 'Hana' }, sent: { at: ago(10), by: { id: 'hana', name: 'Hana' }, how: 'whatsapp' } };
  const d = await desk({ status: 'quoted', quote: q, quotes: [q], activity: [{ id: 'a1', type: 'quote-sent', how: 'whatsapp', number: q.number, at: ago(10), by: { id: 'hana', name: 'Hana' } }] });
  assert.equal(dueOf(await d.now(), { now: NOW }).kind, 'expired', 'past its date: "Expired"');
  const body = renewedQuote(q, NOW);
  const r = await d.ask('hana', '/quote', { quote: body });
  assert.equal(r.http, 200, r.error);
  assert.notEqual(r.inquiry.quote.number, q.number, 'a new version');
  assert.equal(r.inquiry.quotes.length, 2, 'the old one is kept');
  assert.equal(r.inquiry.quote.validUntil, new Date(NOW + 3 * 3600000 + 7 * DAY).toISOString().slice(0, 10), 'a week from today');
  assert.deepEqual([r.inquiry.quote.total, r.inquiry.quote.sent], [5000, null], 'the same price, still to be sent');
  assert.equal(r.inquiry.status, 'quoted');
  assert.equal(dueOf(r.inquiry, { now: NOW }).kind, 'saved', 'now it is to send');
});

test('WO-11: "The buyer answered" is kept without words, moves nothing, is not contact, and puts the enquiry on top', async () => {
  const d = await desk({ status: 'contacted', assignee: null, activity: [{ id: 'a1', type: 'call', text: 'Sent the sizes.', at: ago(20), by: { id: 'hana', name: 'Hana' } }] });
  const before = await d.now();
  assert.equal(dueOf(before, { now: NOW }).kind, 'quiet', 'gone quiet before');
  const r = await d.ask('dawit', '/activity', { type: 'answered' });
  assert.equal(r.http, 200, r.error);
  assert.deepEqual([r.inquiry.status, r.inquiry.activity.at(-1).type, r.inquiry.assignee ?? null], ['contacted', 'answered', null], 'no stage, and nobody takes it by saying so');
  assert.equal(firstContactAt(r.inquiry), firstContactAt(before), 'the buyer writing is not our contact');
  // an accepted enquiry the buyer wrote back on stays Accepted: we have not spoken to them yet
  const read = await (await desk()).ask('hana', '/activity', { type: 'answered' });
  assert.deepEqual([read.http, read.inquiry.status], [200, 'read']);
  const due = dueOf(r.inquiry, { now: NOW });
  assert.equal(due.kind, 'answered');
  assert.equal(due.label, 'The buyer answered: waiting for us');
});
