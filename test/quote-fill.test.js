// The quote and the first reply fill themselves and print clean (work order WO-8). The rules are in
// lib/quote-rules.js; the form and the printed sheet in src/scripts/team/quote.js, the reply
// templates in src/scripts/team/compose.js, the numbers on the server in lib/workspace.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-quote-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
for (const key of ['ADMIN_LOGIN_RATE_PER_MIN', 'GENERAL_RATE_PER_MIN', 'TEAM_REPLY_RATE_PER_MIN', 'INQUIRY_RATE_PER_MIN']) process.env[key] = '1000';

const { quoteLines, quoteSheet, unitFor, piecePrice, catalogueNote, unitMoney, nextNumber, sameQuote, expiryNote, longDate, MAX_QUOTE_LINES } = await import('../lib/quote-rules.js');
const { fakePage } = await import('./fake-page.js');

// what the packaging team entered: one product with prices per size, one without any price
const catalogue = [
  { id: 'pizza', name: 'Pizza boxes', family: 'food', sizes: [{ id: 'medium', label: 'Medium', w: 30, d: 30, h: 4, pricePer1000: 12345.67 }, { id: 'large', label: 'Large', w: 40, d: 40, h: 4, pricePer1000: 20000 }] },
  { id: 'twisted', name: 'Twisted handle bags', family: 'bags', sizes: [{ id: 'medium', label: 'Medium', w: 25, d: 11, h: 32 }], pricePer1000: null },
  { id: 'burger', name: 'Burger boxes', family: 'food', sizes: [], pricePer1000: 9000 },
];
const cafe = {
  id: 'inq_1_test', line: 'pack', product: 'Packaging', name: 'Sara Example', company: 'Sample Cafe', email: 'sample.cafe@gmail.com', phone: '0900 000 001', message: 'Delivery in Addis Ababa, end of January.', status: 'read', createdAt: '2026-12-20T08:00:00Z', files: [], activity: [], history: [],
  bundle: [
    { productId: 'pizza', name: 'Pizza boxes', family: 'food', sizeId: 'medium', size: 'Medium', dims: '30 x 30 x 4 cm', qty: 3000, colours: 2 },
    { productId: 'twisted', name: 'Twisted handle bags', family: 'bags', sizeId: 'medium', size: 'Medium', dims: '25 x 11 x 32 cm', qty: 10000, colours: 1 },
    { productId: 'burger', name: 'Burger boxes', family: 'food', sizeId: 'large', size: 'Large', dims: '', qty: 2000, colours: null },
  ],
};

/* ---------- 2 and 3. what the form opens with ---------- */

test('a packing list of three products opens a quote with three filled lines', () => {
  const lines = quoteLines(cafe, catalogue);
  assert.deepEqual(lines.map((x) => [x.item, x.detail, x.qty, x.unit, x.price]), [
    ['Pizza boxes', 'Medium, 30 x 30 x 4 cm, 2 colours', 3000, 'pieces', 12.34567],
    ['Twisted handle bags', 'Medium, 25 x 11 x 32 cm, 1 colour', 10000, 'bags', ''],
    ['Burger boxes', 'Large', 2000, 'pieces', 9],
  ]);
  assert.equal(quoteLines(cafe, []).every((x) => x.price === ''), true, 'before the catalogue is there, no price is made up');
  assert.equal(quoteLines({ ...cafe, bundle: [{ ...cafe.bundle[0], colours: 0 }] })[0].detail, 'Medium, 30 x 30 x 4 cm, plain');
  assert.equal(quoteLines({ ...cafe, bundle: Array.from({ length: 20 }, () => cafe.bundle[0]) }).length, 20, 'the longest list there is fits');
});

