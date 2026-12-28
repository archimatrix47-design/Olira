// BOX enquiry-work: working the enquiries once they have arrived. The agriculture and
// packaging inboxes, the manager's view of both, replies sent from the site, quotes,
// and files attached to leads. Staff accounts are the staff-accounts box.
//
// Roles
//   admin    the owner password (tokens with no role, or role 'admin'): runs the
//            site and manages accounts, but does not see or work enquiries
//   manager  both lines: every enquiry, hands them to team members, deletes them
//   agri     agriculture marketing team: agriculture enquiries only
//   pack     packaging marketing team: packaging enquiries, client files and mockups only
// A team token carries the member id and a password version. Every request
// re-reads the member, so deactivating an account, changing its team or
// resetting its password ends its sessions straight away.
//
// Client files are stored under DATA_DIR/client-files/<enquiry id>/, outside the
// public web root, and are only ever served to a signed-in member of the right
// team as a download (never rendered inline by the site).
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import { clean, oneLine, isEmail, siteUrl, cleanDeep } from './site-basics.js';
import { forHtml as escapeHtml } from './text.js';
import { stripImageMetadata, pdfActiveContent } from './file-safety.js';
import { lineOf, LINES, referenceOf } from './enquiry.js';
import { minimumOf, sentOf, reorderOf, stageWhenLetGo } from './lead-rules.js';
import { CURRENCIES, MAX_QUOTE_LINES, SENT_ANOTHER_WAY, companyLines, money, nextNumber, sameQuote } from './quote-rules.js';
import { cannotWrite } from './quote-text.js';
import { PAPER, quoteTotal, chooseVat, payable, waitsForVat, mailWaitsForVat, NEEDS_VAT } from './vat.js';
import { checkOutcome, keepOutcome, orderAgain, realDay } from './outcome-rules.js';
import { dayKey, isDay, isKey } from './format.js';
import { mayHaveLeft } from './email.js';
import { namesOtherAccount, quoteWords, askOtherAccount, LOOKS_LIKE } from './other-account.js';
import { handsOffUntil, inWords, briefly } from './notices.js';
import { sendOnce } from './send-once.js';
import { syncMap, backTo } from './map-rules.js';

/** A manager sees and works every enquiry in both lines. */
const oversees = (u) => u?.role === 'manager';
/** Who may see an enquiry, its files and its quotes: the team of its line, and a manager. */
export const maySee = (user, inq) => oversees(user) || user.role === lineOf(inq);
const MB = 1024 * 1024;
const FILE_MAX = 10 * MB;            // one client file
const INTAKE_TOTAL_MAX = 25 * MB;    // everything sent with one enquiry
const TEAM_FILE_MAX = 15 * MB;       // a file a team member adds (a mockup or quote)
const FILES_PER_LEAD = 60;           // an order with certificates and shipping papers passes 30 (WO-39)

/* ---------------- file type sniffing ----------------
   The browser's declared type and the file name are both ignored: the first
   bytes decide, and the stored extension comes from what was found. */
const ALLOWED = {
  png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml',
  pdf: 'application/pdf', eps: 'application/postscript',
};
export function sniffFile(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf'; // also Illustrator .ai files
  if (buf.subarray(0, 4).toString('latin1') === '%!PS') return 'eps';
  const head = buf.subarray(0, 4096).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  // A comment body that cannot contain "-->" leaves one way to match: the old
  // `(<!--[\s\S]*?-->\s*)*` could split a row of empty comments 2^n ways, and a 300-byte
  // upload froze the whole server (white-hat, 23 Nov 2026).
  if (/^(?:<\?xml[^>]*>\s*)?(?:<!--(?:[^-]|-(?!->))*-->\s*)*(?:<!DOCTYPE\s+svg[^>]*>\s*)?<svg[\s>]/i.test(head)) return 'svg';
  return null;
}
const KIND_LABEL = { artwork: 'Artwork', logo: 'Logo', mockup: 'Mockup', document: 'Document', quote: 'Quote' };

function safeDisplayName(original, ext) {
  const base = String(original || 'file').split(/[\\/]/).pop()
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .trim()
    .slice(0, 80) || 'file';
  return `${base}.${ext === 'jpg' ? 'jpg' : ext}`;
}

