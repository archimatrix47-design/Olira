// The admin's own tools: an activity log of sign-ins and site changes, a test
// email to prove the mail settings work, and the site's health in one place.
//
//   GET  /api/admin/activity   sign-ins, failed sign-ins and every change to the site,
//                              newest first (enquiry work is the teams', so it is left out)
//   POST /api/admin/email-test sends a short email to the enquiry inbox and says what
//                              the mail server answered; the result is kept for the overview
//   GET  /api/admin/health     the health checks, when the site was built, how much the
//                              data and uploads hold, the free disk, the last test email,
//                              the last backup (scripts/backup-data.sh) and how old it is
import fs from 'node:fs';
import path from 'node:path';
import { checkMaria, cleanDbSettings, saveDbFile, readDbFile } from './lead-store.js';
import { isStaging } from './staging.js';
import { mailProblem } from './mail-words.js';

/* ---------------- the activity log ---------------- */
// event -> [kind, words]; kind is signin, change or problem (or a function of the event). Events not listed
// (enquiry work, visitors' honeypot hits, expired sessions) are not shown.
const EVENTS = {
  login_success: ['signin', () => 'The administrator signed in'],
  logout: ['signin', () => 'The administrator signed out'],
  team_login_success: ['signin', (e, who) => `${who(e.member)} signed in`],
  login_failed: ['problem', () => 'A wrong admin password was tried'],
  login_locked_out: ['problem', () => 'Admin sign-in locked after repeated wrong passwords'],
  login_disabled: ['problem', () => 'Admin sign-in refused: no admin password is set on the server'],
  login_malformed: ['problem', () => 'A malformed admin sign-in was refused'],
  team_login_failed: ['problem', (e) => (e.reason === 'inactive' ? `Sign-in refused for ${e.email}: the account is switched off` : `A wrong password was tried for ${e.email || 'an unknown email'}`)],
  team_login_locked: ['problem', (e) => `Sign-in locked for ${e.email || 'an account'} after repeated wrong passwords`],
  login_origin_rejected: ['problem', () => 'A sign-in from another website was refused'],
  admin_origin_rejected: ['problem', () => 'A change sent from another website was refused'],
  team_origin_rejected: ['problem', () => 'A change sent from another website was refused'],
  admin_password_changed: ['change', () => 'The admin password was changed'],
  team_password_changed: ['change', (e, who) => `${who(e.member)} changed their password`],
  team_password_change_refused: ['problem', (e, who) => `Wrong current password while changing the password of ${who(e.member)}`],
  team_member_saved: ['change', (e, who) => `Staff account ${e.what?.includes('new') ? 'added' : 'saved'}: ${who(e.member)}${e.what?.length && !e.what.includes('new') ? `, changed: ${e.what.join(', ')}` : ''}${e.active === false && !e.what?.includes('switched off') ? ' (switched off)' : ''}`],
  // the person's name; the account's code only behind Details, for the helper (SX-13)
  team_member_deleted: ['change', (e) => (e.name ? `${e.name}'s staff account was removed` : 'A staff account was removed'), (e) => (e.member ? `Account ${e.member}` : '')],
  email_config_saved: ['change', () => 'Email delivery settings saved'],
  email_test_sent: [(e) => (e.ok ? 'change' : 'problem'), (e) => (e.ok ? `Test email sent to ${e.to}` : `Test email failed. ${mailProblem(e.error).text}`), (e) => (e.ok ? '' : e.error ? `The mail server answered: ${e.error}` : '')],
  confirmations_full: ['problem', (e) => `The website sent ${e.limit || 100} confirmation emails to buyers in 24 hours, its limit. Enquiries still arrive and the teams are told; the next buyers see their confirmation on the page only`],
  integrations_saved: ['change', (e) => `Marketing tags saved (${e.what || 'Google'})`],
  search_verification_saved: ['change', () => 'Search engine verification codes saved'],
  database_checked: [(e) => (e.ok ? 'change' : 'problem'), (e) => (e.ok ? 'The database check passed' : 'The database check failed')],
  database_saved: ['change', (e) => `Enquiries now kept in the database ${e.database} (user ${e.user})`],
  database_rejected: ['problem', (e) => `Database settings not saved: ${e.step || 'the check failed'}`],
  contact_details_saved: ['change', () => 'Company details saved'],
  contact_details_undone: ['change', () => 'Company details put back as they were (Undo)'],
  branding_saved: ['change', (e) => (e.logo ? 'A new logo was uploaded' : 'The original logo was put back')],
  certification_saved: ['change', (e) => `Certification saved: ${e.id}${e.proof ? '' : ' (no certificate file)'}`],
  certification_deleted: ['change', (e) => `Certification removed: ${e.id}`],
  certificate_uploaded: ['change', () => 'A certificate file was uploaded'],
  certificate_reminders_sent: ['change', (e) => `Certificate reminders emailed (${(e.sent || []).length})`],
  product_saved: ['change', (e, who) => `${who(e.by)} saved an agriculture product${e.id ? ` (${e.id})` : ''}`],
  product_deleted: ['change', (e, who) => `${who(e.by)} removed an agriculture product${e.id ? ` (${e.id})` : ''}`],
  packaging_product_saved: ['change', (e, who) => `${who(e.by)} saved a packaging product (${e.id})`],
  packaging_product_deleted: ['change', (e, who) => `${who(e.by)} removed a packaging product (${e.id})`],
  packaging_minimum_set: ['change', (e, who) => `${who(e.by)} changed prices and minimums (${e.id})`],
  packaging_image_uploaded: ['change', () => 'A packaging photo was uploaded'],
  social_links_saved: ['change', (e, who) => (e.by ? `${who(e.by)} changed the contact links${e.what?.length ? `: ${e.what.join(', ')}` : ''}` : 'Contact links saved')],
  social_links_new_refused: ['problem', (e, who) => `${who(e.by)} was not let change the contact links: the admin made or changed the account less than three days ago`],
  new_account_sent_files: ['change', (e, who) => `${who(e.by)} sent a buyer ${e.files === 1 ? 'a file' : `${e.files} files`}: the admin made or changed the account less than three days ago`],
  targets_saved: ['change', (e, who) => `${who(e.by)} set the monthly targets`],
  // the tax number and the bank details: who and what kind, the last four digits at most (WO-30)
  tax_details_saved: ['change', (e, who) => `${who(e.by)} saved the tax details: ${e.what}`],
  bank_details_typed: ['change', (e, who) => `${who(e.by)} ${e.off ? `asked to take the bank details for ${e.currency} off quotes` : `typed in bank details for ${e.currency}, account ending in ${e.last4}`}: it waits for a manager`],
  bank_details_taken_back: ['change', (e, who) => `${who(e.by)} took back a change of the bank details for ${e.currency}`],
  bank_details_confirmed: ['change', (e, who) => `${who(e.by)} confirmed ${e.off ? `taking the bank details for ${e.currency} off quotes` : `the bank details for ${e.currency}, account ending in ${e.last4}`}, typed in by ${(e.typedBy || []).map(who).join(' and ')}`],
  bank_details_refused: ['change', (e, who) => `${who(e.by)} refused a change of the bank details for ${e.currency}, typed in by ${(e.typedBy || []).map(who).join(' and ')}`],
  bank_details_new_account_refused: ['problem', (e, who) => `${who(e.by)} tried to change or confirm bank details for ${e.currency} within three days after the account was made or changed: refused`],
  bank_details_four_wrong: ['problem', (e, who) => `${who(e.by)} gave other last four signs than the bank details for ${e.currency} that wait: not confirmed`],
  other_account_named: ['problem', (e, who) => `${who(e.by)} ${e.what === 'reply' ? 'sent a buyer an email' : 'saved a quote'} that names a bank account or a payment number which is not Olira's`],
  other_account_new_refused: ['problem', (e, who) => `${who(e.by)} was not let name another bank account to a buyer: the admin made or changed the account less than three days ago`],
  bank_details_own_confirm_refused: ['problem', (e, who) => `${who(e.by)} tried to confirm bank details for ${e.currency} that they typed in themselves: refused`],
  // the AI worker (WO-37): its settings, never what it was given or wrote
  ai_worker_started: ['change', () => 'The AI worker was started'],
  ai_worker_stopped: ['change', () => 'The AI worker was stopped: its keys open nothing'],
  ai_worker_paused: ['change', (e, who) => `${who(e.by)} paused the AI worker`],
  ai_worker_resumed: ['change', (e, who) => `${who(e.by)} let the AI worker go on`],
  ai_worker_fence: ['change', (e) => `AI worker. ${e.what}`],
  ai_worker_level: ['change', (e, who) => `${who(e.by)} set the AI worker's "${e.task}", ${e.line}, to ${e.level}`],
  ai_worker_key_made: ['change', (e) => `A key for the AI worker was made: ${e.name}`],
  ai_worker_key_removed: ['change', (e) => `A key of the AI worker was removed: ${e.name}`],
  partners_saved: ['change', () => 'Partner logos saved'],
  partner_logo_uploaded: ['change', () => 'A partner logo was uploaded'],
};
const ACTIVITY_KINDS = ['signin', 'change', 'problem'];

