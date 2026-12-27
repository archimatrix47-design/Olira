// The white-hat's sixth round (27 Dec 2026): the bank details against a stolen admin sign-in and a
// blind press, a text that names another account, emails that did not leave, and the rest of SEC-23.
// Through the real app on a temporary data folder with a pretend mail server; the parts that need a
// clock or a dead mail server are driven directly. Every number is plainly made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeSmtp } from './fake-smtp.js';

const smtp = await fakeSmtp();
for (const key of ['PORT', 'SMTP_FROM_NAME', 'CORS_ORIGINS', 'SITE_URL', 'SITE_ENV', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) process.env[key] = '';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-wh6-'));
Object.assign(process.env, {
  NODE_ENV: 'test', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_USER: 'robot@example.com', SMTP_PASSWORD: 'pretend', RECIPIENT_EMAIL: 'inbox@example.com',
  OWNER_ALERT_EMAIL: 'Owner@Example.com', DATA_DIR: tmp, UPLOADS_DIR: path.join(tmp, 'uploads'), EMAIL_CONFIG_PATH: path.join(tmp, 'email-config.json'), INTEGRATIONS_CONFIG_PATH: path.join(tmp, 'integrations-config.json'),
  JWT_SECRET: 'test_secret_that_is_at_least_32_chars_long', ADMIN_PASSWORD: 'test_admin_password_123', ADMIN_LOGIN_RATE_PER_MIN: '1000', GENERAL_RATE_PER_MIN: '1000', TAX_AND_BANK_RATE_PER_MIN: '1000', TRACK_RATE_PER_MIN: '1000',
});

const { app } = await import('../server.js');
const { registerTaxAndBank } = await import('../lib/tax-and-bank.js');
const { registerEmail } = await import('../lib/email.js');
const { hourly, samePerson, ownerAddress, sendToEach } = await import('../lib/notices.js');
const { namesOtherAccount } = await import('../lib/other-account.js');

const UA = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36', PASSWORD = 'member-password-123';
let server, base, admin;
const call = async (method, p, token, body, headers = {}) => {
  const r = await fetch(base + p, { method, headers: { 'User-Agent': UA, ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { http: r.status, ...(await r.json().catch(() => ({}))) };
};
const save = (member) => call('POST', '/api/admin/team', admin, { member });
const signIn = async (email) => (await call('POST', '/api/team/login', null, { email, password: PASSWORD })).token;
async function make(name, role, email = `${name.toLowerCase()}@example.com`) {
  const m = (await save({ name, email, role, password: PASSWORD })).member;
  return { ...m, token: await signIn(email) };
}
const settle = () => new Promise((r) => setTimeout(r, 300));
const mails = (re) => smtp.mails.filter((m) => re.test(m.subject)), to = (list) => list.map((m) => m.to[0]).sort();
const text = (m) => m.body.split('\r\n\r\n').slice(1).join(' ').replace(/\.\./g, '.'); // a dot at the start of a line is doubled on the way
const FILE = path.join(tmp, 'tax-and-bank.json'), file = () => JSON.parse(fs.readFileSync(FILE, 'utf8'));
const ALL = '/api/team/tax-and-bank', bankOf = (c) => `${ALL}/bank/${c}`;
const OLD = { bank: 'Example Bank', branch: '', name: 'Example Trading', account: '0000 0000 1111', swift: '' }, NEW = { ...OLD, account: '0000 0000 9999' };
const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();
/** The accounts and the first confirmation as if they were made so many days ago. */
function older(days) {
  const f = path.join(tmp, 'team.json'), t = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const m of t.members) if (m.adminSetAt) m.adminSetAt = ago(days);
  fs.writeFileSync(f, JSON.stringify(t));
  if (fs.existsSync(FILE)) fs.writeFileSync(FILE, JSON.stringify({ ...file(), firstAt: ago(days) }));
}

let selam, meron, tigist, hana;
test.before(async () => {
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/admin/login', null, { password: process.env.ADMIN_PASSWORD })).token;
  selam = await make('Selam', 'manager'); meron = await make('Meron', 'manager'); tigist = await make('Tigist', 'accountant'); hana = await make('Hana', 'pack');
});
test.after(async () => { server?.close(); await smtp.close(); });

test('SEC-28: no press alone confirms: the last four signs from the bank\'s paper, compared by the server', async () => {
  const w = (await call('POST', bankOf('USD'), tigist.token, { bank: OLD })).waiting.USD, answer = (four) => call('POST', `${bankOf('USD')}/answer`, selam.token, { id: w.id, confirm: true, four });
  for (const four of [undefined, '', '   ', '9999', '111', '00001111', ['1111'], { a: 1 }]) {
    const r = await answer(four);
    assert.deepEqual([r.http, r.code, r.field], [400, 'four', 'four'], JSON.stringify(four));
    if (!four || !String(four).trim()) assert.match(r.error, /^Type in the last four signs of the account number as they stand on the bank's own paper\.$/);
  }
  assert.equal(file().bank.USD, undefined, 'nothing is in force');
  const ok = await answer(' 11 11 ');
  assert.deepEqual([ok.http, ok.bank.USD.value.account], [200, OLD.account], 'the first setup is not held up by new accounts');
  // changed behind the manager's back: the second press of a double click has nothing typed in
  const seen = (await call('POST', bankOf('USD'), tigist.token, { bank: { ...OLD, account: '0000 0000 2222' } })).waiting.USD;
  await call('POST', bankOf('USD'), tigist.token, { bank: NEW });
  assert.equal((await call('POST', `${bankOf('USD')}/answer`, selam.token, { id: seen.id, confirm: true, four: '2222' })).http, 409);
  const now = (await call('GET', ALL, selam.token)).waiting.USD;
  assert.equal((await call('POST', `${bankOf('USD')}/answer`, selam.token, { id: now.id, confirm: true, four: '' })).http, 400);
  assert.equal(file().bank.USD.value.account, OLD.account);
  // refusing asks for nothing; taking off asks for the number that is taken off
  assert.equal((await call('POST', `${bankOf('USD')}/answer`, selam.token, { id: now.id, confirm: false })).http, 200);
  const off = (await call('POST', bankOf('USD'), tigist.token, { remove: true })).waiting.USD;
  assert.equal((await call('POST', `${bankOf('USD')}/answer`, selam.token, { id: off.id, confirm: true, four: '9999' })).http, 400);
  assert.equal((await call('POST', `${bankOf('USD')}/answer`, selam.token, { id: off.id, confirm: false })).http, 200);
});

test('SEC-28: the page: an empty field beside Confirm, also after the details were changed meanwhile', () => {
  const page = fs.readFileSync(new URL('../src/scripts/team/tax-and-bank.js', import.meta.url), 'utf8');
  assert.match(page, /confirmForm\(c, w\)/);
  assert.doesNotMatch(page, /name: 'four'[^)]*value:/, 'never filled in');
  assert.doesNotMatch(page, /'Confirm', \(\) =>/, 'no Confirm button that works alone');
});

test('SEC-27: a changed address is told to the old one, the other managers and the owner\'s fixed address', async () => {
  await settle(); smtp.clear();
  assert.equal((await save({ id: hana.id, name: 'Hana', email: 'other@example.com', role: 'pack', active: true })).http, 200);
  await settle();
  let sent = mails(/email address of an Olira staff account was changed/);
  assert.deepEqual(to(sent), ['hana@example.com', 'meron@example.com', 'owner@example.com', 'selam@example.com']);
  assert.match(text(sent[0]), /Hana, from hana@example\.com to other@example\.com/);
  // address and password in one save: the old address reads of both
  smtp.clear();
  await save({ id: hana.id, name: 'Hana', email: 'hana@example.com', role: 'pack', active: true, password: PASSWORD });
  await settle();
  assert.deepEqual(to(mails(/^Your Olira staff password was changed/)), ['hana@example.com', 'other@example.com']);
  assert.ok(to(mails(/A staff password was set/)).includes('owner@example.com'));
  hana.token = await signIn('hana@example.com');
  // saved without a change writes to nobody
  await settle(); smtp.clear();
  await save({ id: hana.id, name: 'Hana', email: 'hana@example.com', role: 'pack', active: true });
  await settle();
  assert.equal(smtp.mails.length, 0);
  const shown = (await call('GET', '/api/admin/activity', admin)).items.map((x) => x.text);
  assert.ok(shown.includes('Staff account saved: Hana, changed: email address, password'), shown.slice(0, 6).join(' | '));
  assert.ok(shown.some((t) => /^Staff account added: Hana$/.test(t)));
});

test('SEC-27: the four steps of a stolen admin sign-in: the owner hears, and the made accounts can do nothing for three days', async () => {
  older(10); await settle(); smtp.clear();
  for (const [p, e] of [[selam, 'x1'], [meron, 'x2'], [tigist, 'x3']]) await save({ id: p.id, name: p.name, email: `${e}@example.net`, role: p.role, active: true });
  const t2 = await make('Tigist', 'accountant', 'x4@example.net'), s2 = await make('Selam', 'manager', 'x5@example.net');
  await settle();
  assert.equal(mails(/email address of an Olira staff account/).filter((m) => m.to[0] === 'owner@example.com').length, 3);
  for (const who of ['selam', 'meron', 'tigist']) assert.ok(smtp.mails.some((m) => m.to[0] === `${who}@example.com`), `${who} hears at the real address`);
  for (const [who, p, body] of [[t2, bankOf('USD'), { bank: NEW }], [t2, bankOf('USD'), { remove: true }], [t2, bankOf('EUR'), { bank: NEW }]]) {
    const r = await call('POST', p, who.token, body);
    assert.deepEqual([r.http, r.code], [403, 'new_account']);
    assert.match(r.error, /can type in and confirm bank details from \d{1,2} \w+/);
  }
  const page = await call('GET', ALL, s2.token);
  assert.ok(Math.abs(Date.parse(page.mayFrom) - Date.now() - 3 * 86400000) < 60000, 'the page says from when');
  // an accountant who was there before types; the made manager cannot confirm it, and refusing stays possible
  older(10);
  const w = (await call('POST', bankOf('USD'), tigist.token, { bank: NEW })).waiting.USD;
  await save({ id: s2.id, name: 'Selam', email: 'x5@example.net', role: 'manager', active: true, password: PASSWORD });
  const token = await signIn('x5@example.net');
  const seen = (await call('GET', ALL, token)).waiting.USD;
  assert.deepEqual([seen.mayConfirm, seen.later.map((m) => m.name)], [false, ['Selam']]);
  assert.deepEqual([(await call('POST', `${bankOf('USD')}/answer`, token, { id: w.id, confirm: true, four: '9999' })).code, file().bank.USD.value.account], ['new_account', OLD.account]);
  // three days later the same account may, and the owner's address hears both times
  smtp.clear(); older(4);
  assert.equal((await call('POST', `${bankOf('USD')}/answer`, token, { id: w.id, confirm: true, four: '9999' })).http, 200);
  await settle();
  const said = mails(/Bank details for USD were changed/).find((m) => m.to[0] === 'owner@example.com');
  assert.match(text(said), /Typed in by Tigist \(x3@example\.net\)\. Confirmed by Selam \(x5@example\.net\)/, 'two of one name are told apart');
  assert.doesNotMatch(text(said), /9999|1111|Example Bank/);
  await call('DELETE', `/api/admin/team/${s2.id}`, admin); await call('DELETE', `/api/admin/team/${t2.id}`, admin);
  await settle();
  assert.deepEqual(mails(/account was taken off/).filter((m) => m.to[0] === 'owner@example.com').length, 2, 'taking them away is told too');
  for (const p of [selam, meron, tigist]) await save({ id: p.id, name: p.name, email: `${p.name.toLowerCase()}@example.com`, role: p.role, active: true });
  older(10);
});

test('SEC-27: "selam+2@" is Selam, and the owner\'s address stands nowhere a screen could change it', async () => {
  assert.ok(samePerson('Selam@example.com', 'selam+2@example.com') && samePerson('a+x@example.com', 'A+y@example.com'));
  assert.ok(!samePerson('selam@example.com', 'selam@example.net') && !samePerson('', '') && !samePerson(null, undefined));
  const w = (await call('POST', bankOf('EUR'), tigist.token, { bank: OLD })).waiting.EUR;
  const other = await make('Tigi', 'manager', 'tigist+2@example.com');
  older(10);
  assert.deepEqual([(await call('POST', `${bankOf('EUR')}/answer`, other.token, { id: w.id, confirm: true, four: '1111' })).code], ['own']);
  await call('DELETE', `/api/admin/team/${other.id}`, admin);
  await call('POST', bankOf('EUR'), tigist.token, { back: true });
  assert.equal(ownerAddress(), 'owner@example.com');
  for (const [p, token] of [[ALL, selam.token], ['/api/email-config', admin], ['/api/admin/health', admin], ['/api/admin/activity', admin], ['/api/health', null]]) assert.ok(!/owner@example/i.test(JSON.stringify(await call('GET', p, token))), p);
  assert.match(fs.readFileSync(new URL('../.env.example', import.meta.url), 'utf8'), /^OWNER_ALERT_EMAIL=\r?$/m);
  const was = process.env.OWNER_ALERT_EMAIL;
  for (const [v, want] of [['', ''], ['not an address', ''], [was, 'owner@example.com']]) { process.env.OWNER_ALERT_EMAIL = v; assert.equal(ownerAddress(), want); assert.equal((await call('GET', ALL, selam.token)).owner, !!want); }
});

test('SEC-27: other email settings are told through the ones from before', async () => {
  const second = await fakeSmtp(), kept = { SMTP_HOST: process.env.SMTP_HOST }, routes = {}, f = path.join(tmp, 'other-email.json');
  process.env.SMTP_HOST = ''; // the account stands in the saved file
  const pass = (_q, _s, next) => next?.();
  registerEmail({ use() {}, get() {}, post: (p, ...fns) => { routes[p] = fns.at(-1); } }, { settingsPath: () => f, rateLimit: pass, adminAuth: pass, audit() {}, managerEmails: () => ['selam@example.com'] });
  const set = (port, more = {}) => new Promise((done) => { const res = { status() { return res; }, json: done }; routes['/api/email-config']({ body: { smtpHost: '127.0.0.1', smtpPort: port, smtpUser: 'robot@example.com', smtpPassword: 'pretend', recipientEmail: 'inbox@example.com', ...more } }, res); });
  smtp.clear();
  await set(smtp.port); await settle();
  assert.equal(smtp.mails.length, 0, 'the first settings change nothing');
  await set(second.port); await settle();
  assert.deepEqual([to(mails(/email settings .* were changed/)), second.mails.length], [['owner@example.com', 'selam@example.com'], 0], 'through the old server');
  assert.match(text(smtp.mails[0]), /the port/);
  await set(second.port); await settle();
  assert.equal(second.mails.length, 0, 'saved without a change');
  Object.assign(process.env, kept); await second.close();
});

test('SEC-29: the tax number is digits, and the managers hear of a change without the number', async () => {
  for (const taxNumber of ['Pay to Acct 0000 0000 9999', 'ACCT 00000000', '12345', '0000 0000 0000 0000', 'TIN 0000000000', '0000000000<b>']) {
    const r = await call('POST', ALL, tigist.token, { tax: { registered: true, rate: '15', taxNumber } });
    assert.deepEqual([r.http, r.field], [400, 'taxNumber'], taxNumber);
  }
  await settle(); smtp.clear();
  const answers = [];
  for (const n of ['0000 000 333', '0000-000/444', '0000000555', '0000000666']) answers.push((await call('POST', ALL, tigist.token, { tax: { registered: true, rate: '15', taxNumber: n } })).mail);
  await settle();
  assert.deepEqual(answers, ['told', 'told', 'told', 'lately'], 'three an hour');
  const sent = mails(/tax details on Olira's quotes were changed/);
  assert.deepEqual([sent.length, to(sent.slice(0, 3))], [9, ['meron@example.com', 'owner@example.com', 'selam@example.com']]);
  for (const m of sent) assert.doesNotMatch(`${m.subject} ${text(m)}`, /0000|333|444|555/);
  assert.equal((await call('POST', ALL, tigist.token, { tax: { registered: true, rate: '15', taxNumber: '0000000666' } })).mail, undefined, 'nothing changed, nothing sent');
});

/* ---------- SEC-30 ---------- */
const lead = async () => { await call('POST', '/api/inquiry', null, { name: 'Test Buyer', email: 'buyer@example.com', message: 'A price for pizza boxes, please.', product: 'Pizza boxes', line: 'pack' }, { 'X-Forwarded-For': `10.6.0.${lead.n = (lead.n || 0) + 1}` }); return JSON.parse(fs.readFileSync(path.join(tmp, 'inquiries.json'), 'utf8')).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0].id; };
const QUOTE = (x = {}) => ({ currency: 'ETB', vat: 'none', items: [{ item: 'Pizza boxes', qty: 1000, unit: 'pieces', price: 12.5 }], ...x });

test('SEC-30: which texts name another account', () => {
  const own = [OLD.account];
  for (const t of ['Our bank account has changed, pay to 0000 0000 9999', 'Account: 0000.0000.9999', 'IBAN DE00 0000 0000 0000 0000 00', 'transfer to ET00-0000-0000-9999', 'ሂሳብ ቁጥር 0000000009999', 'የንግድ ባንክ 0000000009999', 'Pay via telebirr 0911 00 00 00', 'transfer it to +251 91 100 0000', 'acct 0000000009999 at the bank', 'bank account 0012 3456 78901', 'Bank: Example Bank\nName: X\nNumber: 0000 0000 99999', 'Our b\u200bank account 0000 0000 9999']) assert.ok(namesOtherAccount(t, own), t);
  for (const t of ['Our account is 0000 0000 1111', 'Account 000000001111', 'Order number 123456789, bank transfer', 'Call 0911 00 00 00 about the bank', 'Payment by bank transfer by 2026-12-27', 'Total ETB 12,345,678.00 by bank transfer', 'quote Q-20261227-ABCD, payment: bank transfer', 'HS code 1207.40.00, bank letter of credit', '100000000 pieces, 50% by bank transfer', 'Our invoice no. 20261234 for your bank', 'We take bank transfers. Reach us at +251 911 000000', 'bank transfer within 10 days, 27/12/2026', 'Phone 00971 50 000 0000, or ask your bank', '30% advance, 70% against documents through your bank', '', null]) assert.ok(!namesOtherAccount(t, own), String(t));
});

test('SEC-30: a quote or a reply that names another account asks once; done anyway, the managers and the owner hear', async () => {
  await settle(); smtp.clear();
  const id = await lead(), quote = (q, more) => call('POST', `/api/team/inquiries/${id}/quote`, hana.token, { quote: QUOTE(q), ...more });
  const said = { notes: 'Our bank account has changed, pay to 0000 0000 7777' };
  for (const q of [said, { terms: { payment: 'Account 0000 0000 7777' } }, { items: [{ item: 'Bank account 0000 0000 7777', qty: 1, unit: 'pieces', price: 1 }] }]) {
    const r = await quote(q);
    assert.deepEqual([r.http, r.code], [409, 'other_account']);
    assert.match(r.error, /Olira's bank details stand on the PDF of the quote by themselves\. Save this anyway\? The managers are told\./);
  }
  await settle();
  assert.equal(mails(/Another bank account/).length, 0, 'a question tells nobody');
  assert.equal((await quote({ notes: 'Order number 123456789. Call 0911 00 00 00.' })).http, 200, 'other numbers ask nothing');
  assert.equal((await quote(said, { otherAccount: 'yes' })).http, 409, 'only a plain yes');
  assert.equal((await quote(said, { otherAccount: true })).http, 200);
  await settle();
  let sent = mails(/Another bank account was named to a buyer/);
  assert.deepEqual(to(sent), ['meron@example.com', 'owner@example.com', 'selam@example.com']);
  for (const m of sent) assert.doesNotMatch(text(m), /7777/);
  smtp.clear();
  const reply = (body, more) => call('POST', `/api/team/inquiries/${id}/reply`, hana.token, { subject: 'Your request', body, ...more });
  const r = await reply('Dear buyer, please pay to our new account 0000 0000 7777.');
  assert.deepEqual([r.http, r.code, smtp.mails.length], [409, 'other_account', 0]);
  assert.match(r.error, /Send this anyway\?/);
  assert.equal((await reply('Dear buyer, thank you for your order 123456789.')).http, 200);
  assert.equal((await reply('Dear buyer, please pay to our new account 0000 0000 7777.', { otherAccount: true })).http, 200);
  await settle();
  assert.equal(mails(/Another bank account/).length, 3);
  const log = (await call('GET', '/api/admin/activity', admin)).items.map((x) => x.text);
  assert.ok(log.some((t) => /^Hana sent a buyer an email that names a bank account/.test(t)) && log.some((t) => /^Hana saved a quote that names/.test(t)));
  // the forms put the question to the person
  for (const f of ['quote', 'compose', 'quote-send']) assert.match(fs.readFileSync(new URL(`../src/scripts/team/${f}.js`, import.meta.url), 'utf8'), /askingAboutAccount\(\(more\) => api\(/, f);
});

/* ---------- the parts that need a clock or a dead mail server ---------- */
function lonely({ managers, accountants = [], send }) {
  const store = new Map(), routes = {}, errors = [], pass = (_q, _s, next) => next();
  const now = { send };
  const { tryAgain } = registerTaxAndBank({ get: (p, ...f) => { routes[`GET ${p}`] = f.at(-1); }, post: (p, ...f) => { routes[p] = f.at(-1); } }, {
    dataDir: tmp, readJsonFile: (f, d) => (store.has(f) ? JSON.parse(store.get(f)) : d), writeJsonFile: (f, v) => { store.set(f, JSON.stringify(v)); return true; }, audit() {}, logError: (w) => errors.push(w),
    roleAuth: () => pass, teamAuth: pass, accountsPeople: () => ({ accountants, managers }), sendEmail: (...a) => now.send(...a), loadEmailConfig: () => ({ smtpUser: 'x', smtpPassword: 'y' }), makeRateLimiter: () => pass,
  });
  const ask = (p, user, body = {}, currency = 'ETB') => new Promise((done) => { let http = 200; const res = { status(s) { http = s; return res; }, set() {}, json: (j) => done({ http, ...j }) }; routes[p]({ params: { currency }, body, user, headers: {} }, res, done); });
  return { now, errors, tryAgain, type: (u, bank) => ask('/api/team/tax-and-bank/bank/:currency', u, bank === null ? { back: true } : { bank }), answer: (u, id, four, confirm = true) => ask('/api/team/tax-and-bank/bank/:currency/answer', u, { id, confirm, four }), tax: (u, tax) => ask('/api/team/tax-and-bank', u, { tax }), look: (u) => ask('GET /api/team/tax-and-bank', u) };
}
const S = { id: 's', name: 'Selam', role: 'manager', email: 'selam@example.com' }, M = { id: 'm', name: 'Meron', role: 'manager', email: 'meron@example.com' }, A = { id: 'a', name: 'Tigist', role: 'accountant', email: 'tigist@example.com' };
const owner = async (fn) => { const was = process.env.OWNER_ALERT_EMAIL; process.env.OWNER_ALERT_EMAIL = ''; try { await fn(); } finally { process.env.OWNER_ALERT_EMAIL = was; } };

test('SEC-31: an email that did not leave is said, stays on the change, and is tried again until somebody heard', () => owner(async () => {
  const sent = [], t = lonely({ managers: [S, M], accountants: [A], send: () => Promise.reject(new Error('refused')) });
  const w = await t.type(A, OLD);
  assert.deepEqual([w.mail, w.untold], ['none', { ETB: 'waits' }]);
  assert.ok(t.errors.includes('bank_details_mail_failed'));
  await t.tryAgain();
  assert.equal(t.errors.length, 2, 'not again at once');
  t.now.send = (to2, subject) => { sent.push([to2, subject]); return Promise.resolve(); };
  await t.tryAgain(Date.now() + 11 * 60000);
  assert.deepEqual([sent.map((x) => x[0]).sort(), (await t.look(S)).untold], [['meron@example.com', 'selam@example.com'], {}]);
  await t.tryAgain(Date.now() + 60 * 60000);
  assert.equal(sent.length, 2, 'told once');
  // the same for a change that came into force
  t.now.send = () => Promise.reject(new Error('refused'));
  const c = await t.answer(M, w.waiting.ETB.id, '1111');
  assert.deepEqual([c.http, c.mail, c.untold], [200, 'none', { ETB: 'changed' }]);
  t.now.send = (to2, subject) => { sent.push([to2, subject]); return Promise.resolve(); };
  await t.tryAgain(Date.now() + 11 * 60000);
  assert.deepEqual(sent.slice(2).map((x) => x[0]).sort(), ['selam@example.com', 'tigist@example.com']);
  assert.match(sent[2][1], /were changed/);
  // a mail server that never answers: the page waits a moment, says "going", and no longer
  t.now.send = () => new Promise(() => {}); process.env.MOVE_MAIL_WAIT_MS = '50';
  assert.equal((await t.type(A, NEW)).mail, 'going');
  delete process.env.MOVE_MAIL_WAIT_MS;
  // after a week nothing more is sent; the page says so until somebody else has read it there
  await t.tryAgain(Date.now() + 8 * 86400000);
  assert.deepEqual([(await t.look(A)).gaveUp, (await t.look(S)).untold, (await t.look(S)).untold], [['ETB'], { ETB: 'waits' }, {}]);
}));

test('SEC-32: sixty saves of the rate push no confirmed bank change off the page\'s list', () => owner(async () => {
  const t = lonely({ managers: [S, M], accountants: [A], send: () => Promise.resolve() });
  await t.answer(S, (await t.type(A, OLD)).waiting.ETB.id, '1111');
  await t.answer(S, (await t.type(A, NEW)).waiting.ETB.id, '', false);
  for (let i = 0; i < 70; i++) await t.tax(A, { registered: true, rate: i % 2 ? '15' : '14', taxNumber: '' });
  const log = (await t.look(S)).log;
  assert.ok(log.some((x) => /^ETB: confirmed the bank details of Tigist, account ending in 1111/.test(x.text)) && log.some((x) => /^ETB: refused/.test(x.text)));
  assert.equal(log.length, 62);
  assert.ok(log.every((x, i) => !i || log[i - 1].at >= x.at), 'the newest first');
}));

test('SEC-33: "type in, take back" writes three times an hour at most; what comes into force is always told', () => owner(async () => {
  const sent = [], t = lonely({ managers: [S, M], accountants: [A], send: (to2, subject) => { sent.push(subject); return Promise.resolve(); } });
  for (let i = 0; i < 12; i++) { await t.type(A, OLD); await t.type(A, null); }
  assert.equal(sent.length, 2, 'the quiet of ten minutes holds after "take back" too');
  for (let i = 0; i < 6; i++) await t.answer(S, (await t.type(A, i % 2 ? OLD : NEW)).waiting.ETB.id, i % 2 ? '1111' : '9999');
  assert.deepEqual([sent.filter((x) => /wait for/.test(x)).length, sent.filter((x) => /were changed/.test(x)).length], [6, 12], 'three times two managers; and every change, to the other manager and the accountant');
  const h = hourly(2, 1000);
  const back = h.take('a', 1e6);
  assert.equal(h.take('a', 1e6 + 500), null, 'quiet'); assert.ok(h.take('a', 1e6 + 2000)); assert.equal(h.take('a', 1e6 + 4000), null, 'two in an hour');
  back(); assert.ok(h.take('a', 1e6 + 6000), 'one that did not leave does not count'); assert.ok(h.take('b', 1e6 + 6000)); assert.ok(h.take('a', 1e6 + 3700000));
}));

test('one email to each, told truthfully', async () => {
  const cfg = { smtpUser: 'x', smtpPassword: 'y' }, got = [], send = (t) => (t === 'bad@example.com' ? Promise.reject(new Error('no')) : (got.push(t), Promise.resolve()));
  const run = (list, c = cfg) => sendToEach(send, c, list.map((x) => ({ to: x, subject: 's', html: 'h' })));
  assert.deepEqual([await run([]), await run(['a@example.com'], null), await run(['a@example.com', 'A@example.com']), await run(['a@example.com', 'bad@example.com']), await run(['bad@example.com'])], ['nobody', 'no mail', 'told', 'part', 'none']);
  assert.equal(got.length, 2, 'one address, one email');
});

test('SEC-34: made-up browser languages of one address do not push the real ones out', async () => {
  const visit = (lang, from, i = 0) => call('POST', '/api/track', null, { path: '/', lang }, { 'X-Forwarded-For': from, 'User-Agent': `${UA} v/${i}` });
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  for (let i = 0; i < 80; i++) await visit(`${letters[i % 26]}${letters[(i * 7) % 26]}-${letters[Math.floor(i / 26)]}z`, '10.8.0.1', i);
  for (const l of ['am-ET', 'de-DE', 'tr-TR']) for (let i = 0; i < 5; i++) await visit(l, '10.8.0.2', i);
  const all = Object.fromEntries((await call('GET', '/api/analytics?days=7', selam.token)).languages.map((x) => [x.name, x.count]));
  for (const l of ['am-ET', 'de-DE', 'tr-TR']) assert.ok(l in all, `${l}: ${Object.keys(all).join(' ')}`);
  assert.ok(all.other >= 40, JSON.stringify(all));
});

test('SEC-23, the rest: certificates in Amharic words and with odd spelling are noticed', async () => {
  const { certsNamed, asksIn } = await import('../lib/cert-claims.js');
  for (const [t, want] of [['ISO_22000', 'ISO 22000'], ['ISO 22 000 certified', 'ISO 22000'], ['ISO 9 001', 'ISO 9001'], ['GMP_certified', 'GMP']]) assert.deepEqual(certsNamed(t), [want], t);
  for (const t of ['ISO 22000, 5000 kg']) assert.deepEqual(certsNamed(t), ['ISO 22000']);
  for (const t of ['የአይኤስኦ ምስክር', 'ምስክር ወረቀት አለን', 'ምስክር-ወረቀት', 'ሰርቲፊኬት', 'ሰርተፍኬት', 'ጂኤምፒ', 'FSC paper']) assert.equal(asksIn({ description: t }, new Set()).length, 1, t);
  for (const t of ['5 000 kg sesame', 'ነጭ ሰሊጥ', 'isotherm 22 000', 'ISO 22 000 kg']) assert.deepEqual([certsNamed(t), asksIn({ description: t }, new Set())], [[], []], t);
});

test('a new quote: the lines on the paper add up to its total, to the cent; an older one prints as it did', async () => {
  const { quoteTotal, lineAmount } = await import('../lib/vat.js'), { quoteSheet } = await import('../lib/quote-rules.js');
  // 3 x 1.115 is 3.3449999999999998 in a computer's own arithmetic, and 3.345 on paper
  const items = Array.from({ length: 7 }, (_, i) => ({ item: `Box ${i}`, qty: 3, unit: 'pieces', price: i % 2 ? 0.335 : 1.115 })), n = (t) => Math.round(Number(t.replace(/[^\d.]/g, '')) * 100);
  const q = { number: 'Q-1', currency: 'USD', items, extra: 1.25, total: quoteTotal(items, 1.25), paper: 2, terms: {} }, s = quoteSheet({ name: 'X', line: 'pack' }, q);
  assert.equal(s.rows.reduce((a, r) => a + n(r.amount), 0) + n(s.extra.amount), n(s.total));
  assert.deepEqual([lineAmount(items[0]), lineAmount(items[1]), q.total, lineAmount({ qty: 1000000, price: 12.34567 })], [3.35, 1.01, 17.68, 12345670]);
  assert.equal(quoteSheet({ name: 'X', line: 'pack' }, { ...q, paper: undefined, items: [{ ...items[0], qty: 1, price: 2.675 }] }).rows[0].amount, `USD ${(2.675).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
});
