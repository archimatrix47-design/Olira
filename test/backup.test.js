// scripts/backup-data.sh: the nightly backup, the enquiries in the database included.
// Everything here is made up and stays in a temporary folder. A pretend export program
// stands in for mariadb-dump: it reads the option file the way the real one does, refuses a
// wrong password, and writes the same kind of file. The archive is then put back into an
// empty pretend database, and the site's own store must find every enquiry again.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { mariaLeadStore, saveDbFile, TABLE } from '../lib/lead-store.js';
import { backupState } from '../lib/admin-tools.js';
import { fakeMaria } from './fake-maria.js';

const WIN = process.platform === 'win32';
const SH = WIN ? ['C:/Program Files/Git/bin/sh.exe', 'C:/Program Files/Git/usr/bin/sh.exe'].find((p) => fs.existsSync(p)) : '/bin/sh';
const SCRIPT = path.resolve('scripts/backup-data.sh');
const skip = !SH && 'no sh here';
const posix = (p) => (WIN ? p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (m, d) => `/${d.toLowerCase()}`) : p);
// what people put in passwords, and what breaks a careless script
const PASSWORD = 'p#w "q" \\n \'x\' $HOME `id` %s;\\';
const DAY = 86400000;

// the pretend export program: node runs this, through a small sh file of the real one's name
const EXPORTER = `
import fs from 'node:fs';
const dir = process.argv[2], args = process.argv.slice(3);
const plan = JSON.parse(fs.readFileSync(dir + '/plan.json', 'utf8'));
const file = /^--defaults-file=(.+)$/.exec(args[0] || '')?.[1];
const saw = { args, env: JSON.stringify(process.env), mode: file ? (fs.statSync(file).mode & 0o777).toString(8) : null, options: {} };
// the option file as the MariaDB programs read it: [client], name=value, quotes off, \\\\ escapes
const MEANS = { n: '\\n', t: '\\t', r: '\\r', b: '\\b', s: ' ', '"': '"', "'": "'", '\\\\': '\\\\' };
for (const line of fs.readFileSync(file, 'utf8').split('\\n')) {
  const m = /^(\\w[\\w-]*)=(.*)$/.exec(line.trim());
  if (!m) continue;
  const quoted = /^"(.*)"$/.exec(m[2]);
  saw.options[m[1]] = (quoted ? quoted[1] : m[2].replace(/#.*$/, '').trim()).replace(/\\\\(.)/g, (all, c) => MEANS[c] ?? all);
}
fs.writeFileSync(dir + '/saw.json', JSON.stringify(saw));
if (saw.options.user !== plan.user || saw.options.password !== plan.password) {
  console.error("mysqldump: Got error: 1045: Access denied for user '" + saw.options.user + "'@'localhost' (using password: YES) when trying to connect");
  process.exit(2);
}
if (plan.fails) { console.error('mysqldump: Got error: 2002: cannot connect to the server'); process.exit(2); }
const q = (v) => (v == null ? 'NULL' : typeof v === 'number' ? String(v) : "'" + String(v).replace(/[\\\\'"]/g, (c) => '\\\\' + c).replace(/\\n/g, '\\\\n').replace(/\\r/g, '\\\\r') + "'");
const rows = JSON.parse(fs.readFileSync(dir + '/rows.json', 'utf8')).map((r) => '(' + r.map(q).join(',') + ')');
const T = '\`${TABLE}\`';
let out = '-- MariaDB dump 10.19\\n\\nDROP TABLE IF EXISTS ' + T + ';\\nCREATE TABLE ' + T + ' (\\n  \`id\` varchar(64) NOT NULL\\n);\\nLOCK TABLES ' + T + ' WRITE;\\n';
if (plan.noTable) out = out.replaceAll('${TABLE}', 'something_else');
if (rows.length) out += args.includes('--skip-extended-insert') ? rows.map((r) => 'INSERT INTO ' + T + ' VALUES ' + r + ';\\n').join('') : 'INSERT INTO ' + T + ' VALUES ' + rows.join(',') + ';\\n';
out += 'UNLOCK TABLES;\\n';
if (!plan.stopsHalfWay) out += '\\n-- Dump completed on 2026-12-20  3:15:01\\n';
process.stdout.write(out);
`;

