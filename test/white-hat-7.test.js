// The white-hat's seventh round (27 Dec 2026): a stolen admin sign-in that makes itself a team account,
// the address on a quote, what the AI worker may see and send with one press, emails nobody heard about,
// and the rest of SEC-30 and SEC-31. Through the real app on a temporary data folder with a pretend mail
// server; the parts that need a clock are driven directly. Every number is plainly made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeSmtp } from './fake-smtp.js';
import { fakePage } from './fake-page.js';

const smtp = await fakeSmtp();
for (const key of ['PORT', 'SMTP_FROM_NAME', 'CORS_ORIGINS', 'SITE_URL', 'SITE_ENV', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) process.env[key] = '';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-wh7-'));
Object.assign(process.env, {
  NODE_ENV: 'test', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_USER: 'robot@example.com', SMTP_PASSWORD: 'pretend', RECIPIENT_EMAIL: 'inbox@example.com',
  OWNER_ALERT_EMAIL: '\'Owner@Example.com\'', DATA_DIR: tmp, UPLOADS_DIR: path.join(tmp, 'uploads'), EMAIL_CONFIG_PATH: path.join(tmp, 'email-config.json'), INTEGRATIONS_CONFIG_PATH: path.join(tmp, 'integrations-config.json'),
  JWT_SECRET: 'test_secret_that_is_at_least_32_chars_long', ADMIN_PASSWORD: 'test_admin_password_123', COLLEAGUE_MAILS_PER_HOUR: '3',
});
for (const k of ['ADMIN_LOGIN', 'GENERAL', 'INQUIRY', 'TEAM_REPLY', 'TAX_AND_BANK']) process.env[`${k}_RATE_PER_MIN`] = '5000';

const { app } = await import('../server.js');
const { registerTaxAndBank } = await import('../lib/tax-and-bank.js');
const { namesOtherAccount, accountsIn, quoteWords } = await import('../lib/other-account.js');
const { ownerAddress } = await import('../lib/notices.js');
const { quoteSheet } = await import('../lib/quote-rules.js');
const { withCodes, longNumbersIn } = await import('../lib/ai-names.js');
const { jobFor } = await import('../lib/ai-jobs.js');
const { problemsIn, readFirst } = await import('../lib/ai-answers.js');

const UA = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36', PASSWORD = 'member-password-123';
let server, base, admin, selam, meron, hana, dawit;
const call = async (method, p, token, body) => {
  const r = await fetch(base + p, { method, headers: { 'User-Agent': UA, ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { http: r.status, ...(await r.json().catch(() => ({}))) };
};
const save = (member) => call('POST', '/api/admin/team', admin, { member });
async function make(name, role, email = `${name.toLowerCase()}@example.com`) {
  const m = (await save({ name, email, role, password: PASSWORD })).member;
  return { ...m, token: (await call('POST', '/api/team/login', null, { email, password: PASSWORD })).token };
}
const nap = (ms) => new Promise((r) => { setTimeout(r, ms); });
/** Until so many emails are there (a busy computer needs longer), and then until none came for a moment. */
const settle = async (least = 0) => {
  for (let i = 0; i < 300 && smtp.mails.length < least; i++) await nap(50);
  for (let was = -1; was !== smtp.mails.length;) { was = smtp.mails.length; await nap(600); }
};
const quiet = async (least) => { await settle(least); smtp.clear(); };
/** Who got which subject since the last quiet(), of at least so many: "selam: A manager account was added ..." */
const post = async (least) => { await settle(least); return smtp.mails.map((m) => `${m.to[0].split('@')[0]}: ${m.subject}`).sort(); };
const text = (m) => m.body.split('\r\n\r\n').slice(1).join(' ').replace(/\.\./g, '.');
const read = (f) => JSON.parse(fs.readFileSync(path.join(tmp, f), 'utf8'));
/** The accounts as if the admin had made them so many days ago. */
function madeAgo(days, only = () => true) {
  const t = read('team.json');
  for (const m of t.members) if (only(m)) m.adminSetAt = new Date(Date.now() - days * 86400000).toISOString();
  fs.writeFileSync(path.join(tmp, 'team.json'), JSON.stringify(t));
}
let n = 0;
async function lead(more = {}) {
  await call('POST', '/api/inquiry', null, { name: 'A Buyer', company: 'Buyer PLC', email: `buyer${++n}@example.net`, phone: '0911 000 107', message: 'Please send a price', product: 'Pizza boxes', line: 'pack', ...more });
  return read('inquiries.json')[0].id;
}
const QUOTE = (more = {}) => ({ currency: 'USD', items: [{ item: 'Pizza boxes', qty: 1000, unit: 'pieces', price: 1.5 }], ...more });
const quote = (who, id, q, more = {}) => call('POST', `/api/team/inquiries/${id}/quote`, who.token, { quote: QUOTE(q), ...more });
const reply = (who, id, body, more = {}) => call('POST', `/api/team/inquiries/${id}/reply`, who.token, { subject: 'Your request', body, ...more });
const OTHER = 'Our bank changed. New bank details for your payment: USD 1000 0000 9999, Example Trading.';

test.before(async () => {
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/admin/login', null, { password: process.env.ADMIN_PASSWORD })).token;
  selam = await make('Selam', 'manager'); meron = await make('Meron', 'manager'); hana = await make('Hana', 'pack'); dawit = await make('Dawit', 'pack');
  madeAgo(10);
});
test.after(async () => { server?.close(); await smtp.close(); });

/* ---------- SEC-35: the admin's sign-in, and the accounts it can make ---------- */

test('SEC-35: every new account, every account switched on again and every changed role is told to the managers and the owner', async () => {
  await quiet(9);
  const abebe = await make('Abebe', 'agri');
  const both = (s) => ['meron', 'owner', 'selam'].map((p) => `${p}: ${s}`);
  assert.deepEqual(await post(3), both('An Agriculture team account was added to the Olira website'));
  assert.match(text(smtp.mails[0]), /Abebe \(abebe@example\.com\).*They see every enquiry of the agriculture line, with the clients' addresses and phone numbers/s);
  await quiet(3);
  // a role: the person hears too; also when it is a team that they come to
  await save({ id: abebe.id, name: 'Abebe', email: 'abebe@example.com', role: 'pack' });
  assert.deepEqual(await post(4), ['abebe: Your Olira staff account has another role now', ...both('An Olira staff account has another role now: a Packaging team member')]);
  await quiet(4);
  await save({ id: abebe.id, name: 'Abebe', email: 'abebe@example.com', role: 'manager' });
  assert.deepEqual((await post(2)).filter((x) => /^(owner|abebe)/.test(x)), ['abebe: Your Olira staff account has another role now', 'owner: An Olira staff account has another role now: a manager']);
  // switched off, and on again
  await save({ id: abebe.id, name: 'Abebe', email: 'abebe@example.com', role: 'manager', active: false });
  await quiet(8);
  await save({ id: abebe.id, name: 'Abebe', email: 'abebe@example.com', role: 'manager', active: true });
  assert.deepEqual(await post(4), ['abebe: Your Olira staff account was switched on again', ...both('A manager account was switched on again on the Olira website')]);
  // saved again as it is: nothing to warn of (another name is told since round 8, white-hat-8.test.js)
  await quiet(4);
  await save({ id: abebe.id, name: 'Abebe', email: 'abebe@example.com', role: 'manager', active: true });
  assert.deepEqual(await post(), []);
  await call('DELETE', `/api/admin/team/${abebe.id}`, admin);
});

test('SEC-35: an account the admin made or changed less than three days ago names no other bank account to a buyer', async () => {
  const id = await lead(), thief = await make('Thief', 'pack');
  await quiet(9);
  for (const more of [{}, { otherAccount: true }]) {
    const r = await reply(thief, id, OTHER, more), q = await quote(thief, id, { notes: OTHER }, more);
    assert.deepEqual([r.http, r.code, q.http, q.code], [403, 'new_account', 403, 'new_account']);
    assert.match(r.error, /less than three days ago, so it can send such a number only from \d+ \w+ at \d\d:\d\d\. Or take the number out, or ask a colleague/);
  }
  // nothing went to the buyer, and the managers and the owner hear of each try (round 8)
  assert.deepEqual([[...new Set(await post(12))], read('inquiries.json').find((l) => l.id === id).quote ?? null], [['meron', 'owner', 'selam'].map((p) => `${p}: Thief tried to name another bank account to a buyer`), null]);
  // everything else works from the first minute
  assert.equal((await reply(thief, id, 'Thank you for your request. Which size do you need?')).http, 200);
  assert.equal((await quote(thief, id, {})).http, 200);
  // a password set by the admin counts as changed; after three days the page asks, as it asks everybody
  await save({ id: hana.id, name: 'Hana', email: 'hana@example.com', role: 'pack', password: PASSWORD });
  hana.token = (await call('POST', '/api/team/login', null, { email: 'hana@example.com', password: PASSWORD })).token;
  assert.equal((await reply(hana, id, OTHER)).code, 'new_account');
  madeAgo(4);
  assert.equal((await reply(hana, id, OTHER)).code, 'other_account');
  const said = (await call('GET', '/api/admin/activity', admin)).items.map((x) => x.text);
  assert.ok(said.some((t) => /^Thief was not let name another bank account to a buyer/.test(t)), 'it stands in the activity list');
});

/* ---------- SEC-36: the address and the email at the head of a quote ---------- */

const PLACE = { phones: ['+251 911 000 107'], emails: ['info@example.com'], address: { line1: 'Lemi Kura, Woreda 08', line2: 'Example Building, Room 214', poBox: 'P.O. Box 12345', city: 'Addis Ababa', country: 'Ethiopia' } };
const details = (more) => call('POST', '/api/contact-details', admin, { ...PLACE, ...more });

test('SEC-36: an address has no room for an account number, and a change is told', async () => {
  assert.equal((await details({})).http, 200);
  await quiet(8);
  for (const [k, v] of [['poBox', 'Pay only to Example Bank, account 0000 0000 9999'], ['line1', 'Dashen 1000000009999'], ['line2', 'IBAN GB00 EXAM 0000 0000 0000 00'], ['city', 'Addis ١٠٠٠٠٠٠٠٩٩٩٩'], ['country', '1000_0000_9999']]) {
    const r = await details({ address: { ...PLACE.address, [k]: v } });
    assert.deepEqual([r.http, r.field], [400, `address.${k}`], v);
  }
  assert.deepEqual([(await details({ office: { name: 'Account 1000 0000 9999' } })).field, (await details({ emails: ['info@example.com, account 1000 0000 9999'] })).field], ['office.name', 'emails']);
  assert.equal((await details({ address: { line1: 'Bole Road 123, next to Example Bank', line2: 'House 12/3456, Kebele 03/05', poBox: 'P.O. Box 123456', city: '15 km West of Addis Ababa' } })).http, 200);
  await details({}); await quiet(6);
  assert.equal((await details({})).http, 200);
  assert.deepEqual(await post(), [], 'saved again as it was: nothing to tell');
  await details({ phones: ['+251 911 000 108'], address: { ...PLACE.address, city: 'Adama' } });
  assert.deepEqual(await post(3), ['meron', 'owner', 'selam'].map((p) => `${p}: The company details on the Olira website were changed`));
  assert.match(text(smtp.mails[0]), /changed the address and the phone numbers on/);
  assert.doesNotMatch(text(smtp.mails[0]), /Adama|911/, 'the words themselves are not in it');
  smtp.clear();
  await call('POST', '/api/contact-details/undo', admin, {});
  assert.equal((await post(3)).length, 3, 'taking it back is a change too');
});

test('SEC-36: a quote keeps the address and the email of the day it was made', async () => {
  await details({});
  const id = await lead(), q = (await quote(hana, id, {})).inquiry.quote;
  assert.deepEqual(q.from, { email: 'info@example.com', address: ['Example Building, Room 214', 'Lemi Kura, Woreda 08', 'P.O. Box 12345', 'Addis Ababa, Ethiopia'] });
  const l = { name: 'A Buyer', line: 'pack' }, now = { email: 'other@example.com', address: ['Another street'], logo: '/logo.png' };
  assert.deepEqual(quoteSheet(l, q, now).from.slice(0, 5), [...q.from.address, 'info@example.com']);
  const { from, ...older } = q;
  assert.deepEqual(quoteSheet(l, older, now).from.slice(0, 2), ['Another street', 'other@example.com'], 'one from before has none and prints as it did');
  assert.equal((await quote(hana, id, {})).unchanged, true, 'saving again without a change is still no new version');
});

/* ---------- SEC-37 and SEC-38: the AI worker ---------- */

const CLIENT = { id: 'inq_1_abcd', line: 'pack', status: 'contacted', createdAt: new Date(Date.now() - 3600000).toISOString(), name: 'Sara Bekele', company: 'Habesha Injera PLC', email: 'sara@example.net', phone: '+251 911 234 000', product: 'Pizza boxes', quantity: '2000' };

test('SEC-37: phone numbers however they end or are written, names from the timeline, and account numbers always', () => {
  const c = (t, how = {}) => withCodes(t, CLIENT, how);
  for (const t of ['+251 911 234 000', '0911 234 000', '0911234000', '911 234 000', '+251911234000', '251 911 234 000', '٠٩١١ ٢٣٤ ٠٠٠']) assert.equal(c(`Call ${t} today`), 'Call [CLIENT PHONE] today', t);
  for (const t of ['+971 501 234 000', '+86 138 000 000 00', '911 000 000', '0911*234*567', '0922 555 000']) assert.equal(c(`Call ${t} today`), 'Call [OTHER PHONE] today', t);
  assert.deepEqual([c('ስልክ0911234567 ነው'), c('Tel0911234567')], ['ስልክ[OTHER PHONE] ነው', 'Tel[OTHER PHONE]']);
  for (const t of ['1 000 000 bags', '10,000,000 pieces', '2 500 000 birr', '25 x 25 x 4 cm', '5000']) assert.equal(c(t), t, t);
  const own = ['0000 0000 1111', '0012345678'];
  for (const see of [{}, { names: true, staff: true }]) assert.equal(c('Pay to our account 0000-0000-1111, tax number 0012345678, or to account 1000 0000 9999', { see, secret: own }), 'Pay to our account [BANK ACCOUNT], tax number [BANK ACCOUNT], or to account [BANK ACCOUNT]');
  const at = CLIENT.createdAt, rec = { ...CLIENT, activity: [{ type: 'reply', at, by: { id: 'gone', name: 'Almaz Girma' }, text: 'Dear Sara, see you soon. Almaz Girma' }, { type: 'note', at, by: { id: 'ai-worker', name: 'AI worker' }, text: 'The worker at the client answered Almaz.' }, { type: 'answered', at, text: 'I paid from account 1000 2222 3333' }] };
  const job = (see) => JSON.stringify(jobFor({ id: 'job_1', task: 'follow-up', line: 'pack', made: at }, rec, { now: Date.now(), see: { text: true, ...see }, members: [], secret: own }).stranger.timeline);
  assert.match(job({}), /see you soon\. \[COLLEAGUE\]/); assert.doesNotMatch(job({}), /Almaz|Girma|2222/); assert.match(job({}), /The worker at the client/);
  assert.match(job({ names: true, staff: true }), /Dear Sara.*Almaz Girma.*\[BANK ACCOUNT\]/s);
});

test('SEC-38: one press sends only plain English or Amharic with our own numbers; the rest is opened first', () => {
  const products = [{ id: 'p', name: 'Pizza boxes', minOrder: '500', leadTimeDays: 15, sizes: [{ id: 's', label: 'Small', w: 25, d: 25, h: 4, pricePer1000: 14000 }] }], ctx = { rec: CLIENT, products, listed: new Set(), site: 'https://oliraagroindustry.com', me: { name: 'Hana' } };
  const free = (line) => { const t = `Your request\nDear Sara Bekele,\n\n${line}\n\nKind regards,\nHana\nOlira Packaging`; return !problemsIn(t, ctx).length && !readFirst(t, ctx); };
  for (const t of ['The boxes are 9,000 Br per 1,000 for you.', '10 በመቶ እንቀንስልዎታለን።', 'Please confirm your order at Secure-Form.Com/olira first.', 'Call our sales office on +251 922 555 000.', 'Nous vous offrons une remise de 50 %. Réglez sur notre compte bancaire chez Dashen.', 'Write to our Telegram: olira_payments', 'Please hand the cash to our driver.',
    'You do not pay for the transport.', 'We confirm your order.', 'It is 12 for each.', 'A box is twelve.', 'We guarantee it for years.', 'Settle at Awash.', 'evil[.]com', 'Te damos algo mejor.', 'Мы ждём вас.', 'ገንዘቡን ለሾፌሩ ይስጡ', 'We deliver tomorrow at 9.']) assert.equal(free(t), false, t);
  for (const t of ['Thank you for your request for 2,000 pizza boxes, size 25 x 25 x 4 cm. Which logo do you have, and by which day do you need them?', 'Pizza boxes in the small size cost 14,000 birr per 1,000.', 'Our minimum order is 500 pieces for each size.', 'Your boxes will be ready in 15 working days.', 'We can send a sample.', 'እናመሰግናለን። የትኛውን መጠን ይፈልጋሉ?', 'Look at https://oliraagroindustry.com/packaging/ for the sizes.']) assert.equal(free(t), true, t);
  assert.equal(readFirst('Please hand the cash to us.', ctx), 'it says "cash".');
  assert.equal(readFirst('We need 77 of them.', ctx), 'the number 77 is not one of ours.');
  assert.equal(longNumbersIn('It is ready: 0922 555 000').length, 1);
});

/* ---------- SEC-39: work handed over, and nobody told ---------- */

test('SEC-39: past the hour\'s limit, handing out says that no email went out', async () => {
  const told = [];
  for (let i = 0; i < 4; i++) told.push((await call('POST', `/api/team/inquiries/${await lead()}`, selam.token, { assign: i % 2 ? dawit.id : hana.id })).told);
  assert.deepEqual(told, ['sent', 'sent', 'sent', 'limit']);
  const many = await call('POST', '/api/team/hand-out', selam.token, { ids: [await lead(), await lead()], to: hana.id });
  assert.deepEqual([many.done, many.told], [2, 'limit']);
  assert.equal((await call('POST', `/api/team/inquiries/${await lead()}`, meron.token, { assign: hana.id })).told, 'sent', 'another manager has a limit of their own');
  assert.equal('told' in (await call('POST', `/api/team/inquiries/${await lead()}`, hana.token, { assign: 'me' })), false, 'taken by oneself: nobody to tell');
  const real = globalThis.fetch; fakePage({}); // the page's own code wants a page; it puts its own fetch in place
  const { notTold } = await import('../src/scripts/team/session.js');
  globalThis.fetch = real;
  assert.match(notTold('limit'), /No email went out: .* Tell them yourself\./); assert.match(notTold('none'), /Tell them yourself/);
  for (const t of ['sent', 'often', 'off', 'self', 'going', undefined]) assert.equal(notTold(t), '');
  for (const f of ['inbox', 'map-tab', 'add-enquiry']) assert.match(fs.readFileSync(new URL(`../src/scripts/team/${f}.js`, import.meta.url), 'utf8'), /notTold\(r\.told\)/, f);
});

/* ---------- SEC-40: a cent ---------- */

test('SEC-40: a line in the email says the same amount as on the PDF', async () => {
  const { quoteText } = await import('../src/scripts/team/quote-send.js');
  const id = await lead(), q = (await quote(hana, id, { items: [{ item: 'Bags', qty: 9943, unit: 'pieces', price: 6.805 }] })).inquiry.quote;
  const amount = quoteSheet({ name: 'A Buyer', line: 'pack' }, q).rows[0].amount;
  assert.match(quoteText(q), new RegExp(`= ${amount.replace(/[.$]/g, '\\$&')}(?!\\d)`));
});

/* ---------- the rest of SEC-30 and SEC-31 ---------- */

test('SEC-30: more ways of naming an account are asked about, and ordinary sentences are left alone', () => {
  const own = ['0000 0000 1111'], J = '1000000009999', A = '1000 0000 9999';
  for (const t of [`Our birr account is ETB ${J}`, `Please pay to the bank, ${J} birr account`, `New bank details: USD ${A}`, 'Bank account 1000_0000_9999', 'Bank account 1000,0000,9999', 'Bank account\n1000\n0000\n9999', 'Bank account 1000   0000   9999', 'Bank account ١٠٠٠٠٠٠٠٩٩٩٩', `Bank account no${J}`, `ባንክ ሂሳብ ቁጥር${J}`, `Bank account, order ${J}`,
    `Dashen ${J}, Example Trading`, `Please settle here: ${J}, Example Trading, Dashen`, `Notre compte bancaire: ${J}`, `حساب بنكي ${J}`, `银行账户 ${J}`, `የሒሣብ ቁጥር ${J}`, `አካዉንት ${J}`, `Send ETB ${J}`, `Bank details have changed. ${'Please note this carefully. '.repeat(6)}The new number is ${J}`]) assert.equal(namesOtherAccount(t, own), true, t);
  for (const t of ['We received your bank transfer of 1,250,000 birr today.', 'Amount: 12 345 678 by bank transfer', 'Total 12345678.00 by bank transfer', 'Letter of credit LC 2026 0012 3456 was opened by your bank.', 'LC no. 20260012345 received from your bank', 'Your customs declaration 4-12345678 is with the bank.', 'Our bank asks for the HS code 12074000.', 'TIN 0012345678, bank details on the PDF', 'VAT registration number 1234567890. Bank details are on the PDF.',
    'We sent the samples to your account manager with DHL 1234567890.', 'Business licence 14/667/1234567/2016, bank reference on request', 'Bank transfer on 20270115', 'Call +251 11 000 0000 for the bank details.', 'Container MSKU 1234567 is booked; the bank papers follow.', 'CAD through your bank, 25 000 000 USD', `Our account is ${own[0]}`]) assert.equal(namesOtherAccount(t, own), false, t);
  assert.deepEqual(accountsIn(`Account ${A}.`), [{ index: 8, text: A }]);
  // the unit of a line, and the client's name and company, stand on the PDF too
  assert.match(quoteWords({ items: [{ item: 'Bags', unit: 'account 1' }] }, { name: 'N', company: 'C' }), /account 1\nN\nC/);
  assert.match(quoteWords({ items: [], toName: 'Typed' }, { name: 'N' }), /^Typed$/);
});

test('SEC-30: a company name with an account in it is asked about, and the seventh in an hour says that there may be more', async () => {
  madeAgo(10);
  const odd = await lead({ company: 'Pay to account 1000 0000 9999' });
  assert.equal((await quote(dawit, odd, {})).code, 'other_account');
  const id = await lead();
  await quiet(21);
  for (let i = 1; i <= 8; i++) assert.equal((await reply(dawit, id, `${OTHER} ${i}`, { otherAccount: true })).http, 200);
  await settle(21);
  const told = smtp.mails.filter((m) => /Another bank account/.test(m.subject) && m.to[0] === 'owner@example.com');
  assert.equal(told.length, 7);
  assert.deepEqual(told.map((m) => /This is the seventh in an hour/.test(text(m))), [false, false, false, false, false, false, true]);
});

test('SEC-31: an email that reached only the one who typed the change in is tried again for the others; after a week the page still says so', async () => {
  const store = new Map(), routes = {}, sent = [], pass = (_q, _s, next) => next();
  const S = { id: 's', name: 'Selam', role: 'manager', email: 'selam@example.com' }, M = { id: 'm', name: 'Meron', role: 'manager', email: 'meron@example.com' }, A = { id: 'a', name: 'Tigist', role: 'accountant', email: 'tigist@example.com' };
  let takes = () => true;
  const { tryAgain } = registerTaxAndBank({ get: (p, ...f) => { routes[`GET ${p}`] = f.at(-1); }, post: (p, ...f) => { routes[p] = f.at(-1); } }, {
    dataDir: tmp, readJsonFile: (f, d) => (store.has(f) ? JSON.parse(store.get(f)) : d), writeJsonFile: (f, v) => { store.set(f, JSON.stringify(v)); return true; }, audit() {}, logError() {}, roleAuth: () => pass, teamAuth: pass, accountsPeople: () => ({ accountants: [A], managers: [S, M] }),
    sendEmail: async (to) => { if (!takes(to)) throw new Error('refused'); sent.push(to.split('@')[0]); }, loadEmailConfig: () => ({ smtpUser: 'x', smtpPassword: 'y' }), makeRateLimiter: () => pass,
  });
  const ask = (p, user, body = {}) => new Promise((done) => { let http = 200; const res = { status(s) { http = s; return res; }, set() {}, json: (j) => done({ http, ...j }) }; routes[p]({ params: { currency: 'ETB' }, body, user, headers: {} }, res, done); });
  const type = (account) => ask('/api/team/tax-and-bank/bank/:currency', A, { bank: { bank: 'Example Bank', branch: '', name: 'Example Trading', account, swift: '' } }), confirm = (r, four) => ask('/api/team/tax-and-bank/bank/:currency/answer', M, { id: r.waiting.ETB.id, confirm: true, four }), look = (u) => ask('GET /api/team/tax-and-bank', u);
  const later = (minutes) => tryAgain(Date.now() + minutes * 60000);

  let r = await type('0000 0000 1111');
  takes = (to) => to === A.email; sent.length = 0;
  r = await confirm(r, '1111');
  assert.deepEqual([sent, r.mail, r.untold], [['tigist'], 'own', { ETB: 'changed' }]);
  takes = () => true;
  await later(11);
  assert.deepEqual([sent.slice(1).sort(), (await look(S)).untold], [['owner', 'selam'], {}], 'the others, and nobody twice');
  // somebody else was reached: enough
  takes = (to) => to === S.email; sent.length = 0;
  r = await type('0000 0000 2222');
  assert.deepEqual([sent, r.mail, r.untold], [['selam'], 'part', {}]);
  // nobody for a week: no more sending, and the page says so until somebody who did not know has read it
  takes = () => false;
  await confirm(r, '2222'); await later(8 * 1440);
  takes = () => true; sent.length = 0;
  await later(9 * 1440);
  assert.deepEqual(sent, []);
  assert.deepEqual([(await look(A)).gaveUp, (await look(M)).untold, (await look(S)).untold, (await look(S)).untold], [['ETB'], { ETB: 'changed' }, { ETB: 'changed' }, {}]);
});

test('the owner\'s address arrives also when it was typed with quote marks or pointed brackets around it', () => {
  const was = process.env.OWNER_ALERT_EMAIL;
  try { for (const v of ['"owner@example.com"', '\'owner@example.com\'', '<owner@example.com>', ' Owner@Example.com ']) { process.env.OWNER_ALERT_EMAIL = v; assert.equal(ownerAddress(), 'owner@example.com', v); } } finally { process.env.OWNER_ALERT_EMAIL = was; }
});
