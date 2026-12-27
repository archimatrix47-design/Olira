// WO-12: the reminder emails to staff that wait for a time, sent by a cron job (no timer runs in the
// server: on cPanel the app is stopped when nobody visits). Every quarter of an hour:
//
//   */15 * * * *  /bin/sh /home/oliraagr/olira/scripts/staff-reminders.sh >> /home/oliraagr/olira-backups/reminders.log
//
// It reads the same data folder, settings and enquiries as the app (lib/staff-reminders.js decides
// what is due), sends each email once (DATA_DIR/reminders-sent.json), one run at a time (a lock in
// the data folder), and nothing on the staging copy, with the admin's switch off, or without a mail
// account. It prints a line when it sent something, and nothing when nothing was due; a failure goes
// to stderr, which cron mails.
import fs from 'fs';
import path from 'path';
import express from 'express';
import dotenv from 'dotenv';
import { registerStorage } from '../lib/storage.js';
import { registerEmail } from '../lib/email.js';
import { createLeadStore } from '../lib/lead-store.js';
import { weekOf } from '../lib/working-time.js';
import { isStaging } from '../lib/staging.js';
import { readSettings, runReminders, SENT_FILE } from '../lib/staff-reminders.js';

dotenv.config();
// REMINDERS_AT: the tests run it as if it were that moment (an ISO time); unset, it is now
const now = Date.parse(process.env.REMINDERS_AT || '') || Date.now();
const stamp = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const say = (line) => console.log(`${stamp()} reminders: ${line}`);
const warn = (line) => console.error(`${stamp()} reminders: ${line}`);

const app = express();
const { dataDir, settingsPath, readJsonFile, writeJsonFile, logError } = registerStorage(app);
if (isStaging()) { say('the staging copy sends no reminders.'); process.exit(0); }
const settings = readSettings(readJsonFile, dataDir);
if (!settings.on) { say('switched off by the admin (Email delivery); nothing sent.'); process.exit(0); }
const pass = (_q, _s, next) => next();
const { sendEmail, loadEmailConfig } = registerEmail(app, { settingsPath, rateLimit: pass, adminAuth: pass, audit: () => {} });
const mail = loadEmailConfig();
if (!mail?.smtpUser || !mail?.smtpPassword) { say('no mail account is set up; nothing sent.'); process.exit(0); }

// one run at a time; a lock older than 30 minutes is from a run that was cut off
const lock = path.join(dataDir, 'reminders.lock');
try { if (Date.now() - fs.statSync(lock).mtimeMs > 30 * 60000) fs.rmSync(lock, { force: true }); } catch { /* no lock */ }
let fd;
try { fd = fs.openSync(lock, 'wx'); } catch { say('another run is still going; this one stops.'); process.exit(0); }

const leads = createLeadStore({ dataDir, readJsonFile, writeJsonFile, logError });
let code = 0;
try {
  const list = await leads.all();
  const members = (readJsonFile(path.join(dataDir, 'team.json'), { members: [] })?.members) || [];
  const week = weekOf(readJsonFile(path.join(dataDir, 'work-week.json'), null));
  const file = path.join(dataDir, SENT_FILE);
  const sent = readJsonFile(file, {}) || {};
  const done = await runReminders({ now, list, members, week, settings, sent, save: (s) => writeJsonFile(file, s), sendEmail });
  const failed = done.filter((d) => !d.ok);
  if (done.length) (failed.length ? warn : say)(`${done.length - failed.length} sent${failed.length ? `, ${failed.length} failed (tried again next run): ${failed[0].error}` : ''} (${[...new Set(done.map((d) => d.kind))].join(', ')}).`);
  if (failed.length) code = 1;
} catch (e) {
  warn(`ERROR: ${e.message}`);
  code = 1;
} finally {
  fs.closeSync(fd);
  fs.rmSync(lock, { force: true });
  await leads.close().catch(() => {});
}
process.exit(code);
