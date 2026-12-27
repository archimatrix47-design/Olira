// Clients beyond the website (WO-14 with the nine additions of the staff review): staff add a client
// who called, wrote on WhatsApp or Telegram, or walked in. Phone first, a name and one line are
// enough, no email goes to the client, the person who adds it holds it, and the figures say which
// enquiries came through the website. Also "Edit details" (SX-5) and the next step.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { registerStaffIntake, checkAdded } from '../lib/staff-intake.js';
import { registerWorkspace } from '../lib/workspace.js';
import { fileLeadStore } from '../lib/lead-store.js';
import { contactFigure, personFigure, contactSpeed, fromWebsite, twoParts, twoPartsText, othersSince, othersNote, detailsOf, phoneMark, firstContactAt } from '../lib/lead-rules.js';
import { buildAiLog } from '../lib/ai-log.js';
import { progress } from '../lib/targets-progress.js';
import { dayKey } from '../lib/format.js';
import { whoIsIt, groupBuyers, summarise, asLead } from '../src/scripts/team/buyer-groups.js';

const DAY = 86400000, NOW = Date.now(), ago = (d) => new Date(NOW - d * DAY).toISOString();
const HANA = { id: 'hana', name: 'Hana', role: 'pack' }, ABEBE = { id: 'abebe', name: 'Abebe', role: 'agri' }, MERON = { id: 'meron', name: 'Meron', role: 'manager' };
const MEMBERS = [{ ...HANA, active: true }, { id: 'dawit', name: 'Dawit', role: 'pack', active: true }, { ...ABEBE, active: true }, { id: 'gone', name: 'Gone', role: 'pack', active: false }];
const CATALOGUE = [{ id: 'pizza', name: 'Pizza boxes' }, { id: 'burger', name: 'Burger boxes' }];
const CALLER = { phone: '0911 000 107', name: 'Enat Burger', note: 'Wants a price for 3,000 pizza boxes, medium.' };

/* ---------- the rules ---------- */

test('a phone number, a name and one line are enough; it starts as Contacted, held by whoever adds it, with the first call written', () => {
  const { rec } = checkAdded(CALLER, { user: HANA, members: MEMBERS, catalogue: CATALOGUE, now: NOW });
  assert.deepEqual([rec.line, rec.status, rec.source, rec.assignee.id, rec.email, rec.message, rec.addedBy.id], ['pack', 'contacted', 'call', 'hana', '', CALLER.note, 'hana']);
  assert.match(rec.id, /^inq_\d+_[a-f0-9]{6}$/);
  assert.match(rec.ref, /^P-\d{8}-/);
  assert.deepEqual(rec.history, [{ status: 'contacted', at: rec.createdAt, from: 'new', by: { id: 'hana', name: 'Hana' } }]);
  assert.deepEqual([rec.activity.length, rec.activity[0].type, rec.activity[0].how, rec.activity[0].at], [1, 'first', 'call', rec.createdAt]);
  assert.equal(firstContactAt(rec), Date.parse(rec.createdAt), 'the first conversation is a contact');
  // an email address alone is enough too; neither is not
  assert.ok(checkAdded({ email: 'buyer@example.com', name: 'B', product: 'Sesame' }, { user: ABEBE, now: NOW }).rec);
  const none = checkAdded({ name: 'B', note: 'x' }, { user: HANA, now: NOW });
  assert.deepEqual([none.status, none.field], [400, 'phone']);
  for (const [body, field] of [[{ ...CALLER, name: '' }, 'name'], [{ ...CALLER, note: '' }, 'note'], [{ ...CALLER, email: 'not-an-address' }, 'email'], [{ ...CALLER, phone: '12' }, 'phone'], [{ ...CALLER, way: 'pigeon' }, 'way'], [{ ...CALLER, way: 'toString' }, 'way']]) assert.equal(checkAdded(body, { user: HANA, now: NOW }).field, field, JSON.stringify(body));
});

