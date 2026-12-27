// The work of a map around it (WO-39): a due step of a won order is in Follow-ups and in the 08:00
// email of whoever does it; the file store never throws away an order whose map is running; a person
// who leaves frees their steps, and who holds the request reads it in the same email; a request that
// moves to the other line puts its map aside. Pretend sign-ins and a pretend mailer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { plan, dueText } from '../lib/follow-rules.js';
import { remindersDue, morningLine, stepMail, handOverMail, registerStaffReminders } from '../lib/staff-reminders.js';
import { fileLeadStore, StoreFull } from '../lib/lead-store.js';
import { registerWorkMoves } from '../lib/work-moves.js';
import { registerRequestMap } from '../lib/request-map.js';
import { mapFrom, setState, fillDoc, whoIs, inWork } from '../lib/map-rules.js';
import { DEFAULT_WEEK } from '../lib/working-time.js';
import { fakePage } from './fake-page.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const PATTERNS = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'request-patterns.json'), 'utf8'));
const readJsonFile = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJsonFile = (f, v) => { fs.writeFileSync(f, JSON.stringify(v)); return true; };
const addis = (s) => Date.parse(`${s}:00+03:00`);
const MEMBERS = [
  { id: 'hana', name: 'Hana', role: 'pack', email: 'hana@example.com' },
  { id: 'dawit', name: 'Dawit', role: 'pack', email: 'dawit@example.com' },
  { id: 'abebe', name: 'Abebe', role: 'agri', email: 'abebe@example.com' },
  { id: 'meron', name: 'Meron', role: 'manager', email: 'meron@example.com' },
];
const by = (id) => { const m = MEMBERS.find((x) => x.id === id); return { id: m.id, name: m.name }; };
const person = (id) => ({ kind: 'person', ...by(id) });
let n = 0;
const newId = () => `s_${++n}`;
const START = addis('2026-12-28T10:00'); // Monday
/** A won order held by Hana whose map stands at "Deposit" (4 working days: due Friday 1 January). */
function order(over = {}, line = 'pack') {
  const rec = { id: `inq_${++n}_abc`, createdAt: new Date(addis('2026-12-20T09:00')).toISOString(), status: 'won', history: [{ status: 'won', at: new Date(START).toISOString() }], name: `Buyer ${n}`, product: line === 'pack' ? 'Paper bags' : 'Sesame', line, assignee: by('hana'), files: [], activity: [{ id: 'a', type: 'call', at: new Date(START).toISOString(), by: by('hana') }], map: mapFrom(PATTERNS[line].steps, { line, by: by('hana'), now: START, newId }), ...over };
  if (line === 'pack' && rec.map) for (const name of ['Quote', 'Artwork received', 'Design approved', 'Order confirmed']) tick(rec, name);
  return rec;
}
const at = (rec, name) => rec.map.steps.find((s) => s.name === name);
function tick(rec, name, more = {}) {
  const s = at(rec, name);
  for (const d of s.docs) fillDoc(rec, s, { doc: d.id, note: 'Seen' }, by('hana'), { now: START, newId });
  assert.deepEqual(setState(rec, s, { state: 'done', anyway: true, ...more }, by('hana'), START), {});
}
const seen = (list, me, now, oversees = false) => plan(list, { now: addis(now), week: DEFAULT_WEEK, me, oversees }).map((d) => [d.kind, d.group, d.label]);
const waitDeposit = 'Step: Deposit (waiting for the client; Bank slip missing)';

test('a due step of a won request is in Follow-ups, for who does the step; lost and archived ones are not', () => {
  const rec = order();
  assert.deepEqual(seen([rec], 'hana', '2026-12-29T09:00'), [['mapstep', 'soon', waitDeposit]]);
  assert.deepEqual(seen([rec], 'hana', '2027-01-01T09:00'), [['mapstep', 'today', waitDeposit]]);
  assert.deepEqual(seen([rec], 'hana', '2027-01-02T09:00'), [['mapstep', 'late', waitDeposit]]);
  assert.equal(dueText(plan([rec], { now: addis('2027-01-02T09:00'), me: 'hana' })[0], addis('2027-01-02T09:00')), 'Late since Fri 1 Jan, 17:30');
  assert.deepEqual(seen([rec], 'dawit', '2027-01-02T09:00'), [], 'not a colleague\'s: Hana holds it');
  assert.equal(seen([rec], 'meron', '2027-01-02T09:00', true).length, 1, 'a manager sees every line');
  for (const status of ['lost', 'archived']) assert.deepEqual(seen([{ ...rec, status }], 'hana', '2027-01-02T09:00'), []);
  // the step is Dawit's: it is in his list, not in Hana's
  at(rec, 'Deposit').who = person('dawit');
  assert.equal(seen([rec], 'dawit', '2027-01-02T09:00').length, 1);
  assert.equal(seen([rec], 'hana', '2027-01-02T09:00').length, 0);
  // nobody holds it: everyone on the line sees it, as with an enquiry nobody holds
  const loose = order({ assignee: undefined });
  assert.equal(seen([loose], 'dawit', '2027-01-02T09:00').length, 1);
  assert.equal(plan([loose], { now: addis('2027-01-02T09:00'), me: 'dawit' })[0].owner, null);
});