test('the catalogue\'s price per 1,000 becomes a price per piece, and the form says so', () => {
  assert.equal(piecePrice(12500), 12.5);
  assert.equal(piecePrice(12345.67), 12.34567, 'nothing is rounded away: 1,000 pieces cost what the catalogue says');
  assert.equal(piecePrice(null), '');
  assert.equal(catalogueNote(12500, new Date().toISOString()), 'Catalogue: ETB 12,500 per 1,000', 'confirmed today (an older or undated one is marked, test/price-private.test.js)');
  assert.equal(catalogueNote(null), '');
  assert.equal(unitMoney('ETB', 12.34567), 'ETB 12.34567');
  assert.equal(unitMoney('ETB', 12.5), 'ETB 12.50');
  // a price that depends on the size is not guessed when the size is not known
  assert.equal(quoteLines({ line: 'pack', product: 'Pizza boxes' }, catalogue)[0].price, '');
  assert.equal(quoteLines({ line: 'pack', product: 'Burger boxes' }, catalogue)[0].price, 9);
  const sized = [{ id: 'cup', name: 'Cups', family: 'food', pricePer1000: 5000, sizes: [{ id: 's', label: 'Small' }, { id: 'l', label: 'Large', pricePer1000: 8000 }] }];
  assert.equal(quoteLines({ line: 'pack', product: 'Cups' }, sized)[0].price, '', 'a price for the other sizes may not be this one\'s');
  assert.deepEqual(['s', 'l'].map((size) => quoteLines({ line: 'pack', product: 'Packaging', design: { template: 'cup', size } }, sized)[0].price), [5, 8]);
});

test('a studio design fills the product and the size, and the unit fits the product', () => {
  const design = { template: 'pizza', templateName: 'Pizza boxes', size: 'large' };
  const [a] = quoteLines({ line: 'pack', product: 'Packaging', message: 'Quantity: 5000', design }, catalogue);
  assert.deepEqual([a.item, a.detail, a.qty, a.unit, a.price], ['Pizza boxes', 'Large, 40 x 40 x 4 cm', 5000, 'pieces', 20]);
  const [b] = quoteLines({ line: 'pack', product: 'Packaging', design }, []);
  assert.deepEqual([b.item, b.detail, b.qty, b.price], ['Pizza boxes', 'Large', '', ''], 'also before the catalogue is there');
  assert.equal(quoteLines({ ...cafe, design }, catalogue).length, 3, 'a design of a product on the list is not a line of its own');
  assert.equal(quoteLines({ ...cafe, design: { ...design, template: 'other', templateName: 'Fries cartons' } }, catalogue)[3].item, 'Fries cartons');
  assert.deepEqual(['bags', 'food', 'medical'].map((family) => unitFor({ family })), ['bags', 'pieces', 'pieces']);
  assert.equal(unitFor({ family: 'foil', name: 'Aluminium foil bags' }), 'bags');
  assert.equal(unitFor({ family: 'foil', name: 'Zip foil pouches' }), 'pieces');
  // agriculture: metric tons, also when the buyer wrote another unit
  const agri = (message, more) => quoteLines({ line: 'agri', product: 'Premium Spices', message, ...more })[0];
  assert.deepEqual([agri('', { volumeMt: 40 }).qty, agri('', { volumeMt: 40 }).unit], [40, 'MT']);
  assert.equal(agri('Quantity: 500 kg').qty, 0.5);
  assert.equal(agri('Quantity: 1 FCL').qty, '', 'a container is not one ton');
});

/* ---------- 4. the first reply ---------- */

