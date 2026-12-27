// WO-30: VAT on quotes in birr. The arithmetic to the cent; what the server refuses; that the form,
// the email, the printed quote and the PDF say the same amounts; that a quote from before looks as it
// did; and that every figure counts the amount before VAT. Every tax and account number here is
// plainly made up (Example Bank, 0000 0000 ...).
import test from 'node:test';
import assert from 'node:assert/strict';
import { lastFour } from '../lib/bank-details.js';
import { workOut, quoteTotal, chooseVat, whyNoVat, vatLabel, payable, waitsForVat, mailWaitsForVat } from '../lib/vat.js';

const RATE = { registered: true, rate: 15 };

/* ---------- to the cent ---------- */

test('VAT is worked out once, in whole cents: awkward amounts, added and included', () => {
  const at = (typed, kind, rate = 15) => Object.values(workOut(typed, kind, rate));
  // [the prices typed, kind, rate] -> before VAT, VAT, what the buyer pays
  for (const [typed, kind, rate, want] of [
    [0.01, 'added', 15, [0.01, 0, 0.01]], [0.01, 'included', 15, [0.01, 0, 0.01]],
    [0.03, 'added', 15, [0.03, 0, 0.03]], [0.04, 'added', 15, [0.04, 0.01, 0.05]], // 0.45 of a cent, 0.6 of a cent
    [0.1, 'added', 15, [0.1, 0.02, 0.12]], // a cent and a half: up
    [quoteTotal([{ qty: 3, price: 33.33 }]), 'added', 15, [99.99, 15, 114.99]], [99.99, 'included', 15, [86.95, 13.04, 99.99]],
    [1e9, 'added', 15, [1e9, 150000000, 1150000000]], [1e9, 'included', 15, [869565217.39, 130434782.61, 1e9]],
    [115, 'included', 15, [100, 15, 115]], [100000, 'added', 7.5, [100000, 7500, 107500]], [1234.56, 'added', 12.75, [1234.56, 157.41, 1391.97]],
    [100, 'none', 15, [100, 0, 100]],
  ]) assert.deepEqual(at(typed, kind, rate), want, `${typed} ${kind} ${rate}%`);
  // very large ones stay exact, where a multiplication of ordinary numbers would lose cents
  assert.deepEqual(at(69999999999999.99, 'added'), [69999999999999.99, 10500000000000, 80499999999999.99]);
  // in every case the two lines add up to the total, and what was typed is one of the two ends
  for (let c = 1; c < 4000; c += 7) for (const rate of [2, 7.5, 10, 15]) for (const kind of ['added', 'included']) {
    const r = workOut(c / 100, kind, rate), k = (n) => Math.round(n * 100);
    assert.equal(k(r.before) + k(r.vat), k(r.total));
    assert.equal(k(kind === 'added' ? r.before : r.total), c);
    // and backwards: adding VAT to what is before it comes back, to a cent at most
    assert.ok(Math.abs(k(workOut(r.before, 'added', rate).total) - k(r.total)) <= 1, `${c} ${kind} ${rate}`);
  }
});

test('the total of the lines is the same for the form and the server: quantities to 4 places, prices to 5', () => {
  assert.equal(quoteTotal([{ qty: 3000, price: 12.34567 }], 500), 37537.01);
  assert.equal(quoteTotal([{ qty: 1.23456, price: 100 }]), 123.46, 'as the server keeps it (1.2346)');
  assert.equal(quoteTotal([{ qty: NaN, price: 5 }, { qty: 2, price: undefined }], ''), 0, 'half a line counts nothing');
});

