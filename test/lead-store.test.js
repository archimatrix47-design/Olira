// lib/lead-store.js: the JSON file and MariaDB stores behave the same, the first
// MariaDB start copies inquiries.json in once, and a buyer's request is never
// lost while the database is down. MariaDB is played by a small stand-in that
// understands exactly the statements the store sends; scripts/db-check.mjs runs
// the same steps against the real server.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileLeadStore, mariaLeadStore, StaleRecord, createLeadStore, checkMaria, dbConfigFrom, cleanDbSettings, saveDbFile, readDbFile, StoreUnavailable, StoreFull, plainDbError } from '../lib/lead-store.js';
import { fakeMaria } from './fake-maria.js';

const readJsonFile = (f, d) => { try { return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d; } catch { return d; } };
const writeJsonFile = (f, v) => { try { fs.writeFileSync(f, JSON.stringify(v)); return true; } catch { return false; } };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'olira-leads-'));
const lead = (id, at, extra = {}) => ({ id, createdAt: at, name: `Buyer ${id}`, email: `${id}@example.com`, company: 'Co', product: 'Humera Sesame Seeds', line: 'agri', status: 'new', ...extra });

const maria = (dir, db, extra = {}) => mariaLeadStore({ config: { database: 'oliraagr_site', user: 'u' }, dataDir: dir, readJsonFile, writeJsonFile, createPool: () => db.pool, pingMs: 3600000, logError: () => {}, ...extra });