test('the reply asks only for what is missing, and a complete request is asked nothing', async () => {
  fakePage({ '/api/certifications': [] });
  const { session } = await import('../src/scripts/team/session.js');
  session.user = { id: 'u', name: 'Hana', role: 'pack', email: 'hana@example.com' };
  const { templatesFor, missingQuestions } = await import('../src/scripts/team/compose.js');
  const done = { ...cafe, bundle: cafe.bundle.map((b) => ({ ...b, colours: 2 })), files: [{ source: 'client' }] };
  const t = templatesFor(done).details;
  assert.match(t.body, /Thank you for your request\. We have everything we need, and your quote follows\./);
  assert.doesNotMatch(t.body, /\?|could you|please/i, 'it asks nothing');
  assert.equal(t.label, 'Thank you, your quote follows');
  assert.equal(t.subject, 'Your request for Pizza boxes, Twisted handle bags and Burger boxes');
  // each thing that is missing is asked, and nothing else
  const asks = (change) => missingQuestions({ ...done, ...change });
  assert.deepEqual(asks({}), []);
  assert.deepEqual(asks({ bundle: cafe.bundle }), ['how many colours your print uses'], 'one product is still "To discuss"');
  assert.deepEqual(asks({ message: 'Delivery in Addis Ababa' }), ['when you need it']);
  assert.deepEqual(asks({ message: 'We need them by 12 March' }), ['where the order should be delivered']);
  assert.deepEqual(asks({ bundle: undefined, design: { template: 'twisted', templateName: 'Twisted handle bags', size: 'medium' } }), ['the quantity of bags']);
  assert.deepEqual(asks({ bundle: undefined, product: 'Packaging', message: '' }), ['the product and size, or the dimensions you need', 'the quantity of pieces', 'how many colours your print uses', 'where the order should be delivered', 'when you need it']);
  // the logo: asked when there is something to print and no file came
  const logo = (l) => /Please also send your logo/.test(templatesFor(l).details.body);
  assert.equal(logo({ ...done, files: [] }), true);
  assert.equal(logo({ ...done, files: [], bundle: done.bundle.map((b) => ({ ...b, colours: 0 })) }), false, 'plain packaging needs no logo');
  assert.equal(logo(done), false);
  // agriculture: the form's own fields, with the shipment window
  const agri = { line: 'agri', product: 'Premium Spices', name: 'Omar', message: '', volumeMt: 40, port: 'Jebel Ali', incoterm: 'CIF', window: 'March 2027', phone: '+971 50 000 0001' };
  assert.deepEqual(missingQuestions(agri), []);
  assert.match(templatesFor(agri).details.body, /We have everything we need, and your quote follows\./);
  assert.deepEqual(missingQuestions({ ...agri, window: '' }), ['your preferred shipment period', 'the packing you prefer, for example 25 kg or 50 kg bags']);
  assert.deepEqual(missingQuestions({ ...agri, window: '', message: 'In 25 kg bags please' }), ['your preferred shipment period']);
  assert.ok(missingQuestions({ ...agri, port: '' }).includes('the destination port'), 'a CIF price needs the port, the country is not enough');
  assert.ok(!missingQuestions({ ...agri, port: '', incoterm: 'FOB Djibouti' }).includes('the destination port'));
});

/* ---------- 1. the printed sheet ---------- */

test('the printed sheet never says "null" or "undefined", with and without every part', async () => {
  const page = fakePage({ '/api/contact-details': {}, '/api/branding': {} });
  globalThis.window = { print() {} };
  const { session } = await import('../src/scripts/team/session.js');
  const { printQuote } = await import('../src/scripts/team/quote.js');
  // the stand-in writes what a browser writes: replaceChildren(null) puts the word on the page
  document.querySelector('#probe').replaceChildren(null);
  assert.equal(page.text('#probe'), 'null', 'the stand-in shows the fault (self-test)');
  document.querySelector('#printSheet').querySelector('img').complete = true;
  const item = { item: 'Pizza boxes', detail: 'Medium', qty: 3000, unit: 'pieces', price: 12.5 };
  const full = { number: 'Q-20261220-QEH1', currency: 'ETB', items: [item], extra: 500, extraLabel: 'Printing plates', total: 38000, validUntil: '2027-01-03', at: '2026-12-20T08:00:00Z', by: { id: 'u', name: 'Hana' }, line: 'pack', notes: 'Thank you', terms: { port: 'Addis Ababa', leadTime: '15 days', payment: '50%' } };
  const none = [undefined, null, ''];
  for (const user of [{ id: 'u', name: 'Hana', email: 'hana@example.com' }, null]) {
    session.user = user;
    for (const [lead, q] of [
      [cafe, full],
      ...none.map((x) => [cafe, { ...full, notes: x }]),
      ...none.map((x) => [cafe, { ...full, terms: x }]),
      ...none.map((x) => [cafe, { ...full, terms: { port: x, leadTime: x, payment: x, incoterm: x }, notes: x, validUntil: x, extra: x, extraLabel: x }]),
      ...none.map((x) => [{ ...cafe, name: x, company: x, email: x }, { ...full, number: x, at: x, by: x, currency: x }]),
      ...none.map((x) => [{ ...cafe, line: x }, { ...full, line: x, items: [{ item: 'Boxes', detail: x, qty: x, unit: x, price: x }], total: x }]),
    ]) {
      await printQuote(lead, q);
      const text = page.text('#printSheet');
      assert.match(text, /Quotation/);
      assert.doesNotMatch(text, /null|undefined|NaN|Invalid/i, text);
    }
  }
  session.user = { id: 'u', name: 'Hana', email: 'hana@example.com' };
  await printQuote(cafe, full);
  const all = page.text('#printSheet');
  for (const part of ['Olira Packaging', 'Q-20261220-QEH1', '20 December 2026', 'Sample Cafe', '3,000 pieces', 'ETB 12.50', 'ETB 37,500.00', 'Printing plates ETB 500.00'.slice(0, 15), 'ETB 38,000.00', 'Delivery to', 'Addis Ababa', 'Valid until', '3 January 2027', 'Thank you', 'Prepared by Hana, hana@example.com.']) assert.ok(all.includes(part), part);
  assert.doesNotMatch(all, /0900|\+251/, 'no phone number, not the buyer\'s either');
  const bare = quoteSheet(cafe, { ...full, notes: '', terms: {}, validUntil: null, extra: 0 });
  assert.deepEqual([bare.terms, bare.notes, bare.extra], [[], '', null], 'empty parts are left out');
});

