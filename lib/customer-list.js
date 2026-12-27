// BOX customer-list: the customers Olira had before the website (WO-14, point 9 of the staff review).
// They are kept in a spreadsheet; the manager imports it once, as a CSV file saved from Excel or
// Google Sheets, so a regular client who calls is recognised on the first day. A customer is not an
// enquiry: it counts in no figure until it orders (then it is an enquiry like any other).
//
//   GET    /api/team/customers           the teams (their own line) and the manager (both)
//   GET    /api/team/customers/template  the manager: the columns to fill in, as a CSV file
//   POST   /api/team/customers/import    the manager: { csv, line, save } shows what would be added
//                                        (save: false) and adds it (save: true)
//   DELETE /api/team/customers/:id       the manager: one customer added by mistake
//
// Stored in DATA_DIR/customers.json, staff only: never in the pages, the public API or a build.
import path from 'node:path';
import crypto from 'node:crypto';
import { parseCsv, toCsv } from './facts-csv.js';
import { oneLine, clean, isEmail } from './site-basics.js';
import { phoneMark } from './lead-rules.js';

export const HEADER = ['Name', 'Company', 'Phone', 'Email', 'What they buy', 'Note'];
const MAX_ROWS = 5000;
const MAX_BYTES = 900_000; // inside the server's 1 MB limit for a request
const LINES = ['agri', 'pack'];

/** The marks one client is known by: phone digits and email address. */
const marksOf = (x) => [phoneMark(x.phone) && `ph:${phoneMark(x.phone)}`, String(x.email || '').trim().toLowerCase() && `em:${String(x.email).trim().toLowerCase()}`].filter(Boolean);

/**
 * Read a CSV file against what is already known. { add: [customer], refused: [{ row, name, reason }] }
 * or { error }. known: customers and enquiries already in the tools, so nobody is added twice.
 */
export function readCustomers(text, { line, known = [], by, now = Date.now() } = {}) {
  if (!LINES.includes(line)) return { error: 'Choose the line these customers buy from: agriculture or packaging.' };
  const s = String(text || '');
  if (!s.trim()) return { error: 'The file is empty.' };
  if (s.length > MAX_BYTES) return { error: 'The file is too large. Split it in two and import each part.' };
  const first = s.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0];
  if (!first.includes(',') && first.includes(';')) return { error: 'This file is separated by semicolons. In Excel choose Save as, "CSV UTF-8 (Comma delimited)"; in Google Sheets, File, Download, "Comma-separated values".' };
  const rows = parseCsv(s);
  const head = (rows[0] || []).map((c) => c.toLowerCase());
  if (head.length < HEADER.length || HEADER.some((c, k) => head[k] !== c.toLowerCase())) return { error: `The first row must be the column names: ${HEADER.join(', ')}. Download the template and copy your list into it.` };
  if (rows.length - 1 > MAX_ROWS) return { error: `Up to ${MAX_ROWS} customers at a time.` };
  const seen = new Map();
  for (const k of known) for (const m of marksOf(k)) seen.set(m, k.customer ? 'already in the customer list' : 'already a client with an enquiry');
  const add = [], refused = [], at = new Date(now).toISOString();
  rows.slice(1).forEach((cells, k) => {
    const row = k + 2;
    const [name, company, phone, email, buys, note] = HEADER.map((_, n) => cells[n] || '');
    const c = { name: oneLine(name, 100), company: oneLine(company, 100), phone: oneLine(phone, 40), email: oneLine(email, 200).toLowerCase(), buys: oneLine(buys, 200), note: clean(note, 1000) };
    const label = c.company || c.name || c.phone || c.email || '';
    if (!c.name && !c.company) return refused.push({ row, name: label, reason: 'No name and no company.' });
    if (!c.phone && !c.email) return refused.push({ row, name: label, reason: 'No phone number and no email address.' });
    if (c.email && !isEmail(c.email)) return refused.push({ row, name: label, reason: `The email address "${c.email}" is not complete.` });
    const digits = c.phone.replace(/\D/g, '').length;
    if (c.phone && (digits < 6 || digits > 15)) return refused.push({ row, name: label, reason: `The phone number "${c.phone}" does not look complete.` });
    const marks = marksOf(c), twice = marks.map((m) => seen.get(m)).find(Boolean);
    if (twice) return refused.push({ row, name: label, reason: `Same phone or email: ${twice}.` });
    for (const m of marks) seen.set(m, `row ${row} of this file`);
    add.push({ id: `cus_${crypto.randomBytes(6).toString('hex')}`, ...c, line, at, ...(by && { by }) });
  });
  return { add, refused };
}

export function registerCustomerList(app, { dataDir, readJsonFile, writeJsonFile, leads, roleAuth, teamAuth, audit }) {
  const file = path.join(dataDir, 'customers.json');
  const read = () => { const l = readJsonFile(file, []); return Array.isArray(l) ? l : []; };
  const manager = roleAuth(['manager'], 'Only the manager imports the customer list.');

  app.get('/api/team/customers', teamAuth, (req, res) => {
    const all = read();
    res.set('Cache-Control', 'no-store');
    res.json({ customers: req.user.role === 'manager' ? all : all.filter((c) => c.line === req.user.role) });
  });

  app.get('/api/team/customers/template', manager, (req, res) => {
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="olira-customers.csv"');
    res.set('Cache-Control', 'no-store');
    res.send(toCsv([HEADER]));
  });

  app.post('/api/team/customers/import', manager, async (req, res) => {
    const list = read();
    let enquiries;
    try { enquiries = await leads.all(); } catch (e) { return res.status(503).json({ error: 'The enquiry list cannot be reached right now, so nothing can be checked for doubles. Try again in a minute.' }); }
    const r = readCustomers(typeof req.body?.csv === 'string' ? req.body.csv : '', { line: req.body?.line, known: [...list.map((c) => ({ ...c, customer: true })), ...enquiries], by: { id: req.user.id, name: req.user.name } });
    if (r.error) return res.status(400).json({ error: r.error });
    if (req.body?.save !== true || !r.add.length) return res.json({ add: r.add, refused: r.refused, saved: false });
    if (!writeJsonFile(file, [...list, ...r.add])) return res.status(500).json({ error: 'The customers could not be saved.' });
    audit('customers_imported', req, { added: r.add.length, refused: r.refused.length, line: req.body.line, by: req.user.id });
    res.json({ add: r.add, refused: r.refused, saved: true });
  });

  /** One customer off the list: 'removed', 'gone' (not there any more) or 'failed'. */
  function remove(req, id) {
    const list = read(), next = list.filter((c) => c.id !== id);
    if (next.length === list.length) return 'gone';
    if (!writeJsonFile(file, next)) return 'failed';
    audit('customer_removed', req, { by: req.user.id });
    return 'removed';
  }
  app.delete('/api/team/customers/:id', manager, (req, res) => {
    const did = remove(req, req.params.id);
    if (did === 'gone') return res.status(404).json({ error: 'That customer is no longer in the list.' });
    if (did === 'failed') return res.status(500).json({ error: 'The customer could not be removed.' });
    res.json({ success: true });
  });
  return { all: read, remove };
}
