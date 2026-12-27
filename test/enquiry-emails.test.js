// What happens in the minute after an enquiry (work order WO-5): two emails with a mark each,
// limits that never touch the enquiry itself, a reference, and nobody's acceptance undone.
// The real intake, store and limits, with a pretend mailer: no mail leaves this computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { registerEnquiries } from '../lib/enquiries.js';
import { registerConfirmationLimits } from '../lib/confirmation-limits.js';
import { fileLeadStore, mariaLeadStore } from '../lib/lead-store.js';
import { buyerMail, checkedLines, isPlainAddress, looksLikeName } from '../lib/enquiry-mail.js';
import { referenceOf } from '../lib/enquiry.js';
import { addressSeemsWrong } from '../lib/lead-rules.js';
import { fakeMaria } from './fake-maria.js';
import { DEFAULT_WEEK, WEEKDAYS, dayNumber, dayInWords } from '../lib/working-time.js';

const PACK = [{ id: 'bag', name: 'Twisted handle bag', sizes: [{ id: 'm', label: 'Medium', w: 32, d: 12, h: 41 }] }, { id: 'pizza', name: 'Pizza boxes', sizes: [{ id: 's', label: 'Small' }, { id: 'l', label: 'Large' }] }];
const AGRI = [{ id: 'sesame', name: 'Humera sesame' }];
const INBOX = 'inbox@example.com';
const readJsonFile = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJsonFile = (f, v) => { fs.writeFileSync(f, JSON.stringify(v)); return true; };
const servers = [];
test.after(() => { for (const s of servers) s.close(); });