/* ---------- 5. numbers and versions ---------- */

test('a changed quote gets the next letter, counted on from what is there', () => {
  const q = (...numbers) => numbers.map((number) => ({ number }));
  assert.equal(nextNumber([], 'Q-20261220-QEH1'), 'Q-20261220-QEH1');
  assert.equal(nextNumber(q('Q-20261220-QEH1'), 'x'), 'Q-20261220-QEH1-B');
  assert.equal(nextNumber(q('Q-20261220-QEH1', 'Q-20261220-QEH1-B'), 'x'), 'Q-20261220-QEH1-C');
  assert.equal(nextNumber(q('Q-20261220-QEH1', 'Q-20261220-QEH1'), 'x'), 'Q-20261220-QEH1-C', 'two versions from before that share a number');
  assert.equal(nextNumber(q('Q-20261201-QEH1', 'Q-20261220-QEH1'), 'x'), 'Q-20261220-QEH1-B', 'the latest number goes on');
  assert.equal(nextNumber(q('Q-20261220-QEH1-Z'), 'x'), 'Q-20261220-QEH1-AA');
  assert.equal(nextNumber(q('Q-20261220-QEH1-AA'), 'x'), 'Q-20261220-QEH1-AB');
  const a = { currency: 'ETB', items: [{ item: 'A', qty: 1, price: 2, unit: 'pieces' }], total: 2, terms: { port: '' }, notes: null };
  assert.equal(sameQuote(a, { ...a, number: 'x', at: 'y', terms: {}, notes: '' }), true);
  assert.equal(sameQuote(a, { ...a, items: [{ ...a.items[0], price: 3 }] }), false);
  assert.equal(sameQuote(a, { ...a, notes: 'New' }), false);
  assert.equal(sameQuote(null, a), false);
});