test('a team adds for its own line only; the manager chooses the line and who takes it; nobody else adds', () => {
  assert.deepEqual([checkAdded({ ...CALLER, line: 'agri' }, { user: HANA, now: NOW }).status], [403]);
  assert.equal(checkAdded({ ...CALLER, line: 'pack' }, { user: HANA, now: NOW }).rec.line, 'pack');
  for (const role of ['admin', 'owner', undefined]) for (const line of ['pack', undefined]) assert.equal(checkAdded({ ...CALLER, line }, { user: { id: 'x', name: 'X', role }, now: NOW }).status, 403, `${role} ${line}`);
  assert.equal(checkAdded(CALLER, { user: MERON, now: NOW }).field, 'line');
  const loose = checkAdded({ ...CALLER, line: 'agri' }, { user: MERON, members: MEMBERS, now: NOW }).rec;
  assert.deepEqual([loose.line, loose.assignee, loose.status], ['agri', undefined, 'contacted']);
  const given = checkAdded({ ...CALLER, line: 'pack', holder: 'dawit' }, { user: MERON, members: MEMBERS, now: NOW }).rec;
  assert.deepEqual([given.assignee.id, given.activity.at(-1).type, given.activity.at(-1).text], ['dawit', 'assigned', 'Dawit']);
  for (const holder of ['abebe', 'gone', 'nobody', 'meron']) assert.equal(checkAdded({ ...CALLER, line: 'pack', holder }, { user: MERON, members: [...MEMBERS, { ...MERON, active: true }], now: NOW }).field, 'holder', holder);
});

test('"When did they contact us?", the ways, the promise with its day, and a packing list from the catalogue', () => {
  const lastWeek = new Date(NOW - 6 * DAY).toISOString();
  const r = checkAdded({ ...CALLER, way: 'whatsapp', contactedAt: lastWeek, promise: { what: 'price', on: dayKey(NOW + DAY) } }, { user: HANA, now: NOW }).rec;
  assert.deepEqual([r.createdAt, r.source, r.history[0].at, r.activity[0].at, r.nextStep.what, r.nextStep.text, r.nextStep.on], [lastWeek, 'whatsapp', lastWeek, lastWeek, 'price', 'Send a price', dayKey(NOW + DAY)]);
  assert.ok(Date.parse(r.addedAt) >= NOW - 1000, 'when it was added stays known');
  for (const way of ['telegram', 'visit', 'fair', 'referral', 'mailbox', 'customer', 'other']) assert.equal(checkAdded({ ...CALLER, way }, { user: HANA, now: NOW }).rec.source, way);
  for (const contactedAt of [new Date(NOW + DAY).toISOString(), new Date(NOW - 400 * DAY).toISOString(), 'last Tuesday']) assert.equal(checkAdded({ ...CALLER, contactedAt }, { user: HANA, now: NOW }).field, 'contactedAt', contactedAt);
  for (const promise of [{ what: 'price', on: dayKey(NOW - 2 * DAY) }, { what: 'price', on: '2027-02-30' }, { what: 'price' }, { what: 'dinner', on: dayKey(NOW) }]) assert.equal(checkAdded({ ...CALLER, promise }, { user: HANA, now: NOW }).field, 'promise', JSON.stringify(promise));
  assert.equal(checkAdded({ ...CALLER, promise: { what: 'none' } }, { user: HANA, now: NOW }).rec.nextStep, undefined);
  const list = checkAdded({ ...CALLER, note: '', items: [{ name: 'pizza boxes', qty: '3,000' }, { name: 'Napkins', qty: '' }] }, { user: HANA, catalogue: CATALOGUE, now: NOW }).rec;
  assert.deepEqual([list.product, list.bundle], ['Several products', [{ name: 'Pizza boxes', productId: 'pizza', qty: 3000 }, { name: 'Napkins', qty: '' }]]);
  const one = checkAdded({ ...CALLER, items: [{ name: 'Burger boxes', qty: 500 }] }, { user: HANA, catalogue: CATALOGUE, now: NOW }).rec;
  assert.deepEqual([one.product, one.quantity, one.bundle, detailsOf(one).volume], ['Burger boxes', '500', undefined, '500']);
  assert.equal(checkAdded({ ...CALLER, items: [{ name: 'x', qty: 'lots' }] }, { user: HANA, now: NOW }).field, 'items');
});

/* ---------- the figures ---------- */

