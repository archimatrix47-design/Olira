// What the Map tab of an enquiry shows (WO-39): the words in each box, what is missing, the lines
// between the boxes (which never run through one), and the two sides of an enquiry on the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakePage } from './fake-page.js';

const answers = {};
fakePage(answers);
const { linesBetween } = await import('../src/scripts/team/map-lines.js');
const { mapBoard, stepLine, docLabel } = await import('../src/scripts/team/map-board.js');
const { mapTab, clientBox, askedFor, mapTitle, tabWords, moneyHint } = await import('../src/scripts/team/map-tab.js');
const { session } = await import('../src/scripts/team/session.js');
const { mapFrom, setState, fillDoc, LIMITS } = await import('../lib/map-rules.js');
const { DEFAULT_WEEK } = await import('../lib/working-time.js');

const PATTERNS = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'data', 'request-patterns.json'), 'utf8'));
const addis = (s) => Date.parse(`${s}:00+03:00`), START = addis('2026-12-28T10:00');
const HANA = { id: 'hana', name: 'Hana' };
let n = 0;
const newId = () => `s_${++n}`;
Object.assign(session, { user: HANA, line: 'pack', oversees: false, members: [{ ...HANA, role: 'pack' }, { id: 'meron', name: 'Meron', role: 'manager' }], week: DEFAULT_WEEK });
const at = (rec, name) => rec.map.steps.find((s) => s.name === name);
function request(over = {}) {
  const rec = { id: 'inq_1_a', createdAt: '2026-12-20T06:00:00.000Z', status: 'won', line: 'pack', name: 'Sara', company: 'Example Bakery', product: 'Kraft paper bags', quantity: '5,000', source: 'call', assignee: HANA, files: [{ id: 'f1', name: 'Logo.pdf', type: 'application/pdf' }], map: mapFrom(PATTERNS.pack.steps, { line: 'pack', by: HANA, now: START, newId }), ...over };
  const s = at(rec, 'Quote');
  fillDoc(rec, s, { doc: s.docs[0].id, note: 'P-2041' }, HANA, { now: START, newId });
  assert.deepEqual(setState(rec, s, { state: 'done' }, HANA, START), {});
  return rec;
}
const all = (e, test_, out = []) => { if (test_(e)) out.push(e); for (const k of e.children || []) all(k, test_, out); return out; };
const cls = (c) => (e) => String(e.className).split(' ').includes(c);
const words = (e) => e.textContent.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();

test('no line ever runs through a box, whatever waits for whatever, on every width of screen', () => {
  const inside = (b, [x, y]) => x > b.x + 1 && x < b.x + b.w - 1 && y > b.y + 1 && y < b.y + b.h - 1;
  let seed = 7;
  const rnd = (k) => { seed = (seed * 16807) % 2147483647; return seed % k; };
  let bent = 0;
  for (let round = 0; round < 400; round++) {
    const cols = 1 + rnd(5) || 1, count = 2 + rnd(LIMITS.steps), boxes = [];
    let y = 0;
    for (let i = 0; i < count; i += cols) { const high = 90 + rnd(120); for (let c = 0; c < Math.min(cols, count - i); c++) boxes.push({ x: c * 232, y, w: 200, h: high }); y += high + 44; }
    const links = boxes.slice(1).flatMap((_, k) => [...new Set([rnd(k + 1), rnd(k + 1), k])].map((from) => ({ from, to: k + 1, done: rnd(2) === 1 })));
    const lines = linesBetween(boxes, links);
    assert.equal(lines.length, links.length);
    assert.ok(lines.findIndex((l) => l.done) === -1 || lines.slice(lines.findIndex((l) => l.done)).every((l) => l.done), 'green lies on top of grey');
    for (const { points } of lines) for (let k = 1; k < points.length; k++) {
      const [a, b] = [points[k - 1], points[k]];
      assert.ok(a[0] === b[0] || a[1] === b[1], 'only straight pieces');
      for (let t = 0; t <= 40; t++) { const p = [a[0] + ((b[0] - a[0]) * t) / 40, a[1] + ((b[1] - a[1]) * t) / 40]; assert.ok(!boxes.some((q) => inside(q, p)), `a line runs through a box: ${JSON.stringify({ cols, points })}`); }
      bent += points.length > 2;
    }
  }
  assert.ok(bent > 1000, 'the hard ones were tried');
});

