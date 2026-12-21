// The working week and the follow-up rules (WO-11, WO-29): time counted in working hours of the
// manager's week, one test for each case of the operations report, and the manager's screen behind
// its role. Fixed moments in Addis Ababa time (UTC+3), so the result never depends on today.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { registerWorkWeek, suggestionsFor } from '../lib/work-week.js';
import { DEFAULT_WEEK, HOLIDAYS_2027, cleanWeek, weekOf, addWorkHours, addWorkDays, closedToday, nextAnswerDay, hoursLine, dayInWords } from '../lib/working-time.js';
import { dueOf, plan, groupOf, waitingForUs, buyersWaiting, dueText } from '../lib/follow-rules.js';

const addis = (s) => Date.parse(`${s}:00+03:00`); // '2027-01-04T09:00' in Addis Ababa
const iso = (s) => new Date(addis(s)).toISOString();
const ME = { id: 'u1', name: 'Hana' };
const lead = (over = {}) => ({ id: `inq_${Math.random().toString(36).slice(2, 8)}`, name: 'Abebe', line: 'agri', status: 'new', createdAt: iso('2027-01-04T09:00'), activity: [], history: [], ...over });
const groupFor = (l, now, week = DEFAULT_WEEK) => plan([l], { now: addis(now), week, me: ME.id }).find((d) => d.lead === l)?.group || null;

test('the week starts with the owner\'s hours and WO-29\'s limits, and says so in one line', () => {
  assert.equal(hoursLine(), 'We answer Monday to Friday, 8:30 to 17:30, and Saturday, 8:30 to 12:30, Addis Ababa time (UTC+3).');
  assert.deepEqual(DEFAULT_WEEK.limits, { pack: { accept: 1, contact: 0, chase: [2, 5], quiet: 5 }, agri: { accept: 4, contact: 1, chase: [3, 7], quiet: 10 } });
  assert.equal(DEFAULT_WEEK.holidays.length, 0, 'no holiday counts until the manager accepts it');
  assert.ok(HOLIDAYS_2027.filter((x) => x.confirm).every((x) => /Eid|Mawlid/.test(x.name)), 'the moon ones are to confirm');
  const shorter = { ...DEFAULT_WEEK, hours: { ...DEFAULT_WEEK.hours, sat: null } };
  assert.equal(hoursLine(shorter), 'We answer Monday to Friday, 8:30 to 17:30, Addis Ababa time (UTC+3).', 'the line follows the week');
});

test('the week the manager sends is checked field by field', () => {
  const ok = cleanWeek(structuredClone(DEFAULT_WEEK));
  assert.deepEqual(ok.week, { ...DEFAULT_WEEK, hours: { ...DEFAULT_WEEK.hours } });
  const bad = (change, field) => { const w = structuredClone(DEFAULT_WEEK); change(w); const r = cleanWeek(w); assert.ok(r.error, field); assert.equal(r.field, field); };
  bad((w) => { w.hours.mon = ['8.30', '17:30']; }, 'mon');
  bad((w) => { w.hours.tue = ['17:30', '08:30']; }, 'tue');
  bad((w) => { for (const d of Object.keys(w.hours)) w.hours[d] = null; }, 'mon');
  bad((w) => { w.holidays = [{ day: '2027-02-30', name: 'Nope' }]; }, 'holidays');
  bad((w) => { w.holidays = [{ day: '2027-01-07', name: '' }]; }, 'holidays');
  bad((w) => { w.limits.pack.accept = 0; }, 'pack.accept');
  bad((w) => { w.limits.agri.chase = [5, 3]; }, 'agri.chase');
  bad((w) => { w.limits.agri.quiet = 2.5; }, 'agri.quiet');
  assert.equal(weekOf({ hours: 'broken' }), DEFAULT_WEEK, 'a broken saved week falls back to the default');
});

