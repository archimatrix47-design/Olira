// BOX staff-reminders (WO-12): nobody has to go and look. Three emails to staff, and nothing else:
//   handed over   to the person the manager hands an enquiry to: the request, the time left, a link
//   waited        once per enquiry, to its line's team and the managers, when it has waited past the
//                 accept limit of the working week; several waiting at once go in one email. Only
//                 those that went past it in the last week: older ones are late in Follow-ups and
//                 the morning list, and never come in one long email on the first run
//   morning       at 08:00 Addis Ababa time, Monday to Saturday on days the office is open, only to
//                 people with something late or due today; each person can switch this one off
//
// No timer runs inside the server: on cPanel the app is stopped when nobody visits. The handed-over
// email goes when the manager presses; the other two are sent by scripts/staff-reminders.mjs, which
// a cron job starts every quarter of an hour (runReminders below). Each email is sent once: its key
// is written to DATA_DIR/reminders-sent.json before it is sent, a lock keeps two runs apart, and an
// email that failed is taken off the note so the next run tries again. The late email waits for
// opening hours; the morning email goes out until 12:00, then that day's is skipped. The admin holds
// one switch for all three (DATA_DIR/reminders.json); the staging copy sends none.
import path from 'path';
import { lineOf, referenceOf } from './enquiry.js';
import { dueOf, plan, dueText, groupOf } from './follow-rules.js';
import { DEFAULT_WEEK, isOpen, openSpan, dayNumber } from './working-time.js';
import { dayKey } from './format.js';
import { escapeHtml } from './enquiry-mail.js';
import { siteUrl } from './site-basics.js';
import { headline, mapRuns } from './map-rules.js';
import { isStaging } from './staging.js';
import { toColleagues } from './notices.js';

export const SETTINGS_FILE = 'reminders.json';
export const SENT_FILE = 'reminders-sent.json';
const HOUR = 3600000, ADDIS = 3 * HOUR, KEEP_DAYS = 60, WAITED_DAYS = 7;
export const MORNING = { from: 8, until: 12 }; // Addis Ababa hours

/** The admin's switch (on unless switched off) and who switched their morning email off. */
export function readSettings(readJsonFile, dataDir) {
  const s = readJsonFile(path.join(dataDir, SETTINGS_FILE), {}) || {};
  return { on: s.on !== false, morningOff: Array.isArray(s.morningOff) ? s.morningOff.filter((x) => typeof x === 'string') : [] };
}

/** The workspace of a member, and an enquiry in it; tab 'map' for its map. */
export const PAGES = { agri: 'agriculture', pack: 'packaging', manager: 'manager' };
export const linkFor = (member, lead = null, tab = '') => `${siteUrl()}/team/${PAGES[member.role] || 'manager'}/#${lead ? `inbox?lead=${encodeURIComponent(lead.id)}${tab ? `&tab=${tab}` : ''}` : 'followups'}`;

/* ---------------- the emails ---------------- */
const frame = (body) => `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#222;max-width:640px">${body}<p style="margin-top:22px;font-size:13px;color:#595959">Sent by the Olira website to staff only. It holds a client's details: do not forward it outside the company.</p></div>`;
const button = (href, text) => `<p style="margin:18px 0 6px"><a href="${escapeHtml(href)}" style="display:inline-block;background:#186078;color:#ffffff;font-weight:bold;text-decoration:none;padding:12px 22px;border-radius:8px">${escapeHtml(text)}</a></p>`;
const client = (l) => escapeHtml([l.name, l.company].filter(Boolean).join(', ') || 'A client');
const product = (l) => escapeHtml(String(l.product || 'no product named'));
const excerpt = (l) => { const m = String(l.message || '').replace(/\s+/g, ' ').trim(); return m ? escapeHtml(m.length > 280 ? `${m.slice(0, 277)}...` : m) : ''; };
const firstName = (n) => escapeHtml(String(n || '').trim().split(/\s+/)[0] || 'there');
/** "Waiting to be accepted: Today by 09:30" or "...: Late since Mon 21 Dec, 17:30". */
function timeLeft(l, now, week) {
  const d = dueOf(l, { now, week });
  // a request with a map says where that stands: a won order has nothing else to say
  return [d ? `${d.label}: ${dueText({ due: d.due, group: groupOf(d.due, now, week) }, now)}` : '', mapRuns(l) ? headline(l.map) : ''].filter(Boolean).join('. ');
}

