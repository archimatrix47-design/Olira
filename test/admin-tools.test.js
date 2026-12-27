// The admin's activity log, test email and site health: only the admin sees
// them, enquiry work is never in the log, and a failed test says why.
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describeEvent, deviceOf, folderBytes } from '../lib/admin-tools.js';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-admintools-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
process.env.ADMIN_LOGIN_RATE_PER_MIN = '1000';
process.env.GENERAL_RATE_PER_MIN = '1000';
const { app } = await import('../server.js');

let server, base;
test.before(async () => { await new Promise((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => server?.close());
const req = (method, p, { token, body } = {}) => fetch(base + p, { method, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/140 Safari/537', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
const login = async (password = process.env.ADMIN_PASSWORD) => (await (await req('POST', '/api/admin/login', { body: { password } })).json()).token;
const settle = () => new Promise((r) => setTimeout(r, 120)); // the audit log is appended asynchronously

test('the log is written in words, and enquiry work is not in it (self-check)', () => {
  const names = (id) => ({ tm_1: 'Hana Tesfaye' }[id] || 'Someone');
  assert.equal(describeEvent({ event: 'team_login_success', member: 'tm_1', t: 'x' }, names).text, 'Hana Tesfaye signed in');
  assert.equal(describeEvent({ event: 'login_failed' }).kind, 'problem');
  assert.equal(describeEvent({ event: 'email_test_sent', ok: false, error: 'x' }).kind, 'problem', 'a failed test is a problem');
  assert.equal(describeEvent({ event: 'email_test_sent', ok: true, to: 'a@b.c' }).kind, 'change');
  assert.equal(describeEvent({ event: 'packaging_minimum_set', by: 'tm_1', id: 'pk_flat' }, names).text, 'Hana Tesfaye changed prices and minimums (pk_flat)');
  for (const e of ['lead_file_downloaded', 'team_reply_sent', 'inquiry_deleted', 'inquiry_honeypot', 'admin_auth_rejected', 'team_auth_rejected']) assert.equal(describeEvent({ event: e }), null, `${e} is not for the admin`);
  assert.equal(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36'), 'Chrome on Windows');
  assert.equal(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'), 'Safari on iPhone or iPad');
});

test('only the admin can read the log, send a test or see the health', async () => {
  for (const [m, p] of [['GET', '/api/admin/activity'], ['POST', '/api/admin/email-test'], ['GET', '/api/admin/health']]) {
    assert.equal((await req(m, p)).status, 401, `${m} ${p} signed out`);
  }
  const admin = await login();
  await req('POST', '/api/admin/team', { token: admin, body: { member: { name: 'Mgr Tools', email: 'mgr.tools@example.com', role: 'manager', password: 'manager-password-1' } } });
  const mgr = (await (await req('POST', '/api/team/login', { body: { email: 'mgr.tools@example.com', password: 'manager-password-1' } })).json()).token;
  assert.ok(mgr);
  for (const [m, p] of [['GET', '/api/admin/activity'], ['POST', '/api/admin/email-test'], ['GET', '/api/admin/health']]) {
    assert.ok([401, 403].includes((await req(m, p, { token: mgr })).status), `${m} ${p} as a manager`);
  }
});

test('sign-ins, wrong passwords and settings changes are in the log; filters work', async () => {
  assert.equal((await req('POST', '/api/admin/login', { body: { password: 'not-the-password-123' } })).status, 401);
  const admin = await login();
  assert.equal((await req('POST', '/api/contact-details', { token: admin, body: { phones: [], emails: ['info@example.com'], address: {} } })).status, 200);
  await settle();
  const all = (await (await req('GET', '/api/admin/activity', { token: admin })).json()).items;
  const texts = all.map((i) => i.text);
  assert.ok(texts.includes('The administrator signed in'), texts.slice(0, 8).join(' | '));
  assert.ok(texts.includes('A wrong admin password was tried'));
  assert.ok(texts.includes('Company details saved'), 'settings changes are audited');
  assert.ok(texts.some((t) => t.startsWith('Staff account saved: Mgr Tools')));
  assert.ok(all.every((i) => i.at && i.device), 'each entry has a time and a device');
  assert.ok(Date.parse(all[0].at) >= Date.parse(all.at(-1).at), 'newest first');
  const problems = (await (await req('GET', '/api/admin/activity?kind=problem', { token: admin })).json()).items;
  assert.ok(problems.length && problems.every((i) => i.kind === 'problem'));
});

test('a test email: refused until set up, then the mail server\'s answer is kept', async () => {
  const admin = await login();
  const none = await req('POST', '/api/admin/email-test', { token: admin });
  assert.equal(none.status, 400);
  assert.equal((await none.json()).code, 'not_set');
  // a mail server nobody answers on
  assert.equal((await req('POST', '/api/email-config', { token: admin, body: { smtpHost: '127.0.0.1', smtpPort: '1', smtpUser: 'test@example.com', smtpPassword: 'not-a-real-password', recipientEmail: 'inbox@example.com', fromName: 'Test' } })).status, 200);
  const r = await req('POST', '/api/admin/email-test', { token: admin });
  assert.equal(r.status, 502);
  const body = await r.json();
  assert.equal(body.ok, false);
  assert.ok(body.error.length > 3 && !body.error.includes('not-a-real-password'), 'the answer, never the password');
  const health = await (await req('GET', '/api/admin/health', { token: admin })).json();
  assert.equal(health.email.ok, false);
  assert.equal(health.email.to, 'inbox@example.com');
  assert.ok(Array.isArray(health.checks.failing) && typeof health.dataBytes === 'number' && health.node.startsWith('v'));
  await settle();
  const log = (await (await req('GET', '/api/admin/activity', { token: admin })).json()).items.map((i) => i.text);
  assert.ok(log.includes('Email delivery settings saved'));
  assert.ok(log.some((t) => t.startsWith('Test email failed')));
});

test('folder sizes: one walk counts the whole folder and the uploads inside it', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-sizes-'));
  fs.mkdirSync(path.join(root, 'uploads', 'client-files'), { recursive: true });
  fs.mkdirSync(path.join(root, 'sub'));
  fs.writeFileSync(path.join(root, 'a.json'), 'x'.repeat(10));
  fs.writeFileSync(path.join(root, 'sub', 'b.json'), 'x'.repeat(3));
  fs.writeFileSync(path.join(root, 'uploads', 'c.webp'), 'x'.repeat(5));
  fs.writeFileSync(path.join(root, 'uploads', 'client-files', 'd.pdf'), 'x'.repeat(7));
  fs.writeFileSync(path.join(root, 'uploads-old.json'), 'x'.repeat(2)); // a name that starts the same is not inside
  assert.deepEqual(await folderBytes(root, path.join(root, 'uploads')), { total: 27, within: 12 });
  assert.deepEqual(await folderBytes(path.join(root, 'missing')), { total: 0, within: 0 });
  fs.rmSync(root, { recursive: true, force: true });
});

test('site health: when the last backup was and how many enquiries are in it, or that there is none', async () => {
  const admin = await login();
  const backup = async () => (await (await req('GET', '/api/admin/health', { token: admin })).json()).backup;
  assert.deepEqual(await backup(), { at: null, enquiries: null, late: true }, 'no backup yet');
  const at = new Date(Date.now() - 9 * 3600000).toISOString();
  fs.writeFileSync(path.join(tmp, 'backup-status.json'), JSON.stringify({ at, enquiries: 412, archive: 'olira-backup-x.tar.gz' }));
  assert.deepEqual(await backup(), { at, enquiries: 412, late: false }, 'the name of the archive stays on the server');
  process.env.SITE_ENV = 'staging';
  try { assert.equal(await backup(), null, 'the staging copy has none of its own, and does not warn about it'); } finally { delete process.env.SITE_ENV; }
  fs.rmSync(path.join(tmp, 'backup-status.json'));
});

test('site health: the folder sizes are kept for a while, the checks run every time', async () => {
  const admin = await login();
  const first = await (await req('GET', '/api/admin/health', { token: admin })).json();
  fs.writeFileSync(path.join(tmp, 'grown.bin'), 'x'.repeat(4096));
  const again = await (await req('GET', '/api/admin/health', { token: admin })).json();
  assert.equal(again.dataBytes, first.dataBytes, 'the sizes were measured again on the second look');
  assert.equal(again.sizesAt, first.sizesAt);
  assert.ok(Array.isArray(again.checks.failing) && 'dataDirWritable' in again.checks.checks);
  fs.rmSync(path.join(tmp, 'grown.bin'));
});

test('the enquiry database: settings are saved only when the check passes, and the password never comes back', async () => {
  const token = await login();
  assert.equal((await req('POST', '/api/admin/database', { body: { database: 'd', user: 'u', password: 'p' } })).status, 401, 'admin only');
  assert.equal((await req('GET', '/api/admin/database')).status, 401);
  const bad = await req('POST', '/api/admin/database', { token, body: { database: 'bad name', user: 'u', password: 'p' } });
  assert.equal(bad.status, 400);
  // a database that does not answer: checked, failed, not saved, the site stays on the file
  const r = await req('POST', '/api/admin/database', { token, body: { database: 'oliraagr_site', user: 'oliraagr_site', password: 'secret-never-echoed', host: '127.0.0.1', port: 3306 } });
  const text = await r.text();
  assert.equal(r.status, 200);
  const j = JSON.parse(text);
  assert.equal(j.ok, false);
  assert.equal(j.saved, false);
  assert.equal(j.steps[0].ok, false);
  assert.ok(!text.includes('secret-never-echoed'), 'the password is never sent back');
  assert.ok(!fs.existsSync(path.join(tmp, 'database.json')), 'nothing saved');
  const got = await (await req('GET', '/api/admin/database', { token })).json();
  assert.equal(got.settings, null);
  assert.equal(got.status.store, 'file');
  await settle();
  assert.ok(fs.readFileSync(path.join(tmp, 'admin-audit.log'), 'utf8').includes('database_rejected'));
});

test('the saved mail password is kept only for the same server and account', async () => {
  const admin = await login();
  const base = { smtpHost: '127.0.0.1', smtpPort: '1', smtpUser: 'test@example.com', recipientEmail: 'inbox@example.com', fromName: 'Test' };
  assert.equal((await req('POST', '/api/email-config', { token: admin, body: { ...base, smtpPassword: 'saved-password-1' } })).status, 200);
  assert.equal((await req('POST', '/api/email-config', { token: admin, body: { ...base, smtpPassword: '' } })).status, 200, 'same account: kept');
  // another server, port or account never gets the saved password sent to it
  for (const change of [{ smtpHost: 'mail.attacker.example' }, { smtpPort: '2525' }, { smtpUser: 'other@example.com' }]) {
    const r = await req('POST', '/api/email-config', { token: admin, body: { ...base, ...change, smtpPassword: '' } });
    assert.equal(r.status, 400, JSON.stringify(change));
  }
});
