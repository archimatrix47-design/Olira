// BOX request-map (WO-39): a map for each request: the client, the steps, the documents, what is
// missing. The rules are in lib/map-rules.js; here are the routes and the two patterns.
//
//   GET  /api/team/request-patterns             the teams read their own line's, the manager both
//   POST /api/team/request-patterns/:line       manager only: a changed pattern
//   POST /api/team/request-patterns/:line/right manager only: "This is right"
//   POST /api/team/inquiries/:id/map            "Start the map" on an open enquiry or a won order
//   POST /api/team/inquiries/:id/map/steps      one more step on this request
//   POST /api/team/inquiries/:id/map/steps/:step       its state, or who does it and in how many days
//   POST /api/team/inquiries/:id/map/steps/:step/docs  a document: a file of this enquiry, or a note
//   POST /api/team/inquiries/:id/map/undo       the last tick, by who made it
//   POST /api/team/inquiries/:id/map/send       the request or one step to a colleague, with one email
//
// Every enquiry route changes a fresh copy through leads.change and looks at THAT copy: only the team
// of its line and the managers, never the admin; who may not see it gets the same 404 as for one that
// is not there. Uploads go through the enquiry's own file route (lib/workspace.js), which checks what a
// file is; here a document only names a file this enquiry already has. A map starts by itself when a
// request is won (start, called by lib/workspace.js); one won before this existed starts by hand only.
import path from 'node:path';
import crypto from 'node:crypto';
import { oneLine } from './site-basics.js';
import { LINES, lineOf } from './enquiry.js';
import { STAGES } from './lead-rules.js';
import { LIMITS, PATTERN_NAME, cleanSteps, cleanWho, cleanDays, cleanDocs, mapFrom, stepOf, isClosed, setState, undoLast, fillDoc, emptyDoc, setWork, addStep, putAside, syncMap, logLine, whoIs, keeperOf, stillBefore, mayPass, passRefusal, sameWho } from './map-rules.js';

export const FILE = 'request-patterns.json';
/** Random, so an id is never used twice. */
export const newId = () => `s_${crypto.randomBytes(8).toString('hex')}`;
const MAY = ['new', 'read', 'contacted', 'quoted', 'won'];
const stageName = (id) => STAGES.find((s) => s.id === id)?.label || id;

