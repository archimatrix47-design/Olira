// A slow mail server or a slow phone never turns a saved request into "Sending failed" (work
// order WO-36): the visitor is answered while the emails are still on their way, the mail
// connection has limits of its own, and one press makes one enquiry however often it is sent.
// The real intake and store with a pretend mailer; the waiting times are shortened here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { registerEnquiries } from '../lib/enquiries.js';
import { registerEmail, MAIL_LIMITS } from '../lib/email.js';
import { fileLeadStore } from '../lib/lead-store.js';
import { sendOnce } from '../lib/send-once.js';
import { codeKeeper } from '../src/scripts/send-code.js';

const INBOX = 'inbox@example.com', CODE = 'a1'.repeat(16);
const readJsonFile = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJsonFile = (f, v) => { fs.writeFileSync(f, JSON.stringify(v)); return true; };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const open = [];
test.after(() => { for (const s of open) { s.closeAllConnections?.(); s.close(); } });

/** The intake on its own port, with a visitor's wait of 150 ms in place of 6 seconds. */
async function site({ send = async () => {}, files = [], ...over } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-slow-mail-'));
  const store = fileLeadStore({ file: path.join(dir, 'inquiries.json'), readJsonFile, writeJsonFile });
  const mails = [], counted = [];
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { if (files.length) req.files = { files }; next(); });
  registerEnquiries(app, {
    rateLimit: (_q, _s, next) => next(), audit: () => {}, logError: () => {}, leads: store, mayConfirm: () => true,
    sendEmail: async (to, subject, html, extra) => { const m = { to, subject, html, ...extra }; mails.push(m); await send(m); },
    loadEmailConfig: () => ({ recipientEmail: INBOX }),
    parseIntake: (_q, _s, next) => next(), saveIntakeFiles: async () => ({ saved: [], rejected: [] }),
    teamEmailsFor: () => [], managerEmails: () => [], workspaceUrl: () => 'https://site.example/team/',
    catalogue: () => [], agriProducts: () => [{ id: 'sesame', name: 'Humera sesame' }], recordInquiry: (p) => counted.push(p), mailWaitMs: 150, ...over,
  });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  open.push(server);
  const post = async (body = {}) => {
    const t = Date.now();
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/inquiry`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Abebe Buyer', email: 'buyer@example.com', message: 'A price for sesame, please.', product: 'Humera sesame', line: 'agri', ...body }) });
    return { status: r.status, ms: Date.now() - t, ...(await r.json()) };
  };
  return { post, mails, counted, store, all: () => store.all() };
}
/** Wait until the store says so, for at most eight seconds. */
const until = async (fn) => { for (let i = 0; i < 400; i++) { const v = await fn(); if (v) return v; await pause(20); } return null; };

test('a mail server slower than the visitor: answered in time with the reference, one enquiry, and the marks follow', async () => {
  const s = await site({ send: () => pause(1200) }); // each of the two emails takes eight times the wait
  const r = await s.post();
  assert.equal(r.status, 200);
  assert.ok(r.ms < 1150, `answered after ${r.ms} ms, before the first email was through`);
  assert.deepEqual([r.success, r.confirmed], [true, false], 'saved, and no word of an email');
  assert.match(r.reference, /^A-\d{8}-\w{4}$/);
  const [rec, ...more] = await s.all();
  assert.deepEqual([more.length, rec.ref, rec.emailed, rec.confirmed], [0, r.reference, false, undefined], 'nothing is marked before it happened');
  const marked = await until(async () => { const [x] = await s.all(); return x.emailed && x.confirmed && x; });
  assert.ok(marked, 'both marks are written when the emails are through');
  assert.equal(s.mails.length, 2);
  assert.equal(s.counted.length, 1, 'counted once as an enquiry');
});

test('someone who accepts while the late emails are on their way keeps the enquiry', async () => {
  const s = await site({ send: () => pause(200) });
  const r = await s.post();
  const [rec] = await s.all(), cur = await s.store.get(rec.id);
  cur.assignee = { id: 'm1', name: 'Hana' }; cur.status = 'read';
  assert.equal(await s.store.put(cur), true);
  const marked = await until(async () => { const [x] = await s.all(); return x.confirmed && x; });
  assert.deepEqual([r.status, marked.assignee.name, marked.status, marked.emailed], [200, 'Hana', 'read', true]);
});

test('a mail server that never answers: the same answer, and the enquiry stays marked as not delivered', async () => {
  const s = await site({ send: () => new Promise(() => {}) });
  const r = await s.post();
  assert.deepEqual([r.status, r.confirmed, r.ms < 2000], [200, false, true]);
  await pause(200);
  const [rec, ...more] = await s.all();
  assert.deepEqual([more.length, rec.ref, rec.emailed, rec.confirmed], [0, r.reference, false, undefined]);
});

test('files that cannot be stored do not turn a saved request into a lost answer', async () => {
  const s = await site({ files: [{ originalname: 'art.pdf', size: 10 }], saveIntakeFiles: async () => { throw new Error('disk full'); }, catalogue: () => [{ id: 'bag', name: 'Twisted handle bag', sizes: [{ id: 'm', label: 'Medium' }] }] });
  const body = { line: 'pack', product: 'Twisted handle bag', consent: '1', sendCode: CODE };
  const r = await s.post(body), again = await s.post(body);
  assert.deepEqual([r.status, r.saved, /files could not be stored/.test(r.error)], [400, true, true]);
  assert.match(r.reference, /^P-/);
  assert.deepEqual([again.reference, (await s.all()).length], [r.reference, 1]);
});

test('a quick mail server answers as before, without waiting', async () => {
  const s = await site({ mailWaitMs: 60000 });
  const r = await s.post();
  assert.ok(r.ms < 2000);
  assert.deepEqual([r.message, r.confirmed], ['Inquiry sent successfully', true]);
});

test('a request that could not be saved still waits for its email: that is all there is of it', async () => {
  const s = await site({ leads: { add: async () => { throw new Error('full'); } }, send: () => pause(250) });
  const r = await s.post();
  assert.deepEqual([r.status, r.reference, r.confirmed], [200, undefined, true]);
  assert.ok(r.ms >= 450, 'the answer is the truth about the email');
});

test('the same code twice, later or at the same moment: one enquiry, one pair of emails, the same answer', async () => {
  const s = await site({ send: () => pause(20) });
  const [a, b] = await Promise.all([s.post({ sendCode: CODE }), s.post({ sendCode: CODE })]);
  const c = await s.post({ sendCode: CODE });
  for (const r of [b, c]) assert.deepEqual([r.status, r.reference, r.confirmed], [a.status, a.reference, a.confirmed]);
  assert.match(a.reference, /^A-/);
  assert.deepEqual([(await s.all()).length, s.mails.length, s.counted.length], [1, 2, 1]);
  const d = await s.post({ sendCode: 'b2'.repeat(16) });
  assert.notEqual(d.reference, a.reference, 'another code is another request');
  assert.equal((await s.all()).length, 2);
  // the memory holds the answer and nothing else
  assert.deepEqual(Object.keys(c).filter((k) => !['status', 'ms'].includes(k)).sort(), ['confirmed', 'message', 'reference', 'success']);
});

test('a missing or odd code is accepted as before, each time as a request of its own', async () => {
  const s = await site();
  const odd = [undefined, '', 'x', 'A1'.repeat(16), `${CODE}0`, `${CODE}\n`, 12, {}, [CODE], 'g'.repeat(32)];
  for (const sendCode of odd) for (let i = 0; i < 2; i++) assert.equal((await s.post({ sendCode })).status, 200, JSON.stringify(sendCode));
  assert.equal((await s.all()).length, odd.length * 2);
});

test('a refused request is not remembered, nor one that failed: the same code works once it is right', async () => {
  let up = false;
  const s = await site({ send: async () => { if (!up) throw new Error('down'); } });
  assert.equal((await s.post({ sendCode: CODE, email: 'not an address' })).status, 400);
  assert.equal((await s.post({ sendCode: CODE })).status, 200, 'corrected and sent again');
  const lost = await site({ leads: { add: async () => { throw new Error('full'); } }, send: async () => { if (!up) throw new Error('down'); } });
  assert.equal((await lost.post({ sendCode: CODE })).status, 500);
  up = true;
  assert.equal((await lost.post({ sendCode: CODE })).status, 200, 'a real second attempt');
});

test('a hidden-field bot that repeats a code cannot tell its answer from a real one', async () => {
  const s = await site();
  const real = [await s.post({ sendCode: CODE }), await s.post({ sendCode: CODE })], code = 'c3'.repeat(16);
  const bot = [await s.post({ website: 'x', sendCode: code }), await s.post({ website: 'x', sendCode: code })];
  assert.equal(real[0].reference, real[1].reference);
  assert.equal(bot[0].reference, bot[1].reference);
  assert.deepEqual(Object.keys(bot[1]).sort(), Object.keys(real[1]).sort());
  assert.equal((await s.all()).length, 1);
});

test('codes are kept for an hour and up to a ceiling, the oldest go first', async () => {
  let t = 0, n = 0;
  const once = sendOnce({ keepMs: 3600000, max: 3, now: () => t }), run = async () => ({ status: 200, body: ++n });
  const code = (i) => String(i).padStart(32, '0');
  assert.equal((await once(code(1), run)).body, 1);
  t = 3599999; assert.equal((await once(code(1), run)).body, 1, 'within the hour: the first answer');
  t = 3600000; assert.equal((await once(code(1), run)).body, 2, 'after it: a new request');
  for (const i of [2, 3, 4]) await once(code(i), run);
  assert.equal(once.size(), 3);
  assert.equal((await once(code(4), run)).body, 5, 'the newest are still known');
  assert.equal((await once(code(1), run)).body, 6, 'the oldest made room');
  t = 3 * 3600000; once.clear(); assert.equal(once.size(), 0, 'and they go without a new request, too');
});

test('the page gives each filled-in request a random code, and a changed or finished one a new code', () => {
  const keeper = codeKeeper();
  const a = keeper.codeFor('the request');
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.equal(keeper.codeFor('the request'), a, 'pressing Send again');
  const b = keeper.codeFor('the request, changed');
  assert.notEqual(b, a);
  keeper.done();
  assert.notEqual(keeper.codeFor('the request, changed'), b, 'the same request after it was sent is a new one');
  assert.equal(new Set(Array.from({ length: 200 }, () => codeKeeper().codeFor('the request'))).size, 200, 'nothing in it comes from the request');
});

/* ---------- the mail connection ---------- */
async function mailBox(onConnect, mailLimits) {
  const srv = net.createServer(onConnect);
  srv.on('error', () => {});
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  open.push(srv);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-mail-limits-')), file = path.join(dir, 'email-config.json');
  fs.writeFileSync(file, JSON.stringify({ smtpHost: '127.0.0.1', smtpPort: srv.address().port, smtpUser: 'u', smtpPassword: 'p', recipientEmail: INBOX }));
  for (const k of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'SITE_ENV']) process.env[k] = '';
  const none = () => {};
  return registerEmail({ use: none, get: none, post: none }, { settingsPath: () => file, rateLimit: none, adminAuth: none, audit: none, ...(mailLimits ? { mailLimits } : {}) });
}

test('the mail connection has limits: 10 seconds to connect, 10 for the greeting, 30 without any traffic', async () => {
  assert.deepEqual(MAIL_LIMITS, { dnsTimeout: 10000, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 30000 });
  const quick = { dnsTimeout: 300, connectionTimeout: 300, greetingTimeout: 150, socketTimeout: 250 };
  // a server that takes the connection and never greets
  const silent = await mailBox((s) => { s.on('error', () => {}); }, quick);
  let t = Date.now();
  await assert.rejects(silent.sendEmail('a@example.com', 'x', 'x'), /greeting/i);
  assert.ok(Date.now() - t < 2000);
  // and one that greets and then says nothing more
  const stuck = await mailBox((s) => { s.on('error', () => {}); s.write('220 localhost ESMTP\r\n'); }, quick);
  t = Date.now();
  await assert.rejects(stuck.sendEmail('a@example.com', 'x', 'x'), /timeout/i);
  assert.ok(Date.now() - t < 2000);
});