/** The intake on its own port. send(): what the pretend mailer does with each message. */
async function site({ kind = 'file', send = async () => {}, limits, ...over } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-enquiry-')), db = fakeMaria();
  const store = kind === 'file' ? fileLeadStore({ file: path.join(dir, 'inquiries.json'), readJsonFile, writeJsonFile })
    : mariaLeadStore({ config: { database: 'd', user: 'u' }, dataDir: dir, readJsonFile, writeJsonFile, createPool: () => db.pool, pingMs: 3600000, logError: () => {} });
  const mails = [], activity = [], errors = [], audit = (event, _req, extra) => activity.push({ event, ...extra }), logError = (what) => errors.push(what);
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  const { mayConfirm } = limits || registerConfirmationLimits(app, { dataDir: dir, readJsonFile, writeJsonFile, tokenSecret: 'server-secret', audit, logError });
  registerEnquiries(app, {
    rateLimit: (_q, _s, next) => next(), audit, logError, leads: store, mayConfirm,
    sendEmail: async (to, subject, html, extra = {}) => { const m = { to, subject, html, ...extra }; mails.push(m); await send(m); },
    loadEmailConfig: () => ({ recipientEmail: INBOX }),
    parseIntake: (_q, _s, next) => next(), saveIntakeFiles: async () => ({ saved: [], rejected: [] }),
    teamEmailsFor: () => ['hana@example.com', 'boss@example.com'], managerEmails: () => ['boss@example.com'],
    workspaceUrl: (rec) => `https://site.example/team/?lead=${rec.id}`, catalogue: () => PACK, agriProducts: () => AGRI, recordInquiry: () => {}, ...over,
  });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  servers.push(server);
  const post = async (body, from = '192.0.2.1') => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/inquiry`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': from }, body: JSON.stringify({ name: 'Abebe Buyer', email: 'buyer@example.com', message: 'A price for sesame, please.', product: 'Humera sesame', line: 'agri', ...body }) });
    return { status: r.status, ...(await r.json()) };
  };
  return { post, mails, activity, errors, store, toTeam: () => mails.filter((m) => m.to === INBOX), toBuyers: () => mails.filter((m) => m.to !== INBOX) };
}

test('the fourth enquiry from one address in a day is saved and the team is told; only the confirmation stays away', async () => {
  const s = await site();
  for (let i = 1; i <= 4; i++) {
    const r = await s.post({ message: `Request number ${i}, please.` }, `192.0.2.${i}`);
    assert.equal(r.status, 200);
    assert.equal(r.confirmed, i < 4, `the page is told the truth about the email (${i})`);
    assert.match(r.reference, /^A-\d{8}-\w{4}$/, 'and always gets the reference');
  }
  assert.equal((await s.store.all()).length, 4);
  assert.equal(s.toTeam().length, 4);
  assert.equal(s.toBuyers().length, 3);
  const last = (await s.store.all()).find((i) => /number 4/.test(i.message));
  assert.deepEqual([last.emailed, last.confirmed], [true, undefined], 'not sent is not the same as failed');
});

test('four enquiries from one internet address to four addresses: three confirmations, four saved, four told', async () => {
  const s = await site();
  const got = [];
  for (const who of ['a', 'b', 'c', 'd']) got.push((await s.post({ email: `${who}@example.com` })).confirmed);
  assert.deepEqual(got, [true, true, true, false]);
  assert.deepEqual([(await s.store.all()).length, s.toTeam().length, s.toBuyers().length], [4, 4, 3]);
});

test('the 101st confirmation of the day is not sent, and Activity has one line', async () => {
  const s = await site();
  for (let i = 1; i <= 102; i++) assert.equal((await s.post({ email: `b${i}@example.com` }, `198.51.100.${i}`)).confirmed, i <= 100, `number ${i}`);
  assert.deepEqual([(await s.store.all()).length, s.toTeam().length, s.toBuyers().length], [102, 102, 100]);
  assert.equal(s.activity.filter((a) => a.event === 'confirmations_full').length, 1);
});

test('a second enquiry on the same day gets a confirmation of its own, with its own reference', async () => {
  const s = await site();
  const one = await s.post(), two = await s.post({ product: 'Packaging', line: 'pack', bundle: [{ productId: 'pizza', sizeId: 'l', qty: 5000, colours: 2 }] });
  const [m1, m2] = s.toBuyers();
  assert.notEqual(one.reference, two.reference);
  assert.match(two.reference, /^P-/);
  assert.ok(m1.html.includes(one.reference) && m2.html.includes(two.reference));
  assert.ok(!m2.html.includes(one.reference));
  // the same last four characters as a quote's number, and kept on the enquiry
  const recs = await s.store.all();
  for (const r of [one, two]) { const rec = recs.find((x) => x.ref === r.reference); assert.ok(rec); assert.equal(r.reference.slice(-4), rec.id.slice(-4).toUpperCase()); }
});

test('the buyer\'s email thanks in the name of its own line (WO-34) and adds the reference and the checked lines under it', async () => {
  const s = await site();
  await s.post({ volumeMt: '200', incoterm: 'CIF', port: 'Rotterdam', window: 'March 2027', company: 'Buyer Co' });
  await s.post({ product: 'Packaging', line: 'pack', bundle: [{ productId: 'bag', sizeId: 'm', qty: 20000, colours: 1 }, { productId: 'pizza', sizeId: 's', qty: 3000 }] });
  const [agri, pack] = s.toBuyers();
  const words = {
    A: ['Thank you for your enquiry to Olira Agro. We have received it and will get back to you within one working day.', 'Olira Agro'],
    P: ['Thank you for your request to Olira Packaging. We have received it and will get back to you within one working day.', 'Olira Packaging'],
  };
  for (const m of [agri, pack]) {
    const reference = m.html.match(/Your reference is ([A-Z]-\d{8}-[A-Z0-9]{4})\./)?.[1];
    assert.ok(reference, 'the email names its reference');
    assert.equal(m.subject, `We have your request, reference ${reference}`);
    const [thanks, signed] = words[reference[0]];
    const at = ['Thank You for Your Inquiry', 'Dear Abebe Buyer,', thanks, 'Your reference is ', 'Please give it when you write to us.', 'You asked for:', 'If you did not send this request, you can ignore this email.', `Best regards,<br/><strong>${signed}</strong>`].map((t) => m.html.indexOf(t));
    assert.ok(at.every((x) => x >= 0), `every sentence is there: ${at}`);
    assert.deepEqual([...at].sort((a, b) => a - b), at, 'and in this order');
    assert.doesNotMatch(m.html, /Olira Agro Industry/, 'no longer the company\'s long name, which read wrong to a packaging buyer');
  }
  assert.equal(agri.html.match(/Your reference is (.)/)[1], 'A');
  assert.equal(pack.html.match(/Your reference is (.)/)[1], 'P');
  // without a reference the subject still reads as a sentence
  assert.equal(buyerMail({ line: 'pack', name: 'A', reference: '', lines: [] }).subject, 'We have your request');
  for (const t of ['<li style="margin-bottom: 4px;">Humera sesame</li>', 'Volume: 200 MT', 'Incoterm: CIF']) assert.ok(agri.html.includes(t), t);
  for (const t of ['Twisted handle bag, Medium: 20,000, 1 print colour<', 'Pizza boxes, Small: 3,000<']) assert.ok(pack.html.includes(t), t);
  // nothing to check: no empty heading
  assert.ok(!buyerMail({ line: 'agri', name: 'A', reference: 'A-1', lines: [] }).html.includes('You asked for'));
});

test('on a closed day the buyer is told the day we answer, from the working week (WO-29)', async () => {
  const today = dayNumber(Date.now()), weekday = WEEKDAYS[(today + 3) % 7];
  const week = { ...DEFAULT_WEEK, hours: Object.fromEntries(WEEKDAYS.map((d) => [d, d === weekday ? null : ['00:00', '23:59']])) };
  const closed = await site({ workWeek: () => week });
  assert.equal((await closed.post({})).status, 200);
  const tomorrow = new Date((today + 1) * 86400000).toISOString().slice(0, 10);
  assert.ok(closed.toBuyers()[0].html.includes(`We are closed today and answer on ${dayInWords(tomorrow)}.`), 'the next open day, in words');
  const open = await site({ workWeek: () => ({ ...week, hours: { ...week.hours, [weekday]: ['00:00', '23:59'] } }) });
  await open.post({});
  assert.doesNotMatch(open.toBuyers()[0].html, /closed today/, 'an open day says nothing');
  assert.doesNotMatch(buyerMail({ line: 'pack', name: 'A', reference: 'P-1', lines: [] }).html, /closed today/);
});

test('no free text reaches a stranger: not the message, company, port, window, an unknown product, or a name that is a link', async () => {
  const s = await site();
  const bad = 'Win at http://spam.example now';
  await s.post({ name: 'Win cash at spam.example now', message: bad, company: 'spam.example ltd', port: 'http://spam.example/port', window: 'spam.example soon', product: 'spam.example sesame', email: 'one@example.com' });
  await s.post({ name: bad, message: bad, product: 'spam.example', line: 'pack', design: JSON.stringify({ template: 'spam.example', templateName: 'spam.example', size: 'm', text1: 'spam.example' }), email: 'two@example.com' });
  assert.equal(s.toBuyers().length, 2);
  for (const m of s.toBuyers()) { assert.doesNotMatch(JSON.stringify(m), /spam\.example|Win /); assert.match(m.html, /<p>Hello,<\/p>/); }
  assert.ok(s.toTeam()[0].html.includes('http://spam.example'), 'the team still reads what was written');
  for (const n of ['Abebe Buyer', "J. O'Neil-Smith", 'J.R. Tolkien', 'Séléné', 'አበበ በቀለ']) assert.ok(looksLikeName(n), n);
  for (const n of ['visit spam.example', 'a@b.example', 'www.spam.example', '50% off']) assert.ok(!looksLikeName(n), n);
  // an address is one address: no name, second address or sentence beside it
  for (const a of ['buyer@example.com', "o'brien+x@mail.example.co.uk"]) assert.ok(isPlainAddress(a), a);
  for (const a of ['Win<victim@example.com>', 'a@example.com,b.example', 'x;y@example.com', '"Win cash"@example.com', 'a@b']) assert.ok(!isPlainAddress(a), a);
  const before = s.toBuyers().length;
  const r = await s.post({ email: 'Win-cash<victim@example.com>' }, '203.0.113.9');
  assert.deepEqual([r.status, r.confirmed, s.toBuyers().length], [200, false, before]);
  assert.equal(s.toTeam().at(-1).replyTo, undefined);
});

test('what was asked for is told in our own catalogue\'s words', () => {
  const all = [...PACK, ...AGRI];
  assert.deepEqual(checkedLines({ product: 'PIZZA BOXES' }, all), ['Pizza boxes']);
  assert.deepEqual(checkedLines({ product: 'Pizza boxes', design: { template: 'pizza', size: 'l' } }, all), ['Pizza boxes, Large'], 'named once');
  assert.deepEqual(checkedLines({ product: 'Packaging', design: { template: 'bag', size: 'no such size' } }, all), ['Twisted handle bag']);
  assert.deepEqual(checkedLines({ product: 'Several products', terms: { volumeMt: 1500, incoterm: 'Other', port: 'X' } }, all), ['Volume: 1,500 MT', 'Incoterm: another term']);
});

test('the team\'s email: Reply goes to the buyer, with the phone, market, reference, who else got it and one main button', async () => {
  const s = await site();
  const r = await s.post({ phone: '+49 151 2345 6789' });
  const [m] = s.toTeam();
  assert.equal(m.replyTo, 'buyer@example.com');
  assert.equal(m.subject, 'New Product Inquiry: Humera sesame');
  for (const t of [r.reference, '+49 151 2345 6789', 'Germany, from the phone code', 'Sent to: the agriculture team and the managers', '>Open and accept</a>', 'team/?lead=inq_']) assert.ok(m.html.includes(t), t);
  assert.equal(m.html.split('<a href="http').length - 1, 1, 'one button');
  const nobody = await site({ teamEmailsFor: () => [], managerEmails: () => [] });
  await nobody.post();
  assert.ok(nobody.toTeam()[0].html.includes('Sent to: this mailbox only'), 'it does not name a team that nobody is in');
});

for (const kind of ['file', 'mariadb']) {
  test(`${kind}: someone accepts while the emails are still going out, and their name and note are kept`, async () => {
    const s = await site({ kind, send: async (m) => {
      const [rec] = await s.store.all(), cur = await s.store.get(rec.id);
      if (m.to === INBOX) { cur.assignee = { id: 'm1', name: 'Hana' }; cur.status = 'read'; } else cur.activity = [{ type: 'note', text: 'Called at once.' }];
      assert.equal(await s.store.put(cur), true);
    } });
    const r = await s.post();
    assert.deepEqual([r.status, r.confirmed], [200, true]);
    const [rec] = await s.store.all();
    assert.deepEqual([rec.assignee?.name, rec.status, rec.activity?.[0].text, rec.emailed, rec.confirmed], ['Hana', 'read', 'Called at once.', true, true]);
    await s.store.close();
  });
}

test('two emails, two marks: a refused buyer address does not read as "the team was not told", nor the other way round', async () => {
  const fails = (who) => async (m) => { if ((m.to === INBOX) === (who === 'team')) throw Object.assign(new Error('550 no such user'), { code: 'EENVELOPE' }); };
  let s = await site({ send: fails('buyer') }), r = await s.post(), [rec] = await s.store.all();
  assert.deepEqual([r.status, r.confirmed, rec.emailed, rec.confirmed, addressSeemsWrong(rec)], [200, false, true, false, true]);
  s = await site({ send: fails('team') }); r = await s.post(); [rec] = await s.store.all();
  assert.deepEqual([r.status, r.confirmed, rec.emailed, rec.confirmed, addressSeemsWrong(rec)], [200, true, false, true, false]);
  s = await site({ send: async () => { throw new Error('the mail server is down'); } }); r = await s.post(); [rec] = await s.store.all();
  assert.deepEqual([r.status, r.saved, r.confirmed, rec.emailed, addressSeemsWrong(rec)], [200, true, false, false, false], 'the mail account is the fault, not the address');
  for (const old of [{ emailed: true }, { emailed: false }]) assert.equal(addressSeemsWrong(old), false, 'an enquiry from before the second mark');
});

test('a fault in the counting loses nothing: the enquiry is saved, the team is told and the buyer is answered', async () => {
  const s = await site({ limits: { mayConfirm: () => { throw new Error('disk full'); } } });
  const r = await s.post();
  assert.deepEqual([r.status, r.success, r.confirmed], [200, true, false]);
  assert.match(r.reference, /^A-/);
  const [rec] = await s.store.all();
  assert.deepEqual([rec.emailed, rec.confirmed, s.toTeam().length, s.toBuyers().length], [true, undefined, 1, 0]);
  assert.ok(s.errors.length, 'and the fault is in the error log');
});

test('a request that could not be saved still reaches the team, and is not thanked for when neither worked', async () => {
  const gone = { add: async () => { throw new Error('full'); } };
  let s = await site({ leads: gone }), r = await s.post();
  assert.deepEqual([r.status, r.reference, s.toTeam().length, s.toBuyers().length], [200, undefined, 1, 1]);
  assert.ok(!s.toBuyers()[0].html.includes('Your reference'), 'no reference that leads nowhere');
  s = await site({ leads: gone, send: async () => { throw new Error('down'); } }); r = await s.post();
  assert.deepEqual([r.status, s.toBuyers().length], [500, 0]);
});

test('the reference: the line, the day in Addis Ababa and the end of the id, and it stays when the enquiry moves', () => {
  const rec = { id: 'inq_1_abqeh1', createdAt: '2026-12-19T22:30:00.000Z', line: 'pack' };
  assert.equal(referenceOf(rec), 'P-20261220-QEH1');
  assert.equal(referenceOf({ ...rec, line: 'agri' }), 'A-20261220-QEH1');
  assert.equal(referenceOf({ ...rec, line: 'agri', ref: 'P-20261220-QEH1' }), 'P-20261220-QEH1');
});

test('a hidden-field bot gets the same kind of answer as a person, and nothing is sent or saved', async () => {
  const s = await site();
  const real = await s.post(), bot = await s.post({ website: 'x' });
  assert.deepEqual(Object.keys(bot).sort(), Object.keys(real).sort());
  assert.deepEqual([(await s.store.all()).length, s.mails.length], [1, 2]);
});