test('the words of a box: done with who and when, waiting, due, late, later, not needed', () => {
  const rec = request(), say = (name, now = '2026-12-29T09:00') => stepLine(rec, at(rec, name), { now: addis(now), week: DEFAULT_WEEK });
  assert.equal(say('Quote'), 'Done 28 Dec, Hana');
  assert.equal(say('Artwork received'), 'Waiting for the client since Mon 28 Dec');
  assert.equal(say('Printing'), 'Press, 4 days');
  assert.equal(say('Checked'), 'Hana');
  for (const name of ['Artwork received', 'Design approved', 'Order confirmed']) {
    for (const d of at(rec, name).docs) fillDoc(rec, at(rec, name), { doc: d.id, note: 'Seen' }, HANA, { now: START, newId });
    setState(rec, at(rec, name), { state: 'done', anyway: true }, HANA, START);
  }
  assert.equal(say('Artwork received'), 'Done 28 Dec, Client', 'the client did it, whoever ticked it');
  assert.equal(say('Deposit'), `Waiting for the client, due 1 Jan${new Date().getFullYear() === 2027 ? '' : ' 2027'}`);
  assert.match(say('Deposit', '2027-01-02T09:00'), /^Waiting for the client, late, was due 1 Jan/);
  setState(rec, at(rec, 'Printing'), { state: 'skip', reason: 'Plain bags' }, HANA, START);
  assert.equal(say('Printing'), 'Not needed: Plain bags');
  at(rec, 'Quote').site = true;
  assert.equal(say('Quote'), 'Done 28 Dec, seen by the website');
});

test('the board: a plain numbered list, a tick and the word Done, what is missing in words, and grey only for what is later', () => {
  const rec = request(), board = mapBoard(rec, clientBox(rec, [rec], 'hana'), { now: addis('2026-12-29T09:00'), week: DEFAULT_WEEK });
  const boxes = all(board, cls('rm-box'));
  assert.equal(boxes.length, 10, 'the client, and nine steps');
  assert.ok(all(board, (e) => e.tagName === 'OL').length === 1 && boxes.every((b) => b.tagName === 'LI'));
  assert.match(words(boxes[0]), /Example Bakery Sara First request, came by phone Kraft paper bags, 5,000/);
  assert.match(words(boxes[1]), /^1 Quote \u2713 Done 28 Dec, Hana \u2713 Quote: P-2041$/);
  assert.match(words(boxes[2]), /Artwork received Waiting for the client since Mon 28 Dec Logo is missing$/);
  assert.match(words(boxes[5]), /Deposit Client, 4 days Bank slip$/, 'not missing yet: it is not its turn');
  assert.deepEqual(boxes.map((b) => ['is-done', 'is-now', 'is-later'].find((c) => cls(c)(b)) || 'client'), ['client', 'is-done', 'is-now', ...Array(7).fill('is-later')]);
  // the rail on a phone: green up to the step whose turn it is, grey behind it
  assert.deepEqual(boxes.map((b) => [cls('is-in')(b), cls('is-out')(b)]), [[false, true], [true, true], [true, false], ...Array(7).fill([false, false])]);
  assert.equal(all(board, (e) => e.tagName === 'BUTTON').length, 0, 'a picture has nothing to press');
  // a step that waits for something else than the one above it says so, in the list too
  at(rec, 'Printing').after = [at(rec, 'Quote').id, at(rec, 'Design approved').id];
  assert.match(words(mapBoard(rec, clientBox(rec, [rec], 'hana'))), /6 Printing Press, 4 days After 1 Quote and 3 Design approved/);
  // the names of files and documents: one name where they are the same
  fillDoc(rec, at(rec, 'Artwork received'), { doc: at(rec, 'Artwork received').docs[0].id, file: 'f1' }, HANA, { newId });
  assert.equal(docLabel(rec, at(rec, 'Artwork received').docs[0]), 'Logo.pdf');
});