test('time counts in working hours: closed days and holidays stop the clock', () => {
  // Saturday 13:00 is after the Saturday close: one working hour later is Monday 09:30
  assert.equal(addWorkHours(addis('2027-01-02T13:00'), 1), addis('2027-01-04T09:30'));
  // Friday 16:00 plus four hours: 1.5 on Friday, 2.5 on Saturday morning
  assert.equal(addWorkHours(addis('2027-01-08T16:00'), 4), addis('2027-01-09T11:00'));
  const genna = { ...DEFAULT_WEEK, holidays: [{ day: '2027-01-07', name: 'Genna' }] };
  // Wednesday plus one working day, with Thursday a holiday: the close of Friday
  assert.equal(addWorkDays(addis('2027-01-06T10:00'), 1, genna), addis('2027-01-08T17:30'));
  assert.equal(closedToday(addis('2027-01-03T10:00')), true, 'Sunday is closed');
  assert.equal(closedToday(addis('2027-01-07T10:00'), genna), true, 'so is an accepted holiday');
  assert.equal(closedToday(addis('2027-01-07T10:00')), false, 'and not one that was only suggested');
  assert.equal(dayInWords(nextAnswerDay(addis('2027-01-03T10:00')).key), 'Monday 4 January');
});

test('report case: an enquiry from 09:00 is under "Due today" before its limit, not only after', () => {
  const l = lead({ createdAt: iso('2027-01-04T09:00') }); // exports, accept within 4 working hours
  assert.equal(dueOf(l, { now: addis('2027-01-04T09:05') }).due, addis('2027-01-04T13:00'));
  assert.equal(groupFor(l, '2027-01-04T09:05'), 'today', 'due today from the start');
  assert.equal(groupFor(l, '2027-01-04T13:01'), 'late', 'late only after the limit');
  const p = lead({ line: 'pack', createdAt: iso('2027-01-04T09:00') });
  assert.equal(groupFor(p, '2027-01-04T09:30'), 'today', 'packaging: within the hour');
  assert.equal(groupFor(p, '2027-01-04T10:01'), 'late');
});

test('report case: an enquiry accepted three hours after it arrived is due from its arrival', () => {
  const l = lead({ createdAt: iso('2027-01-04T09:00'), status: 'read', assignee: ME, activity: [{ id: 'a1', at: iso('2027-01-04T12:00'), type: 'accepted' }] });
  const d = dueOf(l, { now: addis('2027-01-04T12:05') });
  assert.equal(d.kind, 'contact');
  assert.equal(d.due, addis('2027-01-05T17:30'), 'one working day from arrival, not from accepting');
  assert.equal(groupFor(l, '2027-01-04T12:05'), 'soon');
  assert.equal(groupFor(l, '2027-01-05T08:30'), 'today', 'due today the day it falls due');
  // across a day: in on Friday at 16:00, accepted three working hours later on Saturday at 10:00
  const fri = lead({ createdAt: iso('2027-01-08T16:00'), status: 'read', assignee: ME, activity: [{ id: 'a1', at: iso('2027-01-09T10:00'), type: 'accepted' }] });
  assert.equal(dueOf(fri, { now: addis('2027-01-09T10:05') }).due, addis('2027-01-09T12:30'), 'the close of the next working day after it arrived, not Monday');
  assert.equal(groupFor(fri, '2027-01-09T10:05'), 'today');
  const p = lead({ line: 'pack', createdAt: iso('2027-01-04T09:00'), status: 'read', assignee: ME });
  assert.equal(dueOf(p, { now: addis('2027-01-04T12:05') }).due, addis('2027-01-04T17:30'), 'packaging: the same working day');
});

