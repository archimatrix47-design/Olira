// WO-12: the reminder emails to staff. What is due and to whom (pure, at chosen moments), the cron
// script end to end against a pretend mail server (each email once, also after a restart, nothing on
// staging, nothing with the admin's switch off, one run at a time), and the hand-over email.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import express from 'express';
import { remindersDue, runReminders, noteRun, morningLine, handOverMail, registerStaffReminders } from '../lib/staff-reminders.js';
import { DEFAULT_WEEK } from '../lib/working-time.js';
import { fakeSmtp } from './fake-smtp.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const addis = (day, hm) => Date.parse(`${day}T${hm}:00+03:00`);
// Friday 1, Saturday 2, Sunday 3, Monday 4 January 2027
const MEMBERS = [
  { id: 'abebe', name: 'Abebe Kebede', email: 'abebe@example.com', role: 'agri' },
  { id: 'hana', name: 'Hana', email: 'hana@example.com', role: 'pack' },
  { id: 'meron', name: 'Meron', email: 'meron@example.com', role: 'manager' },
  { id: 'tigist', name: 'Tigist', email: 'tigist@example.com', role: 'manager' },
  { id: 'off', name: 'Gone', email: 'gone@example.com', role: 'agri', active: false },
];
const site = (id, line, createdAt, more = {}) => ({ id, line, product: line === 'agri' ? 'Humera sesame' : 'Kraft paper bags', name: `Buyer ${id}`, email: `${id}@buyer.example`, message: 'A price, please.', status: 'new', createdAt: new Date(createdAt).toISOString(), ...more });
// a client who telephoned, written down by Abebe: no email address, spoken to, a promise for Monday
const phoned = () => ({ id: 'call', line: 'agri', product: 'Pulses', name: 'Walk-in Client', status: 'contacted', source: 'phone', addedAt: new Date(addis('2026-12-31', '10:00')).toISOString(), createdAt: new Date(addis('2026-12-31', '10:00')).toISOString(), addedBy: { id: 'abebe', name: 'Abebe Kebede' }, assignee: { id: 'abebe', name: 'Abebe Kebede' }, activity: [{ type: 'call', at: new Date(addis('2026-12-31', '10:00')).toISOString(), by: { id: 'abebe' } }], nextStep: { on: '2027-01-04', text: 'Call back about the price' } });

/** A run with notes kept in a file, as the script keeps them: read again from disk each time (a restart). */
function notes() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'olira-remind-')), 'reminders-sent.json');
  const mails = [];
  return {
    mails,
    file,
    run: (now, list, { settings = { on: true, morningOff: [] }, send } = {}) => runReminders({
      now, list, members: MEMBERS, week: DEFAULT_WEEK, settings,
      sent: fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {},
      save: (s) => { fs.writeFileSync(file, JSON.stringify(s)); return true; },
      sendEmail: send || (async (to, subject, html, extra = {}) => { mails.push({ to: [to, ...(extra.bcc ? extra.bcc.split(', ') : [])], subject, html }); }),
    }),
  };
}

test('an enquiry waiting past the accept limit: one email to its team and the managers, and not a second one an hour later, also after a restart', async () => {
  const n = notes();
  const sesame = site('s1', 'agri', addis('2027-01-04', '08:30'));
  // four working hours is the agriculture limit: at 12:29 it has not waited past it
  assert.equal((await n.run(addis('2027-01-04', '12:29'), [sesame])).length, 0);
  const first = await n.run(addis('2027-01-04', '13:30'), [sesame]);
  assert.equal(first.length, 1);
  assert.deepEqual(n.mails[0].to.sort(), ['abebe@example.com', 'meron@example.com', 'tigist@example.com'], 'its team and the managers; nobody switched off, nobody of the other line');
  assert.equal(n.mails[0].subject, 'An agriculture enquiry has waited past the accept limit');
  assert.match(n.mails[0].html, /Buyer s1/);
  assert.match(n.mails[0].html, /Late since 12:30/);
  // an hour later, read again from disk as after a restart: nothing
  assert.equal((await n.run(addis('2027-01-04', '14:30'), [sesame])).length, 0);
  assert.equal(n.mails.length, 1);
  assert.ok(JSON.parse(fs.readFileSync(n.file, 'utf8'))['waited:s1'], 'the note of what was sent is on disk');
});

