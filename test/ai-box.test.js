// The AI worker on the staff screens (WO-37): nothing is asked and nothing is drawn while it has no
// task, a draft that is held back has no button that sends it, the history says who approved what,
// and the note of a program does not count as contact with a buyer. The server's half is in
// test/ai-worker.test.js; the pages in a browser in staff-ai.mjs of olira-verify.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakePage } from './fake-page.js';
import { describeEvent } from '../lib/admin-tools.js';

const asked = [];
const answer = (body) => (url) => { asked.push(String(url)); return body; };
const draft = (more) => ({ id: 'draft_1', task: 'first-answer', name: 'Draft the first answer', at: new Date().toISOString(), subject: 'Your request', body: 'Dear Sara,', problems: [], why: '', asIs: true, ...more });
fakePage({
  '/api/team/inquiries/plain/drafts': answer({ drafts: [draft()] }),
  '/api/team/inquiries/held/drafts': answer({ drafts: [draft({ asIs: false, problems: ['It has a link that does not go to our own website.'], why: 'Correct it by hand before you use it.' })] }),
  '/api/team/inquiries/quote/drafts': answer({ drafts: [draft({ task: 'quote', name: 'Prepare a quote', asIs: false, blanks: ['Pizza boxes'], check: [], quote: { currency: 'ETB', items: [{ item: 'Pizza boxes', detail: '', qty: 2000, unit: 'pieces', price: '' }] } })] }),
  '/api/team/inquiries/none/drafts': answer({ drafts: [] }),
});
const { aiBox, aiWords, undoButton, canPress, toClient } = await import('../src/scripts/team/ai-box.js');
const { session } = await import('../src/scripts/team/session.js');
const { groupBuyers, summarise } = await import('../src/scripts/team/buyer-groups.js');

const buttons = (el) => (el.tagName === 'BUTTON' ? [el.textContent] : (el.kids || []).flatMap((k) => (k && typeof k === 'object' ? buttons(k) : [])));
const say = (el) => el.textContent.replace(/\s+/g, ' ');
/** The box once its answer is there. */
async function boxOf(id) {
  const box = aiBox({ id }, { onChange() {}, use() {} });
  box.isConnected = true;
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  return box;
}

test('no task on: no box, and the server is asked for nothing', async () => {
  session.ai = false;
  assert.equal(aiBox({ id: 'plain' }, { onChange() {}, use() {} }), null);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(asked, []);
});

test('a draft: its words and three buttons; nothing to show, no box', async () => {
  session.ai = true;
  const box = await boxOf('plain');
  assert.equal(box.hidden, false);
  assert.match(say(box), /Drafted by the AI worker .*Dear Sara,/);
  assert.deepEqual(buttons(box), ['Send it', 'Use this draft', 'Not useful']);
  assert.equal((await boxOf('none')).hidden, true);
});

test('a draft that is held back says why and cannot be sent as it is, only used or put aside', async () => {
  session.ai = true;
  const box = await boxOf('held');
  assert.match(say(box), /does not go to our own website.*Correct it by hand/);
  assert.deepEqual(buttons(box), ['Use this draft', 'Not useful']);
});

test('a prepared quote goes into the form: never a button that saves or sends it, and a missing price is named', async () => {
  session.ai = true;
  const box = await boxOf('quote');
  assert.deepEqual(buttons(box), ['Use this draft', 'Not useful']);
  assert.match(say(box), /No price is entered for Pizza boxes: fill it in yourself/);
  assert.match(say(box), /The choice about VAT is yours/);
  assert.equal(canPress({ task: 'quote', asIs: true }), false, 'not even if the server said so');
  assert.equal(toClient({ task: 'quote' }), false);
});

test('the history names the person who approved it, and whether it was changed', () => {
  const by = { id: 'u1', name: 'Dawit' };
  assert.equal(aiWords({ type: 'email', by, ai: { task: 'first-answer', as: 'unchanged' } }), 'AI worker, approved by Dawit, unchanged.');
  assert.equal(aiWords({ type: 'email', by, ai: { task: 'first-answer', as: 'corrected' } }), 'AI worker, approved by Dawit, corrected.');
  assert.equal(aiWords({ type: 'ai-note', by: { name: 'AI worker' }, ai: { task: 'sort', as: 'itself' } }), 'The AI worker added this by itself.');
  assert.equal(aiWords({ type: 'note', by }), null);
});

test('"Undo" stands beside a note and the next step that still stands, never beside an email', () => {
  const l = { id: 'x', nextStep: { on: '2027-01-05', draft: 'd2' } };
  assert.ok(undoButton(l, { type: 'ai-note', ai: { task: 'sort', draft: 'd1' } }));
  assert.ok(undoButton(l, { type: 'step', ai: { task: 'follow-up', draft: 'd2' } }));
  assert.equal(undoButton(l, { type: 'step', ai: { task: 'follow-up', draft: 'd3' } }), null, 'a newer next step took its place');
  assert.equal(undoButton(l, { type: 'email', ai: { task: 'first-answer', draft: 'd4' } }), null);
  assert.equal(undoButton(l, { type: 'note' }), null);
});

test('what the program notes by itself is not contact with the buyer', () => {
  const l = { id: 'x', line: 'pack', name: 'Sara Example', email: 'sara@example.com', product: 'Pizza boxes', status: 'new', createdAt: '2026-12-01T08:00:00.000Z', activity: [{ type: 'ai-note', at: '2026-12-20T08:00:00.000Z', text: 'Wants a price.' }] };
  const last = (x) => summarise(groupBuyers([x])[0]).last;
  assert.equal(last(l), Date.parse(l.createdAt));
  assert.equal(last({ ...l, activity: [{ type: 'note', at: '2026-12-20T08:00:00.000Z' }] }), Date.parse('2026-12-20T08:00:00.000Z'));
});

test('the admin reads every change of the AI worker in words, under Activity', () => {
  const words = (e) => describeEvent({ at: '2026-12-27T08:00:00.000Z', ...e }).text;
  assert.match(words({ event: 'ai_worker_stopped' }), /stopped: its keys open nothing/);
  assert.match(words({ event: 'ai_worker_level', by: 'Selam', task: 'Draft the first answer', line: 'Packaging', level: 'Ask first' }), /set the AI worker's "Draft the first answer", Packaging, to Ask first/);
  for (const event of ['ai_worker_started', 'ai_worker_paused', 'ai_worker_resumed', 'ai_worker_fence', 'ai_worker_key_made', 'ai_worker_key_removed']) assert.doesNotMatch(words({ event, by: 'x', what: 'y', name: 'z' }), /ai_worker|undefined/, event);
});