test('report case: a next step in February keeps the enquiry off the list until then', () => {
  const l = lead({ status: 'contacted', assignee: ME, createdAt: iso('2026-12-01T09:00'), activity: [{ id: 'a1', at: iso('2026-12-01T10:00'), type: 'call', text: 'Call me in February.' }], nextStep: { on: '2027-02-08', text: 'Call about the season', at: iso('2026-12-01T10:00'), by: ME } });
  assert.equal(groupFor(l, '2027-01-11T10:00'), null, 'nothing in January, though gone quiet by the fixed rule');
  assert.equal(groupFor(l, '2027-02-04T10:00'), 'soon', 'in the three working days before');
  assert.equal(groupFor(l, '2027-02-08T10:00'), 'today');
  assert.match(dueOf(l, { now: addis('2027-02-08T10:00') }).label, /Call about the season/);
  assert.equal(groupFor(l, '2027-02-09T08:00'), 'late');
});

test('report case: with Sunday closed, an enquiry from Saturday 13:00 is not late on Monday at 08:30', () => {
  for (const line of ['pack', 'agri']) {
    const l = lead({ line, createdAt: iso('2027-01-02T13:00') });
    assert.notEqual(groupFor(l, '2027-01-04T08:30'), 'late', line);
  }
  const p = lead({ line: 'pack', createdAt: iso('2027-01-02T13:00') });
  assert.equal(dueOf(p, { now: addis('2027-01-04T08:30') }).due, addis('2027-01-04T09:30'));
  // with the clock running every day, the same enquiry would be late: the week makes the difference
  const always = { ...DEFAULT_WEEK, hours: Object.fromEntries(Object.keys(DEFAULT_WEEK.hours).map((d) => [d, ['00:00', '23:59']])) };
  assert.equal(groupFor(p, '2027-01-04T08:30', always), 'late');
});

test('report case: "The buyer answered" puts the enquiry back on top, and "Gone quiet" no longer appears for it', () => {
  const quiet = lead({ status: 'contacted', assignee: ME, createdAt: iso('2027-01-04T09:00'), activity: [{ id: 'a1', at: iso('2027-01-04T10:00'), type: 'call', text: 'Sent the list.' }] });
  const other = lead({ name: 'Other', createdAt: iso('2027-01-25T09:00') }); // new, due today at 13:00
  const now = '2027-01-25T10:00';
  assert.equal(dueOf(quiet, { now: addis(now) }).kind, 'quiet', 'before: gone quiet');
  quiet.activity.push({ id: 'a2', at: iso('2027-01-25T09:30'), type: 'answered', by: ME });
  const list = plan([other, quiet], { now: addis(now), me: ME.id });
  assert.equal(list[0].lead, quiet, 'on top');
  assert.equal(list[0].group, 'today');
  assert.equal(list[0].kind, 'answered');
  assert.ok(!list.some((d) => d.lead === quiet && /quiet/i.test(`${d.kind} ${d.label}`)), 'no "Gone quiet"');
  assert.ok(waitingForUs(quiet), 'it says "Waiting for us"');
  assert.equal(buyersWaiting([other, quiet]), 1, 'the manager\'s number');
  // a buyer who answers on Saturday afternoon is under "Due today" until Monday's close
  const sat = lead({ status: 'contacted', assignee: ME, activity: [{ id: 'a1', at: iso('2027-01-04T10:00'), type: 'call', text: 'x' }, { id: 'a2', at: iso('2027-01-09T14:00'), type: 'answered' }] });
  assert.equal(groupFor(sat, '2027-01-11T17:00'), 'today');
  assert.equal(groupFor(sat, '2027-01-11T17:31'), 'late');
  // once we write back, it waits no more
  quiet.activity.push({ id: 'a3', at: iso('2027-01-25T11:00'), type: 'reply', text: 'Here it is.' });
  assert.equal(waitingForUs(quiet), null);
  assert.equal(buyersWaiting([quiet]), 0);
});