test('several waiting at once go in one email per line; each team reads only its own line', async () => {
  const n = notes();
  const list = [site('a1', 'agri', addis('2027-01-04', '08:30')), site('a2', 'agri', addis('2027-01-04', '08:40')), site('p1', 'pack', addis('2027-01-04', '11:00')), site('done', 'pack', addis('2027-01-04', '08:30'), { status: 'won' }), site('held', 'agri', addis('2027-01-04', '08:30'), { assignee: { id: 'abebe' }, status: 'read' })];
  await n.run(addis('2027-01-04', '13:00'), list);
  assert.equal(n.mails.length, 2);
  const agri = n.mails.find((m) => /agriculture/.test(m.subject)), pack = n.mails.find((m) => /packaging/.test(m.subject));
  assert.equal(agri.subject, '2 agriculture enquiries have waited past the accept limit');
  assert.ok(!agri.to.includes('hana@example.com') && !/Buyer p1/.test(agri.html), 'packaging reads nothing of agriculture');
  assert.ok(pack.to.includes('hana@example.com') && !pack.to.includes('abebe@example.com') && !/Buyer a1/.test(pack.html));
  assert.ok(!/Buyer held|Buyer done/.test(agri.html + pack.html), 'an accepted or closed one is not waiting');
  // one that arrives later gets its own email, once
  list.push(site('a3', 'agri', addis('2027-01-04', '10:00')));
  await n.run(addis('2027-01-04', '14:01'), list);
  assert.equal(n.mails.length, 3);
  assert.equal(n.mails[2].subject, 'An agriculture enquiry has waited past the accept limit');
});

test('old enquiries are not emailed about: the first run after a deploy names only the last week\'s', async () => {
  const n = notes();
  const list = [site('old1', 'pack', addis('2026-08-03', '10:00')), site('old2', 'agri', addis('2026-12-10', '10:00')), site('fresh', 'pack', addis('2027-01-04', '11:00'))];
  await n.run(addis('2027-01-04', '13:00'), list);
  assert.equal(n.mails.length, 1, 'packaging only: agriculture has nothing from this week');
  assert.equal(n.mails[0].subject, 'A packaging enquiry has waited past the accept limit');
  assert.ok(/Buyer fresh/.test(n.mails[0].html) && !/Buyer old/.test(n.mails[0].html));
  // they are not forgotten: the 08:00 list counts them as late
  await n.run(addis('2027-01-05', '08:00'), list);
  assert.ok(n.mails.slice(1).some((m) => m.to.includes('hana@example.com') && /Buyer old1/.test(m.html)), 'in the morning list');
  // and one still waiting when its note is cleared away after 60 days is not emailed about a second time
  const later = await n.run(addis('2027-03-10', '10:00'), list);
  assert.equal(later.filter((s) => s.kind === 'waited').length, 0);
});

test('the late email waits for opening hours', async () => {
  const n = notes();
  const late = site('eve', 'agri', addis('2027-01-04', '12:00')); // due at 16:00
  assert.equal((await n.run(addis('2027-01-04', '18:00'), [late])).length, 0, 'the office closed at 17:30');
  const waited = (r) => r.filter((s) => s.kind === 'waited').length;
  assert.equal(waited(await n.run(addis('2027-01-05', '08:00'), [late])), 0, 'and opens at 08:30 (the morning email goes at 08:00)');
  assert.equal(waited(await n.run(addis('2027-01-05', '08:35'), [late])), 1);
});