test('and in the 08:00 email of that person, with a link that opens the map', () => {
  process.env.SITE_URL = 'https://site.example';
  const rec = order();
  at(rec, 'Deposit').who = person('dawit');
  const mails = remindersDue({ now: addis('2027-01-02T08:05'), list: [rec], members: MEMBERS, week: DEFAULT_WEEK });
  assert.deepEqual(mails.map((m) => [m.kind, ...m.to]), [['morning', 'dawit@example.com'], ['morning', 'meron@example.com']]);
  assert.equal(mails[0].subject, 'Today: 1 step of a request to do');
  assert.match(mails[0].html, /Step: Deposit \(Bank slip missing\), Late since Fri 1 Jan, 17:30/);
  assert.ok(mails[0].html.includes(`https://site.example/team/packaging/#inbox?lead=${rec.id}&amp;tab=map`));
  assert.equal(remindersDue({ now: addis('2027-01-02T08:05'), list: [{ ...rec, status: 'lost' }], members: MEMBERS, week: DEFAULT_WEEK }).length, 0);
  assert.equal(morningLine([{ kind: 'accept' }, { kind: 'mapstep' }, { kind: 'mapstep' }]), '1 to accept, 2 steps of requests to do');
});

test('the file store never drops an order whose map is running; the oldest finished one goes before it, and when none may go it refuses', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'olira-map-store-')), 'inquiries.json'), dropped = [];
  const store = fileLeadStore({ file, readJsonFile, writeJsonFile, max: 3, onDrop: (r) => dropped.push(r.id) });
  const oldest = order(), finished = order({ map: undefined }), done = order();
  for (const s of done.map.steps) s.state = 'done';
  for (const r of [oldest, finished, done]) await store.add(r);
  const next = () => ({ id: `inq_${++n}_new`, status: 'new', createdAt: new Date().toISOString() });
  await store.add(next());
  assert.deepEqual(dropped, [finished.id], 'not the oldest, whose map is running');
  await store.add(next());
  assert.deepEqual(dropped, [finished.id, done.id], 'a map with every step done holds nothing');
  await assert.rejects(() => store.add(next()), StoreFull);
  assert.ok((await store.all()).some((r) => r.id === oldest.id));
  // a lost request's map can never be finished: it holds nothing back either
  const lost = await store.get(oldest.id); lost.status = 'lost'; await store.put(lost);
  await store.add(next());
  assert.equal(dropped.at(-1), oldest.id);
});