test('report case: a quote is due 2 days before it runs out, then "Expired"', () => {
  const q = { number: 'Q-1', currency: 'USD', total: 100, items: [], validUntil: '2027-01-15', at: iso('2027-01-11T09:45'), sent: { at: iso('2027-01-11T10:00'), by: ME, how: 'email' } };
  const l = lead({ status: 'quoted', assignee: ME, createdAt: iso('2027-01-11T09:00'), quote: q, quotes: [q], activity: [{ id: 'a1', at: iso('2027-01-11T09:30'), type: 'call', text: 'x' }, { id: 'a2', at: iso('2027-01-11T10:00'), type: 'quote-sent', quote: 'Q-1', how: 'email' }] });
  const d = dueOf(l, { now: addis('2027-01-13T09:00') });
  assert.equal(d.kind, 'expiry', 'the warning comes before the first reminder of 3 working days');
  assert.equal(d.due, addis('2027-01-13T17:30'), 'two days before the 15th');
  assert.equal(groupFor(l, '2027-01-13T09:00'), 'today');
  const after = dueOf(l, { now: addis('2027-01-16T09:00') });
  assert.equal(after.kind, 'expired');
  assert.match(after.label, /Quote Q-1 expired/);
  // a quote valid for longer: the first reminder 3 working days after it was sent, the second after 7
  q.validUntil = '2027-03-31';
  const first = dueOf(l, { now: addis('2027-01-12T09:00') });
  assert.equal(first.kind, 'quote');
  assert.equal(first.due, addis('2027-01-14T17:30'));
  l.activity.push({ id: 'a3', at: iso('2027-01-14T11:00'), type: 'call', text: 'Reminded them.' });
  assert.equal(dueOf(l, { now: addis('2027-01-14T12:00') }).due, addis('2027-01-19T17:30'), 'the second reminder: Saturday is a working day');
});

test('each line keeps its own limits, and holidays count', () => {
  const genna = { ...DEFAULT_WEEK, holidays: [{ day: '2027-01-07', name: 'Genna' }] };
  const l = lead({ createdAt: iso('2027-01-06T15:00') }); // Wednesday 15:00, exports: 4 working hours
  // two and a half hours on Wednesday, one and a half on the next working day
  assert.equal(dueOf(l, { now: addis('2027-01-06T15:00') }).due, addis('2027-01-07T10:00'));
  assert.equal(dueOf(l, { now: addis('2027-01-06T15:00'), week: genna }).due, addis('2027-01-08T10:00'), 'Genna accepted: Friday');
  const fast = { ...DEFAULT_WEEK, limits: { ...DEFAULT_WEEK.limits, agri: { ...DEFAULT_WEEK.limits.agri, accept: 1 } } };
  assert.equal(dueOf(l, { now: addis('2027-01-06T15:00'), week: fast }).due, addis('2027-01-06T16:00'), 'the manager\'s limit is the one used');
  assert.equal(groupOf(addis('2027-01-08T17:30'), addis('2027-01-06T15:00')), 'soon');
  assert.equal(dueText({ due: addis('2027-01-06T17:30'), group: 'today' }, addis('2027-01-06T09:00')), 'Today by 17:30');
  assert.equal(dueText({ due: addis('2027-01-07T17:30'), group: 'today' }, addis('2027-01-06T09:00')), 'Thu 7 Jan, by 17:30', 'a buyer who answered: by the next day\'s close');
  assert.equal(dueText({ due: addis('2027-01-05T17:30'), group: 'late' }, addis('2027-01-06T09:00')), 'Late since Tue 5 Jan, 17:30');
});

test('an enquiry handed back after a conversation follows the conversation, not acceptance', () => {
  const l = lead({ status: 'contacted', createdAt: iso('2027-01-04T09:00'), activity: [{ id: 'a1', at: iso('2027-01-04T10:00'), type: 'call', text: 'x' }] });
  assert.equal(dueOf(l, { now: addis('2027-01-20T09:00') }).kind, 'quiet');
  assert.equal(dueOf({ ...l, activity: [] }, { now: addis('2027-01-20T09:00') }).kind, 'accept');
});

