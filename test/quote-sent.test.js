// A quote is saved, and then it is sent (work order WO-9). The one rule for "sent" is in
// lib/lead-rules.js, the routes in lib/workspace.js with a pretend mailer, the PDF in
// lib/quote-pdf.js (test/quote-pdf.test.js), the words on the screens in src/scripts/team.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { registerWorkspace } from '../lib/workspace.js';
import { registerQuotePdf } from '../lib/quote-pdf.js';
import { fileLeadStore } from '../lib/lead-store.js';
import { mayHaveLeft } from '../lib/email.js';
import { sentOf, firstSent, sentQuote, unsentQuote, unsentOf, quotedIn, valueByCurrency, contactHours } from '../lib/lead-rules.js';
import { progress } from '../lib/targets-progress.js';
import { buildAiLog } from '../lib/ai-log.js';
import { pdfText } from './pdf-words.js';
import { fakePage } from './fake-page.js';

const DAY = 86400000, NOW = Date.now(), ago = (d) => new Date(NOW - d * DAY).toISOString();
const HANA = { id: 'hana', name: 'Hana' }, BOSS = { id: 'meron', name: 'Meron' };

/* ---------- the rule ---------- */

test('a quote counts as sent when it says so, and not when it is only saved', () => {
  const q = (n, o = {}) => ({ number: n, at: ago(5), currency: 'ETB', total: 100, by: HANA, sent: null, ...o });
  const saved = { id: 'a', createdAt: ago(9), line: 'pack', status: 'contacted', quote: q('Q-1'), quotes: [q('Q-1')], activity: [{ type: 'quote', saved: true, at: ago(5), by: HANA, number: 'Q-1' }, { type: 'reply', at: ago(4), quote: null, by: HANA }] };
  assert.deepEqual([sentOf(saved, saved.quote), firstSent(saved), sentQuote(saved)], [null, null, null], 'also with another reply after it');
  assert.equal(firstSent({ ...saved, activity: [...saved.activity, { type: 'email', at: ago(3), by: HANA }] }), null, 'nor with an email they logged: staff say it on the quote');
  assert.equal(unsentQuote(saved), saved.quote);
  assert.equal(quotedIn([saved], 30).length, 0);
  assert.deepEqual(valueByCurrency([saved], sentQuote), {});
  const out = { ...saved, quotes: [q('Q-1', { sent: { at: ago(3), by: BOSS, how: 'whatsapp' } }), q('Q-1-B', { at: ago(1), total: 250 })] };
  out.quote = out.quotes[1];
  assert.deepEqual(firstSent(out), { at: Date.parse(ago(3)), by: BOSS, how: 'whatsapp' }, 'on the day it was sent, by who sent it');
  assert.deepEqual([quotedIn([out], 2).length, quotedIn([out], 30).length], [0, 1]);
  assert.equal(unsentQuote(out).number, 'Q-1-B', 'the newer version is still to be sent');
  assert.deepEqual([valueByCurrency([out], sentQuote), valueByCurrency([out])], [{ ETB: 100 }, { ETB: 250 }], 'the buyer knows the first one');
  assert.deepEqual(unsentOf([saved, out, { ...saved, status: 'lost' }, { ...saved, quote: null, quotes: [] }]).map((l) => l.id), ['a', 'a'], 'only open enquiries with a quote are left to settle');
});

test('a quote from before counts as sent with the first email logged after it, and else as saved only', () => {
  const old = { number: 'Q-9', at: ago(50), currency: 'USD', total: 900, by: HANA };
  const l = (activity, more = {}) => ({ id: 'old', createdAt: ago(60), line: 'agri', status: 'quoted', quote: old, quotes: [old], activity: [{ type: 'quote', at: ago(50), by: HANA }, ...activity], ...more });
  assert.equal(firstSent(l([])), null);
  assert.equal(firstSent(l([{ type: 'reply', at: ago(55), by: HANA }, { type: 'call', at: ago(49), by: HANA }, { type: 'note', at: ago(48) }])), null, 'a reply before it, and a call after it, are no proof');
  assert.deepEqual(firstSent(l([{ type: 'reply', at: ago(45), by: BOSS }, { type: 'reply', at: ago(47), by: HANA }])), { at: Date.parse(ago(47)), by: HANA, how: 'email' });
  assert.equal(firstSent(l([{ type: 'email', at: ago(47), by: HANA }])).how, 'mailbox', 'an email from their own mailbox is one, too');
  assert.equal(firstSent(l([{ type: 'reply', at: ago(1), by: HANA, quote: null }])), null, 'a reply of today says itself that the quote was not in it');
  assert.equal(firstSent(l([{ type: 'reply', at: ago(47), by: HANA }], { quote: undefined, quotes: undefined })).at, Date.parse(ago(47)), 'also when only the timeline knows of it');
});

