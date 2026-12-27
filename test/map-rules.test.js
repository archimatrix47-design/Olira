// The rules of a request's map (WO-39), without a server: circles, the copy, whose turn it is, the days,
// what "done" needs, what the website ticks by itself and what it leaves alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cleanSteps, circleIn, inOrder, mapFrom, headline, nextSteps, stateOf, stepDue, setState, undoLast, fillDoc, emptyDoc, addStep, freeSteps, putAside, syncMap, noteOn, stepsDue, inWork, notYetPaid, moneyIn, mapOpen, missingText, LIMITS } from '../lib/map-rules.js';
import { DEFAULT_WEEK } from '../lib/working-time.js';

const addis = (s) => Date.parse(`${s}:00+03:00`);
const HANA = { id: 'hana', name: 'Hana' }, PEOPLE = [{ id: 'hana', name: 'Hana', role: 'pack' }, { id: 'meron', name: 'Meron', role: 'manager' }];
let n = 0;
const newId = () => `s_${String(++n).padStart(4, '0')}`;
const step = (id, over = {}) => ({ id, name: `Step ${id}`, who: { kind: 'holder' }, days: null, docs: [], after: 'above', ...over });
const PACK = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '..', 'data', 'request-patterns.json'), 'utf8'));
const NOW = addis('2026-12-14T10:00'); // a Monday
const request = (line = 'pack', over = {}, now = NOW) => ({ id: 'inq_1', line, status: 'won', history: [{ status: 'won', at: new Date(now).toISOString() }], assignee: { ...HANA }, files: [], map: mapFrom(PACK[line].steps, { line, by: HANA, now, newId }), ...over });
const at = (rec, name) => rec.map.steps.find((s) => s.name === name);
const fill = (rec, name, words = 'Seen', now = NOW) => { for (const d of at(rec, name).docs) assert.ok(fillDoc(rec, at(rec, name), { doc: d.id, note: words }, HANA, { now, newId }).doc); };
const done = (rec, name, now = NOW, more = {}) => { fill(rec, name, 'Seen', now); const r = setState(rec, at(rec, name), { state: 'done', ...more }, HANA, now); assert.equal(r.error, undefined, r.error); };

test('the two first patterns are the ones of the order: names, order, and only the documents that were drawn', () => {
  assert.deepEqual(PACK.pack.steps.map((s) => s.name), ['Quote', 'Artwork received', 'Design approved', 'Order confirmed', 'Deposit', 'Printing', 'Checked', 'Delivered', 'Paid']);
  assert.deepEqual(PACK.agri.steps.map((s) => s.name), ['Quote', 'Sample (if asked)', 'Contract', 'Payment terms agreed', 'Export permit', 'Lot ready and tested', 'Certificates: origin, plant health, others the buyer needs', 'Customs and loading', 'Shipping papers to the buyer', 'Paid']);
  assert.ok(PACK.agri.steps.every((s) => !s.docs.length), 'the export team decides its papers');
  for (const line of ['agri', 'pack']) {
    assert.equal(PACK[line].checked, null, 'marked as the first version until a manager says it is right');
    const r = cleanSteps(PACK[line].steps, { people: [], known: PACK[line].steps.map((s) => s.id), newId });
    assert.equal(r.error, undefined);
    assert.deepEqual(r.steps, PACK[line].steps, 'the seed passes its own checks unchanged');
    assert.equal(new Set(PACK[line].steps.map((s) => s.id)).size, PACK[line].steps.length);
  }
});