test('these clients are left out of "contacted within 24 hours" and of the visitor rates, and every total reads in two parts', () => {
  const site = { id: 's', createdAt: ago(3), status: 'contacted', line: 'pack', assignee: { id: 'hana', name: 'Hana', at: ago(3) }, activity: [{ type: 'call', at: ago(1), by: { id: 'hana' } }] };
  const added = checkAdded(CALLER, { user: HANA, now: NOW - 3 * DAY }).rec;
  assert.deepEqual([fromWebsite(site), fromWebsite(added), fromWebsite({ source: 'reorder' }), fromWebsite({ source: 'toString' })], [true, false, false, true]);
  // one website enquiry answered after two days: 0 of 1, whatever the callers (answered "at once") would add
  const f = contactFigure([site, added], NOW);
  assert.deepEqual([f.inTime, f.of], [0, 1]);
  assert.deepEqual([personFigure([site, added], 'hana', NOW).of, contactSpeed([site, added], NOW).reduce((n, r) => n + (r.value || 0), 0)], [1, 1]);
  const parts = twoParts([site, added, { ...site, id: 't' }]);
  assert.deepEqual(parts, { all: 3, website: 2, other: 1 });
  assert.equal(twoPartsText(parts), '2 website, 1 other');
  assert.equal(twoPartsText(twoParts([site])), 'All from the website');
  assert.equal(othersSince([site]), null);
  assert.match(othersNote(null), /All from the website so far/);
  assert.equal(othersSince([site, added]), Date.parse(added.addedAt));
  assert.match(othersNote(othersSince([site, added])), /count from \d{1,2} \w+ \d{4}\.$/);
  assert.deepEqual(progress([site, { ...added, createdAt: new Date(NOW).toISOString() }], {}, 'pack', NOW).parts.other, 1);
  // the AI log: all, website, other ways; the visitors' rate from the website ones
  const visits = { series: [], views: 100, uniques: 50, inquiries: 0, pages: {}, referrers: {}, devices: {}, productClicks: {}, channels: {}, campaigns: {}, langs: {}, countries: {}, entries: {}, heat: {}, events: {}, funnel: {}, eng: {}, leaves: 0, engaged: 0, secs: 0, vitals: {} };
  const log = buildAiLog({ now: NOW, days: 30, cur: visits, prev: visits, inquiries: [site, added] });
  assert.deepEqual([log.enquiries.received, log.enquiries.fromWebsite, log.enquiries.otherWays, log.enquiries.otherWaysCountedSince], [2, 1, { call: 1 }, dayKey(Date.parse(added.addedAt)) && new Date(Date.parse(added.addedAt)).toISOString().slice(0, 10)]);
  assert.equal(JSON.stringify(log).includes('0911'), false, 'no phone number in the AI log');
});

/* ---------- who is it ---------- */

test('"who is it" while the number is typed: any way of writing it, the open enquiry, and customers from before the website', () => {
  const open = { id: 'o', createdAt: ago(2), name: 'Enat', company: 'Enat Burger', phone: '+251 911 000 107', line: 'pack', status: 'contacted', assignee: { id: 'dawit', name: 'Dawit' } };
  const old = { id: 'w', createdAt: ago(60), name: 'Enat', company: 'Enat Burger', phone: '0911000107', line: 'pack', status: 'won', quote: { number: 'Q-1', currency: 'ETB', total: 54000, at: ago(59) } };
  const other = { id: 'x', createdAt: ago(1), name: 'Other', phone: '0922 111 222', line: 'pack', status: 'new' };
  const list = [open, old, other];
  for (const typed of ['0911 000', '0911000107', '+251 911 000 107', '251911000', '00251911000107']) {
    const k = whoIsIt({ phone: typed }, list);
    assert.equal(k.length, 1, typed);
    assert.deepEqual([k[0].open.id, k[0].latest.id], ['o', 'o'], typed);
    assert.match(k[0].said, /^Enat, Enat Burger, 2 enquiries, last quote ETB 54,000, 1 open, held by Dawit$/, typed);
  }
  assert.deepEqual(whoIsIt({ phone: '0911' }, list), [], 'too few digits to say');
  assert.deepEqual(whoIsIt({ phone: '0933 000 000' }, list), []);
  // only closed ones: no "add to the open enquiry"
  assert.equal(whoIsIt({ phone: '0911 000 107' }, [old])[0].open, null);
  // a customer from before the website, and the same customer once they have an enquiry
  const cust = { id: 'cus_1', name: 'Almaz', company: 'Almaz Cafe', phone: '0944 555 666', email: '', buys: 'Paper cups', note: 'Pays cash', line: 'pack', at: ago(10) };
  const k = whoIsIt({ phone: '+251944555666' }, list, [cust]);
  assert.deepEqual([k[0].said, k[0].customer.id, k[0].open, k[0].person.name], ['Almaz, Almaz Cafe, Customer before the website, buys Paper cups', 'cus_1', null, 'Almaz']);
  assert.deepEqual(whoIsIt({ email: 'nobody@example.com' }, list, [cust]), []);
  // under Buyers: known, and in no figure until they order
  const alone = summarise(groupBuyers([asLead(cust)])[0]);
  assert.deepEqual([alone.leads.length, alone.open, alone.won, alone.before.length, alone.name, alone.products], [0, 0, 0, 1, 'Almaz Cafe', ['Paper cups']]);
  const ordered = groupBuyers([...list, { id: 'n', createdAt: ago(0.1), name: 'Almaz', phone: '0944555666', line: 'pack', status: 'contacted', source: 'customer' }, asLead(cust)]).map(summarise).find((b) => b.before?.length);
  assert.deepEqual([ordered.leads.length, ordered.open, ordered.before[0].id], [1, 1, 'cus_1']);
  assert.equal(phoneMark('0944 555 666'), phoneMark('+251 944 555 666'));
});