/* ---------- the same behaviour from both stores ---------- */
for (const kind of ['file', 'mariadb']) {
  test(`${kind}: add, get, change, list newest first, remove`, async () => {
    const dir = tmp();
    const db = fakeMaria();
    const store = kind === 'file' ? fileLeadStore({ file: path.join(dir, 'inquiries.json'), readJsonFile, writeJsonFile }) : maria(dir, db);
    try {
      await store.add(lead('inq_a', '2026-10-01T08:00:00.000Z'));
      await store.add(lead('inq_b', '2026-10-03T08:00:00.000Z'));
      await store.add(lead('inq_c', '2026-10-02T08:00:00.000Z'));
      assert.deepEqual((await store.all()).map((l) => l.id).sort(), ['inq_a', 'inq_b', 'inq_c']);
      if (kind === 'mariadb') assert.deepEqual((await store.all()).map((l) => l.id), ['inq_b', 'inq_c', 'inq_a'], 'newest first by when it was made');
      const b = await store.get('inq_b');
      assert.equal(b.name, 'Buyer inq_b');
      b.status = 'quoted'; b.assignee = { id: 'm1', name: 'Hana' }; b.activity = [{ type: 'note', text: 'Called. Wants 50 MT, CIF Jebel Ali.' }];
      assert.equal(await store.put(b), true);
      const again = await store.get('inq_b');
      assert.equal(again.status, 'quoted');
      assert.equal(again.activity[0].text, 'Called. Wants 50 MT, CIF Jebel Ali.', 'the whole record round-trips');
      if (kind === 'mariadb') {
        const r = db.rows.get('inq_b');
        assert.deepEqual([r.status, r.assignee, r.email, r.version], ['quoted', 'Hana', 'inq_b@example.com', 2], 'the columns follow the record');
      }
      assert.equal(await store.put(lead('inq_missing', '2026-10-01T00:00:00Z')), false, 'changing one that is gone says so');
      assert.equal(await store.get('inq_missing'), null);
      assert.equal(await store.remove('inq_a'), true);
      assert.equal(await store.remove('inq_a'), false);
      assert.deepEqual((await store.all()).map((l) => l.id).sort(), ['inq_b', 'inq_c']);
      assert.equal(store.health(), true);
      const st = await store.status();
      assert.equal(st.ok, true);
      assert.equal(st.count, 2);
    } finally { await store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  });
}

// Someone reads an enquiry, someone else saves it, then the first one saves: that used to write the
// whole older copy over the newer one (review board, OPS-9: an acceptance in the first seconds).
for (const kind of ['file', 'mariadb']) {
  test(`${kind}: nobody can save over a newer version; change() works on a fresh copy and tries again`, async () => {
    const dir = tmp(), db = fakeMaria();
    const store = kind === 'file' ? fileLeadStore({ file: path.join(dir, 'inquiries.json'), readJsonFile, writeJsonFile }) : maria(dir, db);
    try {
      const form = await store.add(lead('inq_a', '2026-12-20T08:00:00.000Z'));
      const member = await store.get('inq_a');
      member.assignee = { id: 'm1', name: 'Hana' };
      assert.equal(await store.put(member), true);
      member.activity = [{ type: 'note', text: 'Called.' }];
      assert.equal(await store.put(member), true, 'the one who saved last may go on saving');
      form.emailed = true;
      await assert.rejects(store.put(form), StaleRecord, 'the form\'s older copy is refused');
      await assert.rejects(store.put({ ...member }), StaleRecord, 'and so is a copy nobody read from the store');
      let now = await store.get('inq_a');
      assert.deepEqual([now.assignee?.name, now.activity?.length, now.emailed], ['Hana', 1, undefined]);
      assert.equal(store.health(), true, 'a refusal is not a fault');
      // change(): only its own field, even when someone saves between its reading and its saving
      let tries = 0;
      const saved = await store.change('inq_a', (cur) => {
        if (!tries++) { // someone else is quicker this once
          if (kind === 'file') { const l = readJsonFile(path.join(dir, 'inquiries.json')); l[0].status = 'contacted'; writeJsonFile(path.join(dir, 'inquiries.json'), l); }
          else { const r = db.rows.get('inq_a'); r.doc = JSON.stringify({ ...JSON.parse(r.doc), status: 'contacted' }); r.version++; }
        }
        cur.emailed = true;
      });
      assert.equal(tries, 2, 'read again and done again');
      now = await store.get('inq_a');
      assert.deepEqual(saved, now);
      assert.deepEqual([now.status, now.assignee.name, now.activity.length, now.emailed], ['contacted', 'Hana', 1, true]);
      assert.equal(await store.change('inq_gone', () => {}), null);
    } finally { await store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  });
}

test('mariadb: change() reaches an enquiry that waits in the file while the database is down', async () => {
  const dir = tmp(), db = fakeMaria(), store = maria(dir, db);
  try {
    db.down = true;
    await store.add(lead('inq_w', '2026-12-20T08:00:00.000Z'));
    assert.equal((await store.change('inq_w', (cur) => { cur.emailed = true; })).emailed, true);
    await assert.rejects(store.change('inq_else', () => {}), StoreUnavailable);
    db.down = false;
    const back = await store.get('inq_w');
    assert.equal(back.emailed, true);
    back.status = 'read';
    assert.equal(await store.put(back), true);
  } finally { await store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('file: when full, only a finished enquiry makes room; open ones are never pushed out', async () => {
  const dir = tmp();
  const dropped = [];
  const store = fileLeadStore({ file: path.join(dir, 'inquiries.json'), readJsonFile, writeJsonFile, max: 3, onDrop: (old) => dropped.push(old.id) });
  await store.add({ ...lead('a', '2026-10-01T00:00:00Z'), status: 'won' });
  for (const id of ['b', 'c', 'd']) await store.add(lead(id, '2026-10-01T00:00:00Z'));
  assert.deepEqual((await store.all()).map((l) => l.id), ['d', 'c', 'b'], 'the won one made room');
  assert.deepEqual(dropped, ['a'], 'and its files were let go');
  // full of open enquiries: a flood of form posts cannot erase them (white-hat, 23 Nov 2026)
  await assert.rejects(() => store.add(lead('e', '2026-10-01T00:00:00Z')), StoreFull);
  assert.deepEqual((await store.all()).map((l) => l.id), ['d', 'c', 'b']);
  assert.equal(store.health(), true, 'full is not broken');
});

test('file: a damaged file is reported, never read as an empty list', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'inquiries.json'), JSON.stringify({ not: 'a list' }));
  const store = fileLeadStore({ file: path.join(dir, 'inquiries.json'), readJsonFile, writeJsonFile });
  await assert.rejects(store.all(), StoreUnavailable);
  assert.equal(store.health(), false);
});

/* ---------- MariaDB: the first start ---------- */
test('mariadb: makes its table and copies inquiries.json in once, then renames the file', async () => {
  const dir = tmp();
  const old = [lead('inq_1', '2026-09-01T00:00:00Z', { status: 'won', quote: { total: 92500 } }), lead('inq_2', '2026-09-02T00:00:00Z')];
  fs.writeFileSync(path.join(dir, 'inquiries.json'), JSON.stringify(old));
  const db = fakeMaria();
  const store = maria(dir, db);
  try {
    assert.equal((await store.all()).length, 2);
    assert.ok(db.tables.has('olira_enquiries'));
    assert.equal((await store.get('inq_1')).quote.total, 92500);
    assert.ok(!fs.existsSync(path.join(dir, 'inquiries.json')), 'the file is not left to look current');
    const renamed = fs.readdirSync(dir).filter((f) => /^inquiries\.imported-\d{4}-\d\d-\d\d\.json$/.test(f));
    assert.equal(renamed.length, 1, 'kept under a dated name');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, renamed[0]), 'utf8')).length, 2);
    // a second process (or a restart) does not copy anything again
    fs.writeFileSync(path.join(dir, 'inquiries.json'), JSON.stringify([lead('inq_3', '2026-09-03T00:00:00Z')]));
    const second = maria(dir, db);
    assert.equal((await second.all()).length, 2, 'a table that already has enquiries is never filled from a file');
    await second.close();
  } finally { await store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

/* ---------- MariaDB: down and back ---------- */
test('mariadb: while the database is down a request from the website waits in a file, and moves in when it is back', async () => {
  const dir = tmp();
  const db = fakeMaria();
  const store = maria(dir, db);
  const pending = path.join(dir, 'inquiries-pending.json');
  try {
    await store.add(lead('inq_before', '2026-10-01T00:00:00Z'));
    db.down = true;
    const rec = await store.add(lead('inq_during', '2026-10-02T00:00:00Z'));
    assert.equal(rec.id, 'inq_during', 'the form still gets its record back');
    assert.deepEqual(readJsonFile(pending, []).map((r) => r.id), ['inq_during']);
    // the form's own follow-up (files, emailed) reaches the waiting copy
    rec.emailed = true;
    assert.equal(await store.put(rec), true);
    assert.equal(readJsonFile(pending, [])[0].emailed, true);
    // the staff screens are told, not shown an empty list
    await assert.rejects(store.all(), StoreUnavailable);
    await assert.rejects(store.put(lead('inq_before', '2026-10-01T00:00:00Z')), StoreUnavailable);
    assert.equal(store.health(), false);
    const st = await store.status();
    assert.deepEqual([st.ok, st.pending], [false, 1]);
    db.down = false;
    // the first call that reaches the database again moves it in, before it reads
    assert.deepEqual((await store.all()).map((l) => l.id).sort(), ['inq_before', 'inq_during']);
    assert.equal((await store.get('inq_during')).emailed, true);
    assert.ok(!fs.existsSync(pending), 'nothing is left waiting');
    assert.equal(store.health(), true);
    // and a server that starts while some are waiting moves them in too
    db.down = true; await store.add(lead('inq_restart', '2026-10-03T00:00:00Z')); db.down = false;
    const second = maria(dir, db);
    assert.ok((await second.all()).some((l) => l.id === 'inq_restart'));
    await second.close();
  } finally { await store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('mariadb: a request that cannot be stored anywhere is reported, not dropped silently', async () => {
  const dir = tmp();
  const db = fakeMaria();
  db.down = true;
  const store = maria(dir, db, { writeJsonFile: () => false });
  try { await assert.rejects(store.add(lead('inq_x', '2026-10-02T00:00:00Z')), StoreUnavailable); } finally { await store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the database is used only when DB_NAME, DB_USER and DB_PASSWORD are all set', async () => {
  const dir = tmp();
  const a = createLeadStore({ env: {}, dataDir: dir, readJsonFile, writeJsonFile });
  const b = createLeadStore({ env: { DB_NAME: 'oliraagr_site' }, dataDir: dir, readJsonFile, writeJsonFile });
  const c = createLeadStore({ env: { DB_NAME: 'oliraagr_site', DB_USER: 'oliraagr_site' }, dataDir: dir, readJsonFile, writeJsonFile });
  assert.equal(a.kind, 'file');
  assert.equal(b.kind, 'file', 'a name without a user is not enough');
  assert.equal(c.kind, 'file', 'without the password (saved half-way in cPanel) the site stays on the file');
  await a.close(); await b.close(); await c.close();
  assert.equal(dbConfigFrom({ DB_NAME: 'n', DB_USER: 'u' }), null);
  assert.throws(() => mariaLeadStore({ config: {}, dataDir: dir, readJsonFile, writeJsonFile, table: 'x; DROP TABLE y', createPool: () => fakeMaria().pool }), /bad table name/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the staging copy never uses a database it merely found: only one it is told is its own', async () => {
  const dir = tmp();
  // the live site's settings, copied over with the rest of its data folder
  fs.writeFileSync(path.join(dir, 'database.json'), JSON.stringify({ host: 'localhost', database: 'oliraagr_site', user: 'oliraagr_site', password: 'live-settings-copied-over' }));
  let pools = 0;
  const createPool = () => { pools++; return fakeMaria().pool; };
  const live = createLeadStore({ env: {}, dataDir: dir, readJsonFile, writeJsonFile, createPool });
  assert.equal(live.kind, 'mariadb', 'the live site uses the settings');
  const staging = createLeadStore({ env: { SITE_ENV: 'staging' }, dataDir: dir, readJsonFile, writeJsonFile, createPool });
  assert.equal(staging.kind, 'file', 'the staging copy stays on its own file');
  const viaEnv = createLeadStore({ env: { SITE_ENV: 'staging', DB_NAME: 'n', DB_USER: 'u', DB_PASSWORD: 'p' }, dataDir: tmp(), readJsonFile, writeJsonFile, createPool });
  assert.equal(viaEnv.kind, 'file', 'nor settings from the environment');
  const own = createLeadStore({ env: { SITE_ENV: 'staging', STAGING_DATABASE: 'own' }, dataDir: dir, readJsonFile, writeJsonFile, createPool });
  assert.equal(own.kind, 'mariadb', 'unless it is told the database is its own');
  await Promise.all([live, staging, viaEnv, own].map((s) => s.close()));
  fs.rmSync(dir, { recursive: true, force: true });
});

/* ---------- the admin's "Check the database" ---------- */
test('the database check runs the store in a scratch table and removes it, leaving the enquiries alone', async () => {
  const db = fakeMaria();
  const r = await checkMaria({ config: { database: 'oliraagr_site', host: 'localhost', user: 'u' }, createPool: () => db.pool, readJsonFile, writeJsonFile });
  assert.equal(r.ok, true, JSON.stringify(r.steps));
  assert.deepEqual(r.steps.map((s) => s.step), ['Signs in and makes a scratch table', 'Saves an enquiry and reads it back whole', 'Changes it', 'Lists and deletes it', 'Removes the scratch table']);
  const scratch = [...db.queries].find((q) => /CREATE TABLE IF NOT EXISTS olira_enquiries_check_\d+/.test(q));
  assert.ok(scratch, 'a scratch table, not the enquiries table');
  assert.ok(!db.queries.some((q) => /CREATE TABLE IF NOT EXISTS olira_enquiries \(/.test(q)), 'the real table is never created or touched');
  assert.equal(db.dropped.length, 1);
  assert.match(db.dropped[0], /^olira_enquiries_check_\d+$/);
  assert.equal(db.rows.size, 0, 'nothing left behind');
});

test('the database check says which step failed, and still tries to clean up', async () => {
  const db = fakeMaria();
  db.down = true;
  const r = await checkMaria({ config: { database: 'oliraagr_site', host: 'localhost', user: 'u' }, createPool: () => db.pool, readJsonFile, writeJsonFile });
  assert.equal(r.ok, false);
  assert.equal(r.steps[0].ok, false);
  assert.equal(r.steps[0].detail, 'Could not reach the database server.', 'plain words, never the network code');
  assert.equal(r.steps.at(-1).step, 'Removes the scratch table');
  assert.equal(dbConfigFrom({ DB_NAME: 'oliraagr_site', DB_USER: 'oliraagr_site', DB_PASSWORD: 'x' }).host, 'localhost');
  assert.equal(dbConfigFrom({}), null);
});

/* ---------- settings saved from the admin, read again without a restart ---------- */
test('saved settings switch the store on its next call; removing them goes back to the file', async () => {
  const dir = tmp();
  const db = fakeMaria();
  let pools = 0;
  const store = createLeadStore({ env: {}, dataDir: dir, readJsonFile, writeJsonFile, createPool: () => { pools++; return db.pool; } });
  try {
    assert.equal(store.kind, 'file');
    assert.equal((await store.status()).source, 'none');
    saveDbFile(store.configFile, { host: 'localhost', port: 3306, database: 'oliraagr_site', user: 'oliraagr_site', password: 'first-pass' });
    assert.equal(store.kind, 'mariadb', 'no restart needed');
    await store.add(lead('inq_live', '2026-10-06T10:00:00Z'));
    assert.ok(db.rows.has('inq_live'));
    const st = await store.status();
    assert.deepEqual([st.store, st.source, st.database], ['mariadb', 'admin', 'oliraagr_site']);
    assert.equal(store.settings().user, 'oliraagr_site');
    const before = pools;
    saveDbFile(store.configFile, { host: 'localhost', port: 3306, database: 'oliraagr_site', user: 'oliraagr_site', password: 'second-pass' });
    await store.all();
    assert.equal(pools, before + 1, 'a new password makes a new connection');
    fs.rmSync(store.configFile);
    assert.equal(store.kind, 'file');
  } finally { await store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the admin\'s saved settings win over environment variables', async () => {
  const dir = tmp();
  const db = fakeMaria();
  const env = { DB_NAME: 'from_env', DB_USER: 'env_user', DB_PASSWORD: 'x' };
  const store = createLeadStore({ env, dataDir: dir, readJsonFile, writeJsonFile, createPool: () => db.pool });
  try {
    assert.equal(store.settings().database, 'from_env');
    assert.equal((await store.status()).source, 'environment');
    saveDbFile(store.configFile, { database: 'oliraagr_site', user: 'oliraagr_site', password: 'p' });
    assert.equal(store.settings().database, 'oliraagr_site');
    assert.equal((await store.status()).source, 'admin');
  } finally { await store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('what the admin types is checked, and a blank password keeps the saved one only for the same user', () => {
  const saved = { host: 'localhost', port: 3306, database: 'oliraagr_site', user: 'oliraagr_site', password: 'kept' };
  assert.deepEqual(cleanDbSettings({ database: 'oliraagr_site', user: 'oliraagr_site', password: '' }, saved).config.password, 'kept');
  assert.match(cleanDbSettings({ database: 'oliraagr_site', user: 'someone_else', password: '' }, saved).error, /password/);
  // another server or port never gets the saved password sent to it
  // even where another host or port is allowed, it never gets the saved password sent to it
  process.env.DB_ALLOWED_HOSTS = 'attacker.example'; process.env.DB_ALLOWED_PORTS = '3307';
  try {
    assert.match(cleanDbSettings({ host: 'attacker.example', database: 'oliraagr_site', user: 'oliraagr_site', password: '' }, saved).error, /password/);
    assert.match(cleanDbSettings({ port: 3307, database: 'oliraagr_site', user: 'oliraagr_site', password: '' }, saved).error, /password/);
  } finally { delete process.env.DB_ALLOWED_HOSTS; delete process.env.DB_ALLOWED_PORTS; }
  assert.match(cleanDbSettings({ database: 'olira site; DROP', user: 'u', password: 'p' }).error, /database name/);
  assert.match(cleanDbSettings({ database: 'd', user: "u'--", password: 'p' }).error, /database user/);
  assert.match(cleanDbSettings({ database: 'd', user: 'u', password: 'p', host: 'bad host/' }).error, /host/);
  assert.match(cleanDbSettings({ database: 'd', user: 'u', password: 'p', port: 70000 }).error, /port/);
  assert.deepEqual(cleanDbSettings({ database: 'd', user: 'u', password: 'p' }).config, { host: 'localhost', port: 3306, database: 'd', user: 'u', password: 'p' });
});

test('database.json: written whole, read back, and an incomplete one counts as none', () => {
  const dir = tmp();
  const f = path.join(dir, 'database.json');
  saveDbFile(f, { host: 'localhost', port: 3306, database: 'oliraagr_site', user: 'oliraagr_site', password: 'p' });
  assert.equal(readDbFile(f).password, 'p');
  assert.ok(!fs.readdirSync(dir).some((n) => n.endsWith('.tmp')), 'no half-written file left');
  if (process.platform !== 'win32') assert.equal(fs.statSync(f).mode & 0o777, 0o600, 'readable by this account only');
  fs.writeFileSync(f, JSON.stringify({ database: 'oliraagr_site', user: 'oliraagr_site' }));
  assert.equal(readDbFile(f), null);
  fs.writeFileSync(f, '{not json');
  assert.equal(readDbFile(f), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the database is on this server: other hosts and ports are refused, network errors say nothing about them', () => {
  // the admin's check could otherwise knock on other machines or local ports (white-hat, 23 Nov 2026)
  const ok = { database: 'oliraagr_site', user: 'oliraagr_site', password: 'p' };
  assert.ok(cleanDbSettings({ ...ok, host: 'localhost', port: 3306 }).config);
  assert.ok(cleanDbSettings({ ...ok, host: '127.0.0.1' }).config);
  for (const host of ['10.0.0.5', '169.254.169.254', 'db.example.com']) assert.match(cleanDbSettings({ ...ok, host }).error, /this server/, host);
  for (const port of [22, 80, 3456, 6379]) assert.match(cleanDbSettings({ ...ok, port }).error, /3306/, String(port));
  process.env.DB_ALLOWED_HOSTS = 'db.example.com';
  try { assert.ok(cleanDbSettings({ ...ok, host: 'db.example.com' }).config, 'the owner can allow another host'); } finally { delete process.env.DB_ALLOWED_HOSTS; }
  for (const e of [{ code: 'ECONNREFUSED' }, { code: 'ETIMEDOUT' }, { cause: { code: 'EHOSTUNREACH' } }, new Error('connect ECONNREFUSED 127.0.0.1:3307')]) assert.equal(plainDbError(e), 'Could not reach the database server.');
  assert.equal(plainDbError({ code: 'ER_ACCESS_DENIED_ERROR' }), 'ER_ACCESS_DENIED_ERROR', 'a wrong password is still said plainly');
});

/* ---------- the real package over the wire ---------- */
/** A statement as the server reads it, with or without \ as a sign of its own: its texts, and what stands around them. */
function readBy(sql, backslash) {
  const SAID = { n: '\n', r: '\r', t: '\t', 0: '\0', b: '\b', Z: '\x1a', '%': '\\%', _: '\\_' }, texts = [];
  let around = '';
  for (let i = 0; i < sql.length; i++) {
    if (sql[i] !== "'") { around += sql[i]; continue; }
    let text = '';
    for (i++; i < sql.length; i++) {
      if (backslash && sql[i] === '\\') { i++; text += SAID[sql[i]] ?? sql[i]; continue; }
      if (sql[i] !== "'") { text += sql[i]; continue; }
      if (sql[i + 1] !== "'") break;
      text += "'"; i++;
    }
    around += `<${texts.push(text) - 1}>`;
  }
  // a \ is sent as a sum that comes to the same in both modes: REPLACE('a\%b', '\%', LEFT('\%', 1))
  around = around.replace(/REPLACE\(<(\d+)>, <(\d+)>, LEFT\(<(\d+)>, 1\)\)/g, (_, text, from, to) => { texts[text] = texts[text].replaceAll(texts[from], () => texts[to][0]); return `<${text}>`; });
  return { around: around.replace(/<\d+>/g, '?'), texts: [...around.matchAll(/<(\d+)>/g)].map((m) => texts[m[1]]) };
}

// SEC-41: a database may run in a mode (NO_BACKSLASH_ESCAPES) in which \' ends a text. mysql2 before 3.25.0
// did not look, so a buyer's name could become part of the statement. Here the package itself speaks to a
// small server that says which mode it is in, and what arrives is read the way that server would.
for (const [mode, status] of [['as usual', 2], ['with NO_BACKSLASH_ESCAPES', 2 | 512]]) {
  test(`mariadb ${mode}: what a buyer typed arrives as text, never as part of the statement`, async () => {
    const heard = [], dir = tmp();
    const server = (await import('mysql2')).default.createServer((conn) => {
      conn.on('error', () => {});
      conn.on('query', (sql) => { heard.push(sql); conn.sequenceId = 1; conn.writeOk({ affectedRows: 1, serverStatus: status }); });
      conn.serverHandshake({ protocolVersion: 10, serverVersion: '10.11.6-MariaDB', connectionId: 1, statusFlags: status, characterSet: 45, capabilityFlags: 0xffffff & ~0x820 });
    });
    await new Promise((up) => { server.listen(0, '127.0.0.1', up); });
    const store = mariaLeadStore({ config: { host: '127.0.0.1', port: server._server.address().port, database: 'd', user: 'u', password: '' }, dataDir: dir, readJsonFile, writeJsonFile, pingMs: 3600000, logError: () => {} });
    const until = async (what) => { for (let i = 0; i < 400 && !heard.some((q) => q.startsWith(what)); i++) await new Promise((r) => { setTimeout(r, 10); }); return heard.find((q) => q.startsWith(what)); };
    try {
      assert.ok(await until('SELECT 1'), 'the store reached the server');
      const rec = lead('inq_wire', '2026-10-01T08:00:00.000Z', { name: "O'Neil \\', 'x'); -- ", company: 'Back\\slash 50\\% \\', message: 'Line one\nLine "two" ✓ ሰሊጥ' });
      await store.add(rec);
      const { around, texts } = readBy(await until('INSERT'), !(status & 512));
      assert.equal(around, 'INSERT IGNORE INTO olira_enquiries (id, created_at, updated_at, line, status, name, email, company, product, assignee, doc) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)', 'nothing a buyer typed stands outside a text');
      assert.equal(texts[5], rec.name);
      assert.equal(texts[7], rec.company);
      assert.deepEqual(JSON.parse(texts[9]), JSON.parse(JSON.stringify(rec)), 'the whole enquiry arrives as it was typed');
    } finally { await store.close(); await new Promise((down) => { server.close(down); }); fs.rmSync(dir, { recursive: true, force: true }); }
  });
}
