// Enquiries change hands (WO-13, SX-10): to the other line, many at once, to a stand-in while
// someone is away, and back to "To accept" when a person leaves. The box on its own port with a
// file store, pretend sign-ins and a pretend mailer: no mail leaves this computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { registerWorkMoves, awayOn } from '../lib/work-moves.js';
import { fileLeadStore } from '../lib/lead-store.js';
import { checkAdded } from '../lib/staff-intake.js';
import { referenceOf } from '../lib/enquiry.js';
import { stageWhenLetGo } from '../lib/lead-rules.js';
import { dayKey } from '../lib/format.js';

const readJsonFile = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJsonFile = (f, v) => { fs.writeFileSync(f, JSON.stringify(v)); return true; };
const MEMBERS = [
  { id: 'abebe', name: 'Abebe', role: 'agri', email: 'abebe@example.com' },
  { id: 'sara', name: 'Sara', role: 'agri', email: 'sara@example.com' },
  { id: 'hana', name: 'Hana', role: 'pack', email: 'hana@example.com' },
  { id: 'dawit', name: 'Dawit', role: 'pack', email: 'dawit@example.com' },
  { id: 'meron', name: 'Meron', role: 'manager', email: 'meron@example.com' },
  { id: 'tigist', name: 'Tigist', role: 'manager', email: 'tigist@example.com' },
  { id: 'off', name: 'Off', role: 'pack', email: 'off@example.com', active: false },
];
const user = (id) => { const m = MEMBERS.find((x) => x.id === id && x.active !== false); return m && { id: m.id, name: m.name, email: m.email, role: m.role }; };
const servers = [];
test.after(() => { for (const s of servers) s.close(); });
const tick = () => new Promise((r) => setTimeout(r, 30));
let n = 0;
const enquiry = (over = {}) => ({ id: `inq_${Date.now()}_${(++n).toString(36).padStart(6, '0')}`, createdAt: '2026-12-20T07:00:00.000Z', status: 'new', name: 'Buyer', email: 'buyer@example.com', product: 'Humera sesame', line: 'agri', message: 'A price, please.', ...over });

