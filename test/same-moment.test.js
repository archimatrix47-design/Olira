// Two people, or a person and the website, work on one enquiry at the same moment (work order
// WO-5): nobody's work is undone, "already accepted" is said, and a reply or a file that has
// gone out once does not go out twice. The real routes on the real file store, with a pause
// after every reading so that both have read before either saves.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { registerWorkspace } from '../lib/workspace.js';
import { fileLeadStore } from '../lib/lead-store.js';

const readJsonFile = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJsonFile = (f, v) => { fs.writeFileSync(f, JSON.stringify(v)); return true; };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const servers = [];
test.after(() => { for (const s of servers) s.close(); });

async function desk({ send = async () => {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-desk-')), mails = [];
  const real = fileLeadStore({ file: path.join(dir, 'inquiries.json'), readJsonFile, writeJsonFile });
  const leads = { ...real, get: async (id) => { const rec = await real.get(id); await pause(40); return rec; } };
  const rec = await real.add({ id: 'inq_1_aaaa', createdAt: new Date().toISOString(), name: 'Buyer', email: 'buyer@example.com', line: 'pack', product: 'Packaging', status: 'new' });
  const app = express();
  app.use(express.json());
  registerWorkspace(app, {
    dataDir: dir, audit: () => {}, logError: () => {}, leads, makeRateLimiter: () => (_q, _s, next) => next(),
    teamAuth: (req, _res, next) => { const n = req.headers['x-who']; req.user = { id: n, name: n, role: 'pack', email: `${n}@example.com` }; next(); },
    readTeam: () => ({ members: [] }), loadEmailConfig: () => ({ smtpUser: 'u', smtpPassword: 'p', recipientEmail: 'inbox@example.com' }),
    sendEmail: async (to, subject) => { mails.push(subject); await send(real); },
  });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  servers.push(server);
  const call = async (who, what, body) => {
    const form = body instanceof FormData;
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/team/inquiries/${rec.id}${what}`, { method: 'POST', headers: { 'x-who': who, ...(form ? {} : { 'Content-Type': 'application/json' }) }, body: form ? body : JSON.stringify(body) });
    return { status: r.status, ...(await r.json()) };
  };
  return { call, mails, dir, now: () => real.get(rec.id), real };
}

test('two members press Accept at once: one has it, the other is told who', async () => {
  const d = await desk();
  const got = await Promise.all([d.call('Hana', '', { assign: 'me' }), d.call('Dawit', '', { assign: 'me' })]);
  assert.deepEqual(got.map((r) => r.status).sort(), [200, 409]);
  const cur = await d.now();
  assert.equal(got.find((r) => r.status === 409).error, `${cur.assignee.name} has already accepted this enquiry.`);
  assert.equal(cur.activity.length, 1);
});

test('a note and a stage change at once are both kept', async () => {
  const d = await desk();
  const got = await Promise.all([d.call('Hana', '/activity', { type: 'note', text: 'Wants two sizes.' }), d.call('Hana', '', { status: 'contacted' }), d.call('Hana', '/activity', { type: 'call', text: 'Called.' })]);
  assert.deepEqual(got.map((r) => r.status), [200, 200, 200]);
  const cur = await d.now();
  assert.equal(cur.status, 'contacted');
  for (const t of ['Wants two sizes.', 'Called.']) assert.equal(cur.activity.filter((a) => a.text === t).length, 1, t);
});

test('a reply goes out once and is added to what others did while it was being sent', async () => {
  const d = await desk({ send: async (store) => { const cur = await store.get('inq_1_aaaa'); cur.activity = [{ type: 'note', text: 'While you were sending.' }]; await store.put(cur); } });
  const [reply, note] = await Promise.all([d.call('Hana', '/reply', { subject: 'Your quote', body: 'Dear buyer, here it is.', copyMe: false }), d.call('Dawit', '/activity', { type: 'note', text: 'A colleague writes.' })]);
  assert.deepEqual([reply.status, note.status, d.mails.length], [200, 200, 1]);
  const cur = await d.now();
  assert.equal(cur.activity.filter((a) => a.type === 'reply').length, 1);
  assert.ok(cur.activity.some((a) => a.text === 'While you were sending.'));
  assert.equal(cur.status, 'contacted');
});

test('two files added at once are both on the enquiry, each stored once', async () => {
  const d = await desk();
  const pdf = (name) => { const f = new FormData(); f.append('file', new Blob([`%PDF-1.7\n${name} plain test file\n%%EOF\n`], { type: 'application/pdf' }), name); return f; };
  const got = await Promise.all([d.call('Hana', '/files', pdf('one.pdf')), d.call('Dawit', '/files', pdf('two.pdf'))]);
  assert.deepEqual(got.map((r) => r.status), [200, 200]);
  assert.deepEqual((await d.now()).files.map((f) => f.name).sort(), ['one.pdf', 'two.pdf']);
  assert.equal(fs.readdirSync(path.join(d.dir, 'client-files', 'inq_1_aaaa')).length, 2);
});
