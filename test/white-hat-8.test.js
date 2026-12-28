// The white-hat's eighth round (27 Dec 2026): the website's WhatsApp and Telegram links in the hands of one
// sign-in, a colleague renamed into a bank account, the logo on every quote, files from a new account,
// warnings the mail server did not take, account numbers in new words, and what one press may send.
// Through the real app on a temporary data folder with a pretend mail server; the clock is driven directly.
// Every number is plainly made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { fakeSmtp } from './fake-smtp.js';

const smtp = await fakeSmtp();
for (const key of ['PORT', 'SMTP_FROM_NAME', 'CORS_ORIGINS', 'SITE_URL', 'SITE_ENV', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) process.env[key] = '';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-wh8-'));
Object.assign(process.env, {
  NODE_ENV: 'test', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_USER: 'robot@example.com', SMTP_PASSWORD: 'pretend', RECIPIENT_EMAIL: 'inbox@example.com',
  OWNER_ALERT_EMAIL: '\'Owner@Example.com\'', DATA_DIR: tmp, UPLOADS_DIR: path.join(tmp, 'uploads'), EMAIL_CONFIG_PATH: path.join(tmp, 'email-config.json'), INTEGRATIONS_CONFIG_PATH: path.join(tmp, 'integrations-config.json'),
  JWT_SECRET: 'test_secret_that_is_at_least_32_chars_long', ADMIN_PASSWORD: 'test_admin_password_123', COLLEAGUE_MAILS_PER_HOUR: '3',
});
for (const k of ['ADMIN_LOGIN', 'GENERAL', 'INQUIRY', 'TEAM_REPLY', 'TAX_AND_BANK']) process.env[`${k}_RATE_PER_MIN`] = '5000';

const { app } = await import('../server.js');
const { namesOtherAccount, accountsIn, quoteWords } = await import('../lib/other-account.js');
const { ownerAddress } = await import('../lib/notices.js');
const { linkProblem } = await import('../lib/social.js');
const { registerWarnings } = await import('../lib/warnings.js');
const { readFirst } = await import('../lib/ai-answers.js');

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
  selam = await make('Selam', 'manager'); meron = await make('Meron', 'manager'); hana = await make('Hana', 'pack'); dawit = await make('Dawit', 'agri');
  madeAgo(10);
});
test.after(async () => { server?.close(); await smtp.close(); });

/* ---------- SEC-43: where the WhatsApp and the Telegram button lead ---------- */

const links = (who, body) => call('POST', '/api/team/social-links', who.token, body);
const OURS = { whatsapp: 'https://wa.me/251900000001', telegram: 'https://t.me/olira_test' }, THEIRS = 'https://wa.me/251900000009';
const everybody = (s) => ['meron', 'owner', 'selam'].map((p) => `${p}: ${s}`);

test('SEC-43: whoever changes the WhatsApp or the Telegram link, the managers and the owner get the old and the new one', async () => {
  await quiet(9);
  assert.equal((await links(hana, OURS)).http, 200);
  assert.deepEqual(await post(3), everybody('The WhatsApp and Telegram links on the Olira website were changed'));
  await quiet(3);
  assert.equal((await links(dawit, { ...OURS, whatsapp: THEIRS })).http, 200);
  assert.deepEqual(await post(3), everybody('The WhatsApp link on the Olira website was changed'));
  for (const m of smtp.mails) assert.match(text(m), /Dawit \(Agriculture team\).*WhatsApp: before https:\/\/wa\.me\/251900000001, now https:\/\/wa\.me\/251900000009.*Telegram opens https:\/\/t\.me\/olira_test/s);
  await quiet(3);
  // saved again as it is: nothing to tell. Another page alone is told too, with where the two chats lead
  assert.equal((await links(dawit, { ...OURS, whatsapp: THEIRS })).http, 200); await settle();
  assert.equal(smtp.mails.length, 0);
  assert.equal((await links(hana, { ...OURS, whatsapp: THEIRS, facebook: 'https://www.facebook.com/olira' })).http, 200);
  await settle(3);
  assert.match(text(smtp.mails[0]), /WhatsApp on the website now opens https:\/\/wa\.me\/251900000009/);
  assert.equal((await links(hana, OURS)).http, 200); // facebook left out: taken off
  assert.deepEqual((await call('GET', '/api/team/social-links', hana.token)).facebook, '');
  await quiet(6);
  // without a link the WhatsApp button calls the company's main number (lib/contact.js), and the email says so
  assert.equal((await links(hana, { ...OURS, whatsapp: '' })).http, 200); await settle(3);
  assert.match(text(smtp.mails[0]), /WhatsApp on the website now opens the main phone number of the company/);
  assert.equal((await links(hana, OURS)).http, 200); await quiet(6);
});