/** A short device description from a user agent: "Chrome on Windows". */
export function deviceOf(ua = '') {
  const os = /iPhone|iPad/.test(ua) ? 'iPhone or iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /curl|node|python/i.test(ua) ? 'a script' : '';
  return [br, os].filter(Boolean).join(' on ') || 'Unknown device';
}

/** One audit line as the admin reads it, or null when it is not for the admin. */
export function describeEvent(e, nameOf = (id) => id || 'Someone') {
  const def = e && EVENTS[e.event];
  if (!def) return null;
  const [k, words, details] = def;
  const kind = typeof k === 'function' ? k(e) : k;
  const detail = details ? details(e) : ''; // technical words, behind "Details" (SX-13)
  return { at: e.t, kind, text: words(e, (id) => (id === 'admin' ? 'The administrator' : nameOf(id))), ip: e.ip || '', device: deviceOf(e.ua), ...(detail ? { detail } : {}) };
}

/** The last lines of the audit log (it only grows; the tail is what matters). */
function readAuditTail(file, maxBytes = 768 * 1024) {
  try {
    const size = fs.statSync(file).size;
    const fd = fs.openSync(file, 'r');
    const len = Math.min(size, maxBytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split('\n');
    if (len < size) lines.shift(); // the first line may be cut
    return lines.filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

const BACKUP_LATE_AFTER = 48 * 60 * 60 * 1000; // it runs every night: two missed nights
/** What the nightly backup wrote about itself: when, how many enquiries, and whether it is late (never made counts). */
export function backupState(status, now = Date.now()) {
  const t = Date.parse(status?.at);
  if (!Number.isFinite(t)) return { at: null, enquiries: null, late: true };
  return { at: new Date(t).toISOString(), enquiries: Number.isInteger(status.enquiries) ? status.enquiries : null, late: now - t > BACKUP_LATE_AFTER };
}

// Bytes in a folder, and in one folder inside it, in one walk that never blocks the server
// (the old synchronous walk held every other request for its whole length).
export async function folderBytes(root, inner = null) {
  const innerAt = inner ? path.resolve(inner) : null;
  let total = 0, within = 0;
  const walk = async (dir, inside) => {
    let ents;
    try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; } // missing
    await Promise.all(ents.map(async (ent) => {
      const p = path.join(dir, ent.name);
      const here = inside || path.resolve(p) === innerAt;
      if (ent.isDirectory()) return walk(p, here);
      try { const { size } = await fs.promises.stat(p); total += size; if (here) within += size; } catch { /* gone meanwhile */ }
    }));
  };
  await walk(root, false);
  return { total, within };
}
const SIZES_FOR = 10 * 60 * 1000; // sizes change slowly; the overview asks on every open

export function registerAdminTools(app, { adminAuth, rateLimit, auditLogPath, dataDir, uploadsDir, distPath, readJsonFile, writeJsonFile, sendEmail, loadEmailConfig, audit, logError, healthChecks, leads, aggregateAnalytics }) {
  // Enquiries are worked in the team workspaces and the manager's CRM
  // (lib/workspace.js); the administrator runs the site and does not see them.
  // The admin's overview gets counts only, to know that email delivery works.
  app.get('/api/admin/site-status', adminAuth, async (req, res) => {
    let list = [];
    try { list = await leads.all(); } catch (e) { /* counts show as none; the health card says why */ }
    const since = Date.now() - 30 * 86400000;
    const recent = (Array.isArray(list) ? list : []).filter((i) => Date.parse(i.createdAt) >= since);
    let formFails = 0;
    try { formFails = aggregateAnalytics(30, 0).events?.form_fail || 0; } catch (e) { logError('site_status_analytics', e); }
    res.json({
      enquiries30: recent.length,
      undelivered30: recent.filter((i) => i.emailed === false).length,
      lastEnquiryAt: recent.reduce((t, i) => (i.createdAt > t ? i.createdAt : t), '') || null,
      formFails30: formFails,
    });
  });

  const statusPath = path.join(dataDir, 'email-status.json');
  const names = () => {
    const t = readJsonFile(path.join(dataDir, 'team.json'), { members: [] });
    return new Map((t?.members || []).map((m) => [m.id, m.name]));
  };

  app.get('/api/admin/activity', adminAuth, (req, res) => {
    const kind = ACTIVITY_KINDS.includes(req.query.kind) ? req.query.kind : null;
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200));
    const map = names();
    const nameOf = (id) => map.get(id) || (id ? 'A former staff member' : 'Someone');
    const items = readAuditTail(auditLogPath).reverse().map((e) => describeEvent(e, nameOf)).filter((x) => x && (!kind || x.kind === kind)).slice(0, limit);
    res.set('Cache-Control', 'no-store');
    res.json({ items });
  });

  app.post('/api/admin/email-test', rateLimit, adminAuth, async (req, res) => {
    const config = loadEmailConfig();
    if (!config || !config.smtpHost || !config.smtpUser || !config.recipientEmail) return res.status(400).json({ error: 'Fill in and save the email settings first.', code: 'not_set' });
    const at = new Date().toISOString();
    const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#222"><p>This is a test from the Olira website's admin.</p><p>If you can read it, enquiries will reach <strong>${String(config.recipientEmail).replace(/[<>&"]/g, '')}</strong>.</p><p style="color:#888;font-size:12px">Sent ${at}</p></div>`;
    try {
      await sendEmail(config.recipientEmail, 'Test email from the Olira website', html, { text: `This is a test from the Olira website's admin. If you can read it, enquiries will reach ${config.recipientEmail}.\n\nSent ${at}` });
      writeJsonFile(statusPath, { ok: true, at, to: config.recipientEmail });
      audit('email_test_sent', req, { ok: true, to: config.recipientEmail });
      res.json({ ok: true, to: config.recipientEmail, at });
    } catch (e) {
      // the mail server's own words help the admin; the password is never in them
      const said = String(e?.response || e?.message || 'No answer from the mail server').replace(/\s+/g, ' ').slice(0, 300);
      writeJsonFile(statusPath, { ok: false, at, to: config.recipientEmail, error: said });
      audit('email_test_sent', req, { ok: false, to: config.recipientEmail, error: said.slice(0, 120) });
      logError('email_test_failed', e);
      res.status(502).json({ ok: false, error: said, to: config.recipientEmail, at });
    }
  });

  /* ---------------- the enquiry database (lib/lead-store.js) ---------------- */
  const runCheck = async (config) => checkMaria({ config, readJsonFile, writeJsonFile });

  // the settings in use, never the password
  app.get('/api/admin/database', adminAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const c = leads.settings();
    res.json({ status: await leads.status(), settings: c ? { host: c.host, port: c.port, database: c.database, user: c.user, hasPassword: true } : null });
  });

  // checked first, saved only when every step passes; the store switches on its next call
  app.post('/api/admin/database', rateLimit, adminAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const r = cleanDbSettings(req.body, readDbFile(leads.configFile) || leads.settings());
    if (r.error) return res.status(400).json({ error: r.error });
    let result;
    try { result = await runCheck(r.config); } catch (e) { logError('database_check_failed', e); return res.status(500).json({ error: 'The check itself could not run.' }); }
    if (!result.ok) {
      audit('database_rejected', req, { step: result.steps.find((s) => !s.ok)?.step });
      return res.json({ ...result, saved: false });
    }
    try { saveDbFile(leads.configFile, r.config); } catch (e) { logError('database_save_failed', e); return res.status(500).json({ error: 'The check passed but the settings could not be saved on the server.' }); }
    audit('database_saved', req, { database: r.config.database, user: r.config.user });
    const status = await leads.status(); // switches now: makes the table, copies inquiries.json in once
    res.json({ ...result, saved: true, status });
  });

  // the store's own code against the database in use, in a scratch table
  app.post('/api/admin/database-check', rateLimit, adminAuth, async (req, res) => {
    const config = leads.settings();
    if (!config) return res.status(400).json({ error: 'The website keeps enquiries in a file on the server. Connect the database first (Overview, Site health).' });
    let result;
    try { result = await runCheck(config); } catch (e) { logError('database_check_failed', e); return res.status(500).json({ error: 'The check itself could not run.' }); }
    audit('database_checked', req, { ok: result.ok });
    res.set('Cache-Control', 'no-store');
    res.json(result);
  });

  // the data and upload folder sizes, measured in the background and kept for ten minutes;
  // a stale answer is served while a fresh one is measured (the checks below always run)
  let sizes = null, measuring = null;
  const measure = () => (measuring ||= (async () => {
    const inside = path.resolve(uploadsDir).startsWith(path.resolve(dataDir) + path.sep);
    const data = await folderBytes(dataDir, inside ? uploadsDir : null);
    const uploadsBytes = inside ? data.within : (await folderBytes(uploadsDir)).total;
    sizes = { dataBytes: data.total - (inside ? data.within : 0), uploadsBytes, at: Date.now() };
    return sizes;
  })().finally(() => { measuring = null; }));
  setTimeout(() => measure().catch(() => {}), 3000).unref(); // ready before the admin's first look
  const folderSizes = async () => {
    if (!sizes) return measure();
    if (Date.now() - sizes.at > SIZES_FOR) measure().catch(() => {});
    return sizes;
  };

  app.get('/api/admin/health', adminAuth, async (req, res) => {
    const sized = folderSizes(); // starts now, runs alongside the rest
    let built = null;
    try { built = fs.statSync(path.join(distPath, 'index.html')).mtime.toISOString(); } catch { /* not built */ }
    let disk = null;
    try { const s = await fs.promises.statfs(dataDir); disk = { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { /* not on this platform */ }
    res.set('Cache-Control', 'no-store');
    res.json({
      checks: healthChecks(),
      built,
      startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
      node: process.version,
      ...await sized.then(({ dataBytes, uploadsBytes, at }) => ({ dataBytes, uploadsBytes, sizesAt: new Date(at).toISOString() })),
      disk,
      email: readJsonFile(statusPath, null),
      // the staging copy has no backups of its own
      backup: isStaging() ? null : backupState(readJsonFile(path.join(dataDir, 'backup-status.json'), null)),
      // where the enquiries are kept and how many (never their content: that is the teams')
      enquiries: leads ? await leads.status().catch((e) => ({ ok: false, error: e.message })) : null,
    });
  });
}