test('a circle is refused, in words, however long it is', () => {
  const ok = (steps) => cleanSteps(steps, { people: PEOPLE, known: steps.map((s) => s.id), newId });
  // A waits for C, C stands under B, B stands under A
  const r = ok([step('a', { after: ['c'] }), step('b'), step('c')]);
  assert.match(r.error, /A step cannot wait for itself: Step a waits for Step c waits for Step b waits for Step a\./);
  assert.match(ok([step('a', { after: ['b'] }), step('b', { after: ['a'] })]).error, /cannot wait for itself/);
  assert.match(ok([step('a', { after: ['a'] })]).error, /cannot wait for itself/);
  // a diamond is no circle: two steps after one, and one after both
  const fine = ok([step('a'), step('b', { after: ['a'] }), step('c', { after: ['a'] }), step('d', { after: ['b', 'c'] })]);
  assert.equal(fine.error, undefined);
  assert.equal(circleIn(fine.steps), null);
  // a step that waits for one lower in the list is drawn after it
  assert.deepEqual(inOrder(ok([step('x', { after: ['y'] }), step('y', { after: [] })]).steps).map((s) => s.id), ['y', 'x']);
});

test('limits: 20 steps, 6 documents, 60 letters, whole days, people who are there; a new step gets an id of its own', () => {
  const ok = (steps) => cleanSteps(steps, { people: PEOPLE, known: ['known'], newId });
  const many = Array.from({ length: LIMITS.steps + 1 }, (_, i) => step(`n${i}`));
  assert.match(ok(many).error, /up to 20 steps/);
  assert.equal(ok(many.slice(0, 20)).steps.length, 20);
  assert.match(ok([]).error, /at least one step/);
  assert.match(ok([step('a', { docs: ['1', '2', '3', '4', '5', '6', '7'] })]).error, /up to 6 documents/);
  assert.match(ok([step('a', { name: 'x'.repeat(61) })]).error, /60 letters/);
  assert.match(ok([step('a', { docs: ['x'.repeat(61)] })]).error, /60 letters/);
  assert.match(ok([step('a', { name: ' ' })]).error, /give it a name/);
  assert.match(ok([step('a'), step('b', { name: 'STEP A' })]).error, /has this name already/);
  for (const days of [-1, 1.5, 121, 'soon']) assert.match(ok([step('a', { days })]).error, /whole number from 0 to 120/);
  assert.match(ok([step('a', { who: { kind: 'person', id: 'gone' } })]).error, /active person/);
  assert.equal(ok([step('a', { who: { kind: 'person', id: 'hana', name: 'Someone else' } })]).steps[0].who.name, 'Hana', 'the name is the account\'s, not what was sent');
  assert.match(ok([step('a', { after: ['nowhere'] })]).error, /no longer in the list/);
  assert.match(ok([step('a'), step('a')]).error, /same number/);
  const r = ok([step('known'), step('mine', { after: ['known'] })]).steps;
  assert.equal(r[0].id, 'known');
  assert.match(r[1].id, /^s_/, 'an id the page made up is replaced');
  assert.deepEqual(r[1].after, ['known']);
});

test('the map is a copy: changing the pattern afterwards changes nothing in it', () => {
  const pattern = structuredClone(PACK.pack.steps), map = mapFrom(pattern, { line: 'pack', by: HANA, now: NOW, newId });
  const was = structuredClone(map);
  pattern[0].name = 'Something else'; pattern[4].docs.push('A new paper'); pattern[4].who.kind = 'holder'; pattern.splice(2, 3);
  assert.deepEqual(map, was);
});

test('whose turn it is, the headline, and the client waited for without anyone saying so', () => {
  const rec = request();
  assert.equal(headline(rec.map), '0 of 9 steps done. Next: Quote.');
  done(rec, 'Quote', NOW);
  assert.equal(stateOf(rec.map, at(rec, 'Artwork received')), 'client');
  assert.equal(stateOf(rec.map, at(rec, 'Order confirmed')), 'todo', 'not its turn yet');
  assert.equal(headline(rec.map), '1 of 9 steps done. Next: Artwork received, waiting for the client since Mon 14 Dec.');
  setState(rec, at(rec, 'Design approved'), { state: 'skip', reason: 'Plain bags' }, HANA, NOW);
  assert.equal(headline(rec.map), '1 of 8 steps done. 1 not needed. Next: Artwork received, waiting for the client since Mon 14 Dec.');
  done(rec, 'Artwork received', addis('2026-12-15T09:00'));
  assert.deepEqual(nextSteps(rec.map).map((s) => s.name), ['Order confirmed'], 'a step that is not needed holds nothing up');
});