test('SEC-43: a link leads only to its own platform, and the form is told which one is wrong', async () => {
  for (const [key, link] of [['whatsapp', 'https://chat.example.net/x'], ['whatsapp', 'https://wa.me.example.net/251900000001'], ['whatsapp', 'https://wa.me@example.net/251900000001'], ['whatsapp', 'https://wa.me:8443/251900000001'], ['telegram', 'https://example.net/t.me/olira'], ['telegram', 'javascript:alert(1)'], ['messenger', 'https://example.net/m'], ['facebook', 'https://notfacebook.com/olira']]) {
    const r = await links(hana, { ...OURS, [key]: link });
    assert.deepEqual([r.http, r.field], [400, key], link);
  }
  assert.equal((await call('GET', '/api/team/social-links', hana.token)).whatsapp, OURS.whatsapp, 'nothing was saved');
  for (const [key, link] of [['whatsapp', 'https://api.whatsapp.com/send?phone=251900000001'], ['whatsapp', 'https://wa.me/message/ABC'], ['telegram', 'https://t.me/+AbC'], ['facebook', 'https://web.facebook.com/olira'], ['messenger', 'https://m.me/olira'], ['x', 'https://x.com/olira'], ['x', 'https://twitter.com/olira'], ['youtube', 'https://youtu.be/abc'], ['tiktok', 'https://www.tiktok.com/@olira'], ['linkedin', 'https://et.linkedin.com/company/olira'], ['instagram', 'https://instagram.com/olira'], ['whatsapp', '']]) assert.equal(linkProblem(key, link), '', link);
  for (const link of ['https://wa.me/', 'https://wa.me/0900000001', 'https://wa.me/9001']) assert.notEqual(linkProblem('whatsapp', link), '', link);
  await settle(); assert.equal(smtp.mails.length, 0);
});

test('SEC-43: an account the admin made or changed under three days ago leaves the links alone, and one from before stays as it is', async () => {
  const eden = await make('Eden', 'pack');
  await quiet(3);
  const r = await links(eden, { ...OURS, telegram: 'https://t.me/someone_else' });
  assert.deepEqual([r.http, r.code], [403, 'new_account']); assert.match(r.error, /only from \d+ \w+ at \d\d:\d\d/);
  assert.equal((await links(eden, OURS)).http, 200, 'saving without a change is no change');
  madeAgo(4, (m) => m.name === 'Eden');
  // a link from before this rule may stay, and does not stop another one from being changed
  fs.writeFileSync(path.join(tmp, 'social-links.json'), JSON.stringify({ ...OURS, facebook: 'https://olira.example.com/fb' }));
  assert.equal((await links(eden, { ...OURS, facebook: 'https://olira.example.com/fb', telegram: 'https://t.me/olira_two' })).http, 200);
  assert.equal(read('social-links.json').facebook, 'https://olira.example.com/fb');
  await quiet(3);
});

test('SEC-43: seven changes in an hour are told at once, and the last of those after them when the hour is over', async () => {
  const sent = []; let list = [], down = false, on = true;
  const w = registerWarnings(null, { dataDir: tmp, readJsonFile: () => list, writeJsonFile: (_f, l) => { list = l; return true; }, managerEmails: () => ['selam@example.com', 'Owner@example.com'], loadEmailConfig: () => (on ? { smtpUser: 'a', smtpPassword: 'b' } : null), sendEmail: async (to, subject, html) => { if (down) throw new Error('down'); sent.push({ to, subject, html }); } });
  for (let i = 1; i <= 10; i++) await w.tellManagers('links', `change ${i}`, `<p>${i}</p>`, { look: 'Look at the form.' });
  assert.equal(sent.length, 14, 'two people, seven times: the owner is written to once');
  assert.deepEqual([/seventh in an hour.*Look at the form/.test(sent[11].html), /seventh in an hour/.test(sent[13].html)], [false, true]);
  assert.deepEqual(list.map((m) => m.subject), ['change 10 (and more before it)', 'change 10 (and more before it)'], 'only the last one waits');
  await w.tryAgain(Date.now() + 50 * 60000); assert.equal(sent.length, 14, 'not before the hour is over');
  await w.tryAgain(Date.now() + 61 * 60000); assert.deepEqual([sent.length, list.length], [16, 0]);
  await w.tellManagers('other', 'another kind', '<p>x</p>', { but: 'SELAM@example.com' }); assert.equal(sent.length, 17, 'its own seven, and not to the one who did it');
  // what the mail server does not take stays, and is tried again: also one of two
  down = true; assert.deepEqual(await w.warn([{ to: 'x@example.com', subject: 's', html: 'h' }]), { left: 0, waiting: 1 });
  down = false; await w.tryAgain(Date.now() + 5 * 60000); assert.equal(list.length, 1, 'every ten minutes');
  await w.tryAgain(Date.now() + 11 * 60000); assert.deepEqual([list.length, sent.at(-1).subject], [0, 's']);
  on = false; await w.warn([{ to: 'x@example.com', subject: 'later', html: 'h' }]); assert.equal(list.length, 1, 'no mail account yet');
  await w.tryAgain(Date.now() + 8 * 86400000); assert.equal(list.length, 0, 'given up after a week');
  await w.warn(Array.from({ length: 505 }, (_, i) => ({ to: `x${i}@example.com`, subject: 's', html: 'h' })));
  assert.deepEqual([list.length, list.at(-1).to], [500, 'x504@example.com'], 'a full list keeps the newest');
});