/** Puts an export back into an empty pretend database, the way "Import" in phpMyAdmin would. */
function restore(sql) {
  const db = fakeMaria();
  for (const line of sql.split('\n').filter((l) => l.startsWith(`INSERT INTO \`${TABLE}\` VALUES (`))) {
    const v = [];
    for (const m of line.slice(line.indexOf('(')).matchAll(/'((?:[^'\\]|\\.)*)'|NULL|\d+/g)) {
      v.push(m[0] === 'NULL' ? null : m[1] == null ? Number(m[0]) : m[1].replace(/\\(.)/g, (all, c) => ({ n: '\n', r: '\r' }[c] ?? c)));
    }
    assert.equal(v.length, 12, 'one enquiry a line, all its columns');
    const [id, created, , version, ln, status, name, email, company, product, assignee, doc] = v;
    db.rows.set(id, { id, created: new Date(created), version, line: ln, status, name, email, company, product, assignee, doc });
  }
  return db;
}

const storeOn = (db, dir) => mariaLeadStore({
  config: { database: 'oliraagr_test' }, dataDir: dir, createPool: () => db.pool,
  readJsonFile: (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } }, writeJsonFile: (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2)),
});

const ENQUIRIES = Array.from({ length: 12 }, (_, i) => ({
  id: `inq_${i}`, name: ["Sara O'Brien", 'ሰላም ተስፋዬ', 'Yusuf "Joe" Ali'][i % 3], email: `buyer${i}@example.com`, company: 'Test & Sons', product: 'Sesame', line: i % 2 ? 'pack' : 'agri', status: 'new',
  message: `Line one\nINSERT INTO \`${TABLE}\` VALUES (a trick)\r\nC:\\files\\${i} 📦 50% off; -- Dump completed`, createdAt: new Date(Date.UTC(2026, 11, 1, 8, i)).toISOString(),
  quotes: [{ id: `q_${i}`, total: 1200.5 }], history: [{ t: 'x', text: "said 'yes'" }],
}));

async function place(t, { plan = {}, database = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-backup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const data = path.join(dir, 'olira-data'), uploads = path.join(dir, 'olira-uploads'), backups = path.join(dir, 'olira-backups'), bin = path.join(dir, 'bin');
  for (const d of [data, path.join(uploads, 'packaging'), backups, bin]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(data, 'products.json'), '[]');
  fs.writeFileSync(path.join(uploads, 'packaging', 'box.webp'), 'a photo');
  const settings = { host: 'localhost', port: 3306, database: 'oliraagr_test', user: 'oliraagr_test', password: PASSWORD };
  if (database) saveDbFile(path.join(data, 'database.json'), settings); // the way the admin panel saves it
  fs.writeFileSync(path.join(bin, 'export.mjs'), EXPORTER);
  for (const name of ['mariadb-dump', 'mysqldump']) fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nexec "${posix(process.execPath)}" "${posix(bin)}/export.mjs" "${WIN ? bin.replace(/\\/g, '/') : bin}" "$@"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'plan.json'), JSON.stringify({ user: settings.user, password: PASSWORD, ...plan }));

  const db = fakeMaria();
  const store = storeOn(db, data);
  for (const e of ENQUIRIES) await store.add(e);
  const sql = (d) => d.toISOString().replace('T', ' ').replace('Z', '');
  fs.writeFileSync(path.join(bin, 'rows.json'), JSON.stringify([...db.rows.values()].map((r) => [r.id, sql(r.created), sql(r.created), r.version, r.line, r.status, r.name, r.email, r.company, r.product, r.assignee, r.doc])));

  const run = (env = {}) => {
    const e = { ...process.env };
    const key = Object.keys(e).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
    e[key] = `${bin}${path.delimiter}${e[key]}`;
    const r = spawnSync(SH, [SCRIPT], { encoding: 'utf8', env: { ...e, HOME: dir, DATA_DIR: posix(data), UPLOADS_DIR: posix(uploads), BACKUP_DIR: posix(backups), ...env } });
    return { ...r, said: r.stdout + r.stderr };
  };
  const archives = () => fs.readdirSync(backups).filter((f) => f.endsWith('.tar.gz')).sort();
  const open = (name) => {
    const to = fs.mkdtempSync(path.join(dir, 'opened-'));
    const r = spawnSync(SH, ['-c', 'tar -xzf "$1" -C "$2"', 'sh', posix(path.join(backups, name)), posix(to)], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return to;
  };
  const status = () => { try { return JSON.parse(fs.readFileSync(path.join(data, 'backup-status.json'), 'utf8')); } catch { return null; } };
  const saw = () => JSON.parse(fs.readFileSync(path.join(bin, 'saw.json'), 'utf8'));
  const older = (name, days) => { const f = path.join(backups, name); fs.writeFileSync(f, 'older'); const at = new Date(Date.now() - days * DAY); fs.utimesSync(f, at, at); };
  return { dir, data, uploads, backups, db, run, archives, open, status, saw, older };
}