test('the morning email: 08:00 Addis Ababa, Monday to Saturday, only to people with something due, once, until 12:00', async () => {
  const list = [site('fri', 'agri', addis('2027-01-01', '10:00')), phoned()];
  const settings = { on: true, morningOff: ['tigist'] };
  // Sunday: none; Monday before 08:00: none
  let n = notes();
  assert.equal((await n.run(addis('2027-01-03', '09:00'), list, { settings })).length, 0);
  assert.equal((await n.run(addis('2027-01-04', '07:59'), list, { settings })).length, 0);
  const sent = await n.run(addis('2027-01-04', '08:05'), list, { settings });
  assert.deepEqual(sent.map((s) => s.to[0]).sort(), ['abebe@example.com', 'meron@example.com'], 'Hana has nothing due; Tigist switched hers off; Gone is switched off');
  const abebe = n.mails.find((m) => m.to[0] === 'abebe@example.com');
  assert.equal(abebe.subject, 'Today: 1 to accept, 1 promise due');
  assert.match(abebe.html, /Walk-in Client/, 'the client who telephoned is in it, though there is no email address');
  assert.match(abebe.html, /#inbox\?lead=call/, 'with a link to each');
  assert.match(abebe.html, /switch this morning email off in My account/);
  assert.equal((await n.run(addis('2027-01-04', '09:00'), list, { settings })).filter((s) => s.kind === 'morning').length, 0, 'once a day, also after a restart');
  // the app slept until 12:00: that day's email is skipped
  n = notes();
  assert.equal((await n.run(addis('2027-01-04', '12:00'), list, { settings })).filter((s) => s.kind === 'morning').length, 0);
  // Saturday is a working day
  n = notes();
  assert.equal((await n.run(addis('2027-01-02', '08:10'), list, { settings })).filter((s) => s.kind === 'morning').length, 2);
  // a holiday the manager accepted is not
  n = notes();
  const week = { ...DEFAULT_WEEK, holidays: [{ day: '2027-01-04', name: 'Test holiday' }] };
  const r = await runReminders({ now: addis('2027-01-04', '08:05'), list, members: MEMBERS, week, settings, sent: {}, save: () => true, sendEmail: async () => {} });
  assert.equal(r.length, 0);
  // nor a Sunday, even when the manager opens the office on Sundays
  const sundays = { ...DEFAULT_WEEK, hours: { ...DEFAULT_WEEK.hours, sun: ['08:30', '12:30'] } };
  const sun = await runReminders({ now: addis('2027-01-03', '08:05'), list, members: MEMBERS, week: sundays, settings, sent: {}, save: () => true, sendEmail: async () => {} });
  assert.equal(sun.filter((s) => s.kind === 'morning').length, 0);
});

test('morningLine counts in plain words', () => {
  assert.equal(morningLine([{ kind: 'accept' }, { kind: 'accept' }, { kind: 'contact' }, { kind: 'quote' }, { kind: 'expiry' }, { kind: 'expired' }]), '2 to accept, 1 to contact, 3 quotes to chase');
  assert.equal(morningLine([{ kind: 'answered' }]), '1 client waiting for an answer');
});

test('the admin\'s switch stops every reminder; an email that failed is tried again next run', async () => {
  const list = [site('s1', 'agri', addis('2027-01-04', '08:30'))];
  let n = notes();
  assert.equal((await n.run(addis('2027-01-04', '13:30'), list, { settings: { on: false, morningOff: [] } })).length, 0);
  n = notes();
  const failed = await n.run(addis('2027-01-04', '13:30'), list, { send: async () => { throw new Error('mail server away'); } });
  assert.equal(failed[0].ok, false);
  assert.ok(!JSON.parse(fs.readFileSync(n.file, 'utf8'))['waited:s1'], 'not noted as sent');
  assert.equal((await n.run(addis('2027-01-04', '13:45'), list)).length, 1);
  assert.equal(n.mails.length, 1);
});

test('the hand-over email: the request, the time left and a link; never on staging, never with the switch off', async () => {
  const lead = site('h1', 'pack', addis('2027-01-04', '09:00'), { status: 'read', assignee: { id: 'hana' }, message: 'Two thousand bags with our logo, by March.' });
  const one = handOverMail(MEMBERS[1], [lead], { by: { name: 'Meron' }, now: addis('2027-01-04', '09:10') });
  assert.equal(one.subject, 'Meron handed you an enquiry: Kraft paper bags');
  assert.match(one.html, /Two thousand bags with our logo, by March\./);
  assert.match(one.html, /buyer not contacted yet: Today by 17:30/);
  assert.match(one.html, /\/team\/packaging\/#inbox\?lead=h1/);
  assert.equal(handOverMail(MEMBERS[1], [lead, { ...lead, id: 'h2' }], { by: { name: 'Meron' } }).subject, 'Meron handed you 2 enquiries');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-handover-'));
  const sent = [], read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const { handedOver } = registerStaffReminders(express(), { dataDir: dir, readJsonFile: read, writeJsonFile: (f, v) => { fs.writeFileSync(f, JSON.stringify(v)); return true; }, audit: () => {}, logError: () => {}, teamAuth: () => {}, adminAuth: () => {}, sendEmail: async (to, subject) => { sent.push({ to, subject }); }, loadEmailConfig: () => ({ smtpUser: 'u', smtpPassword: 'p' }) });
  assert.equal(await handedOver(MEMBERS[1], [lead], { id: 'meron', name: 'Meron' }), 'sent');
  assert.equal(await handedOver(MEMBERS[2], [lead], { id: 'meron', name: 'Meron' }), 'self', 'not to oneself');
  const was = process.env.SITE_ENV;
  process.env.SITE_ENV = 'staging';
  try { assert.equal(await handedOver(MEMBERS[1], [lead], { id: 'meron', name: 'Meron' }), 'off', 'staging'); } finally { process.env.SITE_ENV = was ?? ''; }
  fs.writeFileSync(path.join(dir, 'reminders.json'), JSON.stringify({ on: false }));
  assert.equal(await handedOver(MEMBERS[1], [lead], { id: 'meron', name: 'Meron' }), 'off', 'switched off');
  assert.deepEqual(sent, [{ to: 'hana@example.com', subject: 'Meron handed you an enquiry: Kraft paper bags' }]);
});

/* ---------- the cron script, as cron starts it, against a pretend mail server ---------- */
function folder(list, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-cron-'));
  fs.writeFileSync(path.join(dir, 'inquiries.json'), JSON.stringify(list));
  fs.writeFileSync(path.join(dir, 'team.json'), JSON.stringify({ members: MEMBERS }));
  for (const [f, v] of Object.entries(extra)) fs.writeFileSync(path.join(dir, f), JSON.stringify(v));
  return dir;
}
// started as its own process, as cron does; the pretend mail server answers meanwhile in this one
function script(dir, port, at, env = {}) {
  const child = spawn(process.execPath, ['scripts/staff-reminders.mjs'], {
    cwd: ROOT,
    // every mail and database setting given, so nothing is read from a .env: only the pretend server is reached
    env: { ...process.env, DATA_DIR: dir, UPLOADS_DIR: path.join(dir, 'uploads'), EMAIL_CONFIG_PATH: path.join(dir, 'email-config.json'), INTEGRATIONS_CONFIG_PATH: path.join(dir, 'integrations-config.json'), SMTP_HOST: '127.0.0.1', SMTP_PORT: String(port), SMTP_USER: 'robot@example.com', SMTP_PASSWORD: 'pretend', SMTP_FROM_NAME: 'Olira', RECIPIENT_EMAIL: 'inbox@example.com', DB_NAME: '', DB_USER: '', DB_PASSWORD: '', SITE_ENV: '', NODE_ENV: 'test', REMINDERS_AT: new Date(at).toISOString(), ...env },
  });
  let out = '', err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; err += d; }); // err: what cron would mail
  return new Promise((resolve) => child.on('close', (code) => resolve({ code, out, err })));
}

