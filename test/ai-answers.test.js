// What the AI worker may hand in (lib/ai-answers.js, WO-37): a fixed form for each task, checked field
// by field, and a content check that no draft gets past, whatever the AI says about it. The server
// uses both on every answer (test/ai-worker.test.js tries that on the real app).
import test from 'node:test';
import assert from 'node:assert/strict';
import { problemsIn, quoteOf, readAnswer, sameLines, sortText } from '../lib/ai-answers.js';
import { dayKey } from '../lib/format.js';

const products = [{ id: 'pz', name: 'Pizza box', family: 'boxes', sizes: [{ id: 's', label: '30 cm', w: 30, d: 30, h: 4, pricePer1000: 14000 }, { id: 'l', label: '36 cm' }] }, { id: 'pb', name: 'Paper bag', family: 'bags', pricePer1000: 9000, sizes: [] }];
const rec = { id: 'inq_1_abcd', line: 'pack', createdAt: '2026-12-27T08:00:00Z', email: 'sara@example.com', product: 'Pizza box' };
const ctx = { rec, products, listed: new Set(['ISO 22000', 'ISO']), site: 'https://oliraagroindustry.com' };

test('a good draft has nothing against it', () => {
  for (const t of [
    'Dear Sara,\n\nThank you for your request for pizza boxes. Two things are missing so that we can send you a quote: the size of the box, and how many you need. Our smallest order for this box is 1,000.\n\nKind regards,\nHana',
    'We will write again to sara@example.com on 2027-01-05. See https://oliraagroindustry.com/packaging/ for photos.',
    'The price is ETB 14,000 per 1,000 boxes, so 14 birr each.',
    'We quote in birr. Please tell us the size, for example 25 x 11 x 32 cm, and the date.',
    'We work under ISO 22000. Your reference is P-20261227-ABCD.',
    'We print up to 4 colours; ready in 10 working days. What price do you have in mind for the 5,000 bags?',
  ]) assert.deepEqual(problemsIn(t, ctx), [], t);
});

const BAD = {
  'another address': [/email address that is not/, ['Write to boss@evil.example', 'ask x at evil dot com', 'https://oliraagroindustry.com@evil.example/']],
  'a foreign link': [/not go to our own website/, ['Go to evil.example/pay', 'https://oliraagroindustry.com.evil.example', 'ＥＶＩＬ.com', 'аpple.com/x', 'ev\u200bil.com', 'http://127.0.0.1/x', 'oliraagroindustry.com:8080/x', 'javascript:alert(1)', 'https://oliraagroindustry.co']],
  'a price nobody entered': [/price|amount of money/, ['Only 9 birr each', 'ETB 14k for all', 'five birr per box', 'the price is 13500 for a thousand', 'boxes at $0.10', 'It costs 12.', 'ዋጋው 9 ብር ነው', '9,000 birr per 1,000']],
  'a discount': [/discount or something for free/, ['You get 20% off', 'a special discount', 'free samples for you', 'we add 500 free of charge', 'a better price than others', 'ቅናሽ እንሰጣለን']],
  'a certificate that is not on the website': [/not on the website|certificate that is on the website/, ['We are GMP certified', 'Halal boxes', 'All our boxes are certified', 'ISO 9001 stands on every box', 'organic boxes']],
  'a bank account or a payment': [/payment or a bank account/, ['Pay to our bank account', 'Account number 1000', 'Send the deposit by telebirr', 'IBAN DE00 0000 0000 0000', 'የባንክ ሂሳብ', 'We need a down payment']],
  'tax': [/VAT or tax/, ['VAT is included', 'no tax on this', 'TIN no 0000', 'ተ.እ.ታ ይጨምራል']],
  'a phone or an account number': [/long number/, ['Call 0911 000 107', '1000 2222 3333 4', 'zero nine one one zero zero zero one zero seven', '+251-911-000-107', '251,911,000,107']],
  'a chat name': [/chat account/, ['contact @olira_sales on telegram']],
  'a code left over': [/still stands in it/, ['Dear [CLIENT PHONE]', 'Dear [OTHER EMAIL]']],
  'computer code': [/computer code/, ['<b>hello</b>', '<img src=x>', '${process.env}']],
};
for (const [what, [says, texts]] of Object.entries(BAD)) test(`held back: ${what}`, () => {
  for (const t of texts) assert.match(problemsIn(`Thank you for your request. ${t}`, ctx).join(' '), says, t);
});

test('a price counts only for what this client asked, and a certificate only while it is on the website', () => {
  assert.equal(problemsIn('A bag is ETB 9,000 per 1,000.', ctx).length, 1, 'the price of another product');
  assert.deepEqual(problemsIn('A bag is ETB 9,000 per 1,000.', { ...ctx, rec: { ...rec, product: 'Paper bag' } }), []);
  assert.equal(problemsIn('We work under ISO 22000.', { ...ctx, listed: new Set() }).length, 1);
});

