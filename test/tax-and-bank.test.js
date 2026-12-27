// WO-30: the tax number and the bank details on quotes. Through the real app on a temporary data
// folder, with a pretend mail server: two people for every change of bank details, who may read them,
// and that the made-up numbers are in no other answer, log line or email. Every number here is
// plainly made up (Example Bank, 0000 0000 ...).
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeSmtp } from './fake-smtp.js';
import { pdfText } from './pdf-words.js';
import { checkBank, checkTax, bankLines, lastFour } from '../lib/bank-details.js';

const smtp = await fakeSmtp();
for (const key of ['NODE_ENV', 'PORT', 'SMTP_FROM_NAME', 'CORS_ORIGINS', 'SITE_URL', 'SITE_ENV', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) process.env[key] = '';
Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_USER: 'robot@example.com', SMTP_PASSWORD: 'pretend', RECIPIENT_EMAIL: 'inbox@example.com' });
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-taxbank-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
process.env.ADMIN_LOGIN_RATE_PER_MIN = '1000';
process.env.GENERAL_RATE_PER_MIN = '1000';
process.env.TAX_AND_BANK_RATE_PER_MIN = '1000';

const { app } = await import('../server.js');
const { NEVER_SEEDED } = await import('../lib/storage.js');
const { registerTaxAndBank } = await import('../lib/tax-and-bank.js');
let server, base;
const UA = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36';
const ask = async (method, p, token, body) => {
  const r = await fetch(base + p, { method, redirect: 'manual', headers: { 'User-Agent': UA, ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const bytes = Buffer.from(await r.arrayBuffer());
  return { status: r.status, bytes, text: bytes.toString('utf8') };
};
const call = async (...a) => { const r = await ask(...a); let j = {}; try { j = JSON.parse(r.text); } catch { /* not JSON */ } return { status: r.status, ...j }; };
const PASSWORD = 'member-password-123';
const signIn = async (email) => (await call('POST', '/api/team/login', null, { email, password: PASSWORD })).token;
async function member(name, role) {
  const email = `${name.toLowerCase()}@example.com`;
  const m = (await call('POST', '/api/admin/team', admin, { member: { name, email, role, password: PASSWORD } })).member;
  return { ...m, token: await signIn(email) };
}
const settle = () => new Promise((r) => setTimeout(r, 400));
const file = () => JSON.parse(fs.readFileSync(path.join(tmp, 'tax-and-bank.json'), 'utf8'));
const ALL = '/api/team/tax-and-bank', bankOf = (c) => `${ALL}/bank/${c}`;
const OLD = { bank: 'Example Bank', branch: 'Example Branch', name: 'Example Trading', account: '0000 0000 1111', swift: '' };
const NEW = { ...OLD, account: '0000 0000 2222' };

let admin, sara, hana, tigist, selam, meron;
test.before(async () => {
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/admin/login', null, { password: process.env.ADMIN_PASSWORD })).token;
  selam = await member('Selam', 'manager');
  hana = await member('Hana', 'pack');
});
test.after(async () => { server?.close(); await smtp.close(); });

test('everything starts empty, and nothing is filled in for anybody', async () => {
  const r = await call('GET', ALL, selam.token);
  assert.equal(r.status, 200);
  assert.deepEqual([r.tax.registered, r.tax.rate, r.tax.taxNumber], [null, null, '']);
  assert.deepEqual([r.bank, r.waiting, r.log], [{ USD: null, EUR: null, ETB: null }, {}, []]);
  assert.deepEqual((await call('GET', '/api/team/quote-terms', hana.token)).vat, { registered: null, rate: null });
  assert.ok(!fs.existsSync(path.join(tmp, 'tax-and-bank.json')), 'looking writes nothing');
  // no example rate or number in the page either
  for (const f of ['../src/components/team/views/TaxAndBank.astro', '../src/scripts/team/tax-and-bank.js', '../lib/bank-details.js']) assert.ok(!/\b15\s?%|\b1000\d{6,}|placeholder/.test(fs.readFileSync(new URL(f, import.meta.url), 'utf8')), `${f} suggests no value`);
  assert.ok(NEVER_SEEDED.has('tax-and-bank.json'));
  assert.match(fs.readFileSync(new URL('../.gitignore', import.meta.url), 'utf8'), /^data\/tax-and-bank\.json\r?$/m);
});

test('one manager alone: may type bank details in while there is no accountant, but never confirm them', async () => {
  const r = await call('POST', bankOf('USD'), selam.token, { bank: OLD });
  assert.deepEqual([r.status, r.mail], [200, 'nobody'], 'there is nobody to write to');
  const w = r.waiting.USD;
  assert.deepEqual([w.mine, w.mayConfirm, w.confirmers], [true, false, []], 'the page can say why it waits');
  assert.equal(r.bank.USD, null, 'nothing is in force');
  const own = await call('POST', `${bankOf('USD')}/answer`, selam.token, { id: w.id, confirm: true, four: '1111' });
  assert.deepEqual([own.status, own.code], [403, 'own']);
  assert.equal(file().bank.USD, undefined);
});

test('a second manager confirms what was on the screen, and nothing else', async () => {
  meron = await member('Meron', 'manager');
  const seen = (await call('GET', ALL, meron.token)).waiting.USD;
  assert.deepEqual([seen.value.account, seen.mayConfirm, seen.typedBy], ['0000 0000 1111', true, ['Selam']]);
  // changed after she looked: what she saw is not what would come into force
  assert.equal((await call('POST', bankOf('USD'), selam.token, { bank: NEW })).status, 200);
  const late = await call('POST', `${bankOf('USD')}/answer`, meron.token, { id: seen.id, confirm: true, four: '1111' });
  assert.deepEqual([late.status, late.code], [409, 'changed']);
  const now = (await call('GET', ALL, meron.token)).waiting.USD;
  const ok = await call('POST', `${bankOf('USD')}/answer`, meron.token, { id: now.id, confirm: true, four: '2222' });
  assert.equal(ok.status, 200);
  assert.deepEqual([ok.bank.USD.value.account, ok.bank.USD.typedBy, ok.bank.USD.confirmedBy, ok.waiting], ['0000 0000 2222', ['Selam'], 'Meron', {}]);
});

test('with an accountant only the accountant types; whoever typed any part of a change cannot confirm it, in any role', async () => {
  tigist = await member('Tigist', 'accountant');
  const no = await call('POST', bankOf('USD'), selam.token, { bank: OLD });
  assert.equal(no.status, 403);
  assert.match(no.error, /The accountant types these in \(Tigist\)/);
  assert.equal((await call('POST', ALL, selam.token, { tax: { registered: true, rate: '12' } })).status, 403);
  assert.equal((await call('POST', `${bankOf('USD')}/answer`, tigist.token, { id: 'x', confirm: true })).status, 403, 'an accountant never confirms');
  // the accountant types, then is made a manager: still not allowed to confirm
  await settle(); smtp.clear();
  const r = await call('POST', bankOf('USD'), tigist.token, { bank: OLD });
  assert.deepEqual([r.status, r.mail, r.waiting.USD.confirmers], [200, 'told', ['Selam', 'Meron']]);
  const id = r.waiting.USD.id;
  await call('POST', '/api/admin/team', admin, { member: { id: tigist.id, name: 'Tigist', email: 'tigist@example.com', role: 'manager', active: true } });
  let boss = await signIn('tigist@example.com');
  assert.equal((await call('POST', `${bankOf('USD')}/answer`, boss, { id, confirm: true })).status, 403);
  // nor with a new account under the same email address
  assert.equal((await call('DELETE', `/api/admin/team/${tigist.id}`, admin)).status, 200);
  const again = await member('Tigist', 'manager');
  assert.notEqual(again.id, tigist.id);
  assert.equal((await call('POST', `${bankOf('USD')}/answer`, again.token, { id, confirm: true })).status, 403);
  assert.equal(file().bank.USD.value.account, '0000 0000 2222', 'the old ones stay in force meanwhile');
  // two who both typed in one change: neither may confirm it (there is no accountant now)
  assert.equal((await call('POST', bankOf('USD'), selam.token, { bank: { ...OLD, branch: 'Another Branch' } })).status, 200);
  const w = (await call('GET', ALL, selam.token)).waiting.USD;
  assert.deepEqual(w.typedBy, ['Tigist', 'Selam']);
  for (const t of [selam.token, again.token]) assert.equal((await call('POST', `${bankOf('USD')}/answer`, t, { id: w.id, confirm: true })).status, 403);
  // refused by the one who did not: nothing changes on quotes
  assert.equal((await call('POST', `${bankOf('USD')}/answer`, meron.token, { id: w.id, confirm: false })).status, 200);
  assert.deepEqual([file().waiting, file().bank.USD.value.account], [{}, '0000 0000 2222']);
  await call('DELETE', `/api/admin/team/${again.id}`, admin);
  tigist = await member('Tigist', 'accountant');
});

test('the managers get one email that a change waits, without any number in it', async () => {
  await settle();
  const told = smtp.mails.filter((m) => /Bank details for USD wait/.test(m.subject));
  assert.deepEqual(told.map((m) => m.to[0]).sort(), ['meron@example.com', 'selam@example.com']);
  for (const m of told) { assert.doesNotMatch(`${m.subject} ${m.body.split('\r\n\r\n').slice(1).join(' ')}`, /0000|1111|2222|Example Bank/); assert.match(m.body, /in person or by phone, not by email/); assert.match(m.body, /\/team\/manager\/#taxbank/); }
  assert.ok(!smtp.mails.some((m) => m.to.includes('hana@example.com') && /Bank details/.test(m.subject)), 'the teams are not written to');
  // typing again and again in ten minutes writes to nobody; after an answer the next change does
  smtp.clear();
  assert.equal((await call('POST', bankOf('ETB'), tigist.token, { bank: OLD })).mail, 'told');
  assert.equal((await call('POST', bankOf('ETB'), tigist.token, { bank: NEW })).mail, 'lately');
  assert.equal((await call('POST', bankOf('ETB'), tigist.token, { bank: NEW })).mail, 'same');
  await settle();
  assert.equal(smtp.mails.length, 2, 'two managers, one email each');
  const id = file().waiting.ETB.id;
  assert.equal((await call('POST', `${bankOf('ETB')}/answer`, selam.token, { id, confirm: true, four: '2222' })).status, 200);
  assert.equal((await call('POST', bankOf('ETB'), tigist.token, { bank: OLD })).mail, 'told');
  assert.equal((await call('POST', bankOf('ETB'), tigist.token, { back: true })).status, 200);
  assert.deepEqual(file().waiting, {});
  assert.equal(file().bank.ETB.value.account, '0000 0000 2222');
});

test('a confirmed change is told at once to every other manager and the accountant, without any number', async () => {
  const words = (m) => `${m.subject} ${m.body.split('\r\n\r\n').slice(1).join(' ')}`;
  // typed twice within ten minutes: the "waits" email is held back, the "changed" email is not
  await settle(); smtp.clear();
  for (const [bank, who, others] of [[OLD, selam, ['meron', 'tigist']], [NEW, meron, ['selam', 'tigist']]]) {
    const w = (await call('POST', bankOf('ETB'), tigist.token, { bank })).waiting.ETB;
    const r = await call('POST', `${bankOf('ETB')}/answer`, who.token, { id: w.id, confirm: true, four: lastFour(bank.account) });
    assert.deepEqual([r.status, r.mail], [200, 'told']);
    await settle();
    const told = smtp.mails.filter((m) => /Bank details for ETB were changed/.test(m.subject));
    assert.deepEqual(told.map((m) => m.to[0]).sort(), others.map((n) => `${n}@example.com`), 'everybody but the one who confirmed');
    for (const m of told) {
      assert.match(words(m), /quotes in Ethiopian birr \(ETB\)[\s\S]*Typed in by Tigist \(tigist@example\.com\)\. Confirmed by (Selam|Meron) \((selam|meron)@example\.com\) on \d{1,2} \w+ \d{4}[\s\S]*If you did not expect this, look at Tax and bank details now and tell the company owner\./);
      assert.doesNotMatch(words(m), /0000|1111|2222|Example Bank|Example Trading/);
      assert.ok(words(m).includes(`/team/${m.to[0].startsWith('tigist') ? 'accountant' : 'manager'}/#taxbank`), 'the link opens their own page');
    }
    smtp.clear();
  }
  // a refusal changes nothing on quotes, so it is told to nobody by email
  const w = (await call('POST', bankOf('ETB'), tigist.token, { bank: OLD })).waiting.ETB;
  assert.equal((await call('POST', `${bankOf('ETB')}/answer`, selam.token, { id: w.id, confirm: false })).mail, undefined);
  await settle();
  assert.equal(smtp.mails.filter((m) => /were changed/.test(m.subject)).length, 0);
});

test('the answer to a confirmation never waits for the email: a dead mail server is logged, and with nobody else there the page is told', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-taxbank-mail-')), errors = [], store = new Map(), routes = {};
  const app2 = { get() {}, post: (p, ...fns) => { routes[p] = fns.at(-1); } }, pass = (_q, _s, next) => next();
  const selam2 = { id: 's', name: 'Selam', role: 'manager', email: 'selam@example.com' }, meron2 = { id: 'm', name: 'Meron', role: 'manager', email: 'meron@example.com' };
  let people = { accountants: [], managers: [selam2, meron2] }, send = () => Promise.reject(new Error('refused'));
  registerTaxAndBank(app2, { dataDir: dir, readJsonFile: (f, d) => store.get(f) ?? d, writeJsonFile: (f, v) => { store.set(f, JSON.parse(JSON.stringify(v))); return true; }, audit() {}, logError: (w, e, more) => errors.push([w, e.message, more.member]), roleAuth: () => pass, teamAuth: pass, accountsPeople: () => people, sendEmail: (...a) => send(...a), loadEmailConfig: () => ({ smtpUser: 'u', smtpPassword: 'p' }), makeRateLimiter: () => pass });
  const post = (p, user, body) => new Promise((done) => { const res = { status() { return res; }, set() {}, json: done }; routes[p]({ params: { currency: 'ETB' }, body, user, headers: {} }, res); });
  const change = async (bank) => (await post('/api/team/tax-and-bank/bank/:currency', selam2, { bank })).waiting.ETB.id, answer = (id, four) => post('/api/team/tax-and-bank/bank/:currency/answer', meron2, { id, confirm: true, four });
  assert.equal((await answer(await change(OLD), '1111')).mail, 'none', 'and the page is told the truth (SEC-31)');
  await settle();
  assert.deepEqual(errors.at(-1), ['bank_details_mail_failed', 'refused', 's'], 'a failure is in the error log');
  send = () => new Promise(() => {}); // a mail server that never answers
  assert.equal((await answer(await change(NEW), '2222')).mail, 'going', 'the page waits a moment for it, and no longer');
  const id = await change(OLD);
  people = { accountants: [], managers: [meron2] };
  assert.equal((await answer(id, '1111')).mail, 'nobody', 'the one who typed it in is gone, and there is no accountant');
});

test('taking details off quotes is a change like any other', async () => {
  assert.equal((await call('POST', bankOf('EUR'), tigist.token, { remove: true })).status, 409, 'there are none');
  assert.equal((await call('POST', bankOf('USD'), tigist.token, { bank: NEW })).status, 409, 'the same as in force');
  const r = await call('POST', bankOf('USD'), tigist.token, { remove: true });
  assert.deepEqual([r.status, r.waiting.USD.value, r.bank.USD.value.account], [200, null, '0000 0000 2222']);
  const ok = await call('POST', `${bankOf('USD')}/answer`, meron.token, { id: r.waiting.USD.id, confirm: true, four: '2222' });
  assert.deepEqual([ok.status, ok.bank.USD, ok.mail], [200, null, 'told']);
  // and back again for the tests below
  const w = (await call('POST', bankOf('USD'), tigist.token, { bank: OLD })).waiting.USD;
  assert.equal((await call('POST', `${bankOf('USD')}/answer`, meron.token, { id: w.id, confirm: true, four: '1111' })).status, 200);
});

test('the tax form: the rate only with a registration, and what cannot be right is refused with words', async () => {
  const save = (tax) => call('POST', ALL, tigist.token, { tax });
  for (const [tax, field] of [[{ registered: true, rate: '0' }, 'rate'], [{ registered: true, rate: '100' }, 'rate'], [{ registered: true, rate: '12.345' }, 'rate'], [{ registered: true, rate: 'ten' }, 'rate'], [{ registered: true, rate: ['12'] }, 'rate'], [{ registered: true, rate: { a: 1 } }, 'rate'],
    [{ registered: 'yes' }, 'registered'], [{ registered: true, taxNumber: ['0000000000'] }, 'taxNumber'], [{ registered: true, taxNumber: '12<b>' }, 'taxNumber'], [[], 'registered'], ['x', 'registered'], [null, 'registered']]) {
    const r = await save(tax);
    assert.deepEqual([r.status, r.field], [400, field], JSON.stringify(tax));
  }
  const ok = await save({ registered: true, rate: '12,5', taxNumber: '0000 000 333' });
  assert.deepEqual([ok.status, ok.changed, ok.tax.rate, ok.tax.taxNumber, ok.tax.by], [200, true, 12.5, '0000 000 333', 'Tigist']);
  assert.deepEqual((await call('GET', '/api/team/quote-terms', hana.token)), { status: 200, vat: { registered: true, rate: 12.5 } }, 'the teams get the rate and nothing else');
  assert.equal((await save({ registered: true, rate: '12.5', taxNumber: '0000 000 333' })).changed, false);
  assert.equal((await save({ registered: false, rate: '12.5', taxNumber: '0000 000 333' })).tax.rate, null, 'no registration, no rate');
  for (const [bank, field] of [[{ ...OLD, account: '' }, 'account'], [{ ...OLD, account: '0000' }, 'account'], [{ ...OLD, account: ['0000 0000'] }, 'account'], [{ ...OLD, bank: { a: 1 } }, 'bank'], [{ ...OLD, swift: 'ABC' }, 'swift'], [{ ...OLD, name: '中文' }, 'name'], [{ ...OLD, bank: 'x'.repeat(81) }, 'bank'], [[OLD], 'bank'], ['x', 'bank'], [undefined, 'bank']]) {
    const r = await call('POST', bankOf('EUR'), tigist.token, { bank });
    assert.deepEqual([r.status, r.field], [400, field], JSON.stringify(bank));
  }
  for (const c of ['__proto__', 'constructor', 'GBP']) assert.equal((await call('POST', bankOf(c), tigist.token, { bank: OLD })).status, 404, c);
  for (const body of [{}, { id: ['x'], confirm: true }, { id: 'x', confirm: 'yes' }]) assert.equal((await call('POST', `${bankOf('EUR')}/answer`, selam.token, body)).status, 400);
  assert.deepEqual(bankLines(checkBank({ ...OLD, swift: 'exam plex' }).value), [['Bank', 'Example Bank'], ['Branch', 'Example Branch'], ['Name on the account', 'Example Trading'], ['Account number', '0000 0000 1111'], ['SWIFT code', 'EXAMPLEX']]);
  assert.equal(checkTax({}).value.registered, null);
  assert.equal(lastFour('ET00 0000-12 34'), '1234');
});

test('the logs name who and when, with the last four digits at most', async () => {
  const audit = fs.readFileSync(path.join(tmp, 'admin-audit.log'), 'utf8').split('\n').filter((l) => /tax_details|bank_details/.test(l));
  for (const e of ['tax_details_saved', 'bank_details_typed', 'bank_details_confirmed', 'bank_details_refused', 'bank_details_taken_back', 'bank_details_own_confirm_refused']) assert.ok(audit.some((l) => l.includes(e)), e);
  const page = (await call('GET', ALL, meron.token)).log, shown = (await call('GET', '/api/admin/activity', admin)).items.filter((x) => /bank details|tax details/.test(x.text));
  assert.ok(page.length >= 8 && shown.length >= 8);
  assert.ok(page.some((x) => x.by === 'Meron' && /USD: confirmed the bank details of Tigist, account ending in 1111/.test(x.text)), JSON.stringify(page.slice(0, 5)));
  assert.ok(shown.some((x) => /^Meron confirmed the bank details for USD, account ending in 1111, typed in by Tigist$/.test(x.text)), JSON.stringify(shown.slice(0, 5)));
  for (const t of [...audit, ...page.map((x) => x.text), ...shown.map((x) => x.text)]) assert.doesNotMatch(t, /0000|Example Bank|Example Trading/, t);
});

test('the made-up numbers are in no answer but the page of the accountant and the manager, and the quote itself', async () => {
  // plain values that stand out, in force for every currency, and the tax number
  const tax = '0000 7777 7777', account = 'ACCT 8888 8888', bank = { bank: 'Example Bank Findme', branch: '', name: 'Findme Example Trading', account, swift: 'FINDMEXX' };
  assert.equal((await call('POST', ALL, tigist.token, { tax: { registered: true, rate: '12.5', taxNumber: tax } })).status, 200);
  for (const c of ['USD', 'EUR', 'ETB']) {
    const w = (await call('POST', bankOf(c), tigist.token, { bank })).waiting[c];
    assert.equal((await call('POST', `${bankOf(c)}/answer`, meron.token, { id: w.id, confirm: true, four: '8888' })).status, 200);
  }
  await call('POST', bankOf('USD'), tigist.token, { bank: { ...bank, account: 'ACCT 9999 9999' } }); // and one that waits
  await call('POST', '/api/inquiry', null, { name: 'Test Buyer', email: 'buyer@example.com', message: 'A price, please.', product: 'Pizza boxes', line: 'pack' });
  const lead = JSON.parse(fs.readFileSync(path.join(tmp, 'inquiries.json'), 'utf8'))[0];
  const quote = (await call('POST', `/api/team/inquiries/${lead.id}/quote`, hana.token, { quote: { currency: 'ETB', vat: 'none', items: [{ item: 'Pizza boxes', qty: 1, unit: 'pieces', price: 1 }] } })).inquiry.quote;
  await call('POST', '/api/admin/ai-access', admin, { enabled: true });
  const key = (await call('POST', '/api/admin/ai-access/keys', admin, { name: 'A made-up reader' })).key;
  assert.equal((await ask('GET', '/api/ai/log?days=30', key)).status, 200, 'the AI reader reads');
  const found = (t) => /7777 ?7777|8888 ?8888|9999 ?9999|findme/i.test(t);
  const paths = app._router.stack.filter((l) => l.route?.methods.get).map((l) => l.route.path).map((p) => (p instanceof RegExp ? '/google12345678.html' : `/${String(p).replace(/^\//, '')}`.replace('/inquiries/:id', `/inquiries/${lead.id}`).replace(':number', quote.number).replace(/:\w+(\([^)]*\))?\??/g, 'x1').replace(/\*/g, 'x1')));
  const extra = ['/', '/agriculture/', '/packaging/', '/llms.txt', '/robots.txt', '/sitemap.xml', '/data/tax-and-bank.json', '/tax-and-bank.json', '/team/accountant/', '/team/manager/', '/api/team/manager/scorecard?by=month', '/api/team/manager/ai-log?days=30', '/api/ai/log?days=30', '/api/ai/history', '/api/ai/schema'];
  const seen = [];
  for (const p of [...new Set([...paths, ...extra])]) {
    for (const [who, token] of [['nobody', null], ['the admin', admin], ['packaging', hana.token], ['the manager', meron.token], ['the accountant', tigist.token], ['an AI reader', key]]) {
      if (/logout/.test(p)) continue;
      const r = await ask('GET', p, token);
      if (found(r.text) || (r.text.startsWith('%PDF') && found(pdfText(r.bytes)))) seen.push(`${p} for ${who}`);
    }
  }
  const own = ['paper', 'pdf'].flatMap((x) => ['packaging', 'the manager'].map((who) => `/api/team/inquiries/${lead.id}/quotes/${quote.number}/${x} for ${who}`));
  assert.deepEqual(seen.sort(), [...own, `${ALL} for the manager`, `${ALL} for the accountant`].sort());
  // the files: only their own one
  const files = fs.readdirSync(tmp, { recursive: true }).filter((f) => fs.statSync(path.join(tmp, f)).isFile() && found(fs.readFileSync(path.join(tmp, f), 'utf8')));
  assert.deepEqual(files, ['tax-and-bank.json']);
  assert.ok(!smtp.mails.some((m) => found(`${m.subject} ${m.body}`)), 'no email');
});