test('days count in working days from when the step\'s turn came: a deposit of 4 days after Monday 14 is due on Friday 18', () => {
  const rec = request();
  for (const s of ['Quote', 'Artwork received', 'Design approved']) done(rec, s);
  assert.equal(stepDue(rec.map, at(rec, 'Deposit')), null, 'not its turn, not started: no day');
  done(rec, 'Order confirmed', addis('2026-12-14T16:00'));
  assert.equal(stepDue(rec.map, at(rec, 'Deposit'), DEFAULT_WEEK), addis('2026-12-18T17:30'));
  assert.equal(stepDue(rec.map, at(rec, 'Printing')), null);
  // started before its turn: its days run from then
  setState(rec, at(rec, 'Printing'), { state: 'work' }, HANA, addis('2026-12-15T09:00'));
  assert.equal(stepDue(rec.map, at(rec, 'Printing')), addis('2026-12-19T12:30'), 'a Saturday is a working day');
  assert.deepEqual(stepsDue(rec).map((d) => d.label), ['Step: Deposit (waiting for the client; Bank slip missing)', 'Step: Printing (Press; Job sheet missing)']);
  assert.deepEqual(stepsDue({ ...rec, status: 'lost' }), [], 'lost: nothing is due');
  assert.deepEqual(stepsDue({ ...rec, status: 'archived' }), []);
});