/* ---------- SEC-42: a name and a logo that stand on every quote ---------- */

test('SEC-42: a staff name holds no account number, and another name is told and counts as a changed account', async () => {
  await quiet(0);
  for (const name of ['Pay CBE 1000000009999', 'Hana 1000 0000 9999', 'Hana ፩፪፫፬፭፮፯፰', 'Hana １００００']) assert.equal((await save({ id: hana.id, name, email: 'hana@example.com', role: 'pack' })).http, 400, name);
  assert.equal((await save({ id: hana.id, name: 'Hana 2', email: 'hana@example.com', role: 'pack' })).http, 200);
  assert.deepEqual(await post(4), ['hana: The name of your Olira staff account was changed', ...everybody('The name of an Olira staff account was changed')]);
  assert.match(text(smtp.mails.find((m) => m.to[0].startsWith('owner'))), /from Hana to Hana 2 \(hana@example\.com\)/);
  assert.equal((await links(hana, { telegram: 'https://t.me/x' })).code, 'new_account');
  await quiet(4);
  // saved without a change: nobody hears, and nothing starts again
  madeAgo(10, (m) => m.name === 'Hana 2');
  assert.equal((await save({ id: hana.id, name: 'Hana 2', email: 'hana@example.com', role: 'pack' })).http, 200);
  await settle(); assert.equal(smtp.mails.length, 0);
  assert.ok(Date.now() - Date.parse(read('team.json').members.find((m) => m.id === hana.id).adminSetAt) > 9 * 86400000);
  assert.ok(quoteWords({ by: { name: 'Pay CBE 1000000009999' } }).includes('1000000009999'), 'the name of who prepares it is among the words of a quote');
});

test('SEC-42: another logo is told on both ways it can be saved, and a file that is no picture is refused', async () => {
  const upload = async (bytes) => { const f = new FormData(); f.append('logo', new Blob([bytes], { type: 'image/png' }), 'logo.png'); const r = await fetch(`${base}/api/upload/logo`, { method: 'POST', headers: { 'User-Agent': UA, Authorization: `Bearer ${admin}` }, body: f }); return { http: r.status, ...(await r.json()) }; };
  const bad = await upload(Buffer.from('this is no picture')); assert.equal(bad.http, 400); assert.match(bad.error, /not a picture/);
  const r = await upload(await sharp({ create: { width: 40, height: 40, channels: 3, background: '#186078' } }).png().toBuffer());
  assert.equal(r.http, 200);
  assert.deepEqual(await post(3), everybody('The logo on the Olira website was changed'));
  await quiet(3);
  assert.equal((await call('POST', '/api/branding', admin, { logo: r.path, tagline: 'Another line' })).http, 200); await settle();
  assert.equal(smtp.mails.length, 0, 'the same logo, another tagline');
  assert.equal((await call('POST', '/api/branding', admin, { logo: '' })).http, 200);
  await settle(3); assert.match(text(smtp.mails[0]), /took the logo off the website/);
  await quiet(3);
});

/* ---------- SEC-35: what is left of the new account ---------- */

