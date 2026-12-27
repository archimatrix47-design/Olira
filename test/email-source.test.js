// WO-12 follow-up: the server's environment wins over the saved email settings, so the admin's
// Email delivery screen is told which one the website sends with, and whether the saved copy holds an
// account the reminder job could use. Never a password.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { registerEmail } from '../lib/email.js';

const KEYS = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'RECIPIENT_EMAIL', 'SMTP_FROM_NAME'];
const was = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
test.after(() => { for (const k of KEYS) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; } });

async function site() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'olira-mailsrc-')), 'email-config.json');
  const app = express();
  app.use(express.json());
  const pass = (_q, _s, next) => next();
  registerEmail(app, { settingsPath: () => file, rateLimit: pass, adminAuth: pass, audit: () => {} });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, body) => (await fetch(`${base}/api/email-config`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })).json();
  return { file, call, close: () => server.close() };
}
const form = { smtpHost: 'mail.example.com', smtpPort: '465', smtpUser: 'robot@example.com', recipientEmail: 'inbox@example.com', fromName: 'Olira' };

test('with the account in the environment: the screen is told so, and saving keeps a copy without changing what the website uses', async () => {
  Object.assign(process.env, { SMTP_HOST: 'mail.example.com', SMTP_PORT: '465', SMTP_USER: 'robot@example.com', SMTP_PASSWORD: 'env-secret-value' });
  const s = await site();
  try {
    let c = await s.call('GET');
    assert.equal(c.source, 'environment');
    assert.equal(c.fileReady, false, 'the saved copy has no password yet');
    assert.ok(!JSON.stringify(c).includes('env-secret-value') && !('smtpPassword' in c));
    const r = await s.call('POST', { ...form, smtpPassword: 'typed-on-the-screen' });
    assert.equal(r.source, 'environment');
    assert.equal(r.fileReady, true, 'now the reminder job has a copy to read');
    c = await s.call('GET');
    assert.equal(c.source, 'environment', 'the website still sends with the environment\'s account');
    assert.ok(!JSON.stringify(c).includes('typed-on-the-screen'));
  } finally { s.close(); }
});

test('without it: the saved settings are what the website uses', async () => {
  for (const k of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD']) process.env[k] = '';
  const s = await site();
  try {
    assert.equal((await s.call('POST', form)).fileReady, false, 'saved without a password: nothing a job could send with');
    assert.equal((await s.call('POST', { ...form, smtpPassword: 'p' })).source, 'file');
    const c = await s.call('GET');
    assert.equal(c.source, 'file');
    assert.equal(c.fileReady, true);
    assert.ok(!('smtpPassword' in c));
  } finally { s.close(); }
});