/* ---------- through the server ---------- */

const readJsonFile = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJsonFile = (f, v) => { fs.writeFileSync(f, JSON.stringify(v)); return true; };
const servers = [];
test.after(() => { for (const s of servers) { s.closeAllConnections?.(); s.close(); } });
async function desk() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-intake-')), mails = [];
  const leads = fileLeadStore({ file: path.join(dir, 'inquiries.json'), readJsonFile, writeJsonFile });
  const people = { hana: HANA, abebe: ABEBE, meron: MERON, admin: { id: 'admin', name: 'Admin', role: 'admin' } };
  // as the real guard: the admin is turned away from every staff route
  const teamAuth = (req, res, next) => { const u = people[req.headers['x-who']]; if (!u) return res.status(401).json({ error: 'Sign in.' }); if (u.role === 'admin') return res.status(403).json({ error: 'Not for the admin.', code: 'admin' }); req.user = u; next(); };
  const app = express(); app.use(express.json());
  const sendEmail = async (m) => { mails.push(m); return { ok: true }; };
  const { seen } = registerWorkspace(app, { dataDir: dir, leads, audit: () => {}, logError: () => {}, makeRateLimiter: () => (_q, _s, next) => next(), readTeam: () => ({ members: MEMBERS }), loadEmailConfig: () => ({}), sendEmail, teamAuth, catalogue: () => CATALOGUE, agriProducts: () => [] });
  registerStaffIntake(app, { leads, teamAuth, readTeam: () => ({ members: MEMBERS }), audit: () => {}, logError: () => {}, catalogue: () => CATALOGUE, seen });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  servers.push(server);
  const ask = async (who, what, body) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/team${what}`, { method: body ? 'POST' : 'GET', headers: { 'x-who': who, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { http: r.status, ...(await r.json()) }; };
  return { leads, ask, mails };
}

test('the route: no email goes to the client, the same press is one enquiry, and the admin cannot add', async () => {
  const d = await desk();
  const r = await d.ask('hana', '/new-enquiry', { ...CALLER, code: 'c'.repeat(32) });
  assert.deepEqual([r.http, r.inquiry.status, r.inquiry.line, r.inquiry.assignee.id, r.inquiry.minimum === undefined], [200, 'contacted', 'pack', 'hana', false]);
  assert.equal((await d.ask('hana', '/new-enquiry', { ...CALLER, code: 'c'.repeat(32) })).inquiry.id, r.inquiry.id, 'a press sent twice');
  assert.equal((await d.leads.all()).length, 1);
  assert.equal(d.mails.length, 0, 'no thank-you, no notice');
  assert.deepEqual([(await d.ask('admin', '/new-enquiry', { ...CALLER, line: 'pack' })).http, (await d.ask('hana', '/new-enquiry', { ...CALLER, line: 'agri' })).http, (await d.ask('nobody', '/new-enquiry', CALLER)).http], [403, 403, 401]);
  const bad = await d.ask('hana', '/new-enquiry', { name: 'X', note: 'y' });
  assert.deepEqual([bad.http, bad.field], [400, 'phone']);
  assert.equal((await d.leads.all()).length, 1);
  // the other line's team never sees it; the manager does
  assert.equal((await d.ask('abebe', `/inquiries/${r.inquiry.id}/details`, { name: 'x' })).http, 404);
});

test('a client with no email, no message and no reference: quoted at once and sent by WhatsApp, details corrected, the next step kept', async () => {
  const d = await desk();
  const id = (await d.ask('hana', '/new-enquiry', { phone: '0911 000 107', name: 'Enat', product: 'Pizza boxes', promise: { what: 'price', on: dayKey() } })).inquiry.id;
  const QUOTE = { currency: 'ETB', vat: 'none', items: [{ item: 'Pizza boxes', detail: 'Medium', qty: 3000, unit: 'pieces', price: 20 }], extra: 0, validUntil: dayKey(NOW + 14 * DAY), terms: {}, notes: '' };
  const q = await d.ask('hana', `/inquiries/${id}/quote`, { quote: QUOTE });
  assert.deepEqual([q.http, q.inquiry.status, q.inquiry.quote.total], [200, 'contacted', 60000]);
  const sent = await d.ask('hana', `/inquiries/${id}/quote/sent`, { number: q.inquiry.quote.number, how: 'telegram' });
  assert.deepEqual([sent.http, sent.inquiry.status, sent.inquiry.quote.sent.how, sent.inquiry.activity.at(-1).type], [200, 'quoted', 'telegram', 'quote-sent']);
  assert.equal(d.mails.length, 0);
  // "Edit details": what changed, from what to what, in the timeline
  const e = await d.ask('hana', `/inquiries/${id}/details`, { phone: '0911 000 170', company: 'Enat Burger', quantity: '3,000 pieces', email: '' });
  assert.equal(e.http, 200);
  assert.deepEqual([e.inquiry.phone, e.inquiry.company, e.inquiry.quantity, detailsOf(e.inquiry).volume], ['0911 000 170', 'Enat Burger', '3,000 pieces', '3,000 pieces']);
  assert.deepEqual([e.inquiry.activity.at(-1).type, e.inquiry.activity.at(-1).text], ['details', 'Company: none to "Enat Burger"; Phone: "0911 000 107" to "0911 000 170"; Quantity: none to "3,000 pieces"']);
  assert.equal((await d.ask('hana', `/inquiries/${id}/details`, { phone: '0911 000 170' })).unchanged, true);
  for (const [body, field] of [[{ phone: '' }, 'phone'], [{ email: 'broken@' }, 'email'], [{ phone: '1' }, 'phone'], [{ name: '', company: '' }, 'name']]) assert.equal((await d.ask('hana', `/inquiries/${id}/details`, body)).field, field, JSON.stringify(body));
  // the promise is the next step: changed, then done
  const step = await d.ask('hana', `/inquiries/${id}/next-step`, { text: 'Send the sample', on: dayKey(NOW + 3 * DAY) });
  assert.deepEqual([step.inquiry.nextStep.text, step.inquiry.nextStep.on], ['Send the sample', dayKey(NOW + 3 * DAY)]);
  for (const body of [{ text: '', on: dayKey() }, { text: 'x', on: dayKey(NOW - 3 * DAY) }, { text: 'x', on: 'soon' }]) assert.equal((await d.ask('hana', `/inquiries/${id}/next-step`, body)).http, 400, JSON.stringify(body));
  const done = await d.ask('hana', `/inquiries/${id}/next-step`, { done: true });
  assert.deepEqual([done.inquiry.nextStep, done.inquiry.activity.at(-1).text], [undefined, 'Done: Send the sample']);
});

test('nothing in the pages or the public answers is built from the customer list or the added enquiries', () => {
  const src = (dir) => fs.readdirSync(dir, { recursive: true }).filter((f) => /\.(astro|ts|js|mjs)$/.test(f)).map((f) => [path.join(dir, f), fs.readFileSync(path.join(dir, f), 'utf8')]);
  for (const [file, text] of [...src('src/pages'), ...src('src/lib')]) assert.equal(/customers\.json|\/api\/team\/customers|new-enquiry/.test(text), false, file);
});
