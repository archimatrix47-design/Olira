// SX-2, the sign-in: a staff sign-in runs on while it is used and ends after a night without use,
// never longer than 72 hours from the password; signing out ends every token of that sign-in; the
// admin's sign-in is as it was. Tokens of other ages are made here with the test secret, as the
// server makes them, so no test waits for hours.
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-session-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
const SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.JWT_SECRET = SECRET;
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
process.env.ADMIN_LOGIN_RATE_PER_MIN = '1000';
process.env.GENERAL_RATE_PER_MIN = '1000';

const { app } = await import('../server.js');
let server, base;
const UA = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36';
const call = async (method, p, token, body) => {
  const r = await fetch(base + p, { method, headers: { 'User-Agent': UA, ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, renewed: r.headers.get('x-session-token'), ...(await r.json().catch(() => ({}))) };
};
const H = 3600, now = () => Math.floor(Date.now() / 1000);
const claims = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString('utf8'));
/** The same token with other times, signed as the server signs. */
function aged(t, change) {
  const [head] = t.split('.');
  const body = Buffer.from(JSON.stringify({ ...claims(t), ...change })).toString('base64url');
  return `${head}.${body}.${crypto.createHmac('sha256', SECRET).update(`${head}.${body}`).digest('base64url')}`;
}
let a, pass, abebe;
test.before(async () => {
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  a = (await call('POST', '/api/admin/login', null, { password: process.env.ADMIN_PASSWORD })).token;
  pass = 'member-password-123';
  abebe = (await call('POST', '/api/admin/team', a, { member: { name: 'Abebe', email: 'abebe@example.com', role: 'agri', password: pass } })).member;
});
test.after(() => { server?.close(); });
const signIn = async () => (await call('POST', '/api/team/login', null, { email: 'abebe@example.com', password: pass })).token;

test('a staff sign-in lasts 12 hours from its last use, renewed while it is used', async () => {
  const t = await signIn(), c = claims(t);
  assert.equal(c.exp - c.iat, 12 * H, 'a night without use ends it');
  assert.ok(c.sid && c.auth === c.iat);
  // a token just made is not renewed on every request
  assert.equal((await call('GET', '/api/team/me', t)).renewed, null);
  // used 11 minutes after it was made: a new one comes back, same sign-in, 12 hours from now
  const used = aged(t, { iat: c.iat - 11 * 60, auth: c.auth - 11 * 60, exp: c.exp - 11 * 60 });
  const r = await call('GET', '/api/team/me', used);
  assert.equal(r.status, 200);
  const n = claims(r.renewed);
  assert.equal(n.sid, c.sid);
  assert.equal(n.auth, c.auth - 11 * 60, 'counted from the password sign-in');
  assert.ok(Math.abs(n.exp - (now() + 12 * H)) <= 2);
  assert.equal((await call('GET', '/api/team/work-week', r.renewed)).status, 200, 'the renewed token works');
  // on routes for some roles only, too
  assert.ok((await call('GET', '/api/team/inquiries', used)).renewed);
  assert.ok((await call('GET', '/api/team/insights?days=7', used)).renewed);
});

test('it ends after a night without use, and never runs past 72 hours from the password', async () => {
  const t = await signIn(), c = claims(t);
  // last used 13 hours ago: ended
  assert.equal((await call('GET', '/api/team/me', aged(t, { iat: c.iat - 13 * H, auth: c.auth - 13 * H, exp: c.exp - 13 * H }))).status, 401);
  // signed in 70 hours ago and used all along: the renewed token stops at 72 hours, not 12 hours from now
  const late = aged(t, { iat: c.iat - H, auth: c.auth - 70 * H, exp: c.exp - H });
  const r = await call('GET', '/api/team/me', late);
  assert.equal(r.status, 200);
  assert.ok(Math.abs(claims(r.renewed).exp - (c.auth - 70 * H + 72 * H)) <= 2, 'the upper limit');
  // past 72 hours nothing is renewed
  const over = aged(t, { iat: c.iat - H, auth: c.auth - 73 * H });
  assert.equal((await call('GET', '/api/team/me', over)).renewed, null);
});

test('signing out ends every token of that sign-in; another sign-in goes on', async () => {
  const t = await signIn(), c = claims(t);
  const older = aged(t, { iat: c.iat - 20 * 60, jti: 'an-earlier-token' }); // the same sign-in, renewed before
  const other = await signIn();
  assert.equal((await call('GET', '/api/team/me', older)).status, 200);
  await call('POST', '/api/admin/logout', t);
  assert.equal((await call('GET', '/api/team/me', t)).status, 401);
  assert.equal((await call('GET', '/api/team/me', older)).status, 401, 'an earlier token of the same sign-in');
  assert.equal((await call('GET', '/api/team/me', other)).status, 200, 'a sign-in on another device');
});

test('the minute\'s "anything new?" is not use: it renews nothing', async () => {
  const t = await signIn(), c = claims(t);
  const used = aged(t, { iat: c.iat - 30 * 60 });
  const r = await call('GET', `/api/team/news?since=${encodeURIComponent(new Date().toISOString())}`, used);
  assert.equal(r.status, 200);
  assert.equal(r.renewed, null);
});

test('a new password starts a new sign-in; the admin\'s sign-in is unchanged', async () => {
  const t = await signIn(), c = claims(t);
  const r = await call('POST', '/api/team/password', t, { current: pass, next: 'another-password-456' });
  pass = 'another-password-456';
  assert.notEqual(claims(r.token).sid, c.sid);
  assert.equal((await call('GET', '/api/team/me', t)).status, 401, 'the old password\'s tokens have ended');
  // the admin: 24 hours, no sign-in id, never renewed
  const ac = claims(a);
  assert.equal(ac.exp - ac.iat, 24 * H);
  assert.equal(ac.sid, undefined);
  const oldAdmin = aged(a, { iat: ac.iat - 30 * 60 });
  const g = await call('GET', '/api/admin/team', oldAdmin);
  assert.equal(g.status, 200);
  assert.equal(g.renewed, null);
});