test('the cron script sends each email once, also run again as a new process, and never two runs at once', async () => {
  const smtp = await fakeSmtp();
  try {
    const dir = folder([site('s1', 'agri', addis('2027-01-04', '08:30'))]);
    let r = await script(dir, smtp.port, addis('2027-01-04', '13:30'));
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /reminders: 1 sent \(waited\)\./);
    assert.equal(smtp.mails.length, 1);
    assert.deepEqual(smtp.mails[0].to.sort(), ['abebe@example.com', 'meron@example.com', 'tigist@example.com']);
    assert.equal(smtp.mails[0].subject, 'An agriculture enquiry has waited past the accept limit');
    r = await script(dir, smtp.port, addis('2027-01-04', '14:30'));
    assert.equal(r.out, '', 'nothing due: nothing printed, so cron has nothing to mail');
    assert.equal(smtp.mails.length, 1, 'not a second one an hour later');
    assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'reminders-sent.json'), 'utf8')).lastRun, 'the admin can see when it last ran');

    // a run still going holds the lock: the second one stops; a lock left by a run that was cut off is cleared after 30 minutes
    const other = folder([site('s2', 'agri', addis('2027-01-04', '08:30'))]);
    const lock = path.join(other, 'reminders.lock');
    fs.writeFileSync(lock, '');
    r = await script(other, smtp.port, addis('2027-01-04', '13:30'));
    assert.match(r.out, /another run is still going/);
    assert.equal(smtp.mails.length, 1);
    const old = new Date(Date.now() - 31 * 60000);
    fs.utimesSync(lock, old, old);
    r = await script(other, smtp.port, addis('2027-01-04', '13:30'));
    assert.match(r.out, /1 sent/);
    assert.ok(!fs.existsSync(lock), 'the lock is taken away at the end');
  } finally { await smtp.close(); }
});