const servers = [];
test.after(() => { for (const s of servers) s.close(); });
const user = (id) => { const m = MEMBERS.find((x) => x.id === id && x.active !== false); return m && { ...m }; };
async function box() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-map-work-'));
  const leads = fileLeadStore({ file: path.join(dir, 'inquiries.json'), readJsonFile, writeJsonFile });
  const mails = [], app = express();
  app.use(express.json());
  const teamAuth = (req, res, next) => { const u = user(req.get('x-user')); if (!u) return res.status(401).json({}); req.user = u; return next(); };
  const roleAuth = (roles) => (req, res, next) => teamAuth(req, res, () => (roles.includes(req.user.role) ? next() : res.status(403).json({})));
  const adminAuth = (req, res, next) => (req.get('x-admin') === 'yes' ? next() : res.status(401).json({}));
  const sendEmail = async (to, subject, html, extra = {}) => { mails.push({ to: [to, ...String(extra.bcc || '').split(', ').filter(Boolean)], subject, html }); };
  const common = { dataDir: dir, repoDataDir: path.join(ROOT, 'data'), readJsonFile, writeJsonFile, audit: () => {}, logError: () => {}, leads, teamAuth, roleAuth, adminAuth, readTeam: () => ({ members: MEMBERS }), sendEmail, loadEmailConfig: () => ({ smtpUser: 'u', smtpPassword: 'p' }), workspaceUrl: (r) => `https://site.example/team/#inbox?lead=${r.id}`, seen: (r) => r };
  const reminders = registerStaffReminders(app, common);
  const maps = registerRequestMap(app, { ...common, handedOver: reminders.handedOver });
  const moves = registerWorkMoves(app, { ...common, mapMoved: maps.moved });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  servers.push(server);
  const call = async (p, who, body, method = 'POST', headers = {}) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${p}`, { method, headers: { 'Content-Type': 'application/json', ...(who && { 'x-user': who }), ...headers }, body: body && JSON.stringify(body) });
    return { http: r.status, ...(await r.json().catch(() => ({}))) };
  };
  return { call, leads, mails, moves };
}
const settle = () => new Promise((r) => setTimeout(r, 40));

test('a person who leaves frees their steps; the request\'s holder and the managers read it in the same one email', async () => {
  const b = await box();
  // Dawit holds an open enquiry, does a step of Hana's order, and holds a won order himself
  const mine = order({ name: 'Hana Client' }), open = order({ name: 'Open Client', status: 'contacted', map: undefined, assignee: by('dawit') }), won = order({ name: 'Won Client', assignee: by('dawit') });
  at(mine, 'Printing').who = person('dawit'); at(mine, 'Checked').who = person('dawit');
  const agri = order({ name: 'Agri Client', assignee: by('abebe') }, 'agri');
  for (const r of [mine, open, won, agri]) await b.leads.add(r);
  assert.deepEqual(await b.call('/api/admin/team/dawit/held', null, null, 'GET', { 'x-admin': 'yes' }), { http: 200, open: 1, steps: 2 });
  MEMBERS.find((m) => m.id === 'dawit').active = false;
  try {
    assert.equal(await b.moves.handBack(by('dawit'), 'off'), 1);
    await settle();
    const now = await b.leads.get(mine.id);
    assert.deepEqual([at(now, 'Printing').who, at(now, 'Checked').who], [{ kind: 'holder' }, { kind: 'holder' }]);
    assert.equal(now.map.log.at(-1).title, 'Checked: nobody does it now');
    const to = (a) => b.mails.filter((m) => m.to.includes(a));
    assert.equal(to('hana@example.com').length, 1, 'one email, with both');
    assert.match(to('hana@example.com')[0].subject, /^1 open enquiry of Dawit went back to To accept$/);
    for (const m of [to('hana@example.com')[0], to('meron@example.com')[0]]) assert.ok(['Open Client', 'Hana Client', 'Printing, Checked', '2 steps', 'held by Hana', 'tab=map'].every((w) => m.html.includes(w)), m.html);
    assert.equal(to('meron@example.com').length, 1);
    assert.equal(to('abebe@example.com').length + to('dawit@example.com').length, 0, 'neither the other line nor who left');
    // the won order keeps his name for the figures, and its steps wait for anyone on the line
    const his = await b.leads.get(won.id);
    assert.equal(his.assignee.id, 'dawit');
    assert.equal(whoIs(his, at(his, 'Checked')), 'Nobody yet');
    assert.equal(seen([his], 'hana', '2027-01-02T09:00').length, 1);
    assert.ok(!inWork([his])[0].people.includes('dawit'));
    // handed to someone, it is looked after again
    const r = await b.call(`/api/team/inquiries/${won.id}/map/send`, 'meron', { to: 'hana' });
    assert.equal(whoIs(r.inquiry, at(r.inquiry, 'Checked')), 'Hana');
    assert.equal(await b.moves.handBack(by('dawit'), 'off'), 0, 'nothing twice');
    assert.equal(b.mails.filter((m) => /Dawit/.test(m.subject)).length, 2);
    // back at work and handed the order again: his once more, the old mark does not stay on it
    MEMBERS.find((m) => m.id === 'dawit').active = true;
    const back = await b.call(`/api/team/inquiries/${won.id}/map/send`, 'meron', { to: 'dawit' });
    assert.equal(whoIs(back.inquiry, at(back.inquiry, 'Checked')), 'Dawit');
  } finally { MEMBERS.find((m) => m.id === 'dawit').active = true; }
});

test('moved to the other line: asked first, the old map is put aside whole, the other line\'s steps start', async () => {
  const b = await box(), rec = order({ status: 'contacted' });
  tick(rec, 'Printing');
  await b.leads.add(rec);
  const no = await b.call(`/api/team/inquiries/${rec.id}/move`, 'hana', { to: 'agri' });
  assert.deepEqual([no.http, no.code], [409, 'map']);
  assert.match(no.error, /This request has a map\. It is put aside and the agriculture steps start/);
  assert.equal((await b.leads.get(rec.id)).line, 'pack', 'nothing moved');
  assert.equal((await b.call(`/api/team/inquiries/${rec.id}/move`, 'hana', { to: 'agri', map: 'aside' })).http, 200);
  const now = await b.leads.get(rec.id);
  assert.deepEqual([now.map.line, now.map.steps.map((s) => s.name)[1]], ['agri', 'Sample (if asked)']);
  assert.equal(now.maps.length, 1);
  assert.equal(at({ map: now.maps[0] }, 'Printing').state, 'done', 'kept as it stood');
  assert.match(now.maps[0].log.at(-1).title, /put aside/);
  // an enquiry without a map moves as before, and gets none
  const plain = order({ status: 'contacted', map: undefined }); await b.leads.add(plain);
  assert.equal((await b.call(`/api/team/inquiries/${plain.id}/move`, 'hana', { to: 'agri' })).http, 200);
  assert.equal((await b.leads.get(plain.id)).map, undefined);
});

test('a step sent to a colleague: one email, in plain text, that opens the map; the hand-over email of a won order says where it stands', async () => {
  const b = await box(), rec = order({ name: '<img src=x onerror=alert(1)>' });
  await b.leads.add(rec);
  const step = at(rec, 'Printing');
  assert.equal((await b.call(`/api/team/inquiries/${rec.id}/map/send`, 'hana', { to: 'dawit', step: step.id, days: 3 })).http, 200);
  await settle();
  assert.equal(b.mails.length, 1);
  const [m] = b.mails;
  assert.deepEqual([m.to, m.subject], [['dawit@example.com'], 'Hana sent you a step: Printing']);
  assert.match(m.html, /Your turn comes when Deposit is done; then it should be ready within 3 working days\. It needs: Job sheet\./);
  assert.ok(!m.html.includes('<img') && m.html.includes('&lt;img'), 'names are text');
  assert.ok(m.html.includes('&amp;tab=map'));
  const evil = stepMail(user('dawit'), rec, { step: { ...step, name: '<b>x</b>\r\nBcc: a@example.com', docs: [{ name: '<i>d</i>' }] }, by: { name: '<u>H</u>' } });
  assert.ok(!/<b>x|<i>d|<u>H/.test(evil.html) && !/[\r\n]/.test(evil.subject), 'and a subject is one line');
  await b.call(`/api/team/inquiries/${rec.id}/map/send`, 'meron', { to: 'meron', step: at(rec, 'Checked').id, days: 1 });
  await settle();
  assert.equal(b.mails.length, 1, 'nobody is emailed by themselves');
  assert.match(handOverMail(user('hana'), [rec], { by: by('meron'), now: START }).html, /4 of 9 steps done\. Next: Deposit, waiting for the client since Mon 28 Dec\./);
});

test('a stand-in sees the due steps of a colleague who is away, and the row opens the map', async () => {
  const rec = order();
  fakePage({ '/api/team/inquiries': { inquiries: [rec] } });
  const { session } = await import('../src/scripts/team/session.js');
  const { showFollowups } = await import('../src/scripts/team/lists.js');
  Object.assign(session, { user: { id: 'dawit', name: 'Dawit' }, line: 'pack', oversees: false, members: MEMBERS, away: [{ member: 'hana', until: '2099-01-01', standIn: 'dawit' }] });
  await showFollowups();
  const box = document.querySelector('#followupList');
  const cover = box.children.at(-1);
  assert.match(cover.textContent, /Covering for Hana/);
  assert.match(cover.textContent, /Step: Deposit/);
  const links = [], walk = (e) => { if (e.attrs?.href) links.push(e.attrs.href); for (const k of e.children || []) walk(k); };
  walk(cover);
  assert.deepEqual(links, [`#inbox?lead=${rec.id}&tab=map`]);
  assert.ok(!/Take over/.test(cover.children.at(-1).textContent), 'a step is not taken over: whoever covers does it');
});