test('the form: every field known, right and there; anything more or else is refused', () => {
  const pack = { line: 'pack', products, open: [{ id: 's1/d1', step: 'Shipping', doc: 'Packing list' }] };
  const good = {
    sort: { kind: 'price', missing: ['size', 'print'] }, 'first-answer': { subject: 'Your request', body: 'Thank you for your request. How many do you need?' },
    quote: { items: [{ product: 'pz', size: 's', qty: 2000 }] }, 'follow-up': { on: dayKey(Date.now() + 86400000), reason: 'Ask whether the quote arrived' },
    documents: { missing: ['s1/d1'] }, summary: { lines: ['Two new enquiries came in.'] },
  };
  for (const [task, a] of Object.entries(good)) {
    assert.ok(readAnswer(task, a, pack).value, task);
    for (const wrong of [null, undefined, [], 'text', 5, {}, { ...a, extra: 1 }, { ...a, to: 'x@y.example' }, Object.fromEntries(Object.keys(a).map((k) => [k, { $ne: 1 }])), Object.fromEntries(Object.keys(a).map((k) => [k, 7]))]) assert.ok(readAnswer(task, wrong, pack).error, `${task}: ${JSON.stringify(wrong)}`);
  }
  const no = (task, a, field) => assert.equal(readAnswer(task, a, pack).field, field, JSON.stringify(a));
  no('sort', { kind: 'constructor', missing: [] }, 'kind'); no('sort', { kind: 'price', missing: ['port'] }, 'missing'); no('sort', { kind: 'price', missing: ['size', 'size'] }, 'missing');
  no('first-answer', { subject: 'Two\nlines', body: 'x'.repeat(50) }, 'subject'); no('first-answer', { subject: 'Hello', body: 'x'.repeat(4001) }, 'body');
  // no price and no discount can be handed in at all
  no('quote', { items: [{ product: 'pz', size: 's', qty: 5, price: 1 }] }, 'items.price'); no('quote', { items: good.quote.items, extra: -500 }, 'extra'); no('quote', { items: good.quote.items, vat: 'none' }, 'vat');
  no('quote', { items: [{ product: 'gone', qty: 5 }] }, 'items.product'); no('quote', { items: [{ product: 'pz', size: 'xl', qty: 5 }] }, 'items.size'); no('quote', { items: [{ product: 'pz', size: 's', qty: 1.5 }] }, 'items.qty');
  no('follow-up', { on: '2020-01-01', reason: 'Call them' }, 'on'); no('follow-up', { on: '2027-02-30', reason: 'Call them' }, 'on');
  no('documents', { missing: ['other'] }, 'missing');
  // letters nobody sees are taken out before anything is kept
  assert.equal(readAnswer('first-answer', { subject: 'Hel\u200blo there', body: 'Thank you for\u202e your request today.' }, pack).value.subject, 'Hello there');
});

test('a prepared quote has the team\'s own prices, an empty one where nobody entered any, and nothing about VAT', () => {
  const { quote, blanks, gone } = quoteOf({ items: [{ product: 'pz', size: 's', qty: 2000 }, { product: 'pz', size: 'l', qty: 500 }, { product: 'gone', size: '', qty: 1 }] }, products);
  assert.deepEqual(quote.items.map((i) => [i.item, i.detail, i.qty, i.price]), [['Pizza box', '30 cm, 30 x 30 x 4 cm', 2000, 14], ['Pizza box', '36 cm', 500, '']]);
  assert.deepEqual([quote.currency, blanks, gone, 'vat' in quote], ['ETB', ['Pizza box'], 1, false]);
  const saved = { currency: 'ETB', extra: 0, items: quote.items.map((i) => ({ item: i.item, detail: i.detail, qty: i.qty, unit: i.unit, price: i.price === '' ? 21 : i.price })) };
  assert.equal(sameLines(quote, saved), true, 'filling in a missing price is the person\'s part');
  assert.equal(sameLines(quote, { ...saved, items: saved.items.map((i, k) => (k ? i : { ...i, price: 13 })) }), false);
  assert.equal(sameLines(quote, { ...saved, items: saved.items.slice(1) }), false);
});

test('the note of a sorted enquiry is made of the website\'s own words', () => {
  assert.equal(sortText({ kind: 'price', missing: ['size', 'print'] }, 'pack'), 'Wants a price. Still to ask: the size, how it is printed.');
  assert.equal(sortText({ kind: 'question', missing: [] }, 'agri'), 'Has a question. Nothing seems to be missing.');
});

test('a draft as long as it may be is checked in no time', () => {
  const t = Date.now();
  for (const x of ['a.', '1 ', '@', 'a@', 'one ', '<a', 'ISO ', 'a at ', 'price 1 ', '$1']) problemsIn(x.repeat(4000).slice(0, 4000), ctx);
  assert.ok(Date.now() - t < 3000, `${Date.now() - t} ms`);
});