test('an archive restores every enquiry, with the files next to them', { skip }, async (t) => {
  const p = await place(t);
  p.older('olira-backup-2026-12-18_031500.tar.gz', 2);
  p.older('olira-backup-2026-12-01_031500.tar.gz', 19);
  const r = p.run();
  assert.equal(r.status, 0, r.said);
  assert.equal(r.stderr, '', 'a good night mails nothing');
  assert.match(r.stdout, /OK: wrote .*olira-backup-.*, 12 enquiries from the database/);
  assert.match(r.stdout, /pruned .*2026-12-01/, 'the 14-day clean-up stays');

  const made = p.archives();
  assert.equal(made.length, 2, 'the new one and the one of two days ago');
  const opened = p.open(made.find((f) => f !== 'olira-backup-2026-12-18_031500.tar.gz'));
  assert.ok(fs.existsSync(path.join(opened, 'olira-data', 'products.json')));
  assert.equal(fs.readFileSync(path.join(opened, 'olira-uploads', 'packaging', 'box.webp'), 'utf8'), 'a photo');

  const back = storeOn(restore(fs.readFileSync(path.join(opened, 'olira-database', 'enquiries.sql'), 'utf8')), p.dir);
  assert.deepEqual(await back.all(), await storeOn(p.db, p.data).all(), 'every enquiry, quote and note, word for word');
  assert.equal((await back.all()).length, ENQUIRIES.length);

  const s = p.status();
  assert.equal(s.enquiries, 12, 'the number in the archive, not the lines of text that look like one');
  assert.ok(Math.abs(Date.now() - Date.parse(s.at)) < 60000);
  assert.ok(made.includes(s.archive));
  assert.deepEqual(fs.readdirSync(p.backups).sort(), made, 'nothing left lying about');
});

test('the password is read from a private file only: not on a command line, not in the environment, not in the log, not left behind', { skip }, async (t) => {
  const p = await place(t);
  const r = p.run();
  assert.equal(r.status, 0, r.said);
  const saw = p.saw();
  assert.equal(saw.options.password, PASSWORD, 'the export program reads exactly the password the admin typed');
  assert.equal(saw.options.protocol, 'TCP', 'the way the site itself connects');
  const piece = 'p#w';
  assert.ok(!saw.args.join(' ').includes(piece), 'not on the command line');
  assert.ok(!saw.args.some((a) => /^(-p|--password)/.test(a)));
  assert.ok(!saw.env.includes(piece), 'not in the environment');
  assert.ok(!r.said.includes(piece), 'not in the log');
  assert.ok(!fs.existsSync(/^--defaults-file=(.+)$/.exec(saw.args[0])[1]), 'the option file is deleted');

  // a refused password is an error with the server's words, still without the password
  const wrong = await place(t, { plan: { password: 'something else' } });
  const w = wrong.run();
  assert.notEqual(w.status, 0);
  assert.match(w.stderr, /Access denied/);
  assert.ok(!w.said.includes(piece));
  assert.deepEqual(fs.readdirSync(wrong.backups), [], 'and no option file left behind');
});

test('only this account can read the archive and the folder', { skip: skip || (WIN && 'file modes are a Linux matter; the script sets them, see below') }, async (t) => {
  const p = await place(t);
  fs.chmodSync(p.backups, 0o755);
  fs.chmodSync(path.join(p.data, 'database.json'), 0o644);
  const r = p.run();
  assert.equal(r.status, 0, r.said);
  const mode = (f) => (fs.statSync(f).mode & 0o777).toString(8);
  assert.equal(mode(p.backups), '700');
  assert.equal(mode(path.join(p.backups, p.archives()[0])), '600');
  assert.equal(mode(path.join(p.data, 'database.json')), '600');
  assert.equal(mode(path.join(p.data, 'backup-status.json')), '600');
  assert.equal(p.saw().mode, '600', 'the option file with the password');
});