test('done needs the documents and a person; before its turn it asks once; a payment asks for the money', () => {
  const rec = request();
  const quote = at(rec, 'Quote'), dep = at(rec, 'Deposit');
  assert.equal(setState(rec, quote, { state: 'done' }, HANA, NOW).code, 'missing');
  assert.match(setState(rec, at(rec, 'Design approved'), { state: 'done' }, HANA, NOW).error, /Mockup and The client's yes are missing/);
  assert.equal(quote.state, 'todo', 'nothing changed');
  fill(rec, 'Deposit', 'Bank slip seen on the phone');
  assert.equal(setState(rec, dep, { state: 'done', anyway: true }, HANA, NOW).code, 'money');
  for (const [money, field] of [[{ amount: 0, currency: 'ETB', on: '2026-12-14' }, 'amount'], [{ amount: '', currency: 'ETB', on: '2026-12-14' }, 'amount'], [{ amount: 5000, currency: 'GBP', on: '2026-12-14' }, 'currency'], [{ amount: 5000, currency: 'ETB', on: '2026-02-30' }, 'on'], [{ amount: 5000, currency: 'ETB', on: '2026-11-45' }, 'on'], [{ amount: 5000, currency: 'ETB', on: '2026-12-15' }, 'on']]) assert.equal(setState(rec, dep, { state: 'done', anyway: true, money }, HANA, NOW).field, field);
  const money = { amount: 20000.456, currency: 'ETB', on: '2026-12-14' };
  const asked = setState(rec, dep, { state: 'done', money }, HANA, NOW);
  assert.equal(asked.code, 'before');
  assert.match(asked.error, /"Order confirmed" is not done yet\. Mark "Deposit" done anyway\?/);
  assert.deepEqual(setState(rec, dep, { state: 'done', money, anyway: true }, HANA, NOW), {});
  assert.deepEqual(dep.money, { amount: 20000.46, currency: 'ETB', on: '2026-12-14' }, 'fields, for accounting to read');
  assert.deepEqual(moneyIn(rec.map), [{ pay: 'deposit', amount: 20000.46, currency: 'ETB', on: '2026-12-14' }]);
  assert.deepEqual(notYetPaid([rec, { status: 'won' }]), [rec], 'the final payment is still open');
  // open again: the money is no longer counted, and the history keeps it
  setState(rec, dep, { state: 'client' }, HANA, NOW);
  assert.equal(dep.money, undefined);
  assert.match(rec.map.log.at(-1).text, /ETB 20,000\.46.* taken back/);
  assert.equal(setState(rec, dep, { state: 'skip' }, HANA, NOW).code, 'reason');
});

test('every change is in the history: who, when, from what to what', () => {
  const rec = request();
  setState(rec, at(rec, 'Printing'), { state: 'work' }, HANA, NOW);
  assert.deepEqual(rec.map.log.at(-1), { n: rec.map.rev, at: new Date(NOW).toISOString(), by: HANA, title: 'Printing: Not started to In work', step: at(rec, 'Printing').id, from: 'todo', to: 'work' });
});

test('Undo takes back the last tick, only for who made it, within ten minutes, and only while nothing else changed', () => {
  const rec = request(), s = at(rec, 'Printing');
  setState(rec, s, { state: 'client' }, HANA, NOW);
  assert.match(undoLast(rec.map, { id: 'abebe' }, NOW).error, /no change of yours/);
  assert.match(undoLast(rec.map, HANA, NOW + 11 * 60000).error, /ten minutes/);
  assert.deepEqual(undoLast(rec.map, HANA, NOW), {});
  assert.equal(at(rec, 'Printing').state, 'todo');
  setState(rec, at(rec, 'Printing'), { state: 'work' }, HANA, NOW);
  setState(rec, at(rec, 'Checked'), { state: 'skip', reason: 'No' }, { id: 'meron', name: 'Meron' }, NOW);
  assert.match(undoLast(rec.map, HANA, NOW).error, /no change of yours/);
  fillDoc(rec, at(rec, 'Paid'), { note: 'x' }, HANA, { now: NOW, newId });
  assert.match(undoLast(rec.map, { id: 'meron' }, NOW).error, /Something else changed/);
});

test('a removed file leaves its document missing and opens the step again; a note stays', () => {
  const rec = request('pack', { files: [{ id: 'f_logo', name: 'Logo.pdf' }] });
  const s = at(rec, 'Artwork received');
  assert.match(fillDoc(rec, s, { doc: s.docs[0].id, file: 'f_other' }, HANA, { now: NOW, newId }).error, /not on this request/);
  fillDoc(rec, s, { doc: s.docs[0].id, file: 'f_logo' }, HANA, { now: NOW, newId });
  setState(rec, s, { state: 'done', anyway: true }, HANA, NOW);
  assert.equal(syncMap(rec, { now: NOW }), false, 'nothing happened: nothing changes');
  rec.files = [];
  assert.equal(syncMap(rec, { by: HANA, now: NOW }), true);
  assert.equal(s.state, 'work');
  assert.equal(s.docs[0].file, undefined);
  assert.match(rec.map.log.at(-1).title, /Artwork received: Logo is missing again/);
  assert.equal(rec.map.log.at(-1).by.name, 'Hana');
  // one more document that nobody asked for goes without opening anything
  done(rec, 'Artwork received', NOW, { anyway: true });
  const more = fillDoc(rec, s, { note: 'Second logo' }, HANA, { now: NOW, newId }).doc;
  emptyDoc(rec.map, s, more, { by: HANA, why: 'Wrong one.', now: NOW });
  assert.equal(s.state, 'done');
  assert.equal(s.docs.length, 1);
});

test('the website ticks what it knows: the quote that was sent, the order that was won, a call where the step asks for it', () => {
  const q = { number: 'Q-1', at: '2026-12-10T07:00:00.000Z', currency: 'ETB', total: 5, sent: { at: '2026-12-10T08:00:00.000Z', by: HANA, how: 'whatsapp' } };
  const rec = request('pack', { status: 'quoted', quote: q, quotes: [q] });
  syncMap(rec, { now: NOW });
  assert.deepEqual([at(rec, 'Quote').state, at(rec, 'Quote').by.name, at(rec, 'Quote').docs[0].quote], ['done', 'The website', 'Q-1']);
  // won, but its signed quote is missing: not ticked, and the map says what the website saw
  rec.status = 'won'; rec.history = [{ status: 'won', at: new Date(NOW).toISOString() }];
  syncMap(rec, { now: NOW });
  const won = at(rec, 'Order confirmed');
  assert.equal(won.state, 'todo');
  assert.match(noteOn(rec, won), /The website saw that the order is won/);
  fillDoc(rec, won, { doc: won.docs[0].id, note: 'Signed on paper' }, HANA, { now: NOW, newId });
  syncMap(rec, { now: NOW });
  assert.equal(won.state, 'done');
  // open again: the website takes back its own tick
  rec.status = 'quoted';
  syncMap(rec, { now: NOW });
  assert.equal(won.state, 'todo');
  // a call ticks the step that asks for one, when its turn comes, and no other
  const map = mapFrom([step('a'), step('call', { tick: 'message' })], { line: 'pack', by: HANA, now: NOW, newId }), r2 = { id: 'x', line: 'pack', status: 'won', history: [], map };
  syncMap(r2, { now: NOW, said: true });
  assert.equal(map.steps[1].state, 'todo', 'not its turn');
  setState(r2, map.steps[0], { state: 'done' }, HANA, NOW);
  syncMap(r2, { now: NOW });
  assert.equal(map.steps[1].state, 'todo', 'nobody called since');
  syncMap(r2, { now: NOW, said: true });
  assert.equal(map.steps[1].state, 'done');
});

test('the website never unticks what a person ticked: it says what changed and leaves it', () => {
  const rec = request('pack');
  done(rec, 'Order confirmed', NOW, { anyway: true });
  rec.status = 'quoted';
  assert.equal(syncMap(rec, { now: NOW }), false);
  assert.equal(at(rec, 'Order confirmed').state, 'done');
  assert.match(noteOn(rec, at(rec, 'Order confirmed')), /not marked Won/);
  // and a step a person opened again is not ticked back by the website
  const q = { number: 'Q-1', at: '2026-12-10T07:00:00.000Z', sent: { at: '2026-12-10T08:00:00.000Z' } };
  Object.assign(rec, { quote: q, quotes: [q] });
  syncMap(rec, { now: NOW });
  setState(rec, at(rec, 'Quote'), { state: 'work' }, HANA, NOW);
  syncMap(rec, { now: NOW });
  assert.equal(at(rec, 'Quote').state, 'work');
  setState(rec, at(rec, 'Quote'), { state: 'done' }, HANA, NOW);
  rec.quote = { number: 'Q-2', at: '2026-12-11T07:00:00.000Z', sent: null }; rec.quotes = [q, rec.quote];
  assert.match(noteOn(rec, at(rec, 'Quote')), /Quote Q-2 was saved since and is not sent/);
});

test('one more step stands after the step it names, and what waited for that one waits for the new one', () => {
  const rec = request();
  const r = addStep(rec.map, { name: 'Colour proof', who: { kind: 'client' }, days: 2, docs: ['Photo'], after: at(rec, 'Deposit').id }, HANA, { now: NOW, newId });
  assert.equal(r.error, undefined);
  assert.deepEqual(rec.map.steps.map((s) => s.name).slice(4, 7), ['Deposit', 'Colour proof', 'Printing']);
  assert.deepEqual(at(rec, 'Printing').after, [r.step.id]);
  assert.match(addStep(rec.map, { name: 'deposit', who: { kind: 'client' }, days: null, docs: [] }, HANA, { newId }).error, /this name already/);
  const first = addStep(rec.map, { name: 'Before all', who: { kind: 'holder' }, days: null, docs: [], after: null }, HANA, { now: NOW, newId });
  assert.deepEqual([rec.map.steps[0].name, at(rec, 'Quote').after], ['Before all', [first.step.id]]);
});

test('a person who leaves frees their open steps; what they did stays theirs', () => {
  const rec = request();
  at(rec, 'Printing').who = { kind: 'person', ...HANA }; at(rec, 'Quote').who = { kind: 'person', ...HANA };
  done(rec, 'Quote');
  assert.deepEqual(freeSteps(rec, HANA, { by: { id: 'admin', name: 'Admin' }, why: 'their account was switched off', now: NOW }), ['Printing']);
  assert.deepEqual([at(rec, 'Printing').who, at(rec, 'Quote').who.name], [{ kind: 'holder' }, 'Hana']);
  assert.match(rec.map.log.at(-1).text, /Hana: their account was switched off/);
});

test('put aside, a map is kept whole; requests in work come late ones first and say what is missing', () => {
  const rec = request();
  putAside(rec, { by: HANA, why: 'Moved.', now: NOW });
  assert.equal(rec.map, undefined);
  assert.equal(rec.maps[0].steps.length, 9);
  const late = request('pack', { id: 'late' }), soon = request('pack', { id: 'soon' }), none = request('agri', { id: 'none' });
  for (const r of [late, soon]) for (const s of ['Quote', 'Artwork received', 'Design approved']) done(r, s);
  done(late, 'Order confirmed', NOW); done(soon, 'Order confirmed', addis('2026-12-17T10:00'));
  const lost = request('pack', { id: 'lost', status: 'lost' });
  const rows = inWork([none, soon, late, lost], { now: addis('2026-12-19T09:00') });
  assert.deepEqual(rows.map((r) => [r.rec.id, r.late, r.waiting]), [['late', true, true], ['soon', false, true], ['none', false, false]]);
  assert.deepEqual(rows[0].missing.map((m) => m.doc), ['Bank slip']);
  assert.ok(mapOpen(lost), 'a lost request keeps its map');
  const docs = (...names) => names.map((doc) => ({ doc }));
  assert.deepEqual([docs(), docs('Logo'), docs('Logo', 'Mockup'), docs('Logo', 'Mockup', 'Bank slip')].map(missingText), ['', 'Logo is missing', 'Logo and Mockup are missing', 'Logo, Mockup and 1 more are missing']);
});

test('steps that all wait for each other are worked out at once, however many are "Not needed" (white-hat SEC-16)', () => {
  const steps = Array.from({ length: 20 }, (_x, i) => ({ id: `s${i}`, name: `Step ${i}`, who: { kind: 'holder' }, days: 1, docs: [], after: Array.from({ length: i }, (_y, k) => `s${k}`), state: i < 19 ? 'skip' : 'todo', at: new Date(NOW + i * 60000).toISOString() }));
  const rec = { ...request(), map: { line: 'pack', at: new Date(NOW - 86400000).toISOString(), rev: 0, log: [], steps } };
  const t = performance.now(), [row] = inWork([rec], { now: NOW }), line = headline(rec.map);
  const ms = performance.now() - t;
  assert.ok(ms < 50, `${Math.round(ms)} ms`);
  assert.ok(row && /^0 of 1 steps? done\. 19 not needed\. Next: Step 19/.test(line), line);
  // the same answers as before: behind a step that is not needed, the ones in front of it count
  steps[0].state = 'work';
  assert.deepEqual(nextSteps(rec.map).map((s) => s.name), ['Step 0']);
  steps[0].state = 'done'; steps[0].at = new Date(NOW + 3600000).toISOString();
  assert.equal(stepDue(rec.map, steps[19], DEFAULT_WEEK), stepDue({ ...rec.map, steps: [steps[0], { ...steps[19], after: ['s0'] }] }, { ...steps[19], after: ['s0'] }, DEFAULT_WEEK), 'its turn came with the last of them');
});