const note = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'reminders-sent.json'), 'utf8'));

test('no mail account the job can see: noted for the admin, mailed by cron once a day, cleared when it is back', async () => {
  const smtp = await fakeSmtp();
  try {
    const dir = folder([site('s1', 'agri', addis('2027-01-04', '08:30'))]);
    const none = { SMTP_USER: '', SMTP_PASSWORD: '' };
    let r = await script(dir, smtp.port, addis('2027-01-04', '13:30'), none);
    assert.match(r.err, /no mail account is set up where this job can see it.*Email delivery: type the mail account's password and press Save/);
    assert.equal(note(dir).problem, 'no_mail_account');
    assert.ok(note(dir).lastRun);
    // a quarter of an hour later, and all day: noted, not mailed again
    r = await script(dir, smtp.port, addis('2027-01-04', '13:45'), none);
    assert.equal(r.err, '', 'cron mails nothing the second time that day');
    assert.equal(note(dir).problem, 'no_mail_account');
    // the next day it is told once more
    r = await script(dir, smtp.port, addis('2027-01-05', '08:40'), none);
    assert.match(r.err, /no mail account/);
    // the account is there again: sent, and the problem is off the note
    r = await script(dir, smtp.port, addis('2027-01-05', '08:45'));
    assert.match(r.out, /sent/);
    assert.equal(note(dir).problem, undefined);
    assert.ok(smtp.mails.length >= 1);
  } finally { await smtp.close(); }
});

test('an email that keeps failing is mailed by cron once a day, and named for the admin until it goes', async () => {
  const smtp = await fakeSmtp();
  const closed = await fakeSmtp();
  const deadPort = closed.port;
  await closed.close();
  try {
    const dir = folder([site('s1', 'agri', addis('2027-01-04', '08:30'))]);
    let r = await script(dir, deadPort, addis('2027-01-04', '13:30'));
    assert.match(r.err, /could not send to abebe@example\.com, meron@example\.com, tigist@example\.com: .*told once a day/);
    assert.deepEqual(note(dir).failures.map((f) => f.to.length), [3]);
    r = await script(dir, deadPort, addis('2027-01-04', '13:45'));
    assert.match(r.out, /0 sent, 1 failed/, 'the log has every run');
    assert.equal(r.err, '', 'cron mails it once that day');
    r = await script(dir, smtp.port, addis('2027-01-04', '14:00'));
    assert.match(r.out, /1 sent/);
    assert.equal(note(dir).failures, undefined, 'a good run clears it');
    assert.deepEqual(note(dir).told, {});
  } finally { await smtp.close(); }
});

test('deploy.sh asks whether scripts see a mail account: yes or no, nothing else', async () => {
  const dir = folder([]);
  const check = (env) => new Promise((resolve) => { const c = spawn(process.execPath, ['scripts/staff-reminders.mjs', '--mail-check'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dir, UPLOADS_DIR: path.join(dir, 'uploads'), EMAIL_CONFIG_PATH: path.join(dir, 'email-config.json'), SMTP_HOST: '127.0.0.1', SMTP_PORT: '1', SMTP_USER: 'robot@example.com', SMTP_PASSWORD: 'secret-value', DB_NAME: '', DB_USER: '', DB_PASSWORD: '', ...env } }); let o = ''; c.stdout.on('data', (d) => { o += d; }); c.stderr.on('data', (d) => { o += d; }); c.on('close', () => resolve(o)); });
  assert.equal(await check({}), 'yes\n');
  assert.equal(await check({ SMTP_USER: '', SMTP_PASSWORD: '' }), 'no\n');
  assert.equal(await check({ SITE_ENV: 'staging' }), 'yes\n', 'also on staging, which sends none');
  assert.match(fs.readFileSync(path.join(ROOT, 'scripts/deploy.sh'), 'utf8'), /node scripts\/staff-reminders\.mjs --mail-check 2>\/dev\/null \|\| echo no/);
});