test('the tab: the title, the line under it, the count on the tab; nothing to press on a lost request but its documents and Print', () => {
  const rec = request(), ctx = { all: [rec], onChange() {} };
  assert.equal(mapTitle(rec), 'Example Bakery: Kraft paper bags, 5,000');
  assert.deepEqual([tabWords(rec), tabWords({ ...rec, map: undefined })], ['Map, 1 of 9', 'Map']);
  const buttons = (l) => all({ children: mapTab(l, ctx), className: '' }, (e) => e.tagName === 'BUTTON').map(words);
  const now = buttons(rec);
  assert.ok(['Add a step', 'Print', 'Send to a colleague', '1 Quote', 'Logo is missing'].every((b) => now.includes(b)), now.join(' | '));
  assert.ok(!now.includes('Mark done'), 'not while its document is missing');
  // one look at the top says it, on a phone too, where the step itself is a scroll away
  const top = (l) => words(all({ children: mapTab(l, ctx), className: '' }, (e) => e.className === 'rm-line')[0]);
  assert.match(top(rec), /^1 of 9 steps done\. Next: Artwork received, waiting for the client since .* Logo is missing\.$/);
  assert.doesNotMatch(top({ ...rec, status: 'lost' }), /missing/, 'a lost request waits for nothing');
  const page = (l) => words({ textContent: mapTab(l, ctx).map((e) => e.textContent).join(' ') });
  assert.match(page({ ...rec, map: undefined, status: 'quoted' }), /It starts by itself when the order is won/);
  assert.match(page({ ...rec, map: undefined, status: 'won' }), /won before the maps began/);
  fillDoc(rec, at(rec, 'Artwork received'), { doc: at(rec, 'Artwork received').docs[0].id, file: 'f1' }, HANA, { newId });
  assert.ok(buttons(rec).includes('Mark done'));
  assert.deepEqual(buttons({ ...rec, status: 'lost' }), ['Print', '\u2713 Quote: P-2041', '\u2713 Logo.pdf']);
  assert.deepEqual(buttons({ ...rec, map: undefined }), ['Start the map']);
  assert.deepEqual(buttons({ ...rec, map: undefined, status: 'archived' }), []);
  // who the client is: from their earlier requests, and what they asked for from the message when nothing else says it
  const old = { ...rec, id: 'inq_0_b', createdAt: '2025-03-02T06:00:00.000Z', map: undefined, status: 'lost' };
  const again = { ...rec, phone: '+251911000111' }, before = { ...old, phone: '0911000111' };
  assert.match(clientBox(again, [again, before], 'hana').lines[1], /^Client since 2025, came by phone$/);
  assert.equal(askedFor({ product: 'Packaging', message: ' Two sizes\nof bags ' }), 'Two sizes of bags');
  assert.match(moneyHint({ ...rec, outcome: { status: 'won', amount: { total: 85000, currency: 'ETB' } } }), /^The order: ETB 85,000/);
});

test('on the enquiry: the two sides, the map\'s history in its timeline, and no "null" written where a part is not there', async (t) => {
  const rec = request({ phone: '+251 911 000 222', maps: [{ line: 'agri', steps: [], log: [{ n: 1, at: '2026-12-27T08:00:00.000Z', by: HANA, title: 'The map was put aside', text: 'The request moved to packaging.' }] }] });
  answers['/api/team/inquiries'] = { inquiries: [rec] };
  const inbox = await import('../src/scripts/team/inbox.js');
  t.mock.method(globalThis, 'setInterval', () => 0); // the clock that keeps running would keep this test running
  document.querySelector('input[name="inboxFilter"]:checked').value = 'closed';
  await inbox.show({ params: new URLSearchParams(`lead=${rec.id}`) });
  const detail = document.querySelector('#leadDetail');
  assert.ok(!detail.kids.some((k) => k === null || k === undefined), 'replaceChildren writes "null" for a part that is not there');
  const radios = all(detail, (e) => e.attrs?.name === 'leadTab');
  assert.deepEqual(radios.map((r) => r.attrs.value), ['enquiry', 'map']);
  const line = words(all(detail, cls('t-timeline'))[0]);
  assert.match(line, /Map, Quote: Not started to Done by Hana/);
  assert.match(line, /Map, The map was put aside by Hana .* The request moved to packaging\./);
  // a link to the map opens it, and an enquiry's link does not
  await inbox.show({ params: new URLSearchParams(`lead=${rec.id}&tab=map`) });
  assert.equal(all(detail, cls('rm-box')).length, 10);
  assert.equal(all(detail, cls('t-timeline')).length, 0);
  await inbox.show({ params: new URLSearchParams(`lead=${rec.id}`) });
  assert.equal(all(detail, cls('rm-box')).length, 0);
});