test('the choice: only for birr, only with a rate, and nothing that is not a word', () => {
  assert.deepEqual(chooseVat('added', 'ETB', 100, RATE), { total: 100, vat: { kind: 'added', rate: 15, amount: 15, gross: 115 } });
  assert.deepEqual(chooseVat('included', 'ETB', 115, RATE), { total: 100, vat: { kind: 'included', rate: 15, amount: 15, gross: 115 } });
  assert.deepEqual(chooseVat('none', 'ETB', 100, {}), { total: 100, vat: { kind: 'none' } }, 'needs no rate');
  for (const nothing of ['', null, undefined]) assert.deepEqual(chooseVat(nothing, 'ETB', 100, RATE), { total: 100 }, 'a draft may be saved without it');
  for (const currency of ['USD', 'EUR']) assert.deepEqual(chooseVat('added', currency, 100, RATE), { total: 100 }, 'not asked on an export quote');
  for (const bad of ['gross', 'constructor', 15, true]) assert.equal(chooseVat(bad, 'ETB', 1, RATE).code, 'vat', String(bad));
  for (const bad of [['added'], { kind: 'added' }]) for (const c of ['ETB', 'USD']) assert.equal(chooseVat(bad, c, 1, RATE).code, 'vat', JSON.stringify(bad));
  assert.equal(chooseVat('added', 'ETB', 1, RATE, [15]).code, 'vat');
  for (const [terms, why] of [[{ registered: null, rate: null }, /Nobody has entered yet whether Olira is registered/], [undefined, /Nobody has entered/], [{ registered: false, rate: null }, /is not registered for VAT/], [{ registered: true, rate: null }, /The VAT rate is not entered yet/]]) {
    assert.match(whyNoVat(terms), why);
    for (const kind of ['added', 'included']) { const r = chooseVat(kind, 'ETB', 1, terms); assert.equal(r.code, 'vat'); assert.match(r.error, why); }
  }
  assert.equal(whyNoVat(RATE), '');
  // the rate was changed while the form was open: the total on the screen is not the one that would be saved
  assert.equal(chooseVat('added', 'ETB', 100, { registered: true, rate: 16 }, 15).code, 'vat_rate');
  assert.deepEqual(['added', 'included', 'none'].map((k) => vatLabel(k, 15)), ['VAT 15% added', 'VAT included', 'VAT does not apply']);
  assert.equal(vatLabel('added', null), 'VAT added');
});

test('which quotes wait for the choice: birr ones, and old ones only before they are first emailed', () => {
  const old = { currency: 'ETB', total: 5 }, draft = { ...old, paper: 2 };
  assert.deepEqual([waitsForVat(old), waitsForVat(draft), waitsForVat({ ...draft, vat: { kind: 'none' } }), waitsForVat({ ...draft, currency: 'USD' })], [false, true, false, false]);
  assert.deepEqual([mailWaitsForVat(old, false), mailWaitsForVat(old, true), mailWaitsForVat(draft, true), mailWaitsForVat({ ...old, currency: 'USD' }, false)], [true, false, true, false]);
  assert.deepEqual([payable(old), payable({ total: 100, vat: { kind: 'added', gross: 115 } }), payable({ total: 100, vat: { kind: 'none' } })], [5, 115, 100]);
});

/* ---------- through the real website: what the server lets out ---------- */

