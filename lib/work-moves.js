// BOX work-moves: enquiries change hands (WO-13). To the other business line, to a colleague
// while someone is away, many at once from the manager's list, and back to "To accept" when a
// person leaves, is switched off or moves to the other team (SX-10). Only open enquiries move;
// a closed one stays with whoever closed it. The arrival time, the files, the notes and the
// reference never change, and every move writes a line in the enquiry's timeline.
//
// Who may do what (the server decides, whatever the screen shows):
//   move        the person who holds the enquiry, or a manager
//   hand-out    a manager, to an active member of the enquiry's own line, or back to nobody
//   away        a team member for themself; a manager for anyone on the teams
//   take over   the stand-in named by the colleague who is away, until the last day away
//   held count  the admin, as a number only: the admin never sees enquiries
import path from 'path';
import crypto from 'crypto';
import { LINES, lineOf, referenceOf } from './enquiry.js';
import { stageWhenLetGo } from './lead-rules.js';
import { freeSteps, stepsWith, keeperOf } from './map-rules.js';
import { dayKey, isDay } from './format.js';
import { teamMail, escapeHtml } from './enquiry-mail.js';
import { toColleagues } from './notices.js';

export const OPEN = ['new', 'read', 'contacted', 'quoted'];
export const LINE_WORD = { agri: 'agriculture', pack: 'packaging' };
const MAX_IDS = 200;
const plusDays = (key, n) => new Date(Date.parse(`${key}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** Whether an away note still runs today (its day is the last day away). */
export const awayOn = (a, today = dayKey()) => !!a && isDay(a.until) && a.until >= today;
/** "12 January" for an away note. */
export const awayDay = (key) => new Date(`${key}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });

export function registerWorkMoves(app, { dataDir, readJsonFile, writeJsonFile, audit, logError, leads, teamAuth, roleAuth, adminAuth, readTeam, sendEmail, loadEmailConfig, workspaceUrl, seen, makeRateLimiter = () => (_q, _s, next) => next(), onHanded = () => {}, mapMoved = () => {} }) {
  const safe = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const who = (u) => ({ id: u.id, name: u.name });
  const storeDown = (res, e) => { logError('lead_store_unavailable', e); return res.status(503).json({ error: 'The enquiry list cannot be reached right now. Try again in a minute.', code: 'store_unavailable' }); };
  const push = (rec, entry) => {
    if (!Array.isArray(rec.activity)) rec.activity = [];
    rec.activity.push({ id: `act_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`, at: new Date().toISOString(), ...entry });
    if (rec.activity.length > 200) rec.activity.splice(0, rec.activity.length - 200);
  };
  const stage = (rec, status, by) => {
    if (status === rec.status) return;
    if (!Array.isArray(rec.history)) rec.history = [];
    rec.history.push({ status, at: new Date().toISOString(), from: rec.status || 'new', by });
    if (rec.history.length > 50) rec.history.splice(0, rec.history.length - 50);
    rec.status = status;
  };
  /** Nobody holds it now: back to New if nobody spoke to the buyer yet. The stage-change "Undo" no longer applies. */
  const letGo = (rec, by) => { delete rec.assignee; delete rec.undo; stage(rec, stageWhenLetGo(rec), by); };
  const active = () => readTeam().members.filter((m) => m.active !== false);
  const mailOn = () => { const c = loadEmailConfig?.(); return !!(c && c.smtpUser && c.smtpPassword); };
  // a notice never holds up the move, and a mail problem is written down, not shown as a failed move
  // true when it left
  const tell = (to, subject, html, extra) => { if (!to.length || !mailOn()) return Promise.resolve(false); return Promise.resolve().then(() => sendEmail(to[0], subject, html, { ...(to.length > 1 && { bcc: to.slice(1).join(', ') }), ...extra })).then(() => true, (e) => { logError('work_move_notice_failed', e); return false; }); };

  // moving and handing out write to colleagues: a limit a minute (white-hat SEC-20)
  const limit = makeRateLimiter(Number(process.env.TEAM_REPLY_RATE_PER_MIN) || 20, 'team-move');
  // A team hears of every request that moves to it, also of one it sent back a minute ago (SEC-24), but at
  // most three times an hour about the same one: to and fro cannot fill a mailbox. One that failed does not count.
  const moveMails = new Map(), HOUR = 3600000, MOVE_MAILS = 3; // request and line: when they were written to
  async function tellMoved(key, by, ...mail) {
    const now = Date.now(), recent = (at) => at.filter((t) => now - t < HOUR);
    for (const [k, at] of moveMails) if (!recent(at).length) moveMails.delete(k);
    const at = recent(moveMails.get(key) || []);
    if (at.length >= MOVE_MAILS) return 'often';
    if (!toColleagues.take(by.id)) return 'limit';
    moveMails.set(key, [...at, now]);
    if (await tell(...mail)) return 'sent';
    const i = (moveMails.get(key) || []).indexOf(now);
    if (i >= 0) moveMails.get(key).splice(i, 1);
    return 'none';
  }
  // the answer to the page waits this long for the mail server; an email still on its way is 'going'
  const soon = (p) => { let t; return Promise.race([p, new Promise((r) => { t = setTimeout(r, Number(process.env.MOVE_MAIL_WAIT_MS) || 5000, 'going'); })]).finally(() => clearTimeout(t)); };

  /* ---------------- away, with a stand-in ---------------- */
  const awayPath = path.join(dataDir, 'away.json');
  const readAway = () => { const a = readJsonFile(awayPath, {}); return a && typeof a === 'object' && !Array.isArray(a) ? a : {}; };
  const awayOf = (id) => { const a = readAway()[id]; return awayOn(a) ? a : null; };

  app.get('/api/team/away', teamAuth, (req, res) => {
    const today = dayKey(), people = new Map(active().map((m) => [m.id, m]));
    res.json({ away: Object.entries(readAway()).filter(([id, a]) => people.has(id) && awayOn(a, today)).map(([id, a]) => ({ member: id, until: a.until, standIn: people.has(a.standIn) ? a.standIn : null, by: a.by?.name || null })) });
  });
  app.post('/api/team/away', teamAuth, (req, res) => {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const id = b.member || req.user.id;
    if (id !== req.user.id && req.user.role !== 'manager') return res.status(403).json({ error: 'Only a manager can say that someone else is away.' });
    const m = active().find((x) => x.id === id);
    if (!m) return res.status(400).json({ error: 'Choose an active person.' });
    const all = readAway();
    if (b.back === true) {
      if (!all[id]) return res.json({ success: true, unchanged: true });
      delete all[id];
      if (!writeJsonFile(awayPath, all)) return res.status(500).json({ error: 'It could not be saved. Try again.' });
      audit('staff_back', req, { member: id });
      return res.json({ success: true });
    }
    const today = dayKey();
    if (!isDay(b.until)) return res.status(400).json({ error: 'Give the last day away.', field: 'until' });
    if (b.until < today) return res.status(400).json({ error: 'That day has passed. Choose today or a later day.', field: 'until' });
    if (b.until > plusDays(today, 366)) return res.status(400).json({ error: 'Choose a day within a year.', field: 'until' });
    let standIn = null;
    if (b.standIn) {
      const s = active().find((x) => x.id === b.standIn);
      if (!s || s.id === id || s.role !== m.role) return res.status(400).json({ error: `The stand-in is someone else on the ${LINE_WORD[m.role] || 'same'} team.`, field: 'standIn' });
      standIn = s.id;
    }
    all[id] = { until: b.until, standIn, by: who(req.user), at: new Date().toISOString() };
    if (!writeJsonFile(awayPath, all)) return res.status(500).json({ error: 'It could not be saved. Try again.' });
    audit('staff_away', req, { member: id, until: b.until, standIn });
    return res.json({ success: true, away: { member: id, until: b.until, standIn } });
  });

  // load the enquiry the route names, as lib/workspace.js does: only an enquiry this person may see
  const maySee = (user, rec) => user.role === 'manager' || user.role === lineOf(rec);
  async function withLead(req, res, fn) {
    for (let tries = 1; ; tries++) {
      let rec;
      try { rec = await leads.get(req.params.id); } catch (e) { return storeDown(res, e); }
      if (!rec || !maySee(req.user, rec)) return res.status(404).json({ error: 'Enquiry not found.' });
      try { return await fn(rec); } catch (e) {
        if (e?.code !== 'stale_record') throw e;
        if (tries >= 5) return res.status(409).json({ error: 'Someone else is changing this enquiry. Try again in a moment.' });
      }
    }
  }
  async function save(res, rec) {
    try { if (!(await leads.put(rec))) return res.status(404).json({ error: 'Enquiry not found.' }); } catch (e) { if (e?.code === 'stale_record') throw e; return storeDown(res, e); }
    return null;
  }

  // "Take over" (the stand-in, while the colleague is away)
  app.post('/api/team/inquiries/:id/take-over', teamAuth, safe((req, res) => withLead(req, res, async (rec) => {
    if (!OPEN.includes(rec.status)) return res.status(409).json({ error: 'This enquiry is closed: it stays with whoever closed it.', inquiry: seen(rec) });
    const holder = rec.assignee;
    if (!holder || holder.id === req.user.id) return res.status(409).json({ error: holder ? 'You hold this enquiry already.' : 'Nobody holds this enquiry: accept it instead.', inquiry: seen(rec) });
    const a = awayOf(holder.id);
    if (!a) return res.status(409).json({ error: `${holder.name} is not away, so the enquiry stays with them. Ask them or the manager.`, code: 'not_away', inquiry: seen(rec) });
    if (a.standIn !== req.user.id) return res.status(403).json({ error: `Only the stand-in ${holder.name} named can take this over. Ask the manager.` });
    rec.assignee = { ...who(req.user), at: new Date().toISOString() };
    delete rec.undo;
    push(rec, { type: 'takeover', by: who(req.user), text: holder.name });
    const r = await save(res, rec); if (r) return r;
    audit('inquiry_taken_over', req, { inquiry: rec.id, from: holder.id });
    return res.json({ success: true, inquiry: seen(rec) });
  })));

  /* ---------------- to the other business line ---------------- */
  // its map is put aside whole and the other line's pattern starts, because the steps differ (WO-39):
  // the page asks first and says so (map: 'aside')
  app.post('/api/team/inquiries/:id/move', teamAuth, limit, safe((req, res) => withLead(req, res, async (rec) => {
    const to = req.body?.to, from = lineOf(rec);
    if (!LINES.includes(to) || to === from) return res.status(400).json({ error: `Choose the other line: ${from === 'agri' ? 'packaging' : 'agriculture'}.` });
    if (!OPEN.includes(rec.status)) return res.status(409).json({ error: 'Only open enquiries move. A closed one stays with whoever closed it.', inquiry: seen(rec) });
    if (req.user.role !== 'manager' && rec.assignee?.id !== req.user.id) return res.status(403).json({ error: 'You can move an enquiry you hold. Accept it first, or ask the manager.' });
    if (rec.map && req.body?.map !== 'aside') return res.status(409).json({ error: `This request has a map. It is put aside and the ${LINE_WORD[to]} steps start. Move it anyway?`, code: 'map', inquiry: seen(rec) });
    rec.ref = referenceOf(rec); // the buyer's reference stays as it was given
    rec.line = to;
    letGo(rec, who(req.user));
    mapMoved(rec, who(req.user));
    push(rec, { type: 'moved', by: who(req.user), from, to, text: `${LINE_WORD[from]} to ${LINE_WORD[to]}` });
    const r = await save(res, rec); if (r) return r;
    audit('inquiry_moved', req, { inquiry: rec.id, from, to });
    // the other team hears of it as of a new enquiry, with a line saying where it came from
    const notice = teamMail({ ...rec, line: to, reference: rec.ref, openUrl: workspaceUrl(rec), sentTo: `the ${LINE_WORD[to]} team and the managers`, fileNote: rec.files?.length ? `${rec.files.length} file${rec.files.length === 1 ? '' : 's'} on the enquiry` : '' });
    const mails = active().filter((m) => (m.role === to || m.role === 'manager') && m.id !== req.user.id).map((m) => m.email);
    const told = await soon(tellMoved(`${rec.id} ${to}`, req.user, mails, `Moved to ${LINE_WORD[to]} by ${req.user.name}: ${String(rec.product || 'an enquiry').replace(/[\r\n]+/g, ' ').slice(0, 80)}`, notice.html, rec.email ? { replyTo: rec.email } : {}));
    return res.json({ success: true, moved: to, told, inquiry: req.user.role === 'manager' ? seen(rec) : null });
  })));

  /* ---------------- the manager hands out many at once ---------------- */
  app.post('/api/team/hand-out', roleAuth(['manager'], 'Only a manager hands out enquiries.'), limit, safe(async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.filter((x) => typeof x === 'string'))] : [];
    const to = req.body?.to;
    if (!ids.length) return res.status(400).json({ error: 'Tick the enquiries to hand out first.' });
    if (ids.length > MAX_IDS) return res.status(400).json({ error: `Hand out up to ${MAX_IDS} at once.` });
    const m = to === 'none' ? null : active().find((x) => x.id === to && x.role !== 'manager');
    if (to !== 'none' && !m) return res.status(400).json({ error: 'Choose an active member of the teams, or "Back to nobody".' });
    const done = [], skipped = [];
    for (const id of ids) {
      let rec;
      try {
        rec = await leads.change(id, (x) => {
          if (!OPEN.includes(x.status)) throw Object.assign(new Error('closed'), { skip: 'closed' });
          if (m && lineOf(x) !== m.role) throw Object.assign(new Error('line'), { skip: 'line' });
          if (m ? x.assignee?.id === m.id : !x.assignee) throw Object.assign(new Error('same'), { skip: 'same' });
          if (m) {
            x.assignee = { id: m.id, name: m.name, at: new Date().toISOString() };
            delete x.undo;
            stage(x, x.status === 'new' ? 'read' : x.status, who(req.user));
            push(x, { type: 'assigned', by: who(req.user), text: m.name });
          } else {
            push(x, { type: 'released', by: who(req.user), text: x.assignee.name });
            letGo(x, who(req.user));
          }
        });
      } catch (e) {
        if (e.skip) { skipped.push({ id, why: e.skip }); continue; }
        return storeDown(res, e);
      }
      if (rec) done.push(rec); else skipped.push({ id, why: 'gone' });
    }
    audit('inquiries_handed_out', req, { to, count: done.length, skipped: skipped.length });
    if (m && done.length) onHanded(m, done, req.user);
    return res.json({ success: true, done: done.length, skipped, inquiries: done.map(seen) });
  }));

  /* ---------------- someone leaves, is switched off, or moves team (SX-10) ---------------- */
  const heldBy = (list, id) => list.filter((i) => i.assignee?.id === id && OPEN.includes(i.status));
  // the admin's question before switching off, moving or removing: numbers, never the enquiries
  app.get('/api/admin/team/:id/held', adminAuth, safe(async (req, res) => {
    try { const all = await leads.all(); return res.json({ open: heldBy(all, req.params.id).length, steps: all.reduce((n, i) => n + stepsWith(i, req.params.id).length, 0) }); } catch (e) { return storeDown(res, e); }
  }));

  /**
   * Every open enquiry this person holds goes back to "To accept", with a line in its timeline,
   * and the teams of those lines and the managers are told. Their open steps on any request's map fall
   * to whoever holds that request, who is told in the same email (WO-39). why: 'off' | 'moved' |
   * 'removed' | 'accounts' (they became the accountant, WO-30). Returns how many enquiries went back.
   */
  async function handBack(member, why, by = { id: 'admin', name: 'The site administrator' }) {
    const reason = { off: 'their account was switched off', moved: 'they moved to the other team', removed: 'their account was removed', accounts: 'they do the accounts now' }[why] || 'their account changed';
    let list;
    try { list = (await leads.all()).filter((i) => i.assignee?.id === member.id || stepsWith(i, member.id).length); } catch (e) { logError('hand_back_failed', e, { member: member.id }); return 0; }
    const back = [], freed = []; // freed: [{ rec, steps: [names] }]
    for (const l of list) {
      try {
        let went = false, steps = [];
        const rec = await leads.change(l.id, (x) => {
          went = x.assignee?.id === member.id && OPEN.includes(x.status);
          if (went) { push(x, { type: 'handed-back', by, text: `${member.name}: ${reason}` }); letGo(x, by); }
          steps = freeSteps(x, member, { by, why: reason });
        });
        if (rec && went) back.push(rec);
        if (rec && steps.length) freed.push({ rec, steps });
      } catch (e) { logError('hand_back_failed', e, { inquiry: l.id }); }
    }
    // each team reads only its own line's clients (a manager may have held both lines); the managers read all
    const about = (r, more = '') => `<li><a href="${escapeHtml(workspaceUrl(r))}${more ? '&amp;tab=map' : ''}">${escapeHtml(referenceOf(r))}</a>: ${escapeHtml([r.name, r.company].filter(Boolean).join(', ') || 'a client')}, ${escapeHtml(r.product || 'no product named')}${more}</li>`;
    const rest = (n) => (n > 30 ? `<p>And ${n - 30} more, in the workspace.</p>` : '');
    const notice = (list, open = []) => {
      const n = list.length === 1 ? '1 open enquiry' : `${list.length} open enquiries`, k = open.reduce((t, f) => t + f.steps.length, 0), s = k === 1 ? '1 step' : `${k} steps`;
      const held = list.length ? `<p>${escapeHtml(n)} that ${escapeHtml(member.name)} held went back to To accept, because ${escapeHtml(reason)}. Nobody holds them now: accept them, or the manager hands them out.</p><ul>${list.slice(0, 30).map((r) => about(r)).join('')}</ul>${rest(list.length)}` : '';
      const steps = open.length ? `<p>${escapeHtml(s)} that ${escapeHtml(member.name)} was to do on requests ${k === 1 ? 'has' : 'have'} nobody now${list.length ? '' : `, because ${escapeHtml(reason)}`}. ${k === 1 ? 'It falls' : 'They fall'} to whoever holds the request: do ${k === 1 ? 'it' : 'them'}, or send ${k === 1 ? 'it' : 'them'} to a colleague from the map.</p><ul>${open.slice(0, 30).map((f) => about(f.rec, `: <strong>${escapeHtml(f.steps.join(', '))}</strong> (held by ${escapeHtml(keeperOf(f.rec)?.name || 'nobody')})`)).join('')}</ul>${rest(open.length)}` : '';
      return [list.length ? `${n} of ${member.name} went back to To accept` : `${s} of ${member.name} ${k === 1 ? 'has' : 'have'} nobody now`, `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#222;max-width:640px">${held}${steps}</div>`];
    };
    if (back.length || freed.length) {
      const others = active().filter((m) => m.id !== member.id);
      tell(others.filter((m) => m.role === 'manager').map((m) => m.email), ...notice(back, freed));
      for (const line of LINES) {
        const mine = back.filter((r) => lineOf(r) === line), team = others.filter((m) => m.role === line);
        const theirs = (m) => freed.filter((f) => lineOf(f.rec) === line && keeperOf(f.rec)?.id === m.id);
        // whoever holds a request with a step that has nobody now reads that too, in the same one email
        for (const m of team.filter((x) => theirs(x).length)) tell([m.email], ...notice(mine, theirs(m)));
        if (mine.length) tell(team.filter((x) => !theirs(x).length).map((m) => m.email), ...notice(mine));
      }
    }
    return back.length;
  }

  return { handBack, awayOf, readAway };
}
