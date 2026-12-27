// SX-2: what is being written for an enquiry is kept on this device until it is sent or cleared,
// only for the person who wrote it, never longer than 14 days, and gone at sign-out.
import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const { draftsFor, keepDraft, draftOf, hasDraft, dropDraft, clearDrafts, worthKeeping } = await import('../src/scripts/team/drafts.js');

const email = { reply: { subject: 'Re: your enquiry', body: 'Dear Selam, the price for 2,000 bags is' }, quote: null, quoteTyped: false, log: { type: 'call', text: '' } };

test('only what was really written is kept: words in the email, a quote someone typed in, a note', () => {
  assert.equal(worthKeeping({ reply: { subject: 'Re: your enquiry', body: '  ' }, quote: { items: [] }, quoteTyped: false, log: { text: '' } }), null, 'the subject the form opens with, a quote it filled in itself');
  assert.deepEqual(Object.keys(worthKeeping(email)), ['reply']);
  assert.deepEqual(Object.keys(worthKeeping({ quote: { items: [{ item: 'Pizza box', price: '14' }] }, quoteTyped: true, log: { type: 'note', text: 'Wants it by Friday' } })).sort(), ['log', 'quote', 'quoteTyped']);
});

test('kept through another enquiry, a reload and a new sign-in; gone when sent, cleared or signed out', () => {
  draftsFor('abebe');
  assert.equal(keepDraft('inq_1', email), true, '"Draft" appears');
  assert.equal(keepDraft('inq_1', email), false, 'and stays, nothing to redraw');
  // a reload, or the sign-in ended and the same person signed in again
  draftsFor('abebe');
  assert.equal(draftOf('inq_1').reply.body, email.reply.body);
  assert.ok(hasDraft('inq_1'));
  // sent: the form is empty again, so the draft goes
  assert.equal(keepDraft('inq_1', { ...email, reply: { subject: '', body: '' } }), true);
  assert.equal(hasDraft('inq_1'), false);
  keepDraft('inq_2', email);
  dropDraft('inq_2');
  assert.equal(hasDraft('inq_2'), false, '"Clear it"');
  keepDraft('inq_3', email);
  clearDrafts();
  assert.equal(store.has('teamDrafts'), false, 'nothing left on the device after signing out');
  draftsFor('abebe');
  assert.equal(hasDraft('inq_3'), false);
});

test('someone else signing in on this device never sees them; 14 days is the most', () => {
  draftsFor('abebe');
  keepDraft('inq_4', email);
  draftsFor('hana');
  assert.equal(hasDraft('inq_4'), false);
  assert.ok(!store.get('teamDrafts').includes('Dear Selam'), 'deleted, not only hidden');
  draftsFor('abebe');
  keepDraft('inq_5', email);
  draftsFor('abebe', Date.now() + 15 * 86400000);
  assert.equal(hasDraft('inq_5'), false);
});

// SEC-5: two tabs in one browser. A second copy of the module is the second tab; both share the device's storage.
const tab2 = await import('../src/scripts/team/drafts.js?tab=2');

test('SEC-5: after signing out in one tab, a second tab writes nothing back to the device', () => {
  draftsFor('abebe'); tab2.draftsFor('abebe');
  tab2.keepDraft('inq_6', email);
  clearDrafts(); // "Sign out" in the first tab
  assert.equal(tab2.keepDraft('inq_6', email), false);
  assert.equal(store.has('teamDrafts'), false, 'the second tab is left or closed: still nothing');
  assert.equal(tab2.hasDraft('inq_6'), false);
});

test('SEC-5: the old tab never replaces the drafts of the person who signed in next; two tabs of one person keep both drafts', () => {
  tab2.draftsFor('abebe');
  tab2.keepDraft('inq_7', email);
  draftsFor('hana');
  keepDraft('inq_8', { ...email, reply: { subject: '', body: 'From Hana' } });
  tab2.keepDraft('inq_7', email); tab2.dropDraft('inq_7');
  const d = JSON.parse(store.get('teamDrafts'));
  assert.deepEqual([d.owner, Object.keys(d.items)], ['hana', ['inq_8']]);
  tab2.draftsFor('hana');
  tab2.keepDraft('inq_9', email);
  keepDraft('inq_10', email);
  assert.deepEqual(Object.keys(JSON.parse(store.get('teamDrafts')).items).sort(), ['inq_10', 'inq_8', 'inq_9']);
});

test('SEC-5: a sign-in belongs to this tab only while the stored one is the same person\'s', () => {
  const token = (uid) => `h.${Buffer.from(JSON.stringify({ uid, name: 'Zoë' })).toString('base64url')}.s`;
  assert.equal(tab2.stillSignedIn('abebe', token('abebe')), true, 'renewed while used: another token, the same person');
  assert.equal(tab2.stillSignedIn('abebe', token('hana')), false);
  for (const gone of [null, '', 'junk', 'a.b.c']) assert.equal(tab2.stillSignedIn('abebe', gone), false);
});