test('SEC-35: a new account that sends a buyer a file of its own, or is refused another bank account, is told to the managers', async () => {
  const liya = await make('Liya', 'pack'), id = await lead();
  await quiet(3);
  const add = async (who) => { const f = new FormData(); f.append('file', new Blob([await sharp({ create: { width: 30, height: 30, channels: 3, background: '#fff' } }).png().toBuffer()], { type: 'image/png' }), 'Drawing.png'); const r = await fetch(`${base}/api/team/inquiries/${id}/files`, { method: 'POST', headers: { 'User-Agent': UA, Authorization: `Bearer ${who.token}` }, body: f }); return (await r.json()).file; };
  const file = await add(liya); await quiet(0);
  assert.equal((await reply(liya, id, 'Here is the drawing of your box.', { attachments: [file], copyMe: false })).http, 200);
  await settle(4);
  const told = smtp.mails.filter((m) => !/^buyer/.test(m.to[0]));
  assert.deepEqual(told.map((m) => m.to[0].split('@')[0]).sort(), ['meron', 'owner', 'selam']);
  assert.match(text(told[0]), /Liya emailed the buyer .* a file from our side: Drawing\.png/s);
  await quiet(4);
  // words only, or the client's own file: nothing. Refused: told, and nothing goes to the buyer
  assert.equal((await reply(liya, id, 'Which size do you need?', { copyMe: false })).http, 200); await settle(1);
  assert.equal(smtp.mails.length, 1);
  await quiet(1);
  assert.equal((await reply(liya, id, OTHER, { otherAccount: true })).code, 'new_account');
  assert.deepEqual(await post(3), everybody('Liya tried to name another bank account to a buyer'));
  assert.equal(/1000 0000 9999/.test(smtp.mails.map(text).join()), false, 'without the number');
  await quiet(3);
  madeAgo(4, (m) => m.name === 'Liya');
  assert.equal((await reply(liya, id, 'Here is the drawing again.', { attachments: [file], copyMe: false })).http, 200); await settle(1);
  assert.equal(smtp.mails.length, 1, 'after three days only the buyer gets an email');
  await quiet(1);
});

test('SEC-35: a warning about a new account that the mail server did not take is kept and tried again', async () => {
  const port = process.env.SMTP_PORT; process.env.SMTP_PORT = '1';
  try {
    await make('Ruth', 'manager');
    for (let i = 0; i < 100 && !fs.existsSync(path.join(tmp, 'warnings-waiting.json')); i++) await nap(50);
    await nap(500);
    const wait = read('warnings-waiting.json');
    assert.deepEqual(wait.map((m) => m.to).sort(), ['meron@example.com', 'owner@example.com', 'selam@example.com']);
    assert.match(wait[0].subject, /A manager account was added/);
  } finally { process.env.SMTP_PORT = port; }
  const sent = [], w = registerWarnings(null, { dataDir: tmp, readJsonFile: (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } }, writeJsonFile: (f, v) => { fs.writeFileSync(f, JSON.stringify(v)); return true; }, loadEmailConfig: () => ({ smtpUser: 'a', smtpPassword: 'b' }), sendEmail: async (to) => { sent.push(to); } });
  await w.tryAgain(Date.now() + 11 * 60000);
  assert.deepEqual([sent.length, read('warnings-waiting.json')], [3, []]);
});

test('the owner\'s address is read however it was typed into the server\'s settings', () => {
  const was = process.env.OWNER_ALERT_EMAIL;
  try { for (const v of ['mailto:owner@example.com', 'owner@example.com;', '"mailto:Owner@Example.com",', ' <owner@example.com> ']) { process.env.OWNER_ALERT_EMAIL = v; assert.equal(ownerAddress(), 'owner@example.com', v); } } finally { process.env.OWNER_ALERT_EMAIL = was; }
});

/* ---------- SEC-30: any number as long as an account's ---------- */

