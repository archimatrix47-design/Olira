// The manager's editor of the steps (WO-39): what is on the screen is what is saved, with the version it
// was read from; a refusal shows at its step; "This is right" only for what is saved; and it says that a
// running map stays as it is. Who may save is the server's to say (test/request-map.test.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakePage } from './fake-page.js';

const ROOT = path.join(import.meta.dirname, '..');
fakePage();
const { session } = await import('../src/scripts/team/session.js');
const { show, without } = await import('../src/scripts/team/manager/patterns.js');
const { DEFAULT_WEEK: week } = await import('../lib/working-time.js');
Object.assign(session, { user: { id: 'meron', name: 'Meron' }, oversees: true, line: 'manager', week, members: [{ id: 'hana', name: 'Hana', role: 'pack' }] });

const steps = [
  { id: 'a', name: 'Quote', who: { kind: 'holder' }, days: null, docs: ['Quote'], after: 'above', tick: 'quote' },
  { id: 'b', name: 'Deposit', who: { kind: 'client' }, days: 4, docs: ['Bank slip', 'Receipt'], after: 'above', pay: 'deposit' },
  { id: 'c', name: 'Printing', who: { kind: 'role', name: 'Press' }, days: 4, docs: [], after: [] },
];
const pattern = (over = {}) => ({ line: 'pack', name: 'Packaging order', steps, rev: 7, checked: null, saved: null, ...over });
const sent = [];
let answer = { status: 200, body: {} };
globalThis.fetch = async (url, o = {}) => {
  const post = o.method === 'POST';
  if (post) sent.push({ url: String(url), body: JSON.parse(o.body) });
  const a = post ? answer : { status: 200, body: { patterns: { pack: pattern(), agri: pattern({ line: 'agri', rev: 2 }) } } };
  return { ok: a.status < 400, status: a.status, json: async () => a.body };
};
const $ = (s) => document.querySelector(s), words = (s) => $(s).textContent.replace(/\s+/g, ' ').trim();
const heard = {}, presses = new Map(), make = document.createElement;
document.createElement = (t) => { const e = make(t); e.addEventListener = (type, fn) => { if (type === 'click') presses.set(e, fn); }; return e; };
for (const id of ['#ptForm', '#ptAdd']) { $(id).elements = []; $(id).addEventListener = (type, fn) => { ((heard[id] ||= {})[type] ||= []).push(fn); }; }
const fire = async (id, type, e = { preventDefault() {} }) => { for (const fn of heard[id][type]) await fn(e); await new Promise((r) => setTimeout(r, 5)); };
const all = (e, f, out = []) => { if (f(e)) out.push(e); for (const k of e.children || []) all(k, f, out); return out; };
const named = (n) => all($('#ptSteps'), (e) => e.attrs.name === n);
await show({ params: new URLSearchParams() });

test('what is on the screen is saved as it is, with the version it was read from', async () => {
  assert.deepEqual(named('name').map((e) => e.value), ['Quote', 'Deposit', 'Printing']);
  answer = { status: 200, body: { patterns: { pack: pattern({ rev: 8 }), agri: pattern() } } };
  named('name')[1].value = 'First payment';
  // a chosen option is the value of a select in a page; the stand-in does not know that
  for (const [i, s] of steps.entries()) { named('after')[i].value = s.after === 'above' ? 'above' : 'start'; named('tick')[i].value = s.tick || ''; named('pay')[i].value = s.pay || ''; }
  await fire('#ptForm', 'submit');
  const { url, body } = sent.pop();
  assert.equal(url, '/api/team/request-patterns/pack');
  assert.equal(body.rev, 7);
  assert.deepEqual(body.steps.map(({ who, ...s }) => s), [
    { id: 'a', name: 'Quote', days: null, docs: ['Quote'], after: 'above', tick: 'quote' },
    { id: 'b', name: 'First payment', days: 4, docs: ['Bank slip', 'Receipt'], after: 'above', pay: 'deposit' },
    { id: 'c', name: 'Printing', days: 4, docs: [], after: [] }]);
});

test('a refusal: in words at its step; an older version offers to load the new one', async () => {
  answer = { status: 400, body: { error: 'Two steps have the same name.', step: 2 } };
  await fire('#ptForm', 'submit');
  assert.equal(words('#ptWarn'), 'Two steps have the same name.');
  assert.deepEqual(named('name').map((e) => e.attrs['aria-invalid']), [undefined, undefined, 'true']);
  answer = { status: 409, body: { error: 'Someone changed these steps.', code: 'pattern_changed', patterns: {} } };
  await fire('#ptForm', 'submit');
  assert.match(words('#ptWarn'), /^Someone changed these steps\. Load it again$/);
  assert.equal(named('name').length, 3, 'what was typed stays on the screen');
});

test('a first version says so, until "This is right"; not while something is unsaved', async () => {
  const right = async () => { const b = all($('#ptSaid'), (e) => e.tagName === 'BUTTON')[0]; await presses.get(b)({ currentTarget: b, preventDefault() {} }); };
  assert.match(words('#ptSaid'), /^First version, to be checked by the team\./);
  sent.length = 0;
  await fire('#ptAdd', 'click');
  assert.equal(named('name').length, 4);
  assert.ok($('#ptForm').hasAttribute('data-dirty'), 'a new step is unsaved work');
  await right();
  assert.equal(sent.length, 0, 'it would call right what is not saved');
  $('#ptForm').removeAttribute('data-dirty');
  await show({ params: new URLSearchParams() });
  assert.equal(named('name').length, 3);
  answer = { status: 200, body: { patterns: { pack: pattern({ rev: 8, checked: { by: { name: 'Meron' }, at: '2026-12-27T09:00:00.000Z' } }), agri: pattern() } } };
  await right();
  assert.deepEqual(sent.pop(), { url: '/api/team/request-patterns/pack/right', body: { rev: 7 } });
  assert.match(words('#ptSaid'), /^Checked by Meron, 27 Dec 2026/);
  assert.equal(all($('#ptSaid'), (e) => e.tagName === 'BUTTON').length, 0);
});

test('a step that is taken out: what waited for it alone waits for the step above, the rest stays', () => {
  const list = [{ id: 'a', after: 'above' }, { id: 'b', after: ['a'] }, { id: 'c', after: ['a', 'b'] }, { id: 'd', after: [] }];
  assert.deepEqual(without(list, 0), [{ id: 'b', after: 'above' }, { id: 'c', after: ['b'] }, { id: 'd', after: [] }]);
  assert.deepEqual(list[2].after, ['a', 'b'], 'the list itself is not changed');
});

test('the picture beside the steps scrolls by itself, so the keyboard reaches it', () => {
  assert.match(fs.readFileSync(path.join(ROOT, 'src/components/team/views/Patterns.astro'), 'utf8'), /<section class="a-card rm rm-pt-live"[^>]* tabindex="0">/);
});

test('the screen says that a running map stays as it is, on the page and after saving', () => {
  assert.match(fs.readFileSync(path.join(ROOT, 'src/components/team/views/Patterns.astro'), 'utf8'), /A map that is already running stays as it is when you change them here\./);
  assert.match(fs.readFileSync(path.join(ROOT, 'src/scripts/team/manager/patterns.js'), 'utf8'), /the maps that are running stay as they are/);
});