test('on the server: every version has its own number, and nothing is lost or free by accident', async (t) => {
  fakePage({}); // the form's module is loaded; the calls below use the real fetch
  const { app } = await import('../server.js');
  const http = await import('node:http');
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  t.after(() => server.close());
  const call = (method, p, { token, body } = {}) => new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : '';
    const r = http.request({ port: server.address().port, method, path: p, headers: { 'User-Agent': 'Mozilla/5.0 Chrome/120', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), ...(token ? { Authorization: `Bearer ${token}` } : {}) } }, (res) => { let s = ''; res.on('data', (c) => { s += c; }); res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(s || '{}') })); });
    r.on('error', reject); r.end(data);
  });
  const admin = (await call('POST', '/api/admin/login', { body: { password: process.env.ADMIN_PASSWORD } })).data.token;
  await call('POST', '/api/admin/team', { token: admin, body: { member: { name: 'Hana', email: 'hana@example.com', role: 'pack', password: 'member-password-123' } } });
  const first = (await call('POST', '/api/team/login', { body: { email: 'hana@example.com', password: 'member-password-123' } })).data.token;
  // an account the admin made: its own password first (SX-9; this test calls the server without fetch, so test/first-password.js cannot)
  const token = (await call('POST', '/api/team/password', { token: first, body: { current: 'member-password-123', next: 'member-password-123-own' } })).data.token;
  await call('POST', '/api/inquiry', { body: { name: 'Sara', email: 'sara@example.com', line: 'pack', product: 'Pizza boxes', message: 'Quantity: 3000' } });
  const id = (await call('GET', '/api/team/inquiries', { token })).data.inquiries[0].id;
  const save = (quote) => call('POST', `/api/team/inquiries/${id}/quote`, { token, body: { quote } });
  const line = (price, n = 1) => Array.from({ length: n }, () => ({ item: 'Pizza boxes', qty: 1000, unit: 'pieces', price }));
  const one = await save({ currency: 'ETB', items: line(12.34567), number: 'MINE-1' });
  assert.equal(one.status, 200);
  assert.match(one.data.inquiry.quote.number, /^Q-\d{8}-[^-]{4}$/, 'the number is the website\'s, not the sender\'s');
  assert.equal(one.data.inquiry.quote.total, 12345.67, '1,000 pieces cost exactly what the catalogue says');
  const base = one.data.inquiry.quote.number;
  const again = await save({ currency: 'ETB', items: line(12.34567) });
  assert.equal(again.data.unchanged, true);
  assert.deepEqual([again.data.inquiry.quote.number, again.data.inquiry.quotes.length], [base, 1], 'saved again without a change: still the first version');
  const two = await save({ currency: 'ETB', items: line(12) }), three = await save({ currency: 'ETB', items: line(11) });
  assert.deepEqual([two, three].map((r) => r.data.inquiry.quote.number), [`${base}-B`, `${base}-C`]);
  assert.deepEqual(three.data.inquiry.activity.filter((a) => a.type === 'quote').map((a) => a.number), [base, `${base}-B`, `${base}-C`], 'the earlier ones stay in the timeline');
  // an empty price is asked for, a price of 0 that was typed is allowed
  for (const price of ['', null, undefined]) { const r = await save({ currency: 'ETB', items: line(price) }); assert.equal(r.status, 400, String(price)); assert.match(r.data.error, /unit price/); }
  assert.equal((await save({ currency: 'ETB', items: line(0) })).status, 200);
  // as many lines as a packing list; one more is said, not silently dropped
  assert.equal((await save({ currency: 'ETB', items: line(1, MAX_QUOTE_LINES) })).data.inquiry.quote.items.length, 20);
  const many = await save({ currency: 'ETB', items: line(1, MAX_QUOTE_LINES + 1) });
  assert.equal(many.status, 400);
  assert.match(many.data.error, /up to 20 lines/);
});

/* ---------- 6. how long it is valid ---------- */