test('an enquiry with no email, no message and no reference follows the same rules', () => {
  const l = { id: 'inq_1_abcdef', name: 'Caller', phone: '0911 000 101', line: 'pack', status: 'contacted', source: 'call', createdAt: iso('2027-01-04T09:00'), assignee: ME, activity: [{ id: 'a1', at: iso('2027-01-04T09:00'), type: 'first', how: 'call', text: 'Wants 500 bags' }], nextStep: { on: '2027-01-06', text: 'Send a price', at: iso('2027-01-04T09:00'), by: ME } };
  assert.equal(groupFor(l, '2027-01-04T10:00'), 'soon');
  assert.equal(groupFor(l, '2027-01-06T10:00'), 'today');
  l.activity.push({ id: 'a2', at: iso('2027-01-06T11:00'), type: 'answered' });
  assert.equal(plan([l], { now: addis('2027-01-06T11:05'), me: ME.id })[0].kind, 'answered');
});

/* ---------- the manager's screen, behind its role ---------- */

const readJsonFile = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJsonFile = (f, v) => { fs.writeFileSync(f, JSON.stringify(v)); return true; };
const USERS = { mgr: { id: 'm1', name: 'Manager', role: 'manager' }, agri: { id: 'a1', name: 'Agri', role: 'agri' }, admin: { id: 'x', name: 'Admin', role: 'admin' } };
function roleAuth(roles, msg) {
  return (req, res, next) => { const u = USERS[req.get('x-who')]; if (!u) return res.status(401).json({ error: 'Sign in.' }); if (!roles.includes(u.role)) return res.status(403).json({ error: msg }); req.user = u; next(); };
}

test('the teams read the week; only the manager changes it; holidays come as suggestions', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-week-'));
  const app = express();
  app.use(express.json());
  const events = [];
  const { workWeek } = registerWorkWeek(app, { dataDir: dir, readJsonFile, writeJsonFile, audit: (e) => events.push(e), roleAuth, teamAuth: roleAuth(['manager', 'agri', 'pack'], 'Teams only.') });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const call = async (method, who, body) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/team/work-week`, { method, headers: { 'content-type': 'application/json', ...(who && { 'x-who': who }) }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  try {
    assert.equal((await call('GET')).status, 401);
    assert.equal((await call('GET', 'admin')).status, 403, 'the admin runs the site, not the week');
    const seen = await call('GET', 'agri');
    assert.equal(seen.status, 200);
    assert.deepEqual(seen.body.week, DEFAULT_WEEK, 'the default until the manager saves one');
    assert.deepEqual(seen.body.suggestions, [], 'suggestions are for the manager');
    assert.ok(!fs.existsSync(path.join(dir, 'work-week.json')), 'reading writes nothing');
    const week = structuredClone(DEFAULT_WEEK);
    week.hours.sat = null;
    week.holidays = [HOLIDAYS_2027[0]];
    week.declined = [HOLIDAYS_2027[1].day];
    assert.equal((await call('POST', 'agri', { week })).status, 403, 'a team cannot change it');
    assert.equal((await call('POST', 'admin', { week })).status, 403);
    const wrong = await call('POST', 'mgr', { week: { ...week, hours: { ...week.hours, mon: ['17:00', '09:00'] } } });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.field, 'mon');
    const saved = await call('POST', 'mgr', { week });
    assert.equal(saved.status, 200);
    assert.ok(events.includes('work_week_saved'));
    assert.equal(workWeek().hours.sat, null, 'the server counts with the saved week');
    assert.equal(hoursLine(workWeek()), 'We answer Monday to Friday, 8:30 to 17:30, Addis Ababa time (UTC+3).');
    const mine = await call('GET', 'mgr');
    assert.ok(!mine.body.suggestions.some((x) => x.day === HOLIDAYS_2027[0].day || x.day === HOLIDAYS_2027[1].day), 'accepted and declined days are not offered again');
  } finally { server.close(); }
  assert.equal(suggestionsFor(DEFAULT_WEEK, addis('2027-06-01T10:00')).every((x) => x.day >= '2027-06-01'), true, 'past days are not offered');
});
