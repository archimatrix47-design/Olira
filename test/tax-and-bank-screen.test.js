// WO-30: what "Tax and bank details" says to each person: the old and the new beside each other with
// every changed line marked, who has to confirm, and why a change waits when nobody can. Drawn in Node
// from made-up answers (test/fake-page.js); who may do what is the server's (test/tax-and-bank.test.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakePage } from './fake-page.js';

const OLD = { bank: 'Example Bank', branch: 'Example Branch', name: 'Example Trading', account: '0000 0000 1111', swift: '' };
const TIGIST = { name: 'Tigist', email: 'tigist@example.com' };
const inForce = { value: OLD, typedBy: ['Tigist'], typers: [TIGIST], confirmedBy: 'Selam', confirmer: { name: 'Selam', email: 'selam@example.com' }, at: '2026-12-20T08:00:00Z' };
const wait = (x) => ({ id: 'w1', value: { ...OLD, account: '0000 0000 2222' }, typedBy: ['Tigist'], typers: [TIGIST], at: '2026-12-27T08:00:00Z', mine: false, mayConfirm: false, confirmers: ['Selam', 'Meron'], later: [], ...x });
const answer = (x) => ({ tax: { registered: null, rate: null, taxNumber: '', by: '' }, bank: { USD: null, EUR: null, ETB: inForce }, waiting: {}, mayType: false, accountants: ['Tigist'], mayFrom: null, untold: {}, owner: true, log: [], ...x });

async function screen(data, { oversees = false } = {}) {
  const page = fakePage({ '/api/team/tax-and-bank': data });
  document.querySelector('#tbTaxForm').elements = [];
  const { session } = await import('../src/scripts/team/session.js');
  Object.assign(session, { user: { id: 'x' }, oversees });
  await (await import('../src/scripts/team/tax-and-bank.js')).show();
  assert.equal(page.text('#toasts'), '');
  return page;
}

test('the manager sees the old and the new beside each other, and what changed', async () => {
  const page = await screen(answer({ waiting: { ETB: wait({ mayConfirm: true }) } }), { oversees: true });
  assert.deepEqual(page.rows('#tbBanks'), [['What', 'On quotes now', 'Waiting'], ['Bank', 'Example Bank', 'Example Bank'], ['Branch', 'Example Branch', 'Example Branch'], ['Name on the account', 'Example Trading', 'Example Trading'],
    ['Account number', '0000 0000 1111', '0000 0000 2222 Changed'], ['SWIFT code', 'None', 'None']]);
  const text = page.text('#tbBanks');
  assert.match(text, /Tigist \(tigist@example\.com\) typed this in on 27 Dec 2026, 11:00\. Before you confirm: compare the number with the bank's own paper, and ask Tigist in person or by phone\. Last four signs of the account number, from the bank's paper Read them from the paper, not from this page\. Refuse Confirm/);
  assert.match(text, /quotes in US dollars carry no bank details/);
  assert.equal(page.text('#tbWho'), 'Tigist looks after these. A manager confirms the bank details.');
  assert.doesNotMatch(text, /Type them in|Change them|Take this change back/, 'the accountant types, not the manager');
  assert.match(page.text('#tbTaxFacts'), /Registered for VAT Not said yet VAT rate Not entered Tax number Not entered/);
});

test('the accountant reads who has to confirm; taking off says so on every line', async () => {
  let text = (await screen(answer({ mayType: true, waiting: { ETB: wait({ mine: true }) } }))).text('#tbBanks');
  assert.match(text, /It waits for Selam or Meron to confirm it\. Until then quotes keep what stands under "On quotes now"\. Change it Take this change back/);
  assert.doesNotMatch(text, /Refuse/);
  text = (await screen(answer({ mayType: true, waiting: { ETB: wait({ mine: true, value: null }) } }))).text('#tbBanks');
  assert.match(text, /0000 0000 1111 None Taken off/);
  assert.match(text, /asked to take the bank details off quotes/);
  text = (await screen(answer({ mayType: true, waiting: { ETB: wait({ mine: true, confirmers: [] }) } }))).text('#tbBanks');
  assert.match(text, /nobody can confirm it: there is no manager account\. Ask the site administrator to add one/);
});

test('after confirming, the page says whether anybody else heard of it', async () => {
  await screen(answer({}));
  const { confirmed } = await import('../src/scripts/team/tax-and-bank.js');
  assert.equal(confirmed('ETB', true, 'told'), 'Confirmed. Quotes in Ethiopian birr carry these bank details from now on. The others got an email.');
  assert.equal(confirmed('ETB', false, 'nobody'), 'Confirmed. Quotes in Ethiopian birr carry no bank details from now on. Nobody else could be told: there is no other manager and no accountant.');
  assert.match(confirmed('ETB', true, 'no mail'), /tell the other managers and the accountant yourself\.$/);
});

test('one manager alone: the page says why it waits; with a second one, who it waits for', async () => {
  const alone = answer({ mayType: true, accountants: [], waiting: { ETB: wait({ typedBy: ['Selam'], typers: [{ name: 'Selam', email: '' }], mine: true, confirmers: [] }) } });
  const page = await screen(alone, { oversees: true });
  assert.match(page.text('#tbBanks'), /It waits, and nobody can confirm it: whoever typed something in can never confirm it, and there is no other manager account\. Ask the site administrator to add one\./);
  assert.equal(page.text('#tbWho'), 'There is no accountant yet, so a manager types these in. Another manager confirms the bank details.');
  alone.waiting.ETB.confirmers = ['Meron'];
  assert.match((await screen(alone, { oversees: true })).text('#tbBanks'), /You typed this in yourself\. It waits for Meron to confirm it\./);
});