test('the cron script sends nothing on staging, with the switch off, or without a mail account; a failed send is tried again', async () => {
  const smtp = await fakeSmtp();
  try {
    const list = [site('s1', 'agri', addis('2027-01-04', '08:30'))];
    let dir = folder(list);
    let r = await script(dir, smtp.port, addis('2027-01-04', '13:30'), { SITE_ENV: 'staging' });
    assert.match(r.out, /the staging copy sends no reminders/);
    dir = folder(list, { 'reminders.json': { on: false } });
    r = await script(dir, smtp.port, addis('2027-01-04', '13:30'));
    assert.match(r.out, /switched off by the admin/);
    dir = folder(list);
    r = await script(dir, smtp.port, addis('2027-01-04', '13:30'), { SMTP_USER: '', SMTP_PASSWORD: '' });
    assert.match(r.out, /no mail account is set up/);
    assert.equal(smtp.mails.length, 0);
    // the mail server does not answer: nothing is noted as sent, and the next run sends it
    const closed = await fakeSmtp();
    const deadPort = closed.port;
    await closed.close();
    r = await script(dir, deadPort, addis('2027-01-04', '13:30'));
    assert.equal(r.code, 1);
    assert.match(r.out, /0 sent, 1 failed \(tried again next run\)/);
    r = await script(dir, smtp.port, addis('2027-01-04', '13:45'));
    assert.match(r.out, /1 sent/);
    assert.equal(smtp.mails.length, 1);
  } finally { await smtp.close(); }
});

test('noteRun: each problem and each failing address once a day; a problem gone is told again at once if it comes back', () => {
  const sent = {};
  const fail = { to: ['abebe@exmaple.com'], error: 'Recipient address rejected' };
  assert.equal(noteRun(sent, { now: addis('2027-01-04', '08:00'), failures: [fail] }).length, 1);
  assert.equal(noteRun(sent, { now: addis('2027-01-04', '08:15'), failures: [fail] }).length, 0);
  assert.equal(noteRun(sent, { now: addis('2027-01-04', '08:30'), failures: [fail, { to: ['hana@exmaple.com'], error: 'x' }] }).length, 1, 'another address is told');
  assert.equal(noteRun(sent, { now: addis('2027-01-05', '08:00'), failures: [fail] }).length, 1, 'the next day');
  noteRun(sent, { now: addis('2027-01-05', '08:15') });
  assert.equal(sent.failures, undefined);
  assert.equal(noteRun(sent, { now: addis('2027-01-05', '08:30'), failures: [fail] }).length, 1, 'back again the same day: told');
  assert.deepEqual(sent.failures, [{ to: ['abebe@exmaple.com'], error: 'Recipient address rejected' }]);
});