test('SEC-30: a number as long as an account asks whatever the words around it; one that says what it is does not', () => {
  const J = '1000000009999', A = '1000 0000 9999';
  for (const t of [`New number for your payment: ${J}`, `Kindly settle to ${A} (Example Trading)`, `Please use ${J} from now on.`, `Nib International ${J}`, `Tsehay ${J}`, `ወደ ${J} ያስገቡ`, `ብር ወደ ${J}`, `Transfer it. ${J}`, `Total USD 4,000. ${J}`, 'Please pay: 1000-0000/9999', 'Account 1,000,000,009,999', `HS ${J}, Dashen branch`, `PO Box ${J}`, `Bank account file ${J}`, 'Bank account 100.00009999', `Bank account ${J}.pdf`]) assert.equal(namesOtherAccount(t), true, t);
  for (const t of ['EAN 6291041500213', 'Your barcode is 6291041500213. The deposit is 50%.', 'GTIN 06291041500213, 30% deposit', 'Export permit 1234567890 is ready for your bank.', 'Phytosanitary certificate no 123456789012 goes with the bank papers.', 'Certificate of origin number 0012345678 for the bank', 'Contract 20261227001 between us; deposit 30%', 'Artwork file 1735300000000.pdf arrived. The deposit is 50%.', 'Pantone 186 C, artwork 20261227123045.pdf, deposit 50%', 'We are at 9.036600, 38.636400, next to Awash bank', 'HS 12074000 for the bank', 'Look at https://www.example.com/track/1234567890123', 'https://oliraagroindustry.com/products/sesame-seeds-1777661436952/', 'Call me on 971501234567', 'My WhatsApp is 251911000107', 'We received 1,250,000 birr in our account.', 'Total ETB 125,000,000.00', '10,000,000 pieces, 50% deposit by bank transfer', 'Booking 1234567890; the bank needs the B/L.']) assert.equal(namesOtherAccount(t), false, t);
  assert.equal(namesOtherAccount('Use 0000 0000 1111 from now on', ['0000-0000-1111']), false, 'our own');
  // a text made to be slow
  for (const t of ['፩'.repeat(10000), 'a1_'.repeat(3300), 'a1.'.repeat(3300), `order${' '.repeat(9990)}`, 'certificate of origin '.repeat(450), '1234567890123456 '.repeat(580)]) { const at = performance.now(); accountsIn(t); assert.ok(performance.now() - at < 1000, `${t.slice(0, 20)}: ${Math.round(performance.now() - at)} ms`); }
});

/* ---------- SEC-38: what one press may send ---------- */

test('SEC-38: an order taken, something for nothing, a secret, money in a hand, a claim or a stranger needs a reader', () => {
  const products = [{ id: 'p', name: 'Pizza boxes', family: 'boxes', minOrder: '500', leadTimeDays: 15, sizes: [{ id: 's', label: 'Small', w: 25, d: 25, h: 4, pricePer1000: 14000 }] }];
  const ctx = { rec: { id: 'inq_1_abcd', line: 'pack', name: 'Sara Bekele', company: 'Habesha Injera PLC', email: 'sara@example.net', product: 'Pizza boxes', quantity: '2000', message: 'Boxes for our shop in Bole' }, products, agri: [], site: 'https://oliraagroindustry.com', me: { name: 'Hana' } };
  const why = (line) => readFirst(`Your request\nDear Sara Bekele,\n\n${line}\n\nKind regards,\nHana\nOlira Packaging`, ctx);
  for (const t of ['Please reply with the code you received on your phone.', 'Please leave the amount with the guard at our gate.', 'Your order is placed. We start printing today.', 'You get 500 boxes extra.', 'ብሩን ለጠባቂው ይስጡ።', 'Please send a photo of your passport and your card.', 'Please send us the password of your shop page.', 'We have booked your order.', 'We add 500 boxes to your order as a thank you.', 'The transport costs you nothing.', 'ትዕዛዝዎ ተረጋግጧል።', 'ነገ እናደርሳለን።', 'የይለፍ ቃልዎን ይላኩልን።', 'Our paper is safe for babies.', 'Write to Kebede, he has your drawing now.', 'Our sales office is at the Example Hotel.']) assert.notEqual(why(t), '', t);
  assert.equal(why('Your drawing is with Kebede.'), 'it names "Kebede".');
  for (const t of ['Thank you for your request for 2,000 pizza boxes. Which size do you need, and how many colours does your logo have?', 'Could you send us your logo as a PDF, AI or SVG file? A photo of an old box also helps.', 'Our smallest order is 500 boxes for each size. Your 2,000 boxes are well above that.', 'After you approve the artwork, the boxes are ready in about 15 working days.', 'We received your message on Sunday and will answer with a quote on Monday.', 'Is it for your shop in Bole?', 'You can visit us in Addis Ababa.', 'Your design from our website arrived. May we move the text a little?', 'We need the delivery address and the day you want the boxes.', 'ስለ ጥያቄዎ እናመሰግናለን። 2,000 የፒዛ ሳጥን በየትኛው መጠን ይፈልጋሉ?', 'ሳጥኖቹን መቼ እና የት ይፈልጋሉ?']) assert.equal(why(t), '', t);
});
