// The customers from before the website (WO-14, point 9 of the staff review): one import from a CSV
// file saved from Excel or Google Sheets. What would be added is shown before it is saved, the same
// phone or email is never added twice, only the manager imports, a team sees its own line, and the
// list is never public.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { registerCustomerList, readCustomers, HEADER } from '../lib/customer-list.js';
import { fileLeadStore } from '../lib/lead-store.js';
import { toCsv } from '../lib/facts-csv.js';

const csv = (...rows) => toCsv([HEADER, ...rows]);
const ROWS = [
  ['Almaz', 'Almaz Cafe', '0944 555 666', '', 'Paper cups', 'Pays cash'],
  ['Kebede', '', '', 'kebede@example.com', 'Pizza boxes', ''],
  ['Twice', 'Same phone', '+251 944 555 666', '', '', ''],
  ['', '', '0955 000 111', '', '', 'no name'],
  ['No contact', 'Shop', '', '', '', ''],
  ['Bad mail', '', '', 'kebede@', '', ''],
  ['Known', 'Enat Burger', '0911 000 107', '', '', ''],
];

test('a file is read row by row: what is added, and what is left out and why', () => {
  const r = readCustomers(csv(...ROWS), { line: 'pack', known: [{ id: 'inq_1', phone: '+251911000107', name: 'Enat', status: 'won' }], by: { id: 'meron', name: 'Meron' } });
  assert.deepEqual(r.add.map((c) => c.name), ['Almaz', 'Kebede']);
  assert.deepEqual(r.add[0], { id: r.add[0].id, name: 'Almaz', company: 'Almaz Cafe', phone: '0944 555 666', email: '', buys: 'Paper cups', note: 'Pays cash', line: 'pack', at: r.add[0].at, by: { id: 'meron', name: 'Meron' } });
  assert.match(r.add[0].id, /^cus_[a-f0-9]{12}$/);
  assert.deepEqual(r.refused.map((x) => [x.row, x.reason]), [
    [4, 'Same phone or email: row 2 of this file.'],
    [5, 'No name and no company.'],
    [6, 'No phone number and no email address.'],
    [7, 'The email address "kebede@" is not complete.'],
    [8, 'Same phone or email: already a client with an enquiry.'],
  ]);
  // against the list already imported
  assert.deepEqual(readCustomers(csv(ROWS[1]), { line: 'pack', known: [{ ...r.add[1], customer: true }] }).refused[0].reason, 'Same phone or email: already in the customer list.');
  // the columns, the separator, the line and the size are said plainly
  assert.match(readCustomers('Name;Company;Phone\nA;B;0911', { line: 'pack' }).error, /semicolons.*CSV UTF-8 \(Comma delimited\)/);
  assert.match(readCustomers('Name,Phone\nA,0911000000', { line: 'pack' }).error, /column names: Name, Company, Phone, Email, What they buy, Note/);
  assert.match(readCustomers(csv(ROWS[0]), { line: 'both' }).error, /Choose the line/);
  assert.match(readCustomers('', { line: 'agri' }).error, /empty/);
  assert.match(readCustomers('x'.repeat(1_000_000), { line: 'agri' }).error, /too large/);
  // a header typed by hand in small letters, and a formula a spreadsheet would run, are read as text
  const lower = readCustomers('name,company,phone,email,what they buy,note\r\n=HYPERLINK("x"),Co,0966 000 111,,,\r\n', { line: 'agri' });
  assert.deepEqual([lower.add.length, lower.add[0].name], [1, '=HYPERLINK("x")']);
});

const readJsonFile = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJsonFile = (f, v) => { fs.writeFileSync(f, JSON.stringify(v)); return true; };
const servers = [];
test.after(() => { for (const s of servers) { s.closeAllConnections?.(); s.close(); } });

test('only the manager imports, previewed first; a team sees its own line; the template; one removed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-customers-'));
  const leads = fileLeadStore({ file: path.join(dir, 'inquiries.json'), readJsonFile, writeJsonFile });
  await leads.add({ id: 'inq_1_aaaa', createdAt: new Date().toISOString(), name: 'Enat', phone: '0911 000 107', line: 'pack', status: 'won' });
  const people = { meron: { id: 'meron', name: 'Meron', role: 'manager' }, hana: { id: 'hana', name: 'Hana', role: 'pack' }, abebe: { id: 'abebe', name: 'Abebe', role: 'agri' } };
  const who = (req, res) => { const u = people[req.headers['x-who']]; if (!u) { res.status(401).json({ error: 'Sign in.' }); return null; } return u; };
  const teamAuth = (req, res, next) => { const u = who(req, res); if (u) { req.user = u; next(); } };
  const roleAuth = (roles, msg) => (req, res, next) => { const u = who(req, res); if (!u) return; if (!roles.includes(u.role)) return res.status(403).json({ error: msg }); req.user = u; next(); };
  const app = express(); app.use(express.json({ limit: '1mb' }));
  registerCustomerList(app, { dataDir: dir, readJsonFile, writeJsonFile, leads, roleAuth, teamAuth, audit: () => {} });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}/api/team/customers`;
  const ask = async (whoIs, what = '', body, method) => { const r = await fetch(base + what, { method: method || (body ? 'POST' : 'GET'), headers: { 'x-who': whoIs, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { http: r.status, ...(/json/.test(r.headers.get('content-type')) ? await r.json() : { text: Buffer.from(await r.arrayBuffer()).toString('utf8') }) }; };
  const file = csv(...ROWS);
  // a team cannot import, nor get the template
  assert.equal((await ask('hana', '/import', { csv: file, line: 'pack', save: true })).http, 403);
  assert.equal((await ask('hana', '/template')).http, 403);
  assert.equal(fs.existsSync(path.join(dir, 'customers.json')), false);
  const t = await ask('meron', '/template');
  assert.equal(t.text, '\uFEFFName,Company,Phone,Email,What they buy,Note\r\n');
  // the preview saves nothing
  const p = await ask('meron', '/import', { csv: file, line: 'pack' });
  assert.deepEqual([p.http, p.add.length, p.refused.length, p.saved], [200, 2, 5, false]);
  assert.equal(fs.existsSync(path.join(dir, 'customers.json')), false);
  const s = await ask('meron', '/import', { csv: file, line: 'pack', save: true });
  assert.deepEqual([s.saved, readJsonFile(path.join(dir, 'customers.json'), []).length], [true, 2]);
  // the same file again adds nobody
  assert.deepEqual([(await ask('meron', '/import', { csv: file, line: 'pack', save: true })).add.length, readJsonFile(path.join(dir, 'customers.json'), []).length], [0, 2]);
  await ask('meron', '/import', { csv: csv(['Sesame buyer', 'Gulf Trading', '+971 50 000 1234', '', 'Sesame', '']), line: 'agri', save: true });
  assert.deepEqual([(await ask('hana')).customers.map((c) => c.name), (await ask('abebe')).customers.map((c) => c.name), (await ask('meron')).customers.length], [['Almaz', 'Kebede'], ['Sesame buyer'], 3]);
  assert.equal((await ask('nobody')).http, 401);
  // one added by mistake is taken out by the manager only
  const id = (await ask('meron')).customers[0].id;
  assert.equal((await ask('hana', `/${id}`, undefined, 'DELETE')).http, 403);
  assert.equal((await ask('meron', `/${id}`, undefined, 'DELETE')).http, 200);
  assert.equal((await ask('meron', `/${id}`, undefined, 'DELETE')).http, 404);
  assert.equal((await ask('meron')).customers.length, 2);
});