await import('./first-password.js'); // accounts made here have chosen their own password (SX-9)
const [fs, os, path] = await Promise.all(['node:fs', 'node:os', 'node:path'].map((m) => import(m).then((x) => x.default)));
const { fakeSmtp } = await import('./fake-smtp.js');
const { pdfText } = await import('./pdf-words.js');
const smtp = await fakeSmtp(), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-vat-'));
for (const key of ['PORT', 'SMTP_FROM_NAME', 'CORS_ORIGINS', 'SITE_URL', 'SITE_ENV', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) process.env[key] = '';
Object.assign(process.env, { NODE_ENV: 'test', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_USER: 'robot@example.com', SMTP_PASSWORD: 'pretend', RECIPIENT_EMAIL: 'inbox@example.com', DATA_DIR: tmp, UPLOADS_DIR: path.join(tmp, 'uploads'), EMAIL_CONFIG_PATH: path.join(tmp, 'email-config.json'), INTEGRATIONS_CONFIG_PATH: path.join(tmp, 'integrations-config.json'), JWT_SECRET: 'test_secret_that_is_at_least_32_chars_long', ADMIN_PASSWORD: 'test_admin_password_123', ADMIN_LOGIN_RATE_PER_MIN: '1000', GENERAL_RATE_PER_MIN: '1000', TAX_AND_BANK_RATE_PER_MIN: '1000', QUOTE_PDF_RATE_PER_MIN: '1000', TEAM_REPLY_RATE_PER_MIN: '1000', INQUIRY_RATE_PER_MIN: '1000' });
const { app } = await import('../server.js');
const { quoteSheet, renewedQuote, money } = await import('../lib/quote-rules.js');
const { orderAgain } = await import('../lib/outcome-rules.js');
const { fakePage } = await import('./fake-page.js');

let server, base, admin, hana, selam, meron, tigist, abebe;
const UA = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36';
const real = globalThis.fetch;
const raw = (method, p, token, body) => real(base + p, { method, headers: { 'User-Agent': UA, ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
const call = async (...a) => { const r = await raw(...a); return { http: r.status, ...(await r.json().catch(() => ({}))) }; };
const PASSWORD = 'member-password-123';
async function member(name, role) {
  const email = `${name.toLowerCase()}@example.com`, m = (await call('POST', '/api/admin/team', admin, { member: { name, email, role, password: PASSWORD } })).member;
  return { ...m, token: (await call('POST', '/api/team/login', null, { email, password: PASSWORD })).token };
}
const FILE = path.join(tmp, 'inquiries.json'), all = () => JSON.parse(fs.readFileSync(FILE, 'utf8')), one = (id) => all().find((x) => x.id === id);
let made = 0;
/** An enquiry put straight into the file: what an older version of the website left there, or a plain new one. */
function lead(more = {}) {
  made += 1;
  const l = { id: `inq_${made}_aaaa${made}`, createdAt: new Date(Date.now() - 3600000).toISOString(), name: 'Sara Example', company: 'Sample Cafe', email: 'sara@example.com', phone: '', message: 'Boxes please.', line: 'pack', product: 'Pizza boxes', status: 'read', ...more };
  fs.writeFileSync(FILE, JSON.stringify([l, ...(fs.existsSync(FILE) ? all() : [])]));
  return l.id;
}
const ITEMS = [{ item: 'Pizza boxes', detail: 'Medium', qty: 3000, unit: 'pieces', price: 12.34567 }], TYPED = 37537.01;
const QUOTE = (more = {}) => ({ currency: 'ETB', items: ITEMS, extra: 500, extraLabel: 'Printing plates', validUntil: null, terms: { port: 'Addis Ababa' }, notes: '', ...more });
const save = (id, quote, who = hana) => call('POST', `/api/team/inquiries/${id}/quote`, who.token, { quote });
const at = (id, number, what) => `/api/team/inquiries/${id}/quotes/${number}/${what}`;
const pdf = async (id, number, who = hana) => { const r = await raw('GET', at(id, number, 'pdf'), who.token); return { http: r.status, text: r.ok ? pdfText(Buffer.from(await r.arrayBuffer())) : (await r.json()).error }; };
const reply = (id, more) => call('POST', `/api/team/inquiries/${id}/reply`, hana.token, { subject: 'Your quote', body: 'Dear Sara, please find our quote.', copyMe: false, ...more });
const taxes = (tax) => call('POST', '/api/team/tax-and-bank', tigist.token, { tax });
async function bank(currency, value) {
  const w = (await call('POST', `/api/team/tax-and-bank/bank/${currency}`, tigist.token, { bank: value })).waiting[currency];
  assert.equal((await call('POST', `/api/team/tax-and-bank/bank/${currency}/answer`, selam.token, { id: w.id, confirm: true, four: lastFour(w.value.account) })).http, 200);
}

test.before(async () => {
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/admin/login', null, { password: process.env.ADMIN_PASSWORD })).token;
  for (const [name, role] of [['Hana', 'pack'], ['Abebe', 'agri'], ['Selam', 'manager'], ['Meron', 'manager'], ['Tigist', 'accountant']]) ({ Hana: (m) => { hana = m; }, Abebe: (m) => { abebe = m; }, Selam: (m) => { selam = m; }, Meron: (m) => { meron = m; }, Tigist: (m) => { tigist = m; } })[name](await member(name, role));
  await new Promise((r) => setTimeout(r, 300)); smtp.clear();
});
test.after(async () => { server?.closeAllConnections?.(); server?.close(); await smtp.close(); });

test('a birr quote without the choice is saved as a draft, and leaves in no way: email, PDF, print or "sent another way"', async () => {
  const id = lead(), r = await save(id, QUOTE()), q = r.inquiry.quote;
  assert.deepEqual([r.http, q.total, q.vat, q.paper, q.sent], [200, TYPED, undefined, 2, null], 'saved, with nothing chosen for them');
  for (const what of ['pdf', 'paper']) { const x = await call('GET', at(id, q.number, what), hana.token); assert.deepEqual([x.http, x.code], [409, 'vat_needed'], what); assert.match(x.error, /Choose about VAT in the quote first/); }
  for (const [what, x] of [
    ['with the PDF', await reply(id, { quote: q.number })],
    ['written in the text', await reply(id, { body: `Dear Sara,\n\nQuote ${q.number}\nTotal: ${money('ETB', q.total)}` })],
    ['another way', await call('POST', `/api/team/inquiries/${id}/quote/sent`, hana.token, { number: q.number, how: 'whatsapp' })],
    ['another way, by a manager', await call('POST', `/api/team/inquiries/${id}/quote/sent`, selam.token, { number: q.number, how: 'hand' })],
  ]) assert.deepEqual([x.http, x.code, x.inquiry?.quote?.number], [409, 'vat_needed', q.number], what);
  assert.deepEqual([smtp.mails.length, one(id).status, one(id).quote.sent], [0, 'read', null]);
  // an ordinary email is not held up
  assert.equal((await reply(id, { body: `About quote ${q.number}: which size do you need?` })).http, 200);
  // the choice alone makes a new version, and that one goes out
  const next = (await save(id, QUOTE({ vat: 'none' }))).inquiry.quote;
  assert.deepEqual([next.number, next.vat, next.total], [`${q.number}-B`, { kind: 'none' }, TYPED]);
  assert.equal((await save(id, QUOTE({ vat: 'none' }))).unchanged, true);
  const p = await pdf(id, next.number);
  assert.match(p.text, /VAT Does not apply\nTotal ETB 37,537\.01/);
  smtp.clear();
  assert.equal((await reply(id, { quote: next.number })).http, 200);
  assert.deepEqual([smtp.mails.length, one(id).quote.sent.how, one(id).status], [1, 'email', 'quoted']);
  smtp.clear();
});

test('"added" and "included" cannot be chosen while no rate is entered, and what is not a word is refused', async () => {
  const id = lead();
  for (const vat of ['added', 'included']) { const r = await save(id, QUOTE({ vat })); assert.deepEqual([r.http, r.code], [400, 'vat']); assert.match(r.error, /Nobody has entered yet whether Olira is registered/); }
  await taxes({ registered: true, rate: '', taxNumber: '' });
  assert.match((await save(id, QUOTE({ vat: 'added' }))).error, /The VAT rate is not entered yet/);
  await taxes({ registered: false, rate: '', taxNumber: '' });
  assert.match((await save(id, QUOTE({ vat: 'included' }))).error, /is not registered for VAT/);
  for (const vat of [['added'], { kind: 'none' }, 'gross', '__proto__', 5]) assert.equal((await save(id, QUOTE({ vat }))).http, 400, JSON.stringify(vat));
  assert.equal((await save(id, QUOTE({ vat: 'none', vatRate: { a: 1 } }))).http, 400);
  assert.equal(one(id).quote, undefined, 'nothing was saved');
});

const TAX = '0000 000 000', BANK = { bank: 'Example Bank', branch: 'Example Branch', name: 'Example Trading', account: '0000 0000 1111', swift: '' };
test('the form, the text of the email, the printed quote and the PDF agree to the cent', async () => {
  await taxes({ registered: true, rate: '15', taxNumber: TAX });
  await bank('ETB', BANK);
  const { quoteText } = await import('../src/scripts/team/quote-send.js');
  for (const [vat, want, line] of [['added', [37537.01, 5630.55, 43167.56], 'VAT 15%'], ['included', [32640.88, 4896.13, 37537.01], 'VAT 15%, included in the prices']]) {
    const id = lead(), r = await save(id, QUOTE({ vat, vatRate: 15 })), q = r.inquiry.quote;
    assert.deepEqual([q.total, q.vat], [want[0], { kind: vat, rate: 15, amount: want[1], gross: want[2] }]);
    // the form works with the same helper on the same lines
    assert.deepEqual(Object.values(workOut(quoteTotal(ITEMS, 500), vat, 15)), want);
    const [before, tax, total] = want.map((n) => money('ETB', n));
    const own = await call('GET', at(id, q.number, 'paper'), hana.token);
    assert.deepEqual(own, { http: 200, taxNumber: TAX, bank: [['Bank', 'Example Bank'], ['Branch', 'Example Branch'], ['Name on the account', 'Example Trading'], ['Account number', '0000 0000 1111']] });
    const s = quoteSheet(one(id), q, {}, '', own), p = (await pdf(id, q.number)).text, t = quoteText(q);
    assert.deepEqual([s.sums, s.total], [[['Before VAT', before], [line, tax]], total]);
    assert.ok(p.includes(`Before VAT ${before}\n${line} ${tax}\nTotal ${total}`), p);
    assert.ok(t.includes(`Before VAT: ${before}\n${line}: ${tax}\nTotal: ${total}`), t);
    const accept = `To accept, reply to our email with the quote number (${q.number}).`;
    for (const words of [...s.bank.flat(), `Tax number ${TAX}`, accept, 'This is a quotation, not a tax invoice.']) assert.ok(p.includes(words), words);
    assert.ok(t.includes(accept) && t.includes('not a tax invoice'));
    assert.ok(!/0000|Example Bank|Tax number/.test(t), 'the bank details are on the paper only, not in the text of an email or a chat');
    assert.equal(p.match(/invoice/gi).length, 1, 'the word stands once, to say what it is not');
    assert.match(p, /Quotation/);
    assert.ok(!/https?:|www\./.test(p), 'no link');
    // the email carries that paper, and counts as sent
    assert.equal((await reply(id, { body: `Dear Sara,\n\n${t}` })).http, 200);
    assert.equal(one(id).quote.sent.how, 'email', 'the number and the total in the text: the quote went out');
  }
  smtp.clear();
});

test('a later change of the rate changes no saved quote; the form that still shows the old rate is asked to look again', async () => {
  const id = lead(), q = (await save(id, QUOTE({ vat: 'added', vatRate: 15 }))).inquiry.quote;
  await taxes({ registered: true, rate: '7.5', taxNumber: TAX });
  assert.match((await pdf(id, q.number)).text, /VAT 15% ETB 5,630\.55\nTotal ETB 43,167\.56/);
  const late = await save(id, QUOTE({ vat: 'added', vatRate: 15 }));
  assert.deepEqual([late.http, late.code], [409, 'vat_rate']);
  assert.match(late.error, /The VAT rate is 7\.5% now/);
  const next = (await save(id, QUOTE({ vat: 'added', vatRate: 7.5 }))).inquiry;
  assert.deepEqual([next.quote.number, next.quote.vat.rate, next.quotes[0].vat.rate], [`${q.number}-B`, 7.5, 15], 'the same quote with today\'s rate is a new version');
  // "Renew for 7 days" keeps the choice and takes the rate of today
  const again = (await save(id, renewedQuote(q))).inquiry.quote;
  assert.deepEqual([again.vat.kind, again.vat.rate, again.total], ['added', 7.5, TYPED]);
  await taxes({ registered: true, rate: '15', taxNumber: TAX });
});

test('an export quote is not asked, and has how to accept and its own bank details', async () => {
  await bank('USD', { ...BANK, account: '0000 0000 3333', swift: 'EXAMPLEX' });
  const id = lead(), q = (await save(id, QUOTE({ currency: 'USD', vat: 'added', vatRate: 15 }))).inquiry.quote;
  assert.deepEqual([q.vat, q.total], [undefined, TYPED]);
  const p = (await pdf(id, q.number)).text;
  assert.doesNotMatch(p, /VAT/);
  for (const words of ['Total USD 37,537.01', '0000 0000 3333', 'EXAMPLEX', `reply to our email with the quote number (${q.number})`]) assert.ok(p.includes(words), words);
  assert.ok(!p.includes('0000 0000 1111'), 'the birr account is not on it');
  const euro = lead(), e = (await save(euro, QUOTE({ currency: 'EUR' }))).inquiry.quote;
  assert.doesNotMatch((await pdf(euro, e.number)).text, /Bank|0000 0000/, 'no bank details in force for euros: none on the quote');
});

test('a quote from before: opens, prints and counts as it did; its next version or copy asks; it is not emailed for the first time without the choice', async () => {
  const day = new Date(Date.now() - 86400000).toISOString(), by = { id: hana.id, name: 'Hana' };
  const old = (more) => ({ number: 'Q-OLD-1', currency: 'ETB', items: ITEMS, extra: 500, extraLabel: 'Printing plates', total: TYPED, validUntil: null, terms: { port: 'Addis Ababa' }, notes: '', line: 'pack', at: day, by, sent: null, ...more });
  const sent = lead({ status: 'quoted', quote: old({ sent: { at: day, by, how: 'email' } }) }), draft = lead({ quote: old() });
  for (const id of [sent, draft]) {
    const p = await pdf(id, 'Q-OLD-1');
    assert.match(p.text, /Total ETB 37,537\.01/);
    assert.doesNotMatch(p.text, /VAT|Tax number|Bank|To accept|invoice|0000/);
    assert.deepEqual(await call('GET', at(id, 'Q-OLD-1', 'paper'), hana.token), { http: 200 }, 'nothing more to print on it');
  }
  smtp.clear();
  assert.equal((await reply(sent, { quote: 'Q-OLD-1' })).http, 200, 'the buyer has it: it can go again as it is');
  assert.equal((await reply(draft, { quote: 'Q-OLD-1' })).code, 'vat_needed');
  assert.deepEqual(smtp.mails.map((m) => m.subject), ['Your quote']);
  // it went out by WhatsApp before the choice existed: that can still be written down
  assert.equal((await call('POST', `/api/team/inquiries/${draft}/quote/sent`, hana.token, { number: 'Q-OLD-1', how: 'whatsapp' })).http, 200);
  // the form opens a saved quote as it is, and the server takes a changed one only as a draft until the choice is there
  const v2 = (await save(sent, { ...renewedQuote(one(sent).quote) })).inquiry.quote;
  assert.deepEqual([v2.vat, v2.paper], [undefined, 2]);
  assert.equal((await pdf(sent, v2.number)).http, 409);
  // copied as a new order: asked again, with a word when VAT was in the prices
  const q = { ...old(), vat: { kind: 'included', rate: 15, amount: 1, gross: 2 } }, copy = (quote) => orderAgain({ ...one(sent), quote }, { id: 'x', ref: 'r', at: day }).again.quote;
  assert.deepEqual([copy(q).vat, copy(q).vatBefore, 'vatBefore' in copy(old())], [undefined, 'included', false]);
});

test('every figure counts the amount before VAT', async () => {
  const { valueByCurrency, sentQuote, quotedIn, worthOf } = await import('../lib/lead-rules.js'), { progress } = await import('../lib/targets-progress.js');
  const id = lead(), q = (await save(id, QUOTE({ vat: 'added', vatRate: 15 }))).inquiry.quote;
  await reply(id, { quote: q.number });
  const l = one(id);
  assert.deepEqual([worthOf(l).total, valueByCurrency([l]), valueByCurrency(quotedIn([l], 30), sentQuote)], [TYPED, { ETB: TYPED }, { ETB: TYPED }]);
  const inc = lead(), i = (await save(inc, QUOTE({ vat: 'included', vatRate: 15 }))).inquiry.quote;
  assert.deepEqual([valueByCurrency([one(inc)]), i.vat.gross], [{ ETB: 32640.88 }, TYPED]);
  assert.equal(progress([{ ...l, status: 'won', history: [{ status: 'won', at: new Date().toISOString() }] }], {}, 'pack').wonValue.done, Math.round(TYPED), 'the target too, when the agreed amount was not written down');
  // the Scorecard as the manager reads it: every quote sent in this test, before VAT
  const sent = all().filter((x) => x.quote?.currency === 'ETB' && sentQuote(x)), cents = (n) => Math.round(n * 100);
  assert.ok(sent.some((x) => sentQuote(x).vat?.kind === 'added') && sent.some((x) => sentQuote(x).vat?.kind === 'included'));
  const score = await call('GET', '/api/team/manager/scorecard?by=month', selam.token);
  assert.equal(cents(score.lines.pack.reduce((n, c) => n + (c.quotedValue.ETB || 0), 0)), cents(sent.reduce((n, x) => n + sentQuote(x).total, 0)));
});

test('who may read the numbers: the team of the line and the managers, on that one answer and the PDF', async () => {
  const id = lead(), q = (await save(id, QUOTE({ vat: 'added', vatRate: 15 }))).inquiry.quote;
  for (const who of [hana, selam, meron]) assert.equal((await call('GET', at(id, q.number, 'paper'), who.token)).bank.length, 4);
  assert.equal((await call('GET', at(id, q.number, 'paper'), abebe.token)).http, 404, 'the other line does not even learn that it exists');
  assert.equal((await call('GET', at(id, q.number, 'paper'), tigist.token)).http, 403, 'the accountant sees no quote of a buyer');
  assert.equal((await call('GET', at(id, q.number, 'paper'), admin)).http, 403);
  assert.equal((await call('GET', at(id, q.number, 'paper'))).http, 401);
  assert.equal((await raw('GET', at(id, q.number, 'paper'), hana.token)).headers.get('cache-control'), 'private, no-store');
  // the enquiry itself, the list and the logs hold none of them
  const list = await (await raw('GET', '/api/team/inquiries', hana.token)).text();
  assert.ok(list.includes(q.number) && !/0000 0000|Example Bank/.test(list));
  for (const f of fs.readdirSync(tmp, { recursive: true }).filter((x) => fs.statSync(path.join(tmp, x)).isFile() && x !== 'tax-and-bank.json')) assert.ok(!/0000 0000|0000 000 000|Example Bank/.test(fs.readFileSync(path.join(tmp, f), 'utf8')), f);
});

/* ---------- the screens ---------- */

test('the screens: a draft offers only the choice; an old quote prints as before but is not emailed; the paper is asked from the server', async () => {
  const words = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim(), at1 = new Date().toISOString(), HANA = { id: 'h', name: 'Hana', email: 'hana@example.com' };
  const q = { number: 'Q-1', paper: 2, line: 'pack', currency: 'ETB', items: ITEMS, extra: 0, total: TYPED, terms: {}, at: at1, by: HANA, sent: null };
  const l = { id: 'inq_9', createdAt: at1, name: 'Sara Example', email: 'sara@example.com', line: 'pack', product: 'Pizza boxes', status: 'read', assignee: HANA, activity: [], quote: q, quotes: [q] };
  const paper = '/api/team/inquiries/inq_9/quotes/Q-1/paper', answers = { '/api/packaging-products': [], '/api/contact-details': {}, '/api/branding': {}, '/api/certifications': [], '/api/team/quote-terms': { vat: RATE } };
  const page = fakePage(answers);
  let prints = 0; globalThis.window = { print() { prints += 1; } };
  document.querySelector('#printSheet').querySelector('img').complete = true;
  const [{ session }, { quoteBar }, { composer }, { quoteBuilder, printQuote }] = await Promise.all(['session', 'quote-send', 'compose', 'quote'].map((m) => import(`../src/scripts/team/${m}.js`)));
  Object.assign(session, { user: HANA, line: 'pack', oversees: false });
  const on = { onVat: () => {} };
  assert.match(words(quoteBar(l, on)), /^Draft Saved .* by Hana\. It does not say yet whether VAT is added, included or does not apply\. Until it does, it cannot be sent, printed or made into a PDF\. Choose about VAT$/);
  assert.match(words(composer(l)), /Quote Q-1 does not say whether VAT is added, included or does not apply, so it cannot go with an email\. Choose it under "Quote" and save\./);
  assert.doesNotMatch(words(composer(l)), /Attach quote|Insert quote/);
  // closed with a draft: nothing to choose any more, and no button that leads nowhere
  assert.doesNotMatch(words(quoteBar({ ...l, status: 'won' }, { onVat: null })), /Choose/);
  assert.doesNotMatch(words(composer({ ...l, status: 'won' })), /Choose it under/);
  const old = { ...l, quote: { ...q, paper: undefined } }, bar = words(quoteBar(old, on));
  for (const w of ['Saved, not sent', 'Choose about VAT', 'Download the PDF', 'Print or save as PDF', 'I sent it another way']) assert.ok(bar.includes(w), w);
  assert.doesNotMatch(bar, /Send by email/);
  // with the choice made everything is there, and the totals are what the buyer pays
  const done = { ...l, quote: { ...q, vat: { kind: 'added', rate: 15, amount: 5630.55, gross: 43167.56 } } };
  assert.match(words(quoteBar(done, on)), /Send by email .*Copy the quote as text Download the PDF Print or save as PDF/);
  assert.match(words(composer(done)), /Attach quote Q-1 as a PDF/);
  assert.match(words(quoteBuilder(done, {})), /Quote Q-1, ETB 43,167\.56, saved .* VAT .*VAT does not apply/);
  // the print: refused by the server, nothing is printed; given, the numbers are on this sheet only
  await printQuote(l, q);
  assert.deepEqual([prints, page.missing.includes(paper), page.text('#printSheet')], [0, true, '']);
  answers[paper] = { taxNumber: TAX, bank: [['Bank', 'Example Bank'], ['Account number', '0000 0000 1111']] };
  await printQuote(done, done.quote);
  assert.equal(prints, 1);
  assert.match(page.text('#printSheet'), /Tax number 0000 000 000 .* Before VAT ETB 37,537\.01 VAT 15% ETB 5,630\.55 Total ETB 43,167\.56 Bank details Bank Example Bank Account number 0000 0000 1111 To accept, reply to our email with the quote number \(Q-1\)\. Prepared by Hana, hana@example\.com\. This is a quotation, not a tax invoice\.$/);
  // an old one asks the server for nothing and says nothing new
  delete answers[paper]; page.missing.length = 0;
  await printQuote(old, old.quote);
  assert.deepEqual([prints, page.missing], [2, []]);
  assert.match(page.text('#printSheet'), /Total ETB 37,537\.01 Prepared by Hana, hana@example\.com\.$/);
  assert.doesNotMatch(page.text('#printSheet'), /VAT|Bank|To accept|invoice/);
});

test('where a value is read, it says once that it is before VAT; what a buyer pays is said with VAT', async () => {
  const { moneyHint } = await import('../src/scripts/team/map-tab.js'), { orderLines } = await import('../src/scripts/team/manager/orders-card.js'), { notesOf } = await import('../src/scripts/team/manager/scorecard.js'), { outcomePanel } = await import('../src/scripts/team/outcome.js');
  const at1 = new Date().toISOString(), vat = { kind: 'added', rate: 15, amount: 15000, gross: 115000 }, q = (more) => ({ number: 'Q-1', at: at1, currency: 'ETB', total: 100000, items: [], sent: { at: at1 }, ...more });
  const won = (quote, amount) => ({ id: 'w', createdAt: at1, line: 'pack', status: 'won', quote, quotes: [quote], history: [{ status: 'won', at: at1 }], activity: [], ...(amount && { outcome: { status: 'won', amount: { currency: 'ETB', total: amount } } }) });
  // the deposit is typed against what the buyer pays
  assert.equal(moneyHint(won(q({ vat }), 100000)), 'The order: ETB 115,000.00 with VAT.');
  assert.equal(moneyHint(won(q({ vat }), 95000)), 'The order: ETB 95,000.00 before VAT.', 'agreed on something else: what was typed, and what it is');
  for (const quote of [q(), q({ vat: { kind: 'none' } })]) assert.equal(moneyHint(won(quote, 100000)), 'The order: ETB 100,000.00.');
  assert.match(orderLines([{ ...won(q({ vat }), 100000), map: { steps: [{ id: 'a', name: 'Paid', pay: 'paid', who: { kind: 'holder' }, days: 1, docs: [], after: [] }], log: [] } }], {}).unpaid.text, /^Worth ETB 100,000 before VAT\./);
  const words = (el) => el.textContent.replace(/\s+/g, ' ');
  assert.match(words(outcomePanel(won(q({ vat })), {})), /Its quote says ETB 100,000\.00 before VAT/);
  assert.doesNotMatch(words(outcomePanel(won(q()), {})), /VAT/);
  const data = { by: 'week', lines: { all: [{ waiting: 0, visitors: 1, sources: {} }] }, notes: {} };
  assert.equal(notesOf(data, 'all').join(' ').match(/Values are the amounts before VAT\./g).length, 1);
  const read = (f) => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
  assert.match(read('scripts/team/manager/report.js'), /\$\{VALUES_NOTE\}/);
  assert.match(read('components/team/views/Pipeline.astro'), /the value of the quotes in each, before VAT/);
  assert.match(read('components/team/views/Targets.astro'), /value won \(before VAT\)/);
});