/* ---------- the server ---------- */

const readJsonFile = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJsonFile = (f, v) => { fs.writeFileSync(f, JSON.stringify(v)); return true; };
const servers = [];
test.after(() => { for (const s of servers) { s.closeAllConnections?.(); s.close(); } });
const QUOTE = { currency: 'ETB', vat: 'none', items: [{ item: 'Pizza boxes', detail: 'Medium', qty: 3000, unit: 'pieces', price: 12.34567 }], extra: 500, extraLabel: 'Printing plates', terms: { port: 'Addis Ababa' }, notes: 'Thank you.' };
const TOTAL = 'ETB 37,537.01';

async function desk({ send = async () => {}, lead = {}, pdf = (box) => box } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-sent-')), mails = [], errors = [];
  const leads = fileLeadStore({ file: path.join(dir, 'inquiries.json'), readJsonFile, writeJsonFile });
  await leads.add({ id: 'inq_1_aaaa', createdAt: ago(1), name: 'Sara Example', email: 'sara@example.com', phone: '+251 900 000 002', line: 'pack', product: 'Pizza boxes', status: 'new', ...lead });
  const roles = { hana: 'pack', dawit: 'pack', abebe: 'agri', meron: 'manager' }, names = { hana: 'Hana', dawit: 'Dawit', abebe: 'Abebe', meron: 'Meron' };
  const app = express(); app.use(express.json());
  const shared = { leads, audit: () => {}, logError: (w, e) => errors.push([w, e.message]), makeRateLimiter: () => (_q, _s, next) => next(), teamAuth: (req, _res, next) => { const id = req.headers['x-who']; req.user = { id, name: names[id], role: roles[id], email: `${id}@example.com` }; next(); } };
  const { quotePdf } = pdf(registerQuotePdf(app, { ...shared, uploadsDir: dir, publicDirs: [dir] }));
  registerWorkspace(app, { ...shared, dataDir: dir, quotePdf, readTeam: () => ({ members: Object.keys(roles).map((id) => ({ id, name: names[id], role: roles[id] })) }), loadEmailConfig: () => ({ smtpUser: 'u', smtpPassword: 'p', recipientEmail: 'inbox@example.com' }), sendEmail: async (to, subject, html, extra) => { await send(leads); mails.push({ to, subject, html, ...extra }); } });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  servers.push(server);
  const call = async (who, what, body) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/team/inquiries/inq_1_aaaa${what}`, { method: 'POST', headers: { 'x-who': who, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  const now = () => leads.get('inq_1_aaaa');
  const save = async (quote = QUOTE, who = 'hana') => (await call(who, '/quote', { quote })).inquiry.quote;
  const reply = (number, more = {}) => call('hana', '/reply', { subject: 'Quote for pizza boxes', body: 'Dear Sara, our quote is below.', copyMe: false, quote: number, ...more });
  return { call, mails, errors, now, save, reply, leads };
}
/** What every screen counts: quotes sent this month (the target), and in the daily log. */
const visits = { series: [], views: 0, uniques: 0, inquiries: 0, pages: {}, referrers: {}, devices: {}, productClicks: {}, channels: {}, campaigns: {}, langs: {}, countries: {}, entries: {}, heat: {}, events: {}, funnel: {}, eng: {}, leaves: 0, engaged: 0, secs: 0, vitals: {} };
const figures = (l) => { const log = buildAiLog({ now: Date.now(), days: 30, cur: visits, prev: visits, inquiries: [l] }).enquiries.quotes; return [progress([l], {}, 'pack', Date.now()).quotes.done, log.sent, log.valueByCurrency]; };

test('saving alone changes neither the stage nor "Quotes sent"', async () => {
  const d = await desk(), q = await d.save(), l = await d.now();
  assert.equal(l.status, 'read', 'accepted by who saved it, not Quoted');
  assert.deepEqual(figures(l), [0, 0, {}]);
  assert.equal(unsentQuote(l).number, q.number);
  assert.equal(contactHours(l), null, 'and the buyer was not contacted');
  const logged = (await d.call('hana', '/activity', { type: 'email', text: 'Asked for the logo.' })).inquiry;
  assert.deepEqual([logged.status, figures(logged)[0]], ['contacted', 0]);
  assert.equal(d.mails.length, 0);
});

test('one send: the buyer\'s email carries the PDF with the same total, and only then it is Quoted', async () => {
  const d = await desk(), q = await d.save(), r = await d.reply(q.number);
  assert.equal(r.status, 200);
  assert.equal(d.mails.length, 1);
  const [file, ...more] = d.mails[0].attachments;
  assert.deepEqual([file.filename, file.contentType, more.length, d.mails[0].to], [`${q.number}.pdf`, 'application/pdf', 0, 'sara@example.com']);
  const text = pdfText(file.content);
  assert.ok(text.includes(`Total ${TOTAL}`) && text.includes(q.number), 'the total of the screen, the number of the quote');
  assert.doesNotMatch(text.replace(/\s/g, ''), /251900/, 'no phone number');
  const l = await d.now();
  assert.equal(l.status, 'quoted');
  for (const v of [l.quote, l.quotes[0]]) assert.deepEqual([v.sent.how, v.sent.by], ['email', HANA]);
  assert.deepEqual(figures(l), [1, 1, { ETB: 37537 }]);
  assert.deepEqual([l.activity.at(-1).type, l.activity.at(-1).quote, l.activity.at(-1).attachments], ['reply', q.number, [{ quote: q.number, name: `${q.number}.pdf` }]]);
  assert.deepEqual(l.history.map((x) => x.status), ['read', 'quoted']);
  // sent again: the day it was first sent stays
  const first = l.quote.sent.at;
  await d.reply(q.number);
  assert.equal((await d.now()).quote.sent.at, first);
});

test('the mail fails: the quote stays "Saved, not sent", and the answer says so', async () => {
  const d = await desk({ send: async () => { throw Object.assign(new Error('refused'), { responseCode: 550, code: 'EMESSAGE' }); } }), q = await d.save(), r = await d.reply(q.number), l = await d.now();
  assert.deepEqual([r.status, r.code], [502, 'send_failed']);
  assert.match(r.error, new RegExp(`Nothing was sent\\. Quote ${q.number} stays "Saved, not sent"\\.$`));
  assert.deepEqual([l.status, l.quote.sent, figures(l)[0]], ['read', null, 0]);
  assert.equal(l.activity.some((a) => a.type === 'reply'), false);
  // a server that fell silent in the middle: nobody knows, and that is what is said
  const slow = await desk({ send: async () => { throw Object.assign(new Error('Timeout'), { code: 'ETIMEDOUT', timeoutType: 'SOCKET_TIMEOUT' }); } }), q2 = await slow.save(), r2 = await slow.reply(q2.number);
  assert.deepEqual([r2.status, r2.code], [504, 'send_unsure']);
  assert.match(r2.error, /may have left or not\. Look for the copy in your mailbox .* stays "Saved, not sent"\. If it did arrive, press "I sent it another way"\.$/);
  assert.equal((await slow.now()).quote.sent, null);
});

test('which failures leave it open whether the email left', () => {
  for (const e of [{ code: 'ETIMEDOUT', timeoutType: 'SOCKET_TIMEOUT' }, { code: 'ECONNECTION' }, { code: 'ESOCKET', syscall: 'read' }]) assert.equal(mayHaveLeft(e), true, JSON.stringify(e));
  for (const e of [{ code: 'ETIMEDOUT', timeoutType: 'CONNECTION_TIMEOUT' }, { code: 'ESOCKET', syscall: 'connect' }, { code: 'EAUTH', responseCode: 535 }, { code: 'ECONNECTION', responseCode: 421 }, new Error('x'), null]) assert.equal(mayHaveLeft(e), false, String(e?.code));
});

test('a quote written in the text counts with its number and total; any other reply does not', async () => {
  const d = await desk(), q = await d.save();
  await d.reply(undefined, { body: `About quote ${q.number}: we will send it tomorrow.` });
  let l = await d.now();
  assert.deepEqual([l.status, l.quote.sent, l.activity.at(-1).quote, d.mails[0].attachments.length], ['contacted', null, null, 0]);
  await d.reply(undefined, { body: `Dear Sara,\n\nQuote ${q.number}\nPizza boxes\nTotal: ${TOTAL}` });
  l = await d.now();
  assert.deepEqual([l.status, l.quote.sent.how, d.mails[1].attachments.length], ['quoted', 'email', 0]);
});

test('nothing goes out with a quote that is no longer the newest, cannot be written, or has no PDF', async () => {
  const d = await desk({ lead: { name: '李明' } }), q = await d.save();
  const odd = await d.reply(q.number);
  assert.deepEqual([odd.status, odd.code, odd.problems], [422, 'letters', ["the buyer's name"]]);
  const spelled = await d.save({ ...QUOTE, toName: 'Li Ming' });
  assert.equal(spelled.number, `${q.number}-B`, 'a name in Latin letters is a change of the paper');
  const old = await d.reply(q.number);
  assert.deepEqual([old.status, old.code, old.inquiry.quote.number], [409, 'quote_changed', spelled.number]);
  assert.equal(d.mails.length, 0);
  assert.equal((await d.reply(spelled.number)).status, 200);
  assert.match(pdfText(d.mails[0].attachments[0].content), /Prepared for\nLi Ming\n/);
  const broken = await desk({ pdf: () => ({ quotePdf: async () => { throw new Error('no memory'); } }) }), b = await broken.save(), r = await broken.reply(b.number);
  assert.equal(r.status, 503);
  assert.match(r.error, /could not be made\. Nothing was sent\.$/);
  assert.equal(broken.mails.length, 0);
});

test('while the email is on its way a colleague saves a new version: the sent one is marked, the new one is not', async () => {
  let d; const during = async () => { if (d.mails.length) return; const l = await d.now(); if (l.quotes.length === 1) await d.call('dawit', '/quote', { quote: { ...QUOTE, extra: 900 } }); };
  d = await desk({ send: during });
  const q = await d.save(), r = await d.reply(q.number), l = await d.now();
  assert.equal(r.status, 200);
  assert.equal(d.mails.length, 1, 'and the email went out once');
  assert.deepEqual(l.quotes.map((v) => [v.number, v.sent?.how || null]), [[q.number, 'email'], [`${q.number}-B`, null]]);
  assert.deepEqual([l.quote.number, l.quote.sent, l.status], [`${q.number}-B`, null, 'quoted']);
  assert.deepEqual(valueByCurrency([l], sentQuote), { ETB: 37537.01 });
});

test('the email left but the list could not be written: staff are told how to put it right', async () => {
  const d = await desk(), q = await d.save(), change = d.leads.change;
  d.leads.change = async () => { throw new Error('down'); };
  const r = await d.reply(q.number);
  d.leads.change = change;
  assert.equal(r.status, 200);
  assert.match(r.warning, /was sent, but .* Press "I sent it another way" on the quote/);
});

test('"I sent it another way" counts once, with how and by whom, and moves the enquiry to Quoted', async () => {
  const d = await desk(), q = await d.save();
  assert.equal((await d.call('hana', '/quote/sent', { number: q.number, how: 'pigeon' })).status, 400);
  assert.equal((await d.call('hana', '/quote/sent', { number: q.number, how: 'email' })).status, 400, 'by email it counts only when the mail server took it');
  assert.equal((await d.call('hana', '/quote/sent', { number: 'Q-0', how: 'hand' })).status, 409);
  assert.equal((await d.call('abebe', '/quote/sent', { number: q.number, how: 'hand' })).status, 404, 'not the other line\'s team');
  const r = await d.call('dawit', '/quote/sent', { number: q.number, how: 'whatsapp' }), l = r.inquiry;
  assert.deepEqual([r.status, l.status, l.quote.sent.how, l.quote.sent.by.name], [200, 'quoted', 'whatsapp', 'Dawit']);
  assert.ok(Math.abs(Date.parse(l.quote.sent.at) - Date.now()) < 5000);
  assert.deepEqual([l.activity.at(-1).type, l.activity.at(-1).how, figures(l)[0], contactHours(l) !== null], ['quote-sent', 'whatsapp', 1, true], 'the buyer heard from us');
  const again = await d.call('hana', '/quote/sent', { number: q.number, how: 'hand' });
  assert.deepEqual([again.unchanged, again.inquiry.quote.sent.how, again.inquiry.activity.length], [true, 'whatsapp', l.activity.length]);
});

test('an older quote is settled on the day it was saved, for who made it; a closed enquiry stays closed', async () => {
  const q = { number: 'Q-OLD', at: ago(40), currency: 'ETB', total: 900, by: { id: 'dawit', name: 'Dawit' }, items: [] };
  const d = await desk({ lead: { createdAt: ago(45), status: 'won', quote: q, quotes: [q], activity: [{ type: 'quote', at: ago(40), by: { id: 'dawit', name: 'Dawit' } }] } });
  const l = (await d.call('meron', '/quote/sent', { number: 'Q-OLD', how: 'hand' })).inquiry;
  assert.deepEqual([l.status, firstSent(l)], ['won', { at: Date.parse(ago(40)), by: { id: 'dawit', name: 'Dawit' }, how: 'hand' }]);
  assert.deepEqual([quotedIn([l], 30).length, quotedIn([l], 30, 30).length], [0, 1], 'this month\'s figure does not fill up');
  assert.equal(l.activity.at(-1).by.name, 'Meron', 'who pressed it is on the timeline');
});

test('a client who did not come from the website: no email address, no message, only a name and a phone number', async () => {
  const d = await desk({ lead: { email: '', product: undefined, phone: '0900 000 001' } }), q = await d.save();
  assert.equal((await d.now()).quote.sent, null);
  assert.equal((await d.reply(q.number)).status, 400, 'nothing to write to');
  const r = await d.call('hana', '/quote/sent', { number: q.number, how: 'hand' });
  assert.deepEqual([r.status, r.inquiry.status, figures(r.inquiry)[0]], [200, 'quoted', 1]);
  // and the screen offers no email that would fail: the PDF, the paper, and saying how it was sent
  fakePage({ '/api/packaging-products': [] });
  const { quoteBar } = await import('../src/scripts/team/quote-send.js'), { quoteBuilder } = await import('../src/scripts/team/quote.js'), { session } = await import('../src/scripts/team/session.js');
  Object.assign(session, { user: HANA, line: 'pack', oversees: false });
  const words = (el) => el.textContent.replace(/\s+/g, ' ').trim(), both = { ...r.inquiry, quote: q, quotes: [q] };
  const bar = words(quoteBar(both, {})), form = words(quoteBuilder(both, {}));
  for (const w of ['Saved, not sent', 'no email address', 'Download the PDF', 'Print or save as PDF', 'I sent it another way']) assert.ok(bar.includes(w), w);
  // WO-14: the quote as text for a chat, then one press to say it went by WhatsApp or Telegram
  assert.match(bar, /Copy the quote as text Download the PDF Print or save as PDF Then, once they have it: Sent by WhatsApp Sent by Telegram I sent it another way$/);
  const { chatText } = await import('../src/scripts/team/quote-send.js');
  assert.match(chatText(both, q), new RegExp(`^Hello ${both.name.split(' ')[0]}, this is Olira Packaging about your request.*\\n\\nQuote ${q.number}\\n.*\\nTotal: ETB `, 's'));
  assert.doesNotMatch(words(quoteBar({ ...both, quote: { ...q, sent: { at: new Date().toISOString(), how: 'whatsapp' } } }, {})), /Sent by WhatsApp|Then, once/);
  assert.ok(form.includes('Save the quote') && form.includes('This enquiry has no email address.'));
  const { composer } = await import('../src/scripts/team/compose.js'), write = words(composer(both, {}));
  assert.match(write, /has no email address, so the website cannot write .* Open in my email app/);
  assert.doesNotMatch(bar + form + write, /Send by email|Save and send|Send email|Send a copy|undefined|null/);
  const mail = { ...both, email: 'sara@example.com' };
  assert.match(words(quoteBar(mail, {})), /Send by email/);
  assert.match(words(quoteBuilder(mail, {})), /Save and send Save for later/);
  assert.match(words(composer(mail, {})), /^To sara@example\.com\. .* Attach quote Q-.* as a PDF .* Send email/);
});

/* ---------- the screens ---------- */

test('every screen says the same: one quote sent, one saved, and how many are left', async () => {
  const q = (n, o) => ({ number: n, at: ago(2), validUntil: null, currency: 'ETB', total: 1000, items: [], by: HANA, sent: null, ...o });
  const lead = (id, o) => ({ id, name: id, createdAt: ago(9), line: 'pack', product: 'Pizza boxes', status: 'contacted', assignee: { ...HANA, at: ago(8) }, history: [], activity: [], files: [], ...o });
  // kept three days ago: late on any day of the week, Sundays and Saturday afternoons included (WO-11 counts working days)
  const out = q('Q-OUT', { total: 5000, sent: { at: ago(1), by: HANA, how: 'whatsapp' } }), kept = q('Q-KEPT', { at: ago(3) }), fresh = q('Q-NEW', { at: ago(0.01) });
  const list = [lead('sent', { status: 'quoted', quote: out, quotes: [out], activity: [{ type: 'quote-sent', how: 'whatsapp', at: ago(1), by: HANA, number: 'Q-OUT' }] }), lead('kept', { quote: kept, quotes: [kept] }), lead('fresh', { quote: fresh, quotes: [fresh] })];
  const totals = { views: 1, uniques: 1, viewsPerVisitor: 1, engagedRate: 1, avgSeconds: 1 };
  const page = fakePage({ '/api/team/inquiries': { inquiries: list }, '/api/analytics': { totals, previous: totals, series: [], previousSeries: [], channels: {}, heatmap: [], languages: [], pages: [], events: {}, funnel: {}, products: [] }, '/api/products': [], '/api/packaging-products': [], '/api/certifications': [], '/api/team/targets': { targets: { pack: { quotes: 5 } } }, '/api/team/insights': { line: 'pack', views: 1, prevViews: 1, series: [], pages: [], products: [], site: { channels: [], countries: [] } } });
  const { session, followupsOf } = await import('../src/scripts/team/session.js'), load = (f) => import(`../src/scripts/team/${f}.js`);
  (await import('../src/scripts/admin/store.js')).invalidate('');
  page.set('input[name="pipeLine"]:checked', 'all'); page.set('#pipeOwner', '');
  Object.assign(session, { user: { ...BOSS, role: 'manager' }, oversees: true, line: 'manager', members: [{ ...HANA, role: 'pack' }] });
  for (const view of ['people', 'pipeline', 'dashboard']) { page.at(`#${view}?days=30`); await (await load(`manager/${view}`)).show(); }
  assert.match(page.text('#ovTeam'), /2 quotes saved, not sent/, 'the manager sees how many are left');
  // the three numbers of Follow-ups, and the buyers waiting on us (WO-11)
  assert.match(page.text('#ovTeam'), /1 late [0-9]+ due today [0-9]+ in the next three days 0 buyers waiting for our answer/);
  const people = page.rows('#peopleTable');
  assert.equal(people[1][people[0].indexOf('Quoted')], '1 ETB 5,000');
  assert.match(page.text('#pipeSummary'), /Quoted and waiting: ETB 5,000/);
  assert.equal((page.text('#pipeBoard').match(/Saved, not sent/g) || []).length, 2);
  const lists = await load('lists');
  await lists.showQuotes();
  assert.match(page.text('#quoteSum'), /2 saved, not sent/);
  const row = (n) => page.rows('#quoteTable').find((r) => r[0].startsWith(n)).join(' | ');
  assert.match(row('Q-OUT'), /Sent .* by WhatsApp, Hana/);
  assert.match(row('Q-KEPT'), /Saved, not sent .*I sent it another way/);
  assert.doesNotMatch(row('Q-OUT'), /I sent it another way/);
  await lists.showQuotes({ params: new URLSearchParams('show=saved') });
  assert.deepEqual(page.rows('#quoteTable').slice(1).map((r) => r[0]), ['Q-NEW', 'Q-KEPT']);
  await lists.showFollowups();
  // in three groups now (WO-11): the one kept for days is late, the one saved a minute ago is due later
  assert.match(page.text('#followupList'), /^Late 1 .*kept Quote saved, not sent/);
  assert.match(page.text('#followupList'), /fresh Quote saved, not sent/, 'also the one saved a minute ago');
  assert.deepEqual(followupsOf(list).map((d) => [d.lead.id, d.kind]), [['kept', 'saved']], 'but it is due a day after it was saved');
  Object.assign(session, { user: { ...HANA, role: 'pack' }, oversees: false, line: 'pack' });
  page.at('#insights?days=30'); await (await load('insights')).show();
  assert.match(page.text('#insMine'), /Quotes you sent 1 /);
  assert.equal(progress(list, {}, 'pack', NOW).quotes.done, quotedIn(list, 30).length);
});
