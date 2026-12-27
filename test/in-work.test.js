// "Requests in work" (WO-39): one line per request with a map, the late ones first, with what is
// missing; by line, by person, and those that wait for the client. What a team may see is decided by
// the server, which sends it only its own line.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakePage } from './fake-page.js';

const answers = {};
fakePage(answers);
const { workRows, dots, show } = await import('../src/scripts/team/in-work.js');
const { session } = await import('../src/scripts/team/session.js');
const { mapFrom, setState, fillDoc, freeSteps } = await import('../lib/map-rules.js');
const { DEFAULT_WEEK: week } = await import('../lib/working-time.js');

const PATTERNS = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'data', 'request-patterns.json'), 'utf8'));
const START = Date.parse('2026-12-28T10:00:00+03:00'), HANA = { id: 'hana', name: 'Hana' }, ABEBE = { id: 'abebe', name: 'Abebe' }, BOSS = { id: 'meron', name: 'Meron' };
let n = 0;
const newId = () => `s_${++n}`;
/** A request whose first `done` steps are done; its deposit step (4 days) is the packaging pattern's fifth. */
function request(name, line, done, over = {}) {
  const by = line === 'pack' ? HANA : ABEBE;
  const rec = { id: `inq_${++n}_x`, createdAt: '2026-12-20T06:00:00.000Z', status: 'won', line, name, product: line === 'pack' ? 'Paper bags' : 'Sesame', assignee: by, map: mapFrom(PATTERNS[line].steps, { line, by, now: START + n * 1000, newId }), ...over };
  for (const s of rec.map?.steps.slice(0, done) || []) { for (const d of s.docs) fillDoc(rec, s, { doc: d.id, note: 'x' }, by, { now: START, newId }); assert.deepEqual(setState(rec, s, { state: 'done', ...(s.pay && { money: { amount: 5, currency: 'ETB', on: '2026-12-28' } }) }, by, START), {}); }
  return rec;
}
const all = (e, f, out = []) => { if (f(e)) out.push(e); for (const k of e.children || []) all(k, f, out); return out; };
const words = (e) => e.textContent.replace(/\s+/g, ' ').trim();

const waitsNoDay = request('Artwork', 'pack', 1), late = request('Deposit', 'pack', 4), press = request('Press', 'pack', 5), exportsOne = request('Export', 'agri', 3);
press.map.steps[6].who = { kind: 'person', ...BOSS };
const list = [waitsNoDay, exportsOne, press, late, request('Finished', 'pack', 9), request('Lost', 'pack', 2, { status: 'lost' }), request('No map', 'pack', 0, { map: undefined })];
const now = Date.parse('2027-01-02T09:00:00+03:00');
const names = (c) => workRows(list, c, { now, week }).map((r) => r.rec.name);

test('late ones first, then by the day, then those without a day; finished, lost and map-less requests are not in it', () => {
  late.map.steps[4].days = 2; // due before the other
  assert.deepEqual(names(), ['Deposit', 'Press', 'Artwork', 'Export']);
  assert.deepEqual(workRows(list, {}, { now, week }).map((r) => r.late), [true, true, false, false]);
});

test('by line, by person who holds it or does an open step, by nobody, and those that wait for the client', () => {
  assert.deepEqual(names({ line: 'agri' }), ['Export']);
  assert.deepEqual(names({ who: 'abebe' }), ['Export']);
  assert.deepEqual(names({ who: 'meron' }), ['Press'], 'one step is enough');
  assert.deepEqual(names({ show: 'client' }), ['Deposit', 'Artwork']);
  assert.deepEqual(names({ show: 'client', line: 'agri' }), []);
  freeSteps(waitsNoDay, HANA, { by: BOSS, why: 'their account was removed' });
  assert.deepEqual(names({ who: 'none' }), ['Artwork'], 'its holder left');
  assert.ok(!names({ who: 'hana' }).includes('Artwork'));
});

test('the page: which document is missing and since when, a link that opens the map, a dot per step; orders won before the maps are said', async () => {
  Object.assign(session, { user: BOSS, oversees: true, line: 'manager', week, members: [{ ...HANA, role: 'pack' }, { ...ABEBE, role: 'agri' }, { ...BOSS, role: 'manager' }] });
  answers['/api/team/inquiries'] = { inquiries: list };
  document.querySelector('input[name="workLine"]:checked').value = 'all';
  await show({ params: new URLSearchParams() });
  const box = document.querySelector('#workList'), rows = all(box, (e) => e.tagName === 'LI');
  assert.equal(rows.length, 4);
  const deposit = rows.find((r) => /^Deposit/.test(words(r)));
  assert.match(words(deposit), /^Deposit Packaging, Paper bags 4 of 9 done Deposit, waiting for the client since Mon 28 Dec Bank slip is missing Held by Hana/);
  assert.match(words(rows.find((r) => /^Press/.test(words(r)))), /Held by Hana , with you|Held by Hana, with you/);
  assert.equal(deposit.children[0].attrs.href, `#inbox?lead=${late.id}&tab=map`);
  const d = all(dots(late.map), (e) => e.tagName === 'I').map((e) => e.className);
  assert.deepEqual(d, ['is-done', 'is-done', 'is-done', 'is-done', 'is-now', '', '', '', '']);
  assert.match(words(box), /1 won order has no map, because it was won before the maps began\. Open one under Closed and press "Start the map"/);
  assert.match(words(document.querySelector('#workSum')), /^4 in work/);
  // an old order that does not name its line is counted under the line of its product
  answers['/api/team/inquiries'] = { inquiries: [...list, request('Old', 'pack', 0, { map: undefined, line: undefined })] };
  document.querySelector('input[name="workLine"]:checked').value = 'pack';
  await show({ params: new URLSearchParams('line=pack') });
  assert.match(words(box), /2 won orders have no map/);
});