/** To the person an enquiry was handed to: { subject, html }. */
export function handOverMail(member, list, { by, now = Date.now(), week = DEFAULT_WEEK }) {
  const n = list.length;
  const items = list.slice(0, 20).map((l) => `<li style="margin-bottom:12px"><a href="${escapeHtml(linkFor(member, l))}"><strong>${client(l)}</strong></a>: ${product(l)} (${escapeHtml(referenceOf(l))})${excerpt(l) ? `<br><span style="color:#555">"${excerpt(l)}"</span>` : ''}<br>${escapeHtml(timeLeft(l, now, week))}</li>`).join('');
  return {
    subject: n === 1 ? `${by.name} handed you an enquiry: ${String(list[0].product || 'a client').replace(/[\r\n]+/g, ' ').slice(0, 80)}` : `${by.name} handed you ${n} enquiries`,
    html: frame(`<p>Hello ${firstName(member.name)},</p><p>${escapeHtml(by.name)} handed you ${n === 1 ? 'an enquiry' : `${n} enquiries`}. What the client asked for and the time left:</p><ul style="padding-left:18px">${items}</ul>${n > 20 ? `<p>And ${n - 20} more in the workspace.</p>` : ''}${button(n === 1 ? linkFor(member, list[0]) : `${linkFor(member).replace(/#followups$/, '#inbox?filter=mine')}`, n === 1 ? 'Open the enquiry' : 'Open my enquiries')}`),
  };
}

/** To the person one step of a request was sent to (WO-39). before: the steps in front of it that are not done yet. */
export function stepMail(member, l, { step, before = [], by }) {
  const days = step.days === null ? '' : step.days === 0 ? 'the same day' : `${step.days} working ${step.days === 1 ? 'day' : 'days'}`;
  const docs = step.docs.map((d) => d.name).join(', ');
  return {
    subject: `${by.name} sent you a step: ${step.name.replace(/[\r\n]+/g, ' ')}`,
    html: frame(`<p>Hello ${firstName(member.name)},</p><p>${escapeHtml(by.name)} sent you one step of a request: <strong>${escapeHtml(step.name)}</strong>.</p><p>For ${client(l)}: ${product(l)} (${escapeHtml(referenceOf(l))}).${before.length ? ` Your turn comes when ${escapeHtml(before.join(' and '))} ${before.length === 1 ? 'is' : 'are'} done${days ? `; then it should be ready within ${escapeHtml(days)}` : ''}.` : days ? ` It should be ready within ${escapeHtml(days)}.` : ''}${docs ? ` It needs: ${escapeHtml(docs)}.` : ''}</p>${button(linkFor(member, l, 'map'), 'Open the map')}`),
  };
}

const LINE_WORD = { agri: 'agriculture', pack: 'packaging' };
/** To a line's team and the managers: enquiries nobody accepted within the accept limit. */
export function waitedMail(line, list, { now = Date.now(), week = DEFAULT_WEEK, url }) {
  const n = list.length;
  const items = list.slice(0, 30).map((l) => `<li style="margin-bottom:10px"><strong>${client(l)}</strong>: ${product(l)} (${escapeHtml(referenceOf(l))})<br>${escapeHtml(timeLeft(l, now, week))}</li>`).join('');
  return {
    subject: n === 1 ? `${line === 'agri' ? 'An' : 'A'} ${LINE_WORD[line]} enquiry has waited past the accept limit` : `${n} ${LINE_WORD[line]} enquiries have waited past the accept limit`,
    html: frame(`<p>${n === 1 ? 'Nobody has accepted this enquiry' : `Nobody has accepted these ${n} enquiries`} in the time the working week gives. The client is waiting for a first answer.</p><ul style="padding-left:18px">${items}</ul>${n > 30 ? `<p>And ${n - 30} more in the workspace.</p>` : ''}${button(url, 'Open To accept')}<p style="font-size:13px;color:#595959">You get this once per enquiry.</p>`),
  };
}

// the morning line: "2 to accept, 1 to contact, 3 quotes to chase"
const CAT = { accept: 'accept', contact: 'contact', retry: 'contact', quiet: 'contact', answered: 'answer', step: 'step', quote: 'chase', expiry: 'chase', expired: 'chase', saved: 'send', reorder: 'again', mapstep: 'map' };
const WORDS = { accept: ['to accept'], contact: ['to contact'], answer: ['client waiting for an answer', 'clients waiting for an answer'], step: ['promise due', 'promises due'], map: ['step of a request to do', 'steps of requests to do'], chase: ['quote to chase', 'quotes to chase'], send: ['quote saved, not sent', 'quotes saved, not sent'], again: ['likely to order again'] };
export function morningLine(items) {
  const count = {};
  for (const d of items) { const c = CAT[d.kind] || 'contact'; count[c] = (count[c] || 0) + 1; }
  return Object.keys(WORDS).filter((c) => count[c]).map((c) => `${count[c]} ${count[c] === 1 ? WORDS[c][0] : WORDS[c][1] || WORDS[c][0]}`).join(', ');
}
/** The morning email to one person: what is late or due today for them. */
export function morningMail(member, items, { now = Date.now() }) {
  const line = morningLine(items);
  const late = items.filter((d) => d.group === 'late').length;
  const list = items.slice(0, 12).map((d) => `<li style="margin-bottom:8px"><a href="${escapeHtml(linkFor(member, d.lead, d.kind === 'mapstep' ? 'map' : ''))}"><strong>${client(d.lead)}</strong></a>: ${escapeHtml(d.label)}, ${escapeHtml(dueText(d, now))}</li>`).join('');
  return {
    subject: `Today: ${line}`,
    html: frame(`<p>Good morning ${firstName(member.name)},</p><p>Today: <strong>${escapeHtml(line)}</strong>${late ? ` (${late} late)` : ''}.</p><ul style="padding-left:18px">${list}</ul>${items.length > 12 ? `<p>And ${items.length - 12} more in Follow-ups.</p>` : ''}${button(linkFor(member), 'Open Follow-ups')}<p style="font-size:13px;color:#595959">You can switch this morning email off in My account.</p>`),
  };
}

/* ---------------- the cron run ---------------- */
const addisClock = (t) => { const d = new Date(t + ADDIS); return { hour: d.getUTCHours() + d.getUTCMinutes() / 60, weekday: d.getUTCDay() }; };

/**
 * What is due now, as emails, without sending: [{ key, to, subject, html, keys }]. keys: the notes
 * this email writes (one per enquiry for the waited email). Pure, so the tests run it at any hour.
 */
export function remindersDue({ now = Date.now(), list = [], members = [], week = DEFAULT_WEEK, settings = { on: true, morningOff: [] }, sent = {} }) {
  if (!settings.on) return [];
  const out = [], people = members.filter((m) => m.active !== false && m.email);
  const managers = people.filter((m) => m.role === 'manager');
  // waited past the accept limit: only while the office is open
  if (isOpen(now, week)) {
    for (const line of ['agri', 'pack']) {
      const waiting = list.filter((l) => lineOf(l) === line && !sent[`waited:${l.id}`]).filter((l) => { const d = dueOf(l, { now, week }); return d?.kind === 'accept' && now > d.due && now - d.due < WAITED_DAYS * 24 * HOUR; });
      const to = [...people.filter((m) => m.role === line), ...managers].map((m) => m.email);
      if (waiting.length && to.length) out.push({ kind: 'waited', to, keys: waiting.map((l) => `waited:${l.id}`), ...waitedMail(line, waiting, { now, week, url: `${siteUrl()}/team/${PAGES[line]}/#inbox` }) });
    }
  }
  // the morning email: from 08:00 to 12:00, Monday to Saturday, on a day the office is open
  const { hour, weekday } = addisClock(now);
  if (weekday !== 0 && hour >= MORNING.from && hour < MORNING.until && openSpan(dayNumber(now), week)) {
    for (const m of people) {
      const key = `morning:${m.id}:${dayKey(now)}`;
      if (sent[key] || settings.morningOff.includes(m.id)) continue;
      const scope = m.role === 'manager' ? list : list.filter((l) => lineOf(l) === m.role);
      const items = plan(scope, { now, week, me: m.id, oversees: m.role === 'manager' }).filter((d) => d.group === 'late' || d.group === 'today');
      if (items.length) out.push({ kind: 'morning', to: [m.email], keys: [key], ...morningMail(m, items, { now }) });
    }
  }
  return out;
}

/**
 * One run: works out what is due, writes each note before its email leaves, and takes the note off
 * again when the email failed, so the next run tries again. save(sent) must return true.
 * Returns [{ kind, to, subject, ok }].
 */
export async function runReminders({ now = Date.now(), sent = {}, save, sendEmail, tell = () => {}, ...rest }) {
  const prune = now - KEEP_DAYS * 24 * HOUR;
  for (const [k, v] of Object.entries(sent)) if (/^(waited|morning):/.test(k) && !(Date.parse(v) > prune)) delete sent[k];
  const done = [];
  for (const mail of remindersDue({ now, sent, ...rest })) {
    const at = new Date(now).toISOString();
    for (const k of mail.keys) sent[k] = at;
    if (!save(sent)) { for (const k of mail.keys) delete sent[k]; throw new Error(`${SENT_FILE} could not be written: nothing more is sent this run.`); }
    try {
      await sendEmail(mail.to[0], mail.subject, mail.html, mail.to.length > 1 ? { bcc: mail.to.slice(1).join(', ') } : {});
      done.push({ kind: mail.kind, to: mail.to, subject: mail.subject, ok: true });
    } catch (e) {
      for (const k of mail.keys) delete sent[k];
      save(sent);
      done.push({ kind: mail.kind, to: mail.to, subject: mail.subject, ok: false, error: e.message });
    }
  }
  for (const f of noteRun(sent, { now, failures: done.filter((d) => !d.ok) })) tell(f);
  save(sent);
  return done;
}

/**
 * What a run found, on the note for the admin's Email delivery screen: when it ran, a problem that
 * stopped it ('no_mail_account'), the emails that failed. Returns what cron should mail: each problem
 * and each failing address once a day at most (cron mails what a job writes to stderr, and the job runs
 * every quarter of an hour). A problem gone is taken off at once, so it is told again if it comes back.
 */
export function noteRun(sent, { now = Date.now(), problem = null, failures = [] } = {}) {
  const day = dayKey(now), told = sent.told && typeof sent.told === 'object' ? sent.told : {};
  sent.lastRun = new Date(now).toISOString();
  if (problem) sent.problem = problem; else delete sent.problem;
  if (failures.length) sent.failures = failures.map((f) => ({ to: f.to, error: String(f.error || '').slice(0, 300) }));
  else delete sent.failures;
  const found = [...(problem ? [{ key: `problem:${problem}`, problem }] : []), ...failures.map((f) => ({ key: `fail:${[...f.to].sort().join(',')}`, failure: f }))];
  const loud = found.filter((x) => told[x.key] !== day);
  for (const x of loud) told[x.key] = day;
  for (const k of Object.keys(told)) if (!found.some((x) => x.key === k)) delete told[k];
  sent.told = told;
  return loud;
}

/* ---------------- the routes, and the handed-over email ---------------- */
export function registerStaffReminders(app, { dataDir, readJsonFile, writeJsonFile, audit, logError, teamAuth, adminAuth, sendEmail, loadEmailConfig, workWeek = () => DEFAULT_WEEK }) {
  const file = path.join(dataDir, SETTINGS_FILE);
  const settings = () => readSettings(readJsonFile, dataDir);
  const write = (s) => writeJsonFile(file, s);

  app.get('/api/team/reminders', teamAuth, (req, res) => {
    const s = settings();
    res.json({ morning: !s.morningOff.includes(req.user.id), on: s.on });
  });
  app.post('/api/team/reminders', teamAuth, (req, res) => {
    if (typeof req.body?.morning !== 'boolean') return res.status(400).json({ error: 'Say whether you want the morning email.' });
    const s = settings();
    s.morningOff = req.body.morning ? s.morningOff.filter((x) => x !== req.user.id) : [...new Set([...s.morningOff, req.user.id])];
    if (!write(s)) return res.status(500).json({ error: 'It could not be saved. Try again.' });
    audit('morning_email_set', req, { member: req.user.id, on: req.body.morning });
    res.json({ success: true, morning: req.body.morning });
  });

  // the admin's one switch, and when the cron script last ran (so a missing cron line shows)
  app.get('/api/admin/reminders', adminAuth, (req, res) => {
    const s = settings(), log = readJsonFile(path.join(dataDir, SENT_FILE), {}) || {};
    // what the last run found (WO-12 follow-up): no mail account, or emails that failed; only addresses and the server's answer
    const failures = Array.isArray(log.failures) ? log.failures.slice(0, 10).map((f) => ({ to: Array.isArray(f?.to) ? f.to.map(String) : [], error: String(f?.error || '').slice(0, 300) })) : [];
    res.json({ on: s.on, lastRun: typeof log.lastRun === 'string' ? log.lastRun : null, problem: log.problem === 'no_mail_account' ? log.problem : null, failures });
  });
  app.post('/api/admin/reminders', adminAuth, (req, res) => {
    if (typeof req.body?.on !== 'boolean') return res.status(400).json({ error: 'Say on or off.' });
    const s = settings();
    s.on = req.body.on;
    if (!write(s)) return res.status(500).json({ error: 'It could not be saved. Try again.' });
    audit('reminder_emails_set', req, { on: s.on });
    res.json({ success: true, on: s.on });
  });

  /** The manager handed these enquiries to member, or someone sent them one step of the first (WO-39): one email in ten minutes about each, never to oneself, never with the switch off. Resolves to 'sent', 'self', 'off' (no emails on this website, or switched off), 'often' (told a moment ago), 'limit' or 'none' (it did not leave). */
  const told = new Map(), QUIET = 10 * 60 * 1000; // request, step and person: when they were written to
  function handedOver(member, list, by, { step = null, before = [] } = {}) {
    if (member?.id === by?.id) return Promise.resolve('self');
    if (!member?.email || !list?.length || !settings().on || isStaging()) return Promise.resolve('off');
    const c = loadEmailConfig?.();
    if (!c || !c.smtpUser || !c.smtpPassword) return Promise.resolve('off');
    // the same request in ten minutes is no news: handing it to and fro cannot fill a mailbox (white-hat SEC-14, SEC-20)
    const now = Date.now(), keyOf = (r) => `${r.id} ${step?.id || ''} ${member.id}`;
    for (const [k, t] of told) if (now - t > QUIET) told.delete(k);
    const news = (step ? list.slice(0, 1) : list).filter((r) => !told.has(keyOf(r)));
    if (!news.length) return Promise.resolve('often');
    // what one person's presses write to colleagues has a limit an hour, over all requests; the work itself goes on
    if (by?.id && !toColleagues.take(by.id)) return Promise.resolve('limit');
    for (const r of news) told.set(keyOf(r), now);
    const mail = step ? stepMail(member, news[0], { step, before, by }) : handOverMail(member, news, { by, week: workWeek() });
    // one that did not leave does not count
    return Promise.resolve().then(() => sendEmail(member.email, mail.subject, mail.html)).then(() => 'sent', (e) => { for (const r of news) told.delete(keyOf(r)); logError('hand_over_mail_failed', e, { member: member.id }); return 'none'; });
  }

  return { handedOver };
}