test('a quote says when it expires, by the day in Addis Ababa', async () => {
  const now = Date.parse('2026-12-20T09:00:00Z');
  assert.equal(expiryNote('2026-12-22', now), 'Expires in 2 days');
  assert.equal(expiryNote('2026-12-21', now), 'Expires tomorrow');
  assert.equal(expiryNote('2026-12-20', now), 'Expires today');
  assert.equal(expiryNote('2026-12-19', now), 'Expired');
  assert.equal(expiryNote('2026-12-19', Date.parse('2026-12-19T20:59:00Z')), 'Expires today', 'one minute to midnight there');
  assert.equal(expiryNote('2026-12-19', Date.parse('2026-12-19T21:01:00Z')), 'Expired', 'and after it');
  assert.equal(expiryNote('2027-01-03', now), '', 'two weeks are no news');
  for (const v of [null, undefined, '', 'soon']) { assert.equal(expiryNote(v, now), ''); assert.equal(longDate(v), ''); }
  // on the Quotes screen: the date on every quote, the note only where it still matters
  // days as they count in Addis Ababa, like the note (after 21:00 UTC it is already tomorrow there)
  const { dayKey } = await import('../lib/format.js');
  const day = (n) => dayKey(Date.now() + n * 86400000);
  const quote = (number, validUntil, at) => ({ number, validUntil, at: at || new Date().toISOString(), currency: 'ETB', total: 10, items: [], by: { name: 'Hana' } });
  const lead = (id, status, ...quotes) => ({ ...cafe, id, name: id, status, quotes, quote: quotes.at(-1) });
  const page = fakePage({ '/api/team/inquiries': { inquiries: [
    lead('open', 'quoted', quote('Q-1', day(-3), '2026-12-01T08:00:00Z'), quote('Q-1-B', day(2))), lead('late', 'quoted', quote('Q-2', day(-3))), lead('won', 'won', quote('Q-3', day(-3))), lead('none', 'quoted', quote('Q-4', null)),
  ] } });
  const { session } = await import('../src/scripts/team/session.js');
  session.user = { id: 'u', name: 'Hana', role: 'pack' }; session.line = 'pack'; session.oversees = false;
  const { showQuotes } = await import('../src/scripts/team/lists.js');
  await showQuotes();
  const rows = Object.fromEntries(page.rows('#quoteTable').map((r) => [r[0].split(' ')[0], r]));
  assert.equal(rows.Quote[4], 'Valid until');
  assert.match(rows['Q-1-B'][4], /^\d+ \w+ \d{4} Expires in (2|3) days$/);
  assert.match(rows['Q-2'][4], / Expired$/);
  assert.match(rows['Q-1'][4], /^\d+ \w+ \d{4}$/, 'an earlier version: only its date');
  assert.match(rows['Q-3'][4], /^\d+ \w+ \d{4}$/, 'a won deal does not expire');
  assert.equal(rows['Q-4'][4], 'No date');
});

test('two replies with a reason to answer (WO-12), offered only when the reason is true', async () => {
  fakePage({ '/api/certifications': [] });
  const { session } = await import('../src/scripts/team/session.js');
  session.user = { id: 'u', name: 'Hana Tesfaye', role: 'pack', email: 'hana@example.com' };
  const { templatesFor } = await import('../src/scripts/team/compose.js');
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const quoted = (validUntil) => ({ id: 'q', line: 'pack', name: 'Selam Bekele', product: 'Pizza boxes', status: 'quoted', createdAt: '2026-12-01T08:00:00Z',
    quotes: [{ number: 'Q-26-007', at: '2026-12-02T08:00:00Z', currency: 'ETB', items: [{ item: 'Pizza box', qty: 1000, unit: 'pieces', price: 30 }], total: 30000, validUntil, sent: { at: '2026-12-02T09:00:00Z', how: 'email' } }],
    activity: [] });
  const t = templatesFor(quoted(day(5))).expiry;
  assert.ok(t, 'a sent quote with a date to come');
  assert.match(t.label, /^Your quote runs out on \d{1,2} \w+ \d{4}$/);
  assert.match(t.subject, /^Your quote Q-26-007 runs out on /);
  assert.match(t.body, /^Dear Selam,\n\nOur quote Q-26-007 for Pizza boxes is valid until /);
  assert.equal(templatesFor(quoted(day(-2))).expiry, undefined, 'not once it has run out');
  assert.equal(templatesFor(quoted('')).expiry, undefined, 'not without a date');
  assert.equal(templatesFor({ ...quoted(day(5)), quotes: [{ ...quoted(day(5)).quotes[0], sent: null }] }).expiry, undefined, 'not for a quote that was never sent');

  const lead = { id: 'm', line: 'pack', name: 'Selam Bekele', product: 'Kraft paper bags', status: 'read', createdAt: '2026-12-01T08:00:00Z' };
  assert.equal(templatesFor(lead).ready, undefined, 'no mockup yet');
  assert.equal(templatesFor({ ...lead, files: [{ id: 'f1', kind: 'mockup', source: 'client' }] }).ready, undefined, 'the buyer\'s own file is not our mockup');
  const ready = templatesFor({ ...lead, files: [{ id: 'f1', kind: 'mockup', source: 'team' }, { id: 'f2', kind: 'mockup', source: 'team' }] }).ready;
  assert.equal(ready.label, 'Your mockup is ready');
  assert.equal(ready.attach, 'f2', 'the newest mockup goes with it');
  assert.match(ready.body, /Your mockup is ready: it is attached to this email\./);
});