export function registerRequestMap(app, { dataDir, repoDataDir, readJsonFile, writeJsonFile, audit, logError, leads, teamAuth, roleAuth, readTeam, makeRateLimiter = () => (_q, _s, next) => next(), seen = (r) => r, handedOver = async () => false }) {
  const who = (u) => ({ id: u.id, name: u.name });
  const boss = (u) => u.role === 'manager';
  const maySee = (u, rec) => boss(u) || u.role === lineOf(rec);
  /** Who can do a step of this line: its active team and the managers. */
  const peopleOf = (line) => readTeam().members.filter((m) => m.active !== false && (m.role === line || m.role === 'manager'));

  /* ---------------- the patterns ---------------- */
  const file = path.join(dataDir, FILE);
  const usable = (p) => Array.isArray(p?.steps) && p.steps.length > 0 && p.steps.every((s) => typeof s?.id === 'string' && s.name && s.who && Array.isArray(s.docs));
  /** Both patterns. One that is missing or damaged is the first version that came with the site. */
  function readPatterns() {
    const saved = readJsonFile(file, null) || {}, first = LINES.some((l) => !usable(saved[l])) ? readJsonFile(path.join(repoDataDir, FILE), {}) || {} : {};
    return Object.fromEntries(LINES.map((l) => [l, usable(saved[l]) ? saved[l] : { rev: 0, ...first[l] }]));
  }
  const shown = (line, p) => ({ line, name: PATTERN_NAME[line], steps: p.steps || [], rev: p.rev || 0, checked: p.checked || null, saved: p.saved || null });
  const mine = (u) => Object.fromEntries(Object.entries(readPatterns()).filter(([line]) => boss(u) || u.role === line).map(([line, p]) => [line, shown(line, p)]));
  const onlyBoss = roleAuth(['manager'], 'Only the manager changes the patterns.');

  app.get('/api/team/request-patterns', teamAuth, (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ patterns: mine(req.user) }); });

  function savePattern(req, res, change) {
    const line = req.params.line;
    if (!LINES.includes(line)) return res.status(404).json({ error: 'There is no such pattern.' });
    const all = readPatterns(), p = all[line];
    // two managers at once: the second is told, and nobody's work is undone
    if (req.body?.rev !== (p.rev || 0)) return res.status(409).json({ error: `${p.saved?.by?.name || 'Someone'} changed this pattern in the meantime. Load it again before you save.`, code: 'pattern_changed', patterns: mine(req.user) });
    const r = change(p, line);
    if (r.error) return res.status(400).json(r);
    all[line] = { ...p, ...r, rev: (p.rev || 0) + 1 };
    if (!writeJsonFile(file, all)) return res.status(500).json({ error: 'The pattern could not be saved. Try again.' });
    audit('request_pattern_saved', req, { line, steps: all[line].steps.length, by: req.user.id });
    return res.json({ success: true, patterns: mine(req.user) });
  }
  app.post('/api/team/request-patterns/:line', onlyBoss, (req, res) => savePattern(req, res, (p, line) => {
    const r = cleanSteps(req.body?.steps, { people: peopleOf(line), known: (p.steps || []).map((s) => s.id), newId });
    return r.error ? r : { steps: r.steps, saved: { by: who(req.user), at: new Date().toISOString() } };
  }));
  app.post('/api/team/request-patterns/:line/right', onlyBoss, (req, res) => savePattern(req, res, () => ({ checked: { by: who(req.user), at: new Date().toISOString() } })));

  /* ---------------- a request's map ---------------- */
  /** A copy of the line's pattern on this enquiry (changed in place), if it has none yet. */
  function start(rec, by, now = Date.now()) {
    if (rec.map) return false;
    const line = lineOf(rec), p = readPatterns()[line];
    if (!usable(p)) { logError('request_pattern_missing', new Error(`no pattern for ${line}`)); return false; }
    rec.map = mapFrom(p.steps, { line, by, now, newId, people: peopleOf(line) });
    logLine(rec.map, { by, title: 'The map started', text: `${rec.map.steps.length} steps, from the ${PATTERN_NAME[line].toLowerCase()} pattern.` }, now);
    syncMap(rec, { now });
    return true;
  }

  // a refusal: nothing is written, the words go to the page
  const no = (status, error, more = {}) => Object.assign(new Error(error), { answer: { status, body: { error, ...more } } });
  const must = (r) => { if (r?.error) { const { error, ...more } = r; throw no(['before', 'missing', 'money', 'reason'].includes(more.code) ? 409 : 400, error, more); } return r; };
  /** Change the enquiry the route names on a fresh copy; fn throws no(...) to refuse. after: once it is saved. */
  const onLead = (fn, after = () => {}) => async (req, res, next) => {
    let out = null;
    try {
      const rec = await leads.change(req.params.id, (x) => {
        if (!maySee(req.user, x)) throw no(404, 'Enquiry not found.');
        if (!MAY.includes(x.status)) throw no(409, `This request is ${stageName(x.status)}: its map stays as it was.`, { inquiry: seen(x) });
        out = fn(x, req) || {};
      });
      if (!rec) return res.status(404).json({ error: 'Enquiry not found.' });
      after(rec, req, out);
      return res.json({ success: true, inquiry: seen(rec), ...(out.unchanged && { unchanged: true }) });
    } catch (e) {
      if (e.answer) return res.status(e.answer.status).json(e.answer.body);
      if (e?.code === 'stale_record') return res.status(409).json({ error: 'Someone else is changing this enquiry. Try again in a moment.' });
      if (e?.code !== 'store_unavailable') return next(e);
      logError('lead_store_unavailable', e);
      return res.status(503).json({ error: 'The enquiry list cannot be reached right now. Try again in a minute.', code: 'store_unavailable' });
    }
  };
  const body = (req) => (req.body && typeof req.body === 'object' ? req.body : {});
  const mapOf = (x) => { if (!x.map) throw no(409, 'This request has no map yet. Press "Start the map".', { inquiry: seen(x) }); return x.map; };
  const theStep = (x, id) => { const s = stepOf(mapOf(x), id); if (!s) throw no(404, 'That step is not on this map.', { inquiry: seen(x) }); return s; };

  // whoever is given a step hears of it by one email; the same step to the same person again within ten
  // minutes (another number of days) is saved without a second one: 30 presses once made 30 emails (SEC-14)
  const told = new Map(), QUIET = 10 * 60000;
  function tell(to, rec, stepId, by) {
    const now = Date.now(), key = `${rec.id} ${stepId} ${to.id}`, s = stepOf(rec.map, stepId);
    for (const [k, t] of told) if (now - t > QUIET) told.delete(k);
    if (!s || told.has(key)) return;
    told.set(key, now);
    // nothing went out (their own step, no mail server, reminders off): the next time counts
    Promise.resolve(handedOver(to, [rec], by, { step: s, before: stillBefore(rec.map, s).map((x) => x.name) })).then((sent) => { if (!sent) told.delete(key); });
  }
  const person = (x, w) => (w?.kind === 'person' ? peopleOf(lineOf(x)).find((m) => m.id === w.id) : null);
  const sendLimit = makeRateLimiter(Number(process.env.TEAM_REPLY_RATE_PER_MIN) || 20, 'team-step');

  app.post('/api/team/inquiries/:id/map', teamAuth, onLead((x, req) => {
    if (x.map) return { unchanged: true };
    if (!start(x, who(req.user))) throw no(500, 'There is no pattern for this line yet. Ask the manager.');
    return {};
  }, (rec, req, out) => { if (!out.unchanged) audit('request_map_started', req, { inquiry: rec.id, by: req.user.id }); }));

  app.post('/api/team/inquiries/:id/map/steps', teamAuth, sendLimit, onLead((x, req) => {
    const b = body(req), map = mapOf(x), name = oneLine(b.name, LIMITS.name + 1);
    if (!name) throw no(400, 'Give the step a name.', { field: 'name' });
    if (name.length > LIMITS.name) throw no(400, `A name can have up to ${LIMITS.name} letters.`, { field: 'name' });
    const w = must(cleanWho(b.who, peopleOf(lineOf(x)))), d = must(cleanDays(b.days)), docs = must(cleanDocs(b.docs));
    const { step } = must(addStep(map, { name, who: w.who, days: d.days, docs: docs.docs, after: b.after || null }, who(req.user), { newId }));
    syncMap(x);
    return { to: person(x, w.who), step: step.id };
  }, (rec, req, out) => { audit('request_step_added', req, { inquiry: rec.id, by: req.user.id }); if (out.to) tell(out.to, rec, out.step, who(req.user)); }));

  const whenGiven = (req, res, next) => (body(req).who === undefined ? next() : sendLimit(req, res, next)); // ticking a step is not limited
  app.post('/api/team/inquiries/:id/map/steps/:step', teamAuth, whenGiven, onLead((x, req) => {
    const b = body(req), s = theStep(x, req.params.step), by = who(req.user);
    // the screen says what it showed: two people on one step do not overwrite each other
    if (b.was !== undefined && b.was !== s.state) throw no(409, `${s.by?.name || 'Someone'} changed this step in the meantime. Look at it again.`, { code: 'changed', inquiry: seen(x) });
    if (b.state !== undefined) return must(setState(x, s, b, by));
    if (isClosed(s)) throw no(409, 'This step is done. Open it again before you change who does it.', { inquiry: seen(x) });
    const w = b.who === undefined ? {} : must(cleanWho(b.who, peopleOf(lineOf(x)))), d = b.days === undefined ? {} : must(cleanDays(b.days));
    const other = w.who && !sameWho(w.who, s.who); // the same rule as "Send to a colleague"
    if (other && !mayPass(x, s, req.user)) throw no(403, passRefusal(x, s), { inquiry: seen(x) });
    return { ...setWork(x, s, { who: w.who, days: d.days }, by), to: other ? person(x, w.who) : null };
  }, (rec, req, out) => { if (out.unchanged) return; audit('request_step_changed', req, { inquiry: rec.id, step: req.params.step, by: req.user.id }); if (out.to) tell(out.to, rec, req.params.step, who(req.user)); }));

  app.post('/api/team/inquiries/:id/map/steps/:step/docs', teamAuth, onLead((x, req) => {
    const b = body(req), s = theStep(x, req.params.step), by = who(req.user);
    if (b.clear === true) {
      const d = s.docs.find((q) => q.id === b.doc);
      if (!d) throw no(404, 'That document is no longer on this step.', { inquiry: seen(x) });
      emptyDoc(x.map, s, d, { by, why: 'Taken off this step.' });
      return {};
    }
    must(fillDoc(x, s, { doc: typeof b.doc === 'string' ? b.doc : null, name: b.name, file: typeof b.file === 'string' ? b.file : null, note: b.note }, by, { newId }));
    syncMap(x); // the last document of something the website saw already: it ticks the step now
    return {};
  }, (rec, req) => audit('request_document_changed', req, { inquiry: rec.id, step: req.params.step, by: req.user.id })));

  app.post('/api/team/inquiries/:id/map/undo', teamAuth, onLead((x, req) => {
    const r = undoLast(mapOf(x), who(req.user));
    if (r.error) throw no(409, r.error, { inquiry: seen(x) });
    return {};
  }, (rec, req) => audit('request_step_undone', req, { inquiry: rec.id, by: req.user.id })));

  // "Send to a colleague": the same rules as WO-13. Only a manager hands over a whole request; whoever
  // holds the request, or does the step now, may pass one step on.
  app.post('/api/team/inquiries/:id/map/send', teamAuth, sendLimit, onLead((x, req) => {
    const b = body(req), line = lineOf(x), m = peopleOf(line).find((p) => p.id === b.to);
    if (!m) throw no(400, 'Choose an active person of this line, or a manager.', { field: 'to' });
    if (b.step === undefined || b.step === null || b.step === '') {
      if (!boss(req.user)) throw no(403, 'Only a manager hands a whole request to someone else. You can send one step.');
      if (keeperOf(x)?.id === m.id) throw no(409, `${m.name} holds this request already.`, { inquiry: seen(x) });
      const at = new Date().toISOString();
      x.assignee = { id: m.id, name: m.name, at };
      delete x.undo;
      if (x.map) delete x.map.left;
      if (x.status === 'new') { x.history = [...(x.history || []), { status: 'read', at, from: 'new', by: who(req.user) }].slice(-50); x.status = 'read'; }
      x.activity = [...(x.activity || []), { id: `act_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`, at, type: 'assigned', by: who(req.user), text: m.name }].slice(-200);
      return { to: m };
    }
    const s = theStep(x, b.step);
    if (isClosed(s)) throw no(409, 'This step is done: there is nothing to send.', { inquiry: seen(x) });
    if (!mayPass(x, s, req.user)) throw no(403, passRefusal(x, s));
    const d = must(cleanDays(b.days ?? s.days));
    if (d.days === null) throw no(400, 'Say in how many working days it should be ready, so that it shows in their Follow-ups.', { field: 'days' });
    const r = setWork(x, s, { who: { kind: 'person', id: m.id, name: m.name }, days: d.days }, who(req.user));
    if (r.unchanged) throw no(409, `${m.name} does this step already.`, { inquiry: seen(x) });
    return { to: m, step: s.id };
  }, (rec, req, out) => {
    audit('request_sent_to_colleague', req, { inquiry: rec.id, step: out.step || null, to: out.to.id, by: req.user.id });
    if (out.step) tell(out.to, rec, out.step, who(req.user)); else handedOver(out.to, [rec], who(req.user), {});
  }));

  /** The other line's map after a move: the old one is put aside, whole. */
  function moved(rec, by) {
    if (!rec.map) return;
    putAside(rec, { by, why: `The request moved to ${PATTERN_NAME[lineOf(rec)].toLowerCase()}, where the steps are different.` });
    start(rec, by);
  }

  return { start, moved, readPatterns };
}