test('the script makes everything it writes private', () => {
  const sh = fs.readFileSync(SCRIPT, 'utf8');
  const first = (re) => sh.search(re);
  assert.ok(first(/^umask 077\b/m) > 0 && first(/^umask 077\b/m) < first(/^mkdir /m), 'before the first file is made');
  assert.match(sh, /^chmod 700 "\$BACKUP_DIR"/m);
});

test('a failed export is loud, makes no archive and keeps every older one', { skip }, async (t) => {
  const cases = [
    [{ fails: true }, /the export of the database oliraagr_test failed/],
    [{ stopsHalfWay: true }, /stopped half way/],
    [{ noTable: true }, /has no table olira_enquiries/],
  ];
  for (const [plan, says] of cases) {
    const p = await place(t, { plan });
    p.older('olira-backup-2026-12-01_031500.tar.gz', 19); // past its 14 days: still the only copy there is
    const before = { at: '2026-12-18T03:15:00Z', enquiries: 11 };
    fs.writeFileSync(path.join(p.data, 'backup-status.json'), JSON.stringify(before));
    const r = p.run();
    assert.notEqual(r.status, 0, `${JSON.stringify(plan)} must fail`);
    assert.match(r.stderr, says, 'on stderr, which cron mails');
    assert.match(r.stderr, /No new backup was made; the older ones are kept/);
    assert.equal(r.stdout, '', 'nothing that looks like a success in the log');
    assert.deepEqual(fs.readdirSync(p.backups), ['olira-backup-2026-12-01_031500.tar.gz']);
    assert.deepEqual(p.status(), before, 'the overview still shows the last good one');
  }
});

test('settings it cannot read, a missing folder and an open folder are errors, not a backup without the enquiries', { skip }, async (t) => {
  const p = await place(t);
  fs.writeFileSync(path.join(p.data, 'database.json'), JSON.stringify({ database: 'oliraagr_test', user: 'oliraagr_test' }, null, 2));
  let r = p.run();
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /database settings .* cannot be read/);

  fs.rmSync(path.join(p.data, 'database.json'));
  fs.writeFileSync(path.join(p.data, 'inquiries.imported-2026-11-20.json'), '[]');
  r = p.run();
  assert.notEqual(r.status, 0, 'the enquiries moved to a database it knows nothing of');
  assert.match(r.stderr, /the enquiries are in a database/);

  r = p.run({ DATA_DIR: posix(path.join(p.dir, 'gone')) });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /the data folder .*gone does not exist/);

  r = p.run({ BACKUP_DIR: `${posix(p.uploads)}/backups` });
  assert.notEqual(r.status, 0, 'uploads are open to the web');
  assert.match(r.stderr, /must be a private folder of its own/);
  assert.deepEqual(p.archives(), []);
});

test('without a database the enquiries in the file are copied and counted', { skip }, async (t) => {
  const p = await place(t, { database: false });
  fs.writeFileSync(path.join(p.data, 'inquiries.json'), JSON.stringify(ENQUIRIES, null, 2)); // as writeJsonFile writes it
  const r = p.run();
  assert.equal(r.status, 0, r.said);
  assert.match(r.stdout, /12 enquiries from inquiries.json/);
  assert.equal(p.status().enquiries, 12);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(p.open(p.archives()[0]), 'olira-data', 'inquiries.json'), 'utf8')), ENQUIRIES);
});

test('the overview: when the last backup was, how many enquiries, and late after 48 hours', () => {
  const now = Date.parse('2026-12-20T12:00:00Z');
  const at = (hours) => new Date(now - hours * 3600000).toISOString();
  assert.deepEqual(backupState({ at: at(9), enquiries: 412, archive: 'x.tar.gz' }, now), { at: at(9), enquiries: 412, late: false });
  assert.equal(backupState({ at: at(47.9), enquiries: 412 }, now).late, false);
  assert.equal(backupState({ at: at(48.1), enquiries: 412 }, now).late, true);
  for (const none of [null, {}, { at: 'yesterday', enquiries: 3 }, [], 'x']) assert.deepEqual(backupState(none, now), { at: null, enquiries: null, late: true }, 'never, or a file that says nothing');
  assert.equal(backupState({ at: at(1), enquiries: 'many' }, now).enquiries, null);
});