async function box() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-moves-'));
  const leads = fileLeadStore({ file: path.join(dir, 'inquiries.json'), readJsonFile, writeJsonFile });
  const mails = [], log = [];
  const app = express();
  app.use(express.json());
  const as = (req) => user(req.get('x-user'));
  const teamAuth = (req, res, next) => { const u = as(req); if (!u) return res.status(401).json({ error: 'Unauthorized' }); req.user = u; return next(); };
  const roleAuth = (roles, msg) => (req, res, next) => { const u = as(req); if (!u) return res.status(401).end(); if (!roles.includes(u.role)) return res.status(403).json({ error: msg }); req.user = u; return next(); };
  const adminAuth = (req, res, next) => (req.get('x-admin') === 'yes' ? next() : res.status(401).json({ error: 'Unauthorized' }));
  const moves = registerWorkMoves(app, {
    dataDir: dir, readJsonFile, writeJsonFile, audit: (e, _r, x) => log.push({ e, ...x }), logError: () => {}, leads, teamAuth, roleAuth, adminAuth,
    readTeam: () => ({ members: MEMBERS }), sendEmail: async (to, subject, html, extra = {}) => { mails.push({ to, subject, html, ...extra }); },
    loadEmailConfig: () => ({ smtpUser: 'u', smtpPassword: 'p' }), workspaceUrl: (r) => `https://site.example/team/#inbox?lead=${r.id}`, seen: (r) => r,
  });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  servers.push(server);
  const call = async (method, p, who, body, headers = {}) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${p}`, { method, headers: { 'Content-Type': 'application/json', ...(who && { 'x-user': who }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, ...(await r.json().catch(() => ({}))) };
  };
  const add = async (over) => leads.add(enquiry(over));
  const everyone = (m) => [m.to, ...String(m.bcc || '').split(', ').filter(Boolean)];
  return { call, add, leads, mails, log, dir, moves, everyone };
}

test('paper bags asked for on the export form reach the packaging team in two presses, with files, notes, reference and arrival time intact', async () => {
  const b = await box();
  const rec = await b.add({ product: 'Paper bags', status: 'read', assignee: { id: 'abebe', name: 'Abebe', at: '2026-12-20T08:00:00.000Z' }, files: [{ id: 'f_1', name: 'logo.png', size: 10 }], activity: [{ id: 'a1', type: 'note', at: '2026-12-20T08:01:00.000Z', text: 'Wants bags', by: { id: 'abebe', name: 'Abebe' } }] });
  const ref = referenceOf(rec);
  // a packaging member cannot see it before; another agriculture member cannot move what they do not hold
  assert.equal((await b.call('POST', `/api/team/inquiries/${rec.id}/move`, 'hana', { to: 'pack' })).status, 404);
  assert.equal((await b.call('POST', `/api/team/inquiries/${rec.id}/move`, 'sara', { to: 'pack' })).status, 403);
  assert.equal((await b.call('POST', `/api/team/inquiries/${rec.id}/move`, 'abebe', { to: 'agri' })).status, 400, 'the other line, not its own');
  const r = await b.call('POST', `/api/team/inquiries/${rec.id}/move`, 'abebe', { to: 'pack' });
  assert.equal(r.status, 200);
  assert.equal(r.inquiry, null, 'the agriculture member no longer gets it back');
  const now = await b.leads.get(rec.id);
  assert.equal(now.line, 'pack');
  assert.equal(now.assignee, undefined, 'it lands in the other team\'s To accept');
  assert.equal(now.status, 'new', 'nobody spoke to the buyer yet: back to New');
  assert.equal(referenceOf(now), ref, 'the reference the buyer was given stays');
  assert.equal(now.createdAt, rec.createdAt, 'the age still counts from arrival');
  assert.deepEqual(now.files, rec.files);
  assert.equal(now.activity[0].text, 'Wants bags');
  assert.deepEqual([now.activity.at(-1).type, now.activity.at(-1).text], ['moved', 'agriculture to packaging']);
  // now it is packaging's: agriculture cannot see it, packaging can
  assert.equal((await b.call('POST', `/api/team/inquiries/${rec.id}/move`, 'sara', { to: 'agri' })).status, 404);
  await tick();
  assert.equal(b.mails.length, 1);
  assert.deepEqual(b.everyone(b.mails[0]).sort(), ['dawit@example.com', 'hana@example.com', 'meron@example.com', 'tigist@example.com'], 'the packaging team and the managers, not agriculture');
  assert.equal(b.mails[0].replyTo, 'buyer@example.com');
  assert.ok(b.mails[0].html.includes(ref));
});

test('a spoken-to enquiry keeps its stage when it moves or is let go; the manager moves any open one; a closed one never moves', async () => {
  const b = await box();
  const talked = await b.add({ status: 'contacted', activity: [{ id: 'c', type: 'call', at: '2026-12-20T09:00:00.000Z', text: 'Called', by: { id: 'abebe', name: 'Abebe' } }] });
  const r = await b.call('POST', `/api/team/inquiries/${talked.id}/move`, 'meron', { to: 'pack' });
  assert.equal(r.status, 200);
  assert.equal(r.inquiry.status, 'contacted');
  assert.equal(r.inquiry.line, 'pack', 'a manager gets it back');
  assert.equal(stageWhenLetGo({ status: 'read' }), 'new');
  assert.equal(stageWhenLetGo({ status: 'read', activity: [{ type: 'noanswer', at: '2026-12-20T09:00:00Z' }] }), 'new', '"no answer" is not a conversation');
  assert.equal(stageWhenLetGo({ status: 'read', activity: [{ type: 'whatsapp', at: '2026-12-20T09:00:00Z' }] }), 'read');
  const won = await b.add({ status: 'won' });
  assert.equal((await b.call('POST', `/api/team/inquiries/${won.id}/move`, 'meron', { to: 'pack' })).status, 409);
  // a client added by hand, with no email address, moves like any other
  const { rec } = checkAdded({ phone: '0911 000 107', name: 'Caller', note: 'Wants paper bags', line: 'agri' }, { user: { id: 'meron', name: 'Meron', role: 'manager' }, members: MEMBERS, now: Date.now() });
  await b.leads.add(rec);
  const moved = await b.call('POST', `/api/team/inquiries/${rec.id}/move`, 'meron', { to: 'pack' });
  assert.equal(moved.status, 200);
  assert.equal(moved.inquiry.email, '');
  assert.equal(moved.inquiry.source, 'call');
});

test('20 enquiries are handed out in one press after ticking; another line, a closed one and a team member are refused', async () => {
  const b = await box();
  const ids = [];
  for (let i = 0; i < 20; i++) ids.push((await b.add({ product: 'Pizza boxes', line: 'pack' })).id);
  const agri = await b.add({}), closed = await b.add({ line: 'pack', status: 'lost' });
  assert.equal((await b.call('POST', '/api/team/hand-out', 'hana', { ids, to: 'hana' })).status, 403, 'only a manager hands out');
  assert.equal((await b.call('POST', '/api/team/hand-out', 'meron', { ids, to: 'off' })).status, 400, 'not to a switched-off account');
  assert.equal((await b.call('POST', '/api/team/hand-out', 'meron', { ids, to: 'meron' })).status, 400, 'a manager holds one with "I will take this one"');
  const r = await b.call('POST', '/api/team/hand-out', 'meron', { ids: [...ids, agri.id, closed.id], to: 'hana' });
  assert.equal(r.status, 200);
  assert.equal(r.done, 20);
  assert.deepEqual(r.skipped.map((s) => s.why).sort(), ['closed', 'line']);
  const all = await b.leads.all();
  for (const id of ids) { const x = all.find((y) => y.id === id); assert.equal(x.assignee.id, 'hana'); assert.equal(x.status, 'read'); assert.equal(x.activity.at(-1).type, 'assigned'); }
  assert.equal(all.find((y) => y.id === agri.id).assignee, undefined);
  // and back to nobody: New again, nobody spoke to them
  const back = await b.call('POST', '/api/team/hand-out', 'meron', { ids: ids.slice(0, 3), to: 'none' });
  assert.equal(back.done, 3);
  for (const x of back.inquiries) { assert.equal(x.assignee, undefined); assert.equal(x.status, 'new'); }
});

test('a stand-in can take over while the colleague is away, and cannot the day after', async () => {
  const b = await box();
  const rec = await b.add({ status: 'read', assignee: { id: 'abebe', name: 'Abebe', at: '2026-12-20T08:00:00.000Z' } });
  assert.equal((await b.call('POST', `/api/team/inquiries/${rec.id}/take-over`, 'sara', {})).code, 'not_away', 'not while Abebe is at work');
  assert.equal((await b.call('POST', '/api/team/away', 'sara', { member: 'abebe', until: dayKey(), standIn: 'sara' })).status, 403, 'only for oneself');
  assert.equal((await b.call('POST', '/api/team/away', 'abebe', { until: dayKey(), standIn: 'hana' })).status, 400, 'the stand-in is on the same team');
  assert.equal((await b.call('POST', '/api/team/away', 'abebe', { until: '2020-01-01', standIn: 'sara' })).status, 400, 'not a day gone by');
  assert.equal((await b.call('POST', '/api/team/away', 'abebe', { until: dayKey(), standIn: 'sara' })).status, 200);
  const seen = await b.call('GET', '/api/team/away', 'hana');
  assert.deepEqual(seen.away, [{ member: 'abebe', until: dayKey(), standIn: 'sara', by: 'Abebe' }]);
  assert.equal((await b.call('POST', `/api/team/inquiries/${rec.id}/take-over`, 'meron', {})).status, 403, 'only the named stand-in');
  const r = await b.call('POST', `/api/team/inquiries/${rec.id}/take-over`, 'sara', {});
  assert.equal(r.status, 200);
  assert.equal(r.inquiry.assignee.id, 'sara');
  assert.deepEqual([r.inquiry.activity.at(-1).type, r.inquiry.activity.at(-1).text], ['takeover', 'Abebe']);
  // the day after the last day away
  const other = await b.add({ status: 'read', assignee: { id: 'abebe', name: 'Abebe', at: '2026-12-20T08:00:00.000Z' } });
  const yesterday = dayKey(Date.now() - 86400000);
  writeJsonFile(path.join(b.dir, 'away.json'), { abebe: { until: yesterday, standIn: 'sara' } });
  assert.equal(awayOn({ until: yesterday }), false);
  assert.equal((await b.call('POST', `/api/team/inquiries/${other.id}/take-over`, 'sara', {})).code, 'not_away');
  assert.equal((await b.call('GET', '/api/team/away', 'sara')).away.length, 0);
  // the manager says someone is away, and "back"
  assert.equal((await b.call('POST', '/api/team/away', 'meron', { member: 'hana', until: dayKey(), standIn: 'dawit' })).status, 200);
  assert.equal((await b.call('POST', '/api/team/away', 'meron', { member: 'hana', back: true })).status, 200);
  assert.equal((await b.call('GET', '/api/team/away', 'meron')).away.length, 0);
});

test('when a person leaves, their open work goes back to To accept; each team reads only its own line, the managers all (SX-10)', async () => {
  const b = await box();
  const meron = { id: 'meron', name: 'Meron' };
  const held = (line, over = {}) => b.add({ line, product: line === 'pack' ? 'Pizza boxes' : 'Humera sesame', status: 'read', assignee: { ...meron, at: '2026-12-20T08:00:00.000Z' }, ...over });
  const a1 = await held('agri', { name: 'Agri Client' }), p1 = await held('pack', { name: 'Pack Client' });
  const p2 = await held('pack', { name: 'Spoken Client', status: 'contacted', activity: [{ id: 'x', type: 'call', at: '2026-12-20T09:00:00.000Z', text: 'Called' }] });
  const shut = await held('pack', { status: 'won' });
  // the admin's question first: a number, never the enquiries
  assert.equal((await b.call('GET', '/api/admin/team/meron/held', null)).status, 401, 'not without the admin');
  const count = await b.call('GET', '/api/admin/team/meron/held', null, undefined, { 'x-admin': 'yes' });
  assert.deepEqual(count, { status: 200, open: 3, steps: 0 });
  assert.equal(await b.moves.handBack({ id: 'meron', name: 'Meron' }, 'removed'), 3);
  const all = await b.leads.all();
  for (const x of [a1, p1, p2]) assert.equal(all.find((y) => y.id === x.id).assignee, undefined);
  assert.equal(all.find((y) => y.id === p1.id).status, 'new');
  assert.equal(all.find((y) => y.id === p2.id).status, 'contacted', 'spoken to: it keeps its stage');
  assert.equal(all.find((y) => y.id === shut.id).assignee.id, 'meron', 'a closed one stays with whoever closed it');
  assert.equal(all.find((y) => y.id === a1.id).activity.at(-1).text, 'Meron: their account was removed');
  await tick();
  const to = (addr) => b.mails.filter((m) => b.everyone(m).includes(addr));
  const [toAgri] = to('abebe@example.com'), [toPack] = to('hana@example.com'), [toBoss] = to('tigist@example.com');
  assert.equal(to('meron@example.com').length, 0, 'not the person who left');
  assert.ok(toAgri && toPack && toBoss);
  assert.ok(['Agri Client', 'Pack Client', 'Spoken Client'].every((c) => toBoss.html.includes(c)), 'the managers read all of them');
  assert.equal(to('tigist@example.com').length, 1, 'one email to a manager');
  assert.ok(toAgri.html.includes('Agri Client') && !toAgri.html.includes('Pack Client') && !toAgri.html.includes('Spoken Client'), 'agriculture reads only its own');
  assert.ok(toPack.html.includes('Pack Client') && toPack.html.includes('Spoken Client') && !toPack.html.includes('Agri Client'), 'packaging reads only its own');
  assert.match(toPack.subject, /^2 open enquiries of Meron went back to To accept$/);
  assert.match(toAgri.html, /because their account was removed/);
  assert.equal(to('sara@example.com').length, 1);
  assert.equal(await b.moves.handBack({ id: 'meron', name: 'Meron' }, 'off'), 0, 'nothing twice');
});