export function registerWorkspace(app, ctx) {
  const { dataDir, audit, logError, sendEmail, loadEmailConfig, makeRateLimiter, leads, teamAuth, readTeam, certificateFile = () => null, catalogue = () => [], agriProducts = () => [], quotePdf, handedOver = async () => 'none', startMap = () => false, vatNow = () => ({ registered: null, rate: null }), accountsInForce = () => [], companyAddress = () => null, aiOn = () => false, takeDraft = () => null, forgetDrafts = () => {}, tellManagers = async () => {} } = ctx;
  // Express 4 does not catch a rejected promise: an async route passes its error on
  const safe = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  // the enquiry store (lib/lead-store.js) could not be reached: say so, never a bare 500
  const storeDown = (res, e) => {
    logError('lead_store_unavailable', e);
    return res.status(503).json({ error: 'The enquiry list cannot be reached right now. Try again in a minute.', code: 'store_unavailable' });
  };

  const filesRoot = path.join(dataDir, 'client-files');
  if (!fs.existsSync(filesRoot)) fs.mkdirSync(filesRoot, { recursive: true });
  const FILES_CAP = (Number(process.env.CLIENT_FILES_MAX_MB) || 2048) * MB;

  const who = (u) => ({ id: u.id, name: u.name });
  // an enquiry as the staff screens get it: with its line, and the least that can be ordered of what it
  // names (the score and "Under minimum" use it). Both are worked out here each time and never stored.
  const forStaff = (list) => { const both = { agri: agriProducts(), pack: catalogue() }; return list.map((i) => ({ ...i, line: lineOf(i), minimum: minimumOf(i, both) })); };
  const seen = (rec) => forStaff([rec])[0];

  /* ---------------- leads ---------------- */
  const CLOSED = ['won', 'lost', 'archived'], OPEN_STAGES = ['new', 'read', 'contacted', 'quoted'];
  const STATUSES = ['new', 'read', 'contacted', 'quoted', 'won', 'lost', 'archived'];
  const pushHistory = (rec, status, user) => {
    if (status === rec.status) return;
    if (!Array.isArray(rec.history)) rec.history = [];
    rec.history.push({ status, at: new Date().toISOString(), from: rec.status || 'new', by: who(user) });
    if (rec.history.length > 50) rec.history.splice(0, rec.history.length - 50);
    rec.status = status;
  };
  const pushActivity = (rec, entry) => {
    if (!Array.isArray(rec.activity)) rec.activity = [];
    rec.activity.push({ id: `act_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`, at: new Date().toISOString(), ...entry });
    if (rec.activity.length > 200) rec.activity.splice(0, rec.activity.length - 200);
  };
  // An email or a file can take seconds. When the enquiry moved to the other team meanwhile, or the
  // person was switched off, they neither become its holder nor read what is in it by then: it once
  // ended up held by someone who could not see it (white-hat SEC-12, 27 Dec 2026).
  const stillTheirs = (user, rec) => { const m = readTeam().members.find((x) => x.id === user.id && x.active !== false); return !!m && maySee(m, rec); };
  /** What to answer after such a wait: the enquiry as it is now, or only the word that it moved on. */
  const afterWait = (user, was, cur, did) => (!cur || stillTheirs(user, cur) ? { inquiry: seen(cur || was) } : { inquiry: null, movedOn: referenceOf(cur), warning: `${did} Meanwhile ${referenceOf(cur)} went to the other team, so it is no longer in your list.` });

  // a lead that someone has worked on is theirs unless it already has an owner,
  // and it leaves New: owned but still New read as "accepted" and "waiting" at once
  const claim = (rec, user) => {
    if (rec.assignee || oversees(user)) return; // a manager working a lead does not take it over
    if (!stillTheirs(user, rec)) return;
    rec.assignee = { ...who(user), at: new Date().toISOString() };
    if (rec.status === 'new') pushHistory(rec, 'read', user);
    pushActivity(rec, { type: 'accepted', by: who(user) });
  };

  // an enquiry that is open (again) is never held by someone who left or changed teams: a closed one
  // keeps its holder's name, and reopening it once left a buyer with a person who cannot sign in
  // (white-hat SEC-6, 27 Dec 2026). True when it was let go.
  const letGoIfLeft = (rec, user) => {
    if (!rec.assignee || !OPEN_STAGES.includes(rec.status)) return false;
    const m = readTeam().members.find((x) => x.id === rec.assignee.id && x.active !== false);
    if (m && (oversees(m) || m.role === lineOf(rec))) return false;
    pushActivity(rec, { type: 'released', by: who(user), text: rec.assignee.name });
    delete rec.assignee;
    return true;
  };

  // load the enquiry the route names, check this member may see it, then run fn. When someone
  // else saved the enquiry in between, fn runs again on the newer one, so nobody's work is undone
  // and "already accepted" is said. A step that must not happen twice (an email, a stored file)
  // is therefore not followed by save() but by leads.change().
  const stale = (e) => e?.code === 'stale_record'; // lib/lead-store.js
  async function withLead(req, res, fn) {
    for (let tries = 1; ; tries++) {
      let rec;
      try { rec = await leads.get(req.params.id); } catch (e) { return storeDown(res, e); }
      if (!rec || !maySee(req.user, rec)) return res.status(404).json({ error: 'Enquiry not found.' });
      try { return await fn(rec); } catch (e) {
        if (!stale(e)) throw e;
        if (tries >= 5) return res.status(409).json({ error: 'Someone else is changing this enquiry. Try again in a moment.' });
      }
    }
  }
  // save one changed enquiry (others are not touched, so two people working on
  // two enquiries never overwrite each other). Its map (WO-39) follows what happened: said, a call
  // or message to the client was logged; by, who did it
  async function save(res, rec, happened, more = async () => ({})) {
    syncMap(rec, happened);
    try {
      if (!(await leads.put(rec))) return res.status(404).json({ error: 'Enquiry not found.' });
    } catch (e) { if (stale(e)) throw e; return storeDown(res, e); }
    return res.json({ success: true, inquiry: seen(rec), ...(await more()) });
  }

  /**
   * A step that may have begun as a draft of the AI worker (WO-37): the body names it (draft). said:
   * what the person hands in, to write down whether they changed it. run gets what goes into the
   * timeline: { ai } or nothing. Without a draft this is only run().
   */
  async function withDraft(req, res, rec, task, said, run) {
    const d = takeDraft(req.user, rec, task, req.body, said);
    if (!d) return run({});
    if (d.error) return res.status(409).json({ error: d.error, code: d.code, inquiry: seen(rec) });
    try { const out = await run({ ai: d.ai }); d.end(res.statusCode === 200); return out; } catch (e) { d.end(false); throw e; }
  }

  app.get('/api/team/inquiries', teamAuth, safe(async (req, res) => {
    let list;
    try { list = await leads.all(); } catch (e) { return storeDown(res, e); }
    const line = oversees(req.user) ? (LINES.includes(req.query.line) ? req.query.line : null) : req.user.role;
    const mine = forStaff(list.filter((i) => !line || lineOf(i) === line));
    // at: the server's clock, from which "anything new?" asks (WO-12); ai: only while the AI worker
    // has a task (WO-37), so without one the screens ask for nothing more
    res.json({ inquiries: mine, line, at: new Date().toISOString(), ...(aiOn() && { ai: true }) });
  }));

  // "Anything new?" (WO-12): asked once a minute while an inbox or the dashboard is on screen. Only
  // numbers: how many arrived (or were moved to this line) since the list was loaded, and To accept.
  app.get('/api/team/news', teamAuth, safe(async (req, res) => {
    let list;
    try { list = await leads.all(); } catch (e) { return storeDown(res, e); }
    const boss = oversees(req.user), since = Date.parse(req.query.since);
    const mine = boss ? list : list.filter((i) => lineOf(i) === req.user.role);
    const arrived = (i) => Date.parse(i.addedAt || i.createdAt) > since && i.addedBy?.id !== req.user.id;
    const movedHere = (i) => (i.activity || []).some((a) => a.type === 'moved' && Date.parse(a.at) > since && a.by?.id !== req.user.id && (boss || a.to === req.user.role));
    res.set('Cache-Control', 'no-store');
    res.json({ fresh: Number.isFinite(since) ? mine.filter((i) => arrived(i) || movedHere(i)).length : 0, toAccept: mine.filter((i) => OPEN_STAGES.includes(i.status) && !i.assignee).length, at: new Date().toISOString() });
  }));

  // handing it to a colleague writes to them, so it has a limit a minute; stages and accepting have none (white-hat SEC-20)
  const handLimit = makeRateLimiter(Number(process.env.TEAM_REPLY_RATE_PER_MIN) || 20, 'team-hand');
  const whenHanded = (req, res, next) => ([undefined, 'me', 'none'].includes(req.body?.assign) ? next() : handLimit(req, res, next));
  app.post('/api/team/inquiries/:id', teamAuth, whenHanded, safe((req, res) => withLead(req, res, async (rec) => {
    const { status, assign, outcome, anyway } = req.body || {};
    let handTo = null;
    if (status === undefined && assign === undefined) return res.status(400).json({ error: 'Send a stage or an owner.' });
    if (status !== undefined && !STATUSES.includes(status)) return res.status(400).json({ error: 'Unknown stage.' });
    // closing asks what happened; on an enquiry that is closed already, an outcome corrects what was said
    const closing = CLOSED.includes(status) && status !== rec.status, said = closing || (CLOSED.includes(status) && outcome !== undefined) ? checkOutcome(status, outcome, lineOf(rec)) : null;
    if (said?.error) return res.status(400).json({ error: said.error, code: said.code });
    // what it was, so the person who moved it can press "Undo" (SX-12)
    const was = { status: rec.status, outcome: rec.outcome ?? null, assignee: rec.assignee ?? null, history: (rec.history || []).length, activity: (rec.activity || []).length, map: rec.map?.rev ?? null };
    // someone else's enquiry is closed only by a person who was asked about it (the screen asks)
    const held = closing && rec.assignee && rec.assignee.id !== req.user.id ? rec.assignee.name : null;
    if (held && anyway !== true) return res.status(409).json({ error: `${held} holds this enquiry now. Look at it again before you close it.`, code: 'held', inquiry: seen(rec) });
    if (assign !== undefined) {
      if (rec.map) delete rec.map.left; // someone looks after its map again, or it is let go
      if (assign === 'me') {
        // a manager may hold one too: "I will take this one" (WO-13)
        if (rec.assignee && rec.assignee.id !== req.user.id) return res.status(409).json({ error: `${rec.assignee.name} has already accepted this enquiry.`, inquiry: seen(rec) });
        rec.assignee = { ...who(req.user), at: new Date().toISOString() };
        if (rec.status === 'new') pushHistory(rec, 'read', req.user);
        pushActivity(rec, { type: 'accepted', by: who(req.user) });
      } else if (assign === 'none') {
        if (rec.assignee && rec.assignee.id !== req.user.id && !oversees(req.user)) return res.status(403).json({ error: 'Only the owner or a manager can release this enquiry.' });
        if (rec.assignee) pushActivity(rec, { type: 'released', by: who(req.user), text: rec.assignee.name });
        delete rec.assignee;
        // back to New while nobody has spoken to the buyer; otherwise it keeps its stage and nobody has it (WO-13)
        if (OPEN_STAGES.includes(rec.status)) pushHistory(rec, stageWhenLetGo(rec), req.user);
      } else {
        if (!oversees(req.user)) return res.status(403).json({ error: 'Only a manager can hand an enquiry to someone else.' });
        const m = readTeam().members.find((x) => x.id === assign && x.active !== false);
        if (!m || m.role !== lineOf(rec)) return res.status(400).json({ error: 'Choose an active member of this enquiry\'s team.' });
        rec.assignee = { id: m.id, name: m.name, at: new Date().toISOString() };
        // someone has it now, as when a team member accepts it
        if (rec.status === 'new') pushHistory(rec, 'read', req.user);
        pushActivity(rec, { type: 'assigned', by: who(req.user), text: m.name });
        handTo = m;
      }
    }
    if (status !== undefined && status !== rec.status) {
      pushHistory(rec, status, req.user);
      const free = letGoIfLeft(rec, req.user);
      claim(rec, req.user);
      if (free && !rec.assignee) pushHistory(rec, stageWhenLetGo(rec), req.user);
      // the map starts when the order is won; one already running sees that it is (WO-39)
      if (status === 'won') startMap(rec, who(req.user));
      syncMap(rec);
    }
    if (said?.outcome || held) {
      if (said.outcome) keepOutcome(rec, said.outcome, who(req.user));
      pushActivity(rec, { type: 'outcome', by: who(req.user), status, ...said.outcome, ...(held && { held }), ...(!closing && { corrected: true }) });
    }
    if (status !== undefined && status !== was.status && assign === undefined) rec.undo = { ...was, to: status, by: req.user.id, at: new Date().toISOString(), h: (rec.history || []).length, a: (rec.activity || []).length, m: rec.map?.rev ?? null };
    else delete rec.undo;
    if (!handTo) return save(res, rec);
    // the person it was handed to hears of it, once, with the request and the time left (WO-12); the
    // answer says whether that email left, so that nobody thinks the other one knows (white-hat SEC-39)
    return save(res, rec, undefined, async () => ({ told: await briefly(handedOver(handTo, [rec], who(req.user))) }));
  })));

  // "Undo" in the message after a change of stage (SX-12): only by who made it, within ten minutes,
  // and only while nothing else happened to the enquiry. It is put back exactly as it was: the stage,
  // what was said about the outcome, who held it, and the timeline without the lines the move added.
  const UNDO_MINUTES = 10;
  app.post('/api/team/inquiries/:id/undo', teamAuth, safe((req, res) => withLead(req, res, (rec) => {
    const u = rec.undo;
    if (!u || u.by !== req.user.id) return res.status(409).json({ error: 'There is no change of yours to undo here.', inquiry: seen(rec) });
    if (Date.now() - Date.parse(u.at) > UNDO_MINUTES * 60000) return res.status(409).json({ error: 'That was more than ten minutes ago: set the stage by hand.', inquiry: seen(rec) });
    if (rec.status !== u.to || (rec.history || []).length !== u.h || (rec.activity || []).length !== u.a || (rec.map?.rev ?? null) !== (u.m ?? null)) return res.status(409).json({ error: 'Something else happened to this enquiry since: set the stage by hand.', inquiry: seen(rec) });
    rec.status = u.status;
    if (u.outcome) rec.outcome = u.outcome; else delete rec.outcome;
    if (u.assignee) rec.assignee = u.assignee; else delete rec.assignee;
    for (const k of ['history', 'activity']) { if (u[k]) rec[k] = rec[k].slice(0, u[k]); else delete rec[k]; }
    if (rec.map && u.map !== u.m) backTo(rec, u.map ?? null); // a map this move started goes, one it ticked is as it was
    delete rec.undo;
    if (letGoIfLeft(rec, req.user)) pushHistory(rec, stageWhenLetGo(rec), req.user);
    audit('inquiry_stage_undone', req, { inquiry: rec.id, to: u.status });
    return save(res, rec);
  })));

  // "New order for this client" (WO-10's "Copy as a new quote", SX-1): a won, lost or archived
  // enquiry becomes a new enquiry with the old lines and prices, held by who takes it on. The old
  // order keeps its quote, its agreed amount and its dates: it gets one line in its timeline that
  // names the new enquiry, and nothing else on it changes. A next order the team expected is copied
  // once; any other press makes a new order, and the same press sent twice (its code) makes one.
  const onePress = sendOnce();
  app.post('/api/team/inquiries/:id/again', teamAuth, safe((req, res) => withLead(req, res, async (rec) => {
    if (!CLOSED.includes(rec.status)) return res.status(400).json({ error: 'This enquiry is still open: quote it here.' });
    const next = reorderOf(rec);
    const made = next?.copied && await leads.get(next.copied.lead).catch(() => null);
    // moved to the other team since: they learn where it is, not what is in it (white-hat SEC-4, 27 Dec 2026)
    if (made) return res.json({ success: true, unchanged: true, inquiry: seen(rec), ...(maySee(req.user, made) ? { made: seen(made) } : { movedOn: referenceOf(made) }) });
    const { status, body } = await onePress(req.body?.code, () => newOrder(req, rec, next));
    return res.status(status).json(body);
  })));
  async function newOrder(req, rec, next) {
    const at = new Date().toISOString(), id = `inq_${Date.now()}_${crypto.randomBytes(5).toString('hex').slice(0, 6)}`;
    const holder = oversees(req.user) ? null : who(req.user);
    const copy = orderAgain(rec, { id, ref: referenceOf(rec), at, holder });
    copy.ref = referenceOf(copy);
    if (holder) copy.history = [{ status: 'read', at, from: 'new', by: holder }];
    pushActivity(copy, { type: 'again', by: who(req.user), text: copy.again.ref });
    // written on the old order first: a second press, or someone else's, finds it there
    pushActivity(rec, { type: 'copied', by: who(req.user), text: copy.ref, lead: id, ...(next && { on: next.on }) });
    if (!(await leads.put(rec))) return { status: 404, body: { error: 'Enquiry not found.' } };
    try { await leads.add(copy); } catch (e) {
      await leads.change(rec.id, (x) => { x.activity = (x.activity || []).filter((a) => a.lead !== id); }).catch((err) => logError('lead_store_unavailable', err));
      logError('lead_store_unavailable', e);
      return { status: 503, body: { error: 'The enquiry list cannot be reached right now. Try again in a minute.', code: 'store_unavailable' } };
    }
    audit('inquiry_copied', req, { inquiry: rec.id, copy: id, by: req.user.id });
    return { status: 200, body: { success: true, inquiry: seen(rec), made: seen(copy) } };
  }

  app.delete('/api/team/inquiries/:id', teamAuth, safe((req, res) => withLead(req, res, async (rec) => {
    if (!oversees(req.user)) return res.status(403).json({ error: 'Only a manager can delete an enquiry. Mark it Lost or Archived instead.' });
    try { await deleteLead(req, rec); } catch (e) { return storeDown(res, e); }
    return res.json({ success: true });
  })));
  /** An enquiry goes for good: the record with its quotes and its map, its files, and what the AI worker drafted.
   *  False when someone else deleted it first. The one way an enquiry is deleted (lib/old-requests.js uses it too). */
  async function deleteLead(req, rec) {
    const was = await leads.remove(rec.id);
    removeLeadFiles(rec.id);
    forgetDrafts(rec.id);
    audit('inquiry_deleted', req, { inquiry: rec.id, by: req.user.id });
    return was;
  }

  // "Called, no answer" (SX-7) is kept in the timeline but is not contact: the stage stays, and it comes back the next working day
  // "The buyer answered" (WO-11): the buyer wrote or called back; the enquiry waits for us until someone answers
  const ACTIVITY_TYPES = { note: 'Note', call: 'Phone call', noanswer: 'Called, no answer', answered: 'The buyer answered', whatsapp: 'WhatsApp', email: 'Email from own mailbox', meeting: 'Meeting' };
  const NOT_CONTACT = ['note', 'noanswer', 'answered'];
  app.post('/api/team/inquiries/:id/activity', teamAuth, safe((req, res) => withLead(req, res, (rec) => {
    const type = req.body?.type, text = clean(req.body?.text, 2000);
    if (!isKey(ACTIVITY_TYPES, type)) return res.status(400).json({ error: 'Choose what kind of contact this was.' });
    if (!text && !['noanswer', 'answered'].includes(type)) return res.status(400).json({ error: type === 'note' ? 'Write the note first.' : 'Add a line about what was discussed.' });
    return withDraft(req, res, rec, type === 'note' ? 'sort' : '', { text }, (ai) => {
      pushActivity(rec, { type, by: who(req.user), ...(text && { text }), ...ai });
      if (!NOT_CONTACT.includes(type) && ['new', 'read'].includes(rec.status)) pushHistory(rec, 'contacted', req.user);
      if (type !== 'note' && type !== 'answered') claim(rec, req.user);
      return save(res, rec, { said: !NOT_CONTACT.includes(type) });
    });
  })));

  // The next step (WO-14's promise, WO-11): a day and one line. It replaces the fixed follow-up rules
  // until that day. { on, text } sets it; { done: true } says it was done and takes it away.
  app.post('/api/team/inquiries/:id/next-step', teamAuth, safe((req, res) => withLead(req, res, (rec) => {
    if (CLOSED.includes(rec.status)) return res.status(409).json({ error: 'This enquiry is closed: it has no next step.', inquiry: seen(rec) });
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    if (b.done === true) {
      if (!rec.nextStep) return res.json({ success: true, unchanged: true, inquiry: seen(rec) });
      pushActivity(rec, { type: 'step', by: who(req.user), text: `Done: ${rec.nextStep.text}` });
      delete rec.nextStep;
      return save(res, rec);
    }
    const text = oneLine(b.text, 200);
    if (!text) return res.status(400).json({ error: 'Write the next step in a line: "Send the price", "Call back".', field: 'text' });
    if (!realDay(b.on)) return res.status(400).json({ error: 'Give the day of the next step.', field: 'on' });
    if (b.on < dayKey()) return res.status(400).json({ error: 'That day has passed. Choose today or a later day.', field: 'on' });
    return withDraft(req, res, rec, 'follow-up', { on: b.on, text }, ({ ai }) => {
      rec.nextStep = { on: b.on, text, at: new Date().toISOString(), by: who(req.user), ...(ai && { draft: ai.draft }) };
      pushActivity(rec, { type: 'step', by: who(req.user), text: `Next step: ${text}, by ${b.on}`, ...(ai && { ai }) });
      return save(res, rec);
    });
  })));

  // "Edit details" (SX-5): names and numbers taken on the phone are often wrong. What changed is
  // written in the timeline, from what it was to what it is now.
  const DETAILS = { name: ['Name', 100], company: ['Company', 100], phone: ['Phone', 40], email: ['Email', 200], quantity: ['Quantity', 60] };
  app.post('/api/team/inquiries/:id/details', teamAuth, safe((req, res) => withLead(req, res, (rec) => {
    const b = req.body && typeof req.body === 'object' ? req.body : {}, next = {};
    for (const [k, [, max]] of Object.entries(DETAILS)) if (b[k] !== undefined) next[k] = oneLine(b[k], max);
    if (next.email) next.email = next.email.toLowerCase();
    if (next.email && !isEmail(next.email)) return res.status(400).json({ error: 'That email address is not complete. Check it, or leave it empty.', field: 'email' });
    const digits = String(next.phone || '').replace(/\D/g, '').length;
    if (next.phone && (digits < 6 || digits > 15)) return res.status(400).json({ error: 'That phone number does not look complete. Check the digits.', field: 'phone' });
    const after = { ...rec, ...next };
    if (!String(after.phone || '').trim() && !String(after.email || '').trim()) return res.status(400).json({ error: 'Keep a phone number or an email address: one is enough.', field: 'phone' });
    if (!String(after.name || '').trim() && !String(after.company || '').trim()) return res.status(400).json({ error: 'Keep a name or a company.', field: 'name' });
    const changed = Object.keys(next).filter((k) => String(rec[k] || '') !== next[k]);
    if (!changed.length) return res.json({ success: true, unchanged: true, inquiry: seen(rec) });
    const text = changed.map((k) => `${DETAILS[k][0]}: ${rec[k] ? `"${rec[k]}"` : 'none'} to ${next[k] ? `"${next[k]}"` : 'none'}`).join('; ');
    for (const k of changed) { if (next[k]) rec[k] = next[k]; else delete rec[k]; }
    if (!rec.name) rec.name = ''; if (!rec.email) rec.email = ''; if (!rec.phone) rec.phone = ''; if (!rec.company) rec.company = '';
    pushActivity(rec, { type: 'details', by: who(req.user), text });
    audit('inquiry_details_changed', req, { inquiry: rec.id, fields: changed });
    return save(res, rec);
  })));

  /* ---------------- quotes ---------------- */
  // an empty amount is not 0: a line without a price is sent back, never quoted as free
  const num = (v, max = 1e12, exact = 1e4) => { const n = v === '' || v == null ? NaN : Number(v); return Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n * exact) / exact : null; };
  function cleanQuote(q, line) {
    if (!q || typeof q !== 'object') return { error: 'Fill in the quote first.' };
    const currency = CURRENCIES.includes(q.currency) ? q.currency : 'USD';
    // a line too many is said, not dropped: the total would no longer be the one on the screen
    if (Array.isArray(q.items) && q.items.length > MAX_QUOTE_LINES) return { error: `A quote can hold up to ${MAX_QUOTE_LINES} lines. Put the rest in a second quote.` };
    const items = (Array.isArray(q.items) ? q.items : []).map((it) => ({
      item: clean(it?.item, 160), detail: clean(it?.detail, 240), qty: num(it?.qty), unit: clean(it?.unit, 20), price: num(it?.price, 1e12, 1e5),
    })).filter((it) => it.item);
    if (!items.length) return { error: 'Add at least one line with a product.' };
    const bad = items.find((it) => it.qty == null || it.qty === 0 || it.price == null);
    if (bad) return { error: `Give "${bad.item}" a quantity and a unit price.` };
    const extra = num(q.extra) || 0;
    // the total is the amount before VAT, and what was chosen about VAT stands beside it (WO-30)
    const v = chooseVat(q.vat, currency, quoteTotal(items, extra), vatNow(), q.vatRate ?? null);
    if (v.error) return v;
    const validUntil = q.validUntil || null;
    if (validUntil && !isDay(validUntil)) return { error: 'The "valid until" day is not a day that exists. Choose it again.' };
    return {
      quote: {
        currency, items, extra, extraLabel: clean(q.extraLabel, 80), total: v.total, ...(v.vat && { vat: v.vat }), paper: PAPER, validUntil,
        terms: {
          incoterm: clean(q.terms?.incoterm, 60), port: clean(q.terms?.port, 80), payment: clean(q.terms?.payment, 120),
          shipment: clean(q.terms?.shipment, 120), packing: clean(q.terms?.packing, 160), leadTime: clean(q.terms?.leadTime, 80),
        },
        notes: clean(q.notes, 1500), line,
        // a name in letters the PDF cannot write, typed in Latin letters
        ...(clean(q.toName, 100) && { toName: clean(q.toName, 100) }), ...(clean(q.toCompany, 120) && { toCompany: clean(q.toCompany, 120) }),
      },
    };
  }
  /**
   * A quote or a reply names a bank account that is not Olira's (white-hat SEC-30): asked once, and done
   * anyway it is written down and the managers and the owner's address are told, without the number.
   */
  const asksAccount = (req, text) => req.body?.otherAccount !== true && namesOtherAccount(text, accountsInForce());
  /** An account the site administrator made or changed in the last three days names no other account at all (white-hat SEC-35): with a stolen admin sign-in that would be the way to a buyer. */
  function tooNewToName(req, res, rec, text, sending) {
    const from = handsOffUntil(readTeam().members.find((m) => m.id === req.user.id)?.adminSetAt);
    if (!from || !namesOtherAccount(text, accountsInForce())) return false;
    audit('other_account_new_refused', req, { by: req.user.id });
    const name = escapeHtml(req.user.name);
    tellManagers(`refused:${req.user.id}`, `${req.user.name} tried to name another bank account to a buyer`, `<p>${name} tried to ${sending ? 'send a buyer an email' : 'save a quote'} with a number in it that looks like a bank account and is not Olira's, for enquiry ${escapeHtml(referenceOf(rec))}. The website refused: the site administrator made or changed this account less than three days ago.</p><p>Ask ${name} in person. If they know nothing of it, somebody else uses the account: have it switched off, and tell the company owner.</p>`, { but: req.user.email }).catch((e) => logError('warning_mail_failed', e));
    res.status(403).json({ error: `${LOOKS_LIKE} The site administrator made or changed your account less than three days ago, so it can send such a number only from ${inWords(from)}. Or take the number out, or ask a colleague to do it.`, code: 'new_account', from });
    return true;
  }
  const askFirst = (res, sending) => res.status(409).json({ error: askOtherAccount(accountsInForce().length > 0, sending), code: 'other_account' });
  function otherAccountSent(req, rec, what, text) {
    if (!namesOtherAccount(text, accountsInForce())) return;
    audit('other_account_named', req, { inquiry: rec.id, by: req.user.id, what });
    const html = `<p>${escapeHtml(req.user.name)} ${what === 'reply' ? 'sent a buyer an email' : 'saved a quote'} with a number in it that looks like a bank account or a payment number and is not Olira's, for enquiry ${escapeHtml(referenceOf(rec))}. The website asked first.</p><p>Look at the text, and ask ${escapeHtml(req.user.name)} in person if you did not expect it.</p><p><a href="${escapeHtml(`${siteUrl()}/team/manager/#inbox?lead=${encodeURIComponent(rec.id)}`)}">Open the enquiry</a></p>`;
    tellManagers(`other-account:${req.user.id}`, `Another bank account was named to a buyer (${referenceOf(rec)})`, html, { but: req.user.email, look: `Look through the enquiries of ${escapeHtml(req.user.name)}.` }).catch((e) => logError('warning_mail_failed', e));
  }
  /**
   * The website cannot read what stands in a PDF. So when an account of the last three days sends a buyer a file
   * that did not come from that buyer, the managers are told to open it (white-hat SEC-35). It is not refused: a
   * new colleague has drawings to send on the first day.
   */
  function newAccountSent(req, rec, files) {
    const own = files.filter((f) => f.source !== 'client');
    if (!own.length || !handsOffUntil(readTeam().members.find((m) => m.id === req.user.id)?.adminSetAt)) return;
    audit('new_account_sent_files', req, { inquiry: rec.id, by: req.user.id, files: own.length });
    const name = escapeHtml(req.user.name);
    tellManagers(`new-files:${req.user.id}`, `A new or changed account sent a buyer a file (${referenceOf(rec)})`, `<p>${name} emailed the buyer of enquiry ${escapeHtml(referenceOf(rec))} with ${own.length === 1 ? 'a file' : `${own.length} files`} from our side: ${own.map((f) => escapeHtml(f.name)).join(', ')}. The site administrator made or changed this account less than three days ago, and the website cannot read what stands in a file.</p><p>Open ${own.length === 1 ? 'it' : 'them'} once in the enquiry. If a bank account in there is not Olira's, call the buyer at once and tell the company owner.</p><p><a href="${escapeHtml(`${siteUrl()}/team/manager/#inbox?lead=${encodeURIComponent(rec.id)}`)}">Open the enquiry</a></p>`, { but: req.user.email, look: `Look through the enquiries of ${name}.` }).catch((e) => logError('warning_mail_failed', e));
  }
  app.post('/api/team/inquiries/:id/quote', teamAuth, safe((req, res) => withLead(req, res, (rec) => {
    // a won, lost or archived enquiry keeps the quote it closed with: a new quote for this client is
    // a new order (SX-1). A win's value, the figures and the history of what was sold stay true.
    if (CLOSED.includes(rec.status)) return res.status(409).json({ error: 'This enquiry is closed, so its quote stays as it was. For a new quote, press "New order for this client".', code: 'closed', inquiry: seen(rec) });
    const r = cleanQuote(req.body?.quote, lineOf(rec));
    if (r.error) return res.status(r.code === 'vat_rate' ? 409 : 400).json({ error: r.error, ...(r.code && { code: r.code }) });
    // saved again without a change: the quote and its number stay as they are
    if (sameQuote(rec.quote, r.quote)) return res.json({ success: true, unchanged: true, inquiry: seen(rec) });
    const words = quoteWords({ ...r.quote, by: who(req.user) }, rec);
    if (tooNewToName(req, res, rec, words, false)) return undefined;
    if (asksAccount(req, words)) return askFirst(res, false);
    return withDraft(req, res, rec, 'quote', { quote: r.quote }, (ai) => {
      const at = new Date().toISOString();
      if (!Array.isArray(rec.quotes)) rec.quotes = rec.quote ? [rec.quote] : [];
      const number = nextNumber(rec.quotes, `Q-${at.slice(0, 10).replace(/-/g, '')}-${rec.id.slice(-4).toUpperCase()}`);
      // saved is not sent: the stage and the figures change when it goes to the buyer
      // the company's address and email as they stand now: a later change is not on this paper (white-hat SEC-36)
      const { email, address } = companyLines(companyAddress());
      rec.quote = { number, ...r.quote, from: { email, address }, at, by: who(req.user), sent: null };
      rec.quotes.push(rec.quote);
      if (rec.quotes.length > 20) rec.quotes.splice(0, rec.quotes.length - 20);
      pushActivity(rec, { type: 'quote', saved: true, by: who(req.user), text: money(r.quote.currency, payable(r.quote)), number: rec.quote.number, ...ai });
      claim(rec, req.user);
      otherAccountSent(req, rec, 'quote', words);
      return save(res, rec);
    });
  })));

  // this version of the quote went to the buyer; an open enquiry is Quoted from now on
  const markSent = (rec, q, sent, user) => {
    for (const v of [rec.quote, ...(Array.isArray(rec.quotes) ? rec.quotes : [])]) if (v && v.number === q.number && v.at === q.at && !v.sent) v.sent = sent;
    if (!['won', 'lost', 'archived'].includes(rec.status)) pushHistory(rec, 'quoted', user);
  };
  // a birr quote that says nothing about VAT stays a draft, whatever way it would go out (WO-30)
  const needsVat = (res, rec) => res.status(409).json({ error: NEEDS_VAT, code: 'vat_needed', inquiry: seen(rec) });
  const changed = (res, rec) => res.status(409).json({ error: 'This quote was changed in the meantime. Look at the newest version, then send that one.', code: 'quote_changed', inquiry: seen(rec) });
  // "I sent it another way": staff say how, once
  app.post('/api/team/inquiries/:id/quote/sent', teamAuth, safe((req, res) => withLead(req, res, (rec) => {
    const q = rec.quote, how = req.body?.how;
    if (!isKey(SENT_ANOTHER_WAY, how)) return res.status(400).json({ error: 'Choose how you sent the quote.' });
    if (!q || q.number !== req.body?.number) return changed(res, rec);
    if (sentOf(rec, q)) return res.json({ success: true, unchanged: true, inquiry: seen(rec) });
    if (waitsForVat(q)) return needsVat(res, rec);
    // a quote from before the website knew the difference counts where it always did: on the day it
    // was saved, for the one who made it. Settling it today must not fill this month's figures.
    const old = !('sent' in q);
    markSent(rec, q, { at: (old && q.at) || new Date().toISOString(), by: (old && q.by) || who(req.user), how }, req.user);
    const text = clean(req.body?.text, 2000);
    pushActivity(rec, { type: 'quote-sent', how, by: who(req.user), number: q.number, ...(text && { text }) });
    claim(rec, req.user);
    return save(res, rec);
  })));

  /* ---------------- replies by email ---------------- */
  const replyLimit = makeRateLimiter(Number(process.env.TEAM_REPLY_RATE_PER_MIN) || 20, 'team-reply');

  app.post('/api/team/inquiries/:id/reply', replyLimit, teamAuth, safe((req, res) => withLead(req, res, async (rec) => {
    const subject = oneLine(req.body?.subject, 200), body = typeof req.body?.body === 'string' ? req.body.body.replace(/\r\n/g, '\n').slice(0, 10000).trim() : '';
    const ids = Array.isArray(req.body?.attachments) ? req.body.attachments.slice(0, 6) : [];
    // certificates with proof, attached from the company's certifications (lib/certificates.js)
    const certIds = Array.isArray(req.body?.certificates) ? [...new Set(req.body.certificates.filter((x) => typeof x === 'string'))].slice(0, 6) : [];
    if (!isEmail(rec.email || '')) return res.status(400).json({ error: 'This enquiry has no valid email address to reply to.' });
    if (!subject) return res.status(400).json({ error: 'Add a subject.' });
    if (body.length < 10) return res.status(400).json({ error: 'Write the reply first.' });
    if (tooNewToName(req, res, rec, `${subject}\n${body}`, true)) return undefined;
    if (asksAccount(req, `${subject}\n${body}`)) return askFirst(res, true);
    const files = ids.map((id) => (rec.files || []).find((f) => f.id === id));
    if (files.some((f) => !f)) return res.status(400).json({ error: 'One of the attachments is no longer on this enquiry.' });
    const certs = certIds.map((id) => ({ id, a: certificateFile(id) }));
    if (certs.some((c) => !c.a)) return res.status(400).json({ error: 'One of the certificates can no longer be sent: it has expired or its file was removed. Untick it and send again.' });
    const certSize = certs.reduce((n, c) => { try { return n + fs.statSync(c.a.path).size; } catch { return n; } }, 0);
    // the saved quote goes along as a PDF, made now from what is saved
    const asked = req.body?.quote, q = rec.quote;
    let pdf = null;
    // the quote is in this email: as the PDF, or written in the text with its number and total
    const inText = !!q && body.includes(q.number) && body.includes(money(q.currency, payable(q)));
    if (((asked && q?.number === asked) || inText) && mailWaitsForVat(q, !!sentOf(rec, q))) return needsVat(res, rec);
    if (asked) {
      if (!q || q.number !== asked) return changed(res, rec);
      try { pdf = await quotePdf(rec, q, req.user); } catch (e) {
        if (e.code !== 'busy') logError('quote_pdf_failed', e, { inquiry: rec.id });
        return res.status(503).json({ error: `${e.code === 'busy' ? e.message : 'The PDF of the quote could not be made.'} Nothing was sent.`, code: 'quote_pdf' });
      }
      if (pdf.problems) return res.status(422).json({ error: `${cannotWrite(pdf.problems)} Nothing was sent.`, code: 'letters', problems: pdf.problems });
    }
    const carries = !!q && (!!pdf || inText);
    const totalSize = files.reduce((n, f) => n + f.size, 0) + certSize + (pdf?.pdf.length || 0);
    if (totalSize > 20 * MB) return res.status(400).json({ error: 'Attachments add up to more than 20 MB. Leave some out or send them from your own mailbox.' });

    const config = loadEmailConfig();
    if (!config || !config.smtpUser || !config.smtpPassword) return res.status(503).json({ error: 'Email sending is not set up on the website yet.', code: 'no_smtp' });
    // the buyer's answer goes to the person and to the company mailbox, so it is seen when they are away (WO-11)
    const replyTo = [...new Set([req.user.email, config.recipientEmail].map((x) => String(x || '').trim().toLowerCase()).filter(isEmail))].join(', ') || undefined;
    // began as a draft of the AI worker (WO-37): taken from here on, so two people cannot send it twice
    const draft = takeDraft(req.user, rec, 'first-answer', req.body, { subject, body });
    if (draft?.error) return res.status(409).json({ error: draft.error, code: draft.code, inquiry: seen(rec) });
    const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#222;max-width:640px">${escapeHtml(body).replace(/\n/g, '<br>')}</div>`;
    try {
      await sendEmail(rec.email, subject, html, {
        text: body,
        replyTo,
        bcc: req.body?.copyMe !== false && req.user.email ? req.user.email : undefined,
        fromName: `${req.user.name}, ${config.fromName || 'Olira Agro Industry'}`,
        attachments: [
          ...(pdf ? [{ filename: pdf.filename, content: pdf.pdf, contentType: 'application/pdf' }] : []),
          ...files.map((f) => ({ filename: f.name, path: path.join(filesRoot, rec.id, f.stored), contentType: f.type })),
          ...certs.map((c) => ({ filename: c.a.filename, path: c.a.path, contentType: c.a.contentType })),
        ],
      });
    } catch (err) {
      draft?.end(false, { unsure: mayHaveLeft(err) });
      logError('team_reply_failed', err, { inquiry: rec.id });
      const stays = carries && !sentOf(rec, q) ? ` Quote ${q.number} stays "Saved, not sent".` : '';
      if (mayHaveLeft(err)) return res.status(504).json({ error: `The email server did not answer in time, so the email may have left or not. Look for the copy in your mailbox before you send it again.${stays && `${stays} If it did arrive, press "I sent it another way".`}`, code: 'send_unsure' });
      return res.status(502).json({ error: `The email server did not accept the message. Nothing was sent.${stays}`, code: 'send_failed' });
    }
    draft?.end(true);
    otherAccountSent(req, rec, 'reply', `${subject}\n${body}`);
    newAccountSent(req, rec, files);
    audit('team_reply_sent', req, { inquiry: rec.id, attachments: files.length, certificates: certs.length, quote: carries ? q.number : undefined, ...(draft && { ai: draft.ai.as }) });
    // on a fresh copy: the send can take seconds and someone may have changed the lead meanwhile
    let cur = null;
    try {
      cur = await leads.change(rec.id, (x) => {
        pushActivity(x, { type: 'reply', by: who(req.user), subject, text: body, to: x.email, replyTo, quote: carries ? q.number : null, attachments: [...(pdf ? [{ quote: q.number, name: pdf.filename }] : []), ...files.map((f) => ({ id: f.id, name: f.name })), ...certs.map((c) => ({ certificate: c.id, name: c.a.filename }))], ...(draft && { ai: draft.ai }) });
        if (carries) markSent(x, q, { at: new Date().toISOString(), by: who(req.user), how: 'email' }, req.user);
        else if (['new', 'read'].includes(x.status)) pushHistory(x, 'contacted', req.user);
        claim(x, req.user);
        syncMap(x, { said: true });
      });
    } catch (e) {
      logError('lead_store_unavailable', e);
      return res.json({ success: true, inquiry: seen(rec), warning: `The reply was sent, but it could not be added to the enquiry's history.${carries ? ' Press "I sent it another way" on the quote, so that it counts as sent.' : ''}` });
    }
    return res.json({ success: true, ...afterWait(req.user, rec, cur, 'The email was sent.') });
  })));

  /* ---------------- files ---------------- */
  const dirOf = (id) => {
    if (!/^inq_[\w]+$/.test(id)) throw new Error('bad id');
    return path.join(filesRoot, id);
  };
  const usedBytes = async () => (await leads.all()).reduce((n, i) => n + (i.files || []).reduce((m, f) => m + (f.size || 0), 0), 0);

  function storeFile(rec, buffer, original, kind, source, user) {
    const ext = sniffFile(buffer);
    if (!ext) return { error: `"${String(original || 'file').slice(0, 60)}" is not a file type we accept. Send PDF, AI, EPS, SVG, PNG, JPG or WebP.` };
    // a PDF (or Illustrator file) that could run something on a staff computer is refused;
    // a picture keeps every pixel but loses its camera, GPS and text metadata
    if (ext === 'pdf' && pdfActiveContent(buffer)) return { error: `"${String(original || 'file').slice(0, 60)}" contains scripts or attached files, which we cannot accept. Save it again as a plain PDF and send that.` };
    buffer = stripImageMetadata(buffer, ext);
    const id = `f_${crypto.randomBytes(8).toString('hex')}`;
    const dir = dirOf(rec.id);
    fs.mkdirSync(dir, { recursive: true });
    const stored = `${id}.${ext}`;
    fs.writeFileSync(path.join(dir, stored), buffer);
    const meta = { id, stored, name: safeDisplayName(original, ext), type: ALLOWED[ext], ext, size: buffer.length, kind: isKey(KIND_LABEL, kind) ? kind : 'document', source, at: new Date().toISOString() };
    if (user) meta.by = who(user);
    if (!Array.isArray(rec.files)) rec.files = [];
    rec.files.push(meta);
    return { file: meta };
  }

  // Files sent with a packaging quote request (called from POST /api/inquiry).
  async function saveIntakeFiles(rec, files) {
    const saved = [], rejected = [];
    const total = files.reduce((n, f) => n + f.buffer.length, 0);
    // the store may be down while the request is waiting: count the files as fitting rather than refuse them
    const used = await usedBytes().catch(() => 0);
    if (total > INTAKE_TOTAL_MAX || used + total > FILES_CAP) return { saved, rejected: files.map((f) => f.originalname), full: true };
    for (const f of files) {
      const kind = f.fieldname === 'logo' ? 'logo' : f.fieldname === 'mockup' ? 'mockup' : 'artwork';
      const r = storeFile(rec, f.buffer, f.originalname, kind, 'client');
      if (r.error) rejected.push(f.originalname); else saved.push(r.file);
    }
    return { saved, rejected };
  }

  function removeLeadFiles(id) {
    try { fs.rmSync(dirOf(id), { recursive: true, force: true }); } catch (e) { logError('lead_files_remove_failed', e, { id }); }
  }

  // public intake: multipart only when files are attached
  const intakeUpload = multer({
    defParamCharset: 'utf8', // browsers send file names so; without it a name in Amharic arrived garbled
    storage: multer.memoryStorage(),
    limits: { fileSize: FILE_MAX, files: 6, fields: 20, fieldSize: 20 * 1024, parts: 30 },
  }).fields([{ name: 'files', maxCount: 3 }, { name: 'logo', maxCount: 1 }, { name: 'artwork', maxCount: 1 }, { name: 'mockup', maxCount: 1 }]);
  function parseIntake(req, res, next) {
    if (!req.is('multipart/form-data')) return next();
    intakeUpload(req, res, (err) => {
      if (!err) { req.body = cleanDeep(req.body || {}); return next(); } // the form's text fields, cleaned like JSON bodies
      const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Each file can be up to 10 MB. Send larger artwork after we reply.'
        : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE' ? 'Attach up to 3 artwork files.'
          : 'The files could not be read. Try again, or send the request without them.';
      res.status(400).json({ error: msg });
    });
  }

  const teamUpload = multer({ defParamCharset: 'utf8', storage: multer.memoryStorage(), limits: { fileSize: TEAM_FILE_MAX, files: 1, fields: 5 } }).single('file');
  app.post('/api/team/inquiries/:id/files', teamAuth, (req, res, next) => teamUpload(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Files can be up to 15 MB.' : 'The file could not be read.' });
    if (!req.file) return res.status(400).json({ error: 'Choose a file.' });
    return withLead(req, res, async (rec) => {
      if ((rec.files || []).length >= FILES_PER_LEAD) return res.status(400).json({ error: `An enquiry can hold ${FILES_PER_LEAD} files. Remove one first.` });
      let used;
      try { used = await usedBytes(); } catch (e) { return storeDown(res, e); }
      if (used + req.file.size > FILES_CAP) return res.status(507).json({ error: 'File storage is full. Ask a manager to delete old enquiries.' });
      const kind = ['mockup', 'quote', 'artwork', 'document'].includes(req.body?.kind) ? req.body.kind : 'document';
      const r = storeFile(rec, req.file.buffer, req.file.originalname, kind, 'team', req.user);
      if (r.error) return res.status(400).json({ error: r.error });
      // the file is stored once; the enquiry is changed on a fresh copy
      let cur = null;
      try {
        cur = await leads.change(rec.id, (x) => {
          x.files = [...(x.files || []), r.file];
          pushActivity(x, { type: 'file', by: who(req.user), text: r.file.name, fileId: r.file.id });
          claim(x, req.user);
        });
      } catch (e) { return storeDown(res, e); }
      if (!cur) return res.status(404).json({ error: 'Enquiry not found.' });
      return res.json({ success: true, ...afterWait(req.user, rec, cur, 'The file was added.'), file: r.file.id });
    }).catch(next);
  }));

  app.get('/api/team/inquiries/:id/files/:fileId', teamAuth, safe((req, res) => withLead(req, res, (rec) => {
    const f = (rec.files || []).find((x) => x.id === req.params.fileId);
    if (!f) return res.status(404).json({ error: 'File not found.' });
    const full = path.join(dirOf(rec.id), f.stored);
    if (!full.startsWith(filesRoot + path.sep) || !fs.existsSync(full)) return res.status(404).json({ error: 'File not found.' });
    const ascii = f.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '');
    res.set({
      'Content-Type': f.type,
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, no-store',
    });
    audit('lead_file_downloaded', req, { inquiry: rec.id, file: f.id });
    fs.createReadStream(full).pipe(res);
  })));

  app.delete('/api/team/inquiries/:id/files/:fileId', teamAuth, safe((req, res) => withLead(req, res, (rec) => {
    const f = (rec.files || []).find((x) => x.id === req.params.fileId);
    if (!f) return res.status(404).json({ error: 'File not found.' });
    if (f.source === 'client' && !oversees(req.user)) return res.status(403).json({ error: 'Files the client sent are kept. Only a manager can remove them.' });
    try { fs.rmSync(path.join(dirOf(rec.id), f.stored), { force: true }); } catch (e) { logError('lead_file_remove_failed', e); }
    rec.files = rec.files.filter((x) => x.id !== f.id);
    return save(res, rec, { by: who(req.user) }); // a document of the map that was this file is missing again
  })));

  /** The store let this enquiry go to make room for another: its files and its drafts go too. */
  const letGo = (old) => { if (old.files?.length) removeLeadFiles(old.id); forgetDrafts(old.id); };

  const workspaceUrl = (rec) => `${siteUrl()}/team/${lineOf(rec) === 'pack' ? 'packaging' : 'agriculture'}/#inbox?lead=${encodeURIComponent(rec.id)}`;

  return { saveIntakeFiles, letGo, parseIntake, workspaceUrl, seen, deleteLead };
}
