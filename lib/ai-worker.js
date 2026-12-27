// BOX ai-worker: the control room for an AI that prepares work (WO-37). No AI is connected, and this
// server never calls one. A worker, when there is one, comes to two routes with a key of its own:
//
//   GET  /api/ai/jobs        the jobs the website made for it
//   POST /api/ai/jobs/:id    its answer to one of them
//
// and is refused everywhere else. An answer is a PROPOSAL and lies in a file of its own. A person who
// may do the thing presses the button, and the website does it through the same route as always, with
// that person's rights (lib/workspace.js asks take() below). One task may work by itself: the note
// that sorts a new enquiry, which holds only the website's own words and has an Undo.
//
// Staff, by the enquiry they may see:
//   GET  /api/team/inquiries/:id/drafts                 the drafts for it, with the real names in
//   POST /api/team/inquiries/:id/drafts/:draft/no       "Not useful"
//   POST /api/team/inquiries/:id/drafts/:draft/undo     take a note or a next step back
// The manager:
//   GET  /api/team/manager/ai-worker                    the page: what waits, the levels, today, how good it is
//   POST /api/team/manager/ai-worker                    pause or go on, and the level of a task
//   POST /api/team/manager/ai-worker/no/:draft         "Not useful" for a morning summary
// The admin, numbers and settings only:
//   GET  /api/admin/ai-worker
//   POST /api/admin/ai-worker                           stop, start, what it may see, the highest level, the limits
//
// Kept in DATA_DIR: ai-worker.json (the settings and who changed them) and ai-drafts.json (jobs,
// drafts, the log of what was handed over and handed in). Neither is ever a default of the repository.
import path from 'node:path';
import crypto from 'node:crypto';
import { maySee } from './workspace.js';
import { isEmail, oneLine, siteUrl } from './site-basics.js';
import { dayKey, isKey } from './format.js';
import { lineOf, referenceOf } from './enquiry.js';
import { DEFAULT_WEEK } from './working-time.js';
import { priceToCheck } from './catalogue-facts.js';
import { KEEP_DAYS, LEVELS, LEVEL_NAME, LIMITS, LINES, LINE_NAME, NEVER, OFFER_AFTER, SEES, TASKS, TASK_IDS, fenceOf, isLevel, levelNow, lower, offerOf } from './ai-tasks.js';
import { actionFor } from './actions/index.js';
import { withNames } from './ai-names.js';
import { namesOtherAccount } from './other-account.js';
import { KINDS, MISSING, MOST, problemsIn, quoteOf, readAnswer, readFirst, sameLines, sortText } from './ai-answers.js';
import { changedSince, jobFor, openDocuments, stateOf, stillOpen, summaryJob, wantsJob } from './ai-jobs.js';

const DAY = 86400000, MINUTE = 60000;
/** Who a note by itself is from. No person: it holds no enquiry and stands in no figure. */
export const WORKER = Object.freeze({ id: 'ai-worker', name: 'AI worker' });
const IN_HAND = 10;      // open jobs at one time: a worker gets no pile
const WRONG = 5;         // answers that do not fit the form, before a job is closed
const LOG = 200, CHANGES = 100;
const AS_IT_IS = new Set(['sort', 'first-answer', 'follow-up']); // one press can carry these out; a quote needs the choice about VAT first

export function registerAiWorker(app, { dataDir, readJsonFile, writeJsonFile, audit, logError, adminAuth, roleAuth, teamAuth, makeRateLimiter, workerAuth, workerKeys, leads, readTeam, accountsPeople = () => ({ accountants: [] }), numbersInForce = () => [], seen, catalogue, agriProducts, listedNames, workWeek = () => DEFAULT_WEEK }) {
  const settingsFile = path.join(dataDir, 'ai-worker.json'), draftsFile = path.join(dataDir, 'ai-drafts.json');
  const mark = (text) => crypto.createHash('sha256').update(String(text)).digest('hex').slice(0, 16);
  const newId = (kind) => `${kind}_${crypto.randomBytes(12).toString('hex')}`;
  const iso = (t = Date.now()) => new Date(t).toISOString();
  const safe = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const who = (u) => ({ id: u.id, name: u.name });

  /* ---------------- what is kept ---------------- */

  /** The settings, each checked: what is missing or unknown is Off, closed or the start value. */
  function settings() {
    const s = readJsonFile(settingsFile, {}) || {}, levels = {};
    for (const line of LINES) for (const task of TASK_IDS) { const v = s.levels?.[`${task}:${line}`]; if (isLevel(v) && v !== 'off') levels[`${task}:${line}`] = v; }
    return {
      running: s.running === true, paused: s.paused === true, most: isLevel(s.most) ? s.most : 'off', levels,
      see: Object.fromEntries(Object.keys(SEES).map((k) => [k, s.see?.[k] === true])),
      limits: Object.fromEntries(Object.entries(LIMITS).map(([k, l]) => [k, Number.isInteger(s.limits?.[k]) && s.limits[k] >= l.least && s.limits[k] <= l.most ? s.limits[k] : l.start])),
      startedAt: s.startedAt || null, stoppedAt: s.stoppedAt || null, changes: Array.isArray(s.changes) ? s.changes : [],
    };
  }
  const saveSettings = (s) => writeJsonFile(settingsFile, s);
  const changed = (s, by, what) => { s.changes.unshift({ at: iso(), by, what }); s.changes.length = Math.min(s.changes.length, CHANGES); };
  const chosen = (s, task, line) => s.levels[`${task}:${line}`] || 'off';
  const levelOf = (s, task, line) => levelNow(task, line, chosen(s, task, line), s2fence(s));
  const s2fence = (s) => ({ most: s.most, sees: s.see });

  /** Written down less than 30 days ago. What is older is read by nobody, and goes from the file at the next sweep. */
  const young = (x) => Date.now() - Date.parse(x?.made) < KEEP_DAYS * DAY;
  const book = () => {
    const d = readJsonFile(draftsFile, null) || {}, list = (v) => (Array.isArray(v) ? v.filter((x) => young(x) && isKey(TASKS, x.task) && LINES.includes(x.line)) : []);
    return { jobs: list(d.jobs), drafts: list(d.drafts), days: d.days && typeof d.days === 'object' ? d.days : {}, score: d.score && typeof d.score === 'object' ? d.score : {}, log: Array.isArray(d.log) ? d.log : [] };
  };
  const saveBook = (d) => writeJsonFile(draftsFile, d);
  const todayOf = (d) => (d.days[dayKey()] ||= { jobs: 0, answers: 0 });
  const scoreOf = (d, task, line) => (d.score[`${task}:${line}`] ||= { same: 0, corrected: 0, refused: 0, itself: 0, undone: 0, row: 0 });
  /** In the log: when, which key, what kind of work, for which line. Nothing of the enquiry. */
  const note = (d, what, key, { task, line, held }) => { d.log.unshift({ at: iso(), what, key: key.name, task, line, ...(held && { held }) }); d.log.length = Math.min(d.log.length, LOG); };
  /** Whatever belongs to an enquiry that is no longer there goes, and the numbers of days long past. */
  function tidy(d, list) {
    const here = new Set(list.map((l) => l.id)), stays = (x) => !x.lead || here.has(x.lead);
    d.jobs = d.jobs.filter(stays); d.drafts = d.drafts.filter(stays);
    for (const k of Object.keys(d.days)) if (!(Date.now() - Date.parse(k) < (KEEP_DAYS + 10) * DAY)) delete d.days[k];
  }
  // the 30 days hold also while the worker is Off and nobody opens a page
  function sweep() {
    const raw = readJsonFile(draftsFile, null);
    if (!raw || ![...(Array.isArray(raw.jobs) ? raw.jobs : []), ...(Array.isArray(raw.drafts) ? raw.drafts : [])].some((x) => !young(x))) return;
    saveBook(book());
  }
  if (process.env.NODE_ENV !== 'test') { setTimeout(sweep, 70000).unref(); setInterval(sweep, 6 * 3600000).unref(); }
  /** The enquiry was deleted, or made room for another: its jobs and drafts go with it. */
  function forget(id) {
    const d = book(), n = d.jobs.length + d.drafts.length;
    d.jobs = d.jobs.filter((x) => x.lead !== id); d.drafts = d.drafts.filter((x) => x.lead !== id);
    if (n !== d.jobs.length + d.drafts.length) saveBook(d);
  }

  /* ---------------- the worker's two routes ---------------- */

  const perAddress = makeRateLimiter(Number(process.env.AI_WORKER_RATE_PER_MIN) || 120, 'ai-worker');
  const door = workerAuth(() => (settings().running ? '' : 'The AI worker is stopped by the website admin.'));
  const answersAt = new Map(); // key: when it handed in, for the admin's answers a minute
  const down = (res, e) => { logError('lead_store_unavailable', e); return res.status(503).json({ error: 'The enquiries cannot be reached right now. Try again in a minute.' }); };
  const context = (s) => ({ now: Date.now(), week: workWeek(), see: s.see, members: [...readTeam().members, ...accountsPeople().accountants], secret: numbersInForce(), products: catalogue(), agri: agriProducts(), listed: listedNames() });
  /** The door may have closed while the enquiries were read: Stop holds for a request that was on its way. */
  const shutNow = (res, s) => (s.running ? null : res.status(403).json({ error: 'The AI worker is stopped by the website admin.' }));

  app.get('/api/ai/jobs', perAddress, door, safe(async (req, res) => {
    let list;
    try { list = await leads.all(); } catch (e) { return down(res, e); }
    const s = settings(), shut = shutNow(res, s);
    if (shut) return shut;
    if (s.paused) return res.json({ state: 'paused', jobs: [] });
    const d = book(), ctx = context(s), byId = new Map(list.map((l) => [l.id, l]));
    tidy(d, list);
    // a job whose task went Off, or whose enquiry no longer needs it, is over
    d.jobs = d.jobs.filter((j) => levelOf(s, j.task, j.line) !== 'off' && (j.task === 'summary' ? j.day === dayKey() : lineOf(byId.get(j.lead)) === j.line && stillOpen[j.task](byId.get(j.lead))));
    makeJobs(s, d, list, ctx);
    const jobs = d.jobs.slice(0, IN_HAND).map((j) => {
      const rec = j.task === 'summary' ? null : byId.get(j.lead), first = !j.given;
      j.given = iso();
      if (rec) j.seen = stateOf(rec, mark);
      if (first) { note(d, 'given', req.aiReader, j); audit('ai_job_given', req, { key: req.aiReader.name, task: j.task, line: j.line, job: j.id }); }
      return rec ? jobFor(j, rec, ctx) : summaryJob(j, list, ctx);
    });
    if (!saveBook(d)) return res.status(500).json({ error: 'The jobs could not be written down. Try again.' });
    res.json({ state: 'working', jobs });
  }));

  /** New jobs, up to the admin's number for the day and a handful at one time. */
  function makeJobs(s, d, list, ctx) {
    const today = todayOf(d), room = () => d.jobs.length < IN_HAND && today.jobs < s.limits.jobs;
    const add = (j) => { d.jobs.push({ id: newId('job'), made: iso(), tries: 0, ...j }); today.jobs++; };
    const had = (task, id) => d.jobs.some((x) => x.task === task && x.lead === id) || d.drafts.some((x) => x.task === task && x.lead === id && !again(x));
    // these two come round: another follow-up a week after the last, another look when the map moved on
    const again = (x) => (x.task === 'follow-up' ? x.state !== 'waiting' && Date.now() - Date.parse(x.at) > 7 * DAY : x.task === 'documents' && x.state !== 'waiting' && Date.now() - Date.parse(x.at) > DAY);
    for (const line of LINES) {
      if (levelOf(s, 'summary', line) !== 'off' && room() && ![...d.jobs, ...d.drafts].some((x) => x.task === 'summary' && x.line === line && x.day === dayKey())) add({ task: 'summary', line, lead: null, day: dayKey() });
    }
    for (const task of TASK_IDS.filter((t) => t !== 'summary')) for (const line of LINES) {
      if (levelOf(s, task, line) === 'off') continue;
      for (const rec of list) {
        if (!room()) return;
        if (lineOf(rec) === line && wantsJob(task, rec, ctx.now, ctx) && !had(task, rec.id)) add({ task, line, lead: rec.id });
      }
    }
  }

  app.post('/api/ai/jobs/:id', perAddress, door, safe(async (req, res) => {
    const key = req.aiReader, now = Date.now(), refuse = (status, error, field) => res.status(status).json({ error, ...(field && { field }) });
    const lately = (answersAt.get(key.id) || []).filter((t) => now - t < MINUTE);
    if (lately.length >= settings().limits.answers) return refuse(429, 'Too many answers in a minute. Wait a little.');
    answersAt.set(key.id, [...lately, now]);
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return refuse(400, 'Hand in { "answer": { ... } }, or { "skip": true }.');
    if (JSON.stringify(body).length > MOST.size) return refuse(413, 'This answer is too long.');
    const fields = Object.keys(body);
    if (fields.length !== 1 || !(body.skip === true || 'answer' in body)) return refuse(400, 'Hand in { "answer": { ... } }, or { "skip": true }, and nothing else.', fields.find((k) => k !== 'answer' && k !== 'skip'));
    const jobNow = () => { const d = book(); return { d, j: d.jobs.find((x) => x.id === req.params.id && x.given) }; };
    const first = jobNow().j;
    if (!first) return refuse(404, 'There is no open job with this number.');
    let rec = null;
    if (first.lead) { try { rec = await leads.get(first.lead); } catch (e) { return down(res, e); } }

    // everything again after the wait: stopped, paused, answered by another key, switched off
    const s = settings(), shut = shutNow(res, s);
    if (shut) return shut;
    if (s.paused) return refuse(409, 'The AI worker is paused. The job stays open.');
    const { d, j } = jobNow();
    if (!j) return refuse(404, 'There is no open job with this number.');
    const close = () => { d.jobs = d.jobs.filter((x) => x !== j); };
    const over = levelOf(s, j.task, j.line) === 'off' || (j.lead && (!rec || !stillOpen[j.task](rec)));
    if (over) { close(); saveBook(d); return refuse(409, 'This job is no longer needed.'); }
    const kept = { id: j.id.replace(/^job_/, 'draft_'), task: j.task, line: j.line, lead: j.lead, ...(j.day && { day: j.day }), made: j.made, at: iso(), key: { id: key.id, name: key.name }, seen: j.seen };
    if (body.skip === true) {
      close(); d.drafts.push({ ...kept, state: 'skipped' }); note(d, 'skipped', key, j);
      if (!saveBook(d)) return refuse(500, 'It could not be written down. Try again.');
      audit('ai_answer_skipped', req, { key: key.name, task: j.task, line: j.line, job: j.id });
      return res.json({ received: true });
    }
    const read = readAnswer(j.task, body.answer, { line: j.line, products: catalogue().filter((p) => p.site !== false), open: rec ? openDocuments(rec) : [] });
    // bank details are in no job and in no answer, Olira's own neither: such an answer is not even kept
    const account = !read.error && namesAccount({ task: j.task, answer: read.value }, rec);
    if (read.error || account) {
      j.tries = (j.tries || 0) + 1;
      if (j.tries >= WRONG) { close(); d.drafts.push({ ...kept, state: 'skipped' }); }
      note(d, 'refused', key, j); saveBook(d);
      audit('ai_answer_refused', req, { key: key.name, task: j.task, line: j.line, job: j.id });
      return refuse(400, read.error || 'This answer names a bank account or a payment number. No answer may.', read.field);
    }
    const draft = { ...kept, state: 'waiting', answer: read.value };
    close(); d.drafts.push(draft); todayOf(d).answers++;
    const held = heldOf(draft, rec);
    note(d, 'answer', key, { ...j, held });
    if (!saveBook(d)) return refuse(500, 'It could not be written down. Try again.');
    audit('ai_answer_in', req, { key: key.name, task: j.task, line: j.line, job: j.id, held });
    // deleted while this answer was on its way: nothing about it stays
    if (j.lead && !(await leads.get(j.lead).catch(() => rec))) { forget(j.lead); return refuse(409, 'This job is no longer needed.'); }
    if (levelOf(settings(), j.task, j.line) === 'self') await byItself(req, draft, rec);
    return res.json({ received: true });
  }));

  /** The one thing it does alone: the note of a sorted enquiry. Only on a new one that nobody works on; otherwise the draft waits for a person. */
  async function byItself(req, draft, rec) {
    if (draft.task !== 'sort' || changedSince('sort', draft.seen, rec, mark).length) return;
    let did = false;
    try {
      await leads.change(rec.id, (x) => {
        // someone who just moved it can still press Undo, which only works while nothing else happened
        did = stillOpen.sort(x) && !(x.undo && Date.now() - Date.parse(x.undo.at) < 10 * MINUTE) && lineOf(x) === draft.line && settings().running && !settings().paused;
        if (did) x.activity = [...(x.activity || []), { id: `act_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`, at: iso(), type: 'ai-note', by: WORKER, text: sortText(draft.answer, draft.line), ai: { draft: draft.id, task: 'sort', key: draft.key.name, as: 'itself' } }].slice(-200);
      });
    } catch (e) { logError('ai_note_failed', e, { inquiry: rec.id }); return; }
    if (!did) return;
    const d = book(), x = d.drafts.find((y) => y.id === draft.id);
    if (!x) return;
    Object.assign(x, { state: 'done', as: 'itself', doneAt: iso() });
    scoreOf(d, 'sort', draft.line).itself++;
    saveBook(d);
    audit('ai_did', req, { key: draft.key.name, task: 'sort', line: draft.line, inquiry: rec.id });
  }

  /* ---------------- a draft as a person sees it ---------------- */

  const checks = () => ({ products: catalogue(), listed: listedNames(), site: siteUrl() });
  /** Its own words in an answer, with the real names in, as a person will read them; '' for one that only picks from lists. */
  const wordsOf = ({ task, answer: a }, rec) => withNames(task === 'first-answer' ? `${a.subject}\n${a.body}` : task === 'follow-up' ? a.reason : task === 'summary' ? a.lines.join('\n') : '', rec, { name: 'A colleague' });
  /** Any account number at all: nobody ever gave it one. */
  const namesAccount = (x, rec) => namesOtherAccount(wordsOf(x, rec), []);
  /** How many reasons hold an answer back, for the log. */
  function heldOf(x, rec) {
    const text = wordsOf(x, rec);
    return text ? problemsIn(text, { rec: rec || {}, ...checks() }).length : 0;
  }
  /**
   * One draft for the person who looks, or null when it has nothing to say any more. The real names
   * are put in here and never kept. asIs: one press may carry it out; why: why not, in words.
   */
  function show(x, rec, user, s) {
    const level = levelOf(s, x.task, x.line);
    if (!['waiting', 'using'].includes(x.state) || !x.answer || level === 'off' || !stillOpen[x.task](rec) || namesAccount(x, rec)) return null;
    const real = (t) => withNames(t, rec, user), a = x.answer, ctx = { rec, ...checks() };
    const before = changedSince(x.task, x.seen, rec, mark);
    const out = { id: x.id, task: x.task, name: TASKS[x.task].name, level, line: x.line, at: x.at, key: x.key.name, before, problems: [] };
    if (x.task === 'sort') Object.assign(out, { text: sortText(a, x.line), kind: KINDS[a.kind], missing: a.missing.map((m) => MISSING[x.line][m]) });
    if (x.task === 'first-answer') { Object.assign(out, { to: rec.email, subject: real(a.subject), body: real(a.body) }); out.problems = problemsIn(`${out.subject}\n${out.body}`, ctx); }
    if (x.task === 'follow-up') { Object.assign(out, { on: a.on, text: real(a.reason).slice(0, 200) }); out.problems = [...problemsIn(out.text, ctx), ...(a.on < dayKey() ? ['That day has passed.'] : [])]; }
    if (x.task === 'documents') { const open = openDocuments(rec); out.documents = a.missing.filter((m) => open.some((o) => o.id === m.id)).map(({ step, doc }) => ({ step, doc })); if (!out.documents.length) return null; }
    if (x.task === 'quote') {
      const { quote, blanks, gone } = quoteOf(a, ctx.products);
      if (!quote.items.length) return null;
      Object.assign(out, { quote, blanks, gone, check: quote.items.filter((it) => it.per1000 && priceToCheck(it.confirmed)).map((it) => it.item) });
    }
    const using = x.state === 'using' && Date.now() - Date.parse(x.usingAt) < 2 * MINUTE;
    // it goes to the client: one press only for a text with nothing in it that needs a careful reader (SEC-38)
    const first = x.task === 'first-answer' && !out.problems.length ? readFirst(`${out.subject}\n${out.body}`, { ...ctx, agri: agriProducts(), me: user }) : '';
    const why = !s.running ? 'The admin has stopped the AI worker. Read it word for word before you use it.'
      : before.length ? `Written before ${before.join(', and ')}.`
        : out.problems.length ? 'Correct it by hand before you use it.'
          : x.unsure ? 'It was sent once already and the email server did not answer. Look for the copy in your mailbox first.'
            : first ? `Open it in the form and send it from there: ${first}` : '';
    out.asIs = AS_IT_IS.has(x.task) && level !== 'suggest' && !why && !using;
    if (why) out.why = why;
    if (using) out.using = x.usingBy.name;
    return out;
  }
  const draftsFor = (rec, user, s = settings(), d = book()) => d.drafts.filter((x) => x.lead === rec.id).map((x) => show(x, rec, user, s)).filter(Boolean);

  /** For the inbox: is there anything of the AI worker to ask for? No with every task Off, whatever lies in the file. */
  const aiOn = () => { const s = settings(); return LINES.some((line) => TASK_IDS.some((task) => levelOf(s, task, line) !== 'off')); };

  /* ---------------- a person uses a draft: the route of the thing itself asks here ---------------- */

  const SAME = {
    sort: (shown, said) => shown.text === said.text,
    'first-answer': (shown, said) => tight(shown.subject) === tight(said.subject) && tight(shown.body) === tight(said.body),
    'follow-up': (shown, said) => shown.on === said.on && tight(shown.text) === tight(said.text),
    quote: (shown, said) => sameLines(shown.quote, said.quote),
  };
  const tight = (t) => String(t ?? '').replace(/[ \t]+$/gm, '').trim();
  /**
   * The step a person is about to do began as a draft: { ai, end(ok, { unsure }) }, or { error, code }
   * with nothing done, or null when no draft is named (the step then runs exactly as without the AI
   * worker). ai goes into the timeline. A draft is used once: from here until end() it is taken, so
   * two people cannot send the same answer twice.
   */
  function take(user, rec, task, body, said) {
    const id = body?.draft;
    if (id === undefined || id === null || id === '') return null;
    const s = settings(), d = book(), x = typeof id === 'string' ? d.drafts.find((y) => y.id === id && y.lead === rec.id && y.task === task) : null;
    if (!x) return { error: 'That draft is no longer there. Your own text is still in the form: press again to go on without the draft.', code: 'draft_gone' };
    if (x.state === 'using' && Date.now() - Date.parse(x.usingAt) < 2 * MINUTE) return { error: `${x.usingBy.name} is using this draft right now. Look at the enquiry again in a moment.`, code: 'draft_used' };
    if (!['waiting', 'using'].includes(x.state)) return { error: `${x.by?.name || 'Someone'} has already ${x.state === 'refused' ? 'put this draft aside' : 'used this draft'}. Look at the timeline first. Press again to go on without the draft.`, code: 'draft_used' };
    const shown = show({ ...x, state: 'waiting' }, rec, user, s);
    if (!shown) return { error: 'This draft is not needed any more: somebody has done it, or the enquiry is closed. Look at the timeline first. Press again to go on without the draft.', code: 'draft_gone' };
    const same = SAME[task](shown, said);
    if (body.asIs === true && (!shown.asIs || !same)) return { error: `${shown.why || 'This draft is not what it was when you looked at it.'} Nothing was done.`, code: 'draft_changed' };
    // held back by a check: the normal form does not let it through as it was written either
    if (same && shown.problems.length) return { error: `Correct this draft first. ${shown.problems.join(' ')} Nothing was ${task === 'first-answer' ? 'sent' : 'saved'}.`, code: 'held_back' };
    const as = same ? 'unchanged' : 'corrected';
    Object.assign(x, { state: 'using', usingAt: iso(), usingBy: who(user) });
    if (!saveBook(d)) return { error: 'The draft could not be marked as used, so nothing was done. Try again.', code: 'draft_gone' };
    return {
      ai: { draft: id, task, key: x.key.name, as },
      end(ok, { unsure = false } = {}) {
        const now = book(), y = now.drafts.find((z) => z.id === id);
        if (!y) return;
        delete y.usingAt; delete y.usingBy;
        if (!ok) { y.state = 'waiting'; if (unsure) y.unsure = true; saveBook(now); return; }
        Object.assign(y, { state: 'used', as, by: who(user), doneAt: iso() });
        delete y.answer; // the words are in the timeline now
        const score = scoreOf(now, task, y.line);
        if (same) { score.same++; score.row++; } else { score.corrected++; score.row = 0; }
        saveBook(now);
      },
    };
  }

  const withLead = (fn) => safe(async (req, res) => {
    let rec;
    try { rec = await leads.get(req.params.id); } catch (e) { return down(res, e); }
    if (!rec || !maySee(req.user, rec)) return res.status(404).json({ error: 'Enquiry not found.' });
    res.set('Cache-Control', 'no-store');
    return fn(req, res, rec);
  });
  const answerWith = (req, res, rec) => res.json({ success: true, inquiry: seen(rec), drafts: draftsFor(rec, req.user) });

  app.get('/api/team/inquiries/:id/drafts', teamAuth, withLead((req, res, rec) => res.json({ drafts: draftsFor(rec, req.user) })));

  const putAside = (x, user, reason) => { Object.assign(x, { state: 'refused', by: who(user), doneAt: iso(), ...(reason && { reason }) }); delete x.answer; };
  app.post('/api/team/inquiries/:id/drafts/:draft/no', teamAuth, withLead((req, res, rec) => {
    const d = book(), x = d.drafts.find((y) => y.id === req.params.draft && y.lead === rec.id);
    if (!x || x.state !== 'waiting') return res.status(409).json({ error: 'This draft was used or put aside already.', drafts: draftsFor(rec, req.user) });
    putAside(x, req.user, oneLine(req.body?.reason, 200));
    Object.assign(scoreOf(d, x.task, x.line), { row: 0 }).refused++;
    if (!saveBook(d)) return res.status(500).json({ error: 'It could not be saved. Try again.' });
    audit('ai_draft_refused', req, { by: req.user.id, task: x.task, line: x.line, inquiry: rec.id });
    return answerWith(req, res, rec);
  }));

  // Undo: the note goes, or the next step it brought. An email that has left and a quote that was saved stay.
  app.post('/api/team/inquiries/:id/drafts/:draft/undo', teamAuth, withLead(async (req, res, rec) => {
    const x = book().drafts.find((y) => y.id === req.params.draft && y.lead === rec.id);
    if (!x || !['used', 'done'].includes(x.state)) return res.status(409).json({ error: 'There is nothing to take back here.' });
    if (!canUndo(x, rec)) return res.status(409).json({ error: x.task === 'follow-up' ? 'The next step was changed or done since. Set it by hand.' : `This cannot be taken back. ${actionFor(x.task)?.undo || ''}`.trim() });
    let cur;
    try {
      cur = await leads.change(rec.id, (r) => {
        if (x.task === 'sort') r.activity = (r.activity || []).filter((a) => a.ai?.draft !== x.id);
        else if (r.nextStep?.draft === x.id) { delete r.nextStep; r.activity = [...(r.activity || []), { id: `act_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`, at: iso(), type: 'step', by: who(req.user), text: 'The next step was taken back' }].slice(-200); }
      });
    } catch (e) { return down(res, e); }
    if (!cur) return res.status(404).json({ error: 'Enquiry not found.' });
    const d = book(), y = d.drafts.find((z) => z.id === x.id);
    if (y) { Object.assign(y, { state: 'undone', undoneBy: who(req.user), undoneAt: iso() }); delete y.answer; Object.assign(scoreOf(d, y.task, y.line), { row: 0 }).undone++; saveBook(d); }
    audit('ai_draft_undone', req, { by: req.user.id, task: x.task, line: x.line, inquiry: rec.id });
    return answerWith(req, res, cur);
  }));
  const canUndo = (x, rec) => (x.task === 'sort' ? (rec.activity || []).some((a) => a.ai?.draft === x.id) : x.task === 'follow-up' && rec.nextStep?.draft === x.id);

  /* ---------------- the manager's page ---------------- */

  const boss = roleAuth(['manager'], 'The AI worker is steered by a manager.');
  const stateNow = (s) => (!s.running ? 'stopped' : !workerKeys().length ? 'none' : s.paused ? 'paused' : 'working');
  const about = (rec) => ({ id: rec.id, client: rec.company || rec.name || 'A client', product: rec.product || '', reference: referenceOf(rec), line: lineOf(rec), arrived: rec.addedAt || rec.createdAt });
  const tasksOf = (s, d) => Object.fromEntries(LINES.map((line) => [line, TASK_IDS.map((task) => {
    const fence = fenceOf(task, line, s2fence(s)), score = { same: 0, corrected: 0, refused: 0, itself: 0, undone: 0, row: 0, ...(d.score[`${task}:${line}`] || {}) }, level = chosen(s, task, line);
    return { id: task, name: TASKS[task].name, does: TASKS[task].does, level: levelOf(s, task, line), highest: fence.level, why: fence.why, score, offer: offerOf(task, line, level, s2fence(s), score.row) };
  })]));

  app.get('/api/team/manager/ai-worker', boss, safe(async (req, res) => {
    let list;
    try { list = await leads.all(); } catch (e) { return down(res, e); }
    const s = settings(), d = book(), byId = new Map(list.map((l) => [l.id, l])), today = dayKey();
    const shown = d.drafts.filter((x) => x.lead && byId.has(x.lead)).map((x) => [x, show(x, byId.get(x.lead), req.user, s)]).filter(([, v]) => v);
    const did = d.drafts.filter((x) => x.lead && x.doneAt && dayKey(x.doneAt) === today && byId.has(x.lead)).sort((a, b) => (a.doneAt < b.doneAt ? 1 : -1));
    res.set('Cache-Control', 'no-store');
    res.json({
      state: stateNow(s), stoppedAt: s.stoppedAt, offerAfter: OFFER_AFTER, never: NEVER, tasks: tasksOf(s, d),
      waiting: shown.filter(([, v]) => v.level !== 'suggest').sort(([a], [b]) => (a.at < b.at ? -1 : 1)).map(([x, v]) => ({ ...v, lead: about(byId.get(x.lead)) })),
      suggested: shown.filter(([, v]) => v.level === 'suggest').length,
      summaries: d.drafts.filter((x) => x.task === 'summary' && x.day === today && x.state === 'waiting' && levelOf(s, 'summary', x.line) !== 'off' && !namesAccount(x, null)).map((x) => ({ id: x.id, line: x.line, at: x.at, lines: x.answer.lines.map((t) => withNames(t, null, req.user)), problems: problemsIn(x.answer.lines.join('\n'), { ...checks(), rec: {} }) })),
      today: did.map((x) => ({ id: x.id, task: x.task, what: actionFor(x.task)?.name || TASKS[x.task].name, state: x.state, as: x.as || '', by: x.by || null, at: x.doneAt, undoneBy: x.undoneBy || null, undo: actionFor(x.task)?.undo || '', canUndo: ['used', 'done'].includes(x.state) && canUndo(x, byId.get(x.lead)), lead: about(byId.get(x.lead)) })),
    });
  }));

  app.post('/api/team/manager/ai-worker', boss, safe(async (req, res) => {
    const b = req.body && typeof req.body === 'object' ? req.body : {}, s = settings(), d = book();
    if (b.pause !== undefined) {
      if (typeof b.pause !== 'boolean') return res.status(400).json({ error: 'Pause it, or let it go on.' });
      if (b.pause !== s.paused) {
        s.paused = b.pause;
        changed(s, req.user.name, b.pause ? 'Paused the AI worker. What waits stays.' : 'Let the AI worker go on');
        audit(b.pause ? 'ai_worker_paused' : 'ai_worker_resumed', req, { by: req.user.id });
      }
    } else {
      const { task, line, level } = b;
      if (!isKey(TASKS, task) || !LINES.includes(line) || !isLevel(level)) return res.status(400).json({ error: 'Choose a task, a line and a level.' });
      const fence = fenceOf(task, line, s2fence(s));
      if (lower(level, fence.level) !== level) return res.status(400).json({ error: `"${LEVEL_NAME[level]}" is not possible here. ${fence.why}` });
      if (level !== chosen(s, task, line)) {
        if (level === 'off') delete s.levels[`${task}:${line}`]; else s.levels[`${task}:${line}`] = level;
        changed(s, req.user.name, `"${TASKS[task].name}", ${LINE_NAME[line]}: ${LEVEL_NAME[level]}`);
        // a new level starts counting again, and Off ends the work that was handed out
        scoreOf(d, task, line).row = 0;
        if (level === 'off') d.jobs = d.jobs.filter((j) => j.task !== task || j.line !== line);
        if (!saveBook(d)) return res.status(500).json({ error: 'It could not be saved. Try again.' });
        audit('ai_worker_level', req, { by: req.user.id, task: TASKS[task].name, line: LINE_NAME[line], level: LEVEL_NAME[level] });
      }
    }
    if (!saveSettings(s)) return res.status(500).json({ error: 'It could not be saved. Try again.' });
    res.json({ success: true, state: stateNow(s), tasks: tasksOf(s, d) });
  }));

  app.post('/api/team/manager/ai-worker/no/:draft', boss, (req, res) => {
    const d = book(), x = d.drafts.find((y) => y.id === req.params.draft && y.task === 'summary' && y.state === 'waiting');
    if (!x) return res.status(409).json({ error: 'This summary was put aside already.' });
    putAside(x, req.user);
    Object.assign(scoreOf(d, 'summary', x.line), { row: 0 }).refused++;
    if (!saveBook(d)) return res.status(500).json({ error: 'It could not be saved. Try again.' });
    res.json({ success: true });
  });

  /* ---------------- the admin's page: numbers and settings, never an enquiry or a draft ---------------- */

  function adminView(s = settings(), d = book()) {
    const days = Object.keys(d.days).sort().slice(-7);
    return {
      state: stateNow(s), running: s.running, paused: s.paused, startedAt: s.startedAt, stoppedAt: s.stoppedAt,
      most: s.most, see: s.see, sees: Object.fromEntries(Object.entries(SEES).map(([k, [name, says]]) => [k, { name, says, neededBy: TASK_IDS.filter((t) => TASKS[t].needs.includes(k)).map((t) => TASKS[t].name) }])),
      limits: s.limits, limitsOf: LIMITS, levels: LEVELS.map((id) => ({ id, name: LEVEL_NAME[id] })), keys: workerKeys(),
      today: { jobs: 0, answers: 0, ...(d.days[dayKey()] || {}) }, week: days.reduce((n, k) => ({ jobs: n.jobs + (d.days[k].jobs || 0), answers: n.answers + (d.days[k].answers || 0) }), { jobs: 0, answers: 0 }),
      changes: s.changes.slice(0, 30), log: d.log.slice(0, 30).map((l) => ({ ...l, task: TASKS[l.task]?.name || l.task, line: LINE_NAME[l.line] || l.line })), never: NEVER,
    };
  }
  app.get('/api/admin/ai-worker', adminAuth, (req, res) => { res.set('Cache-Control', 'no-store'); res.json(adminView()); });

  app.post('/api/admin/ai-worker', adminAuth, (req, res) => {
    const b = req.body && typeof req.body === 'object' ? req.body : {}, s = settings(), d = book();
    const by = 'The admin', fail = (error, field) => res.status(400).json({ error, ...(field && { field }) });
    const said = [];
    if (b.stop === true) {
      // first the door, then the rest: whatever fails after this, the worker is out
      const was = s.running;
      s.running = false; s.stoppedAt = iso();
      if (was) changed(s, by, 'Stopped the AI worker. Its keys open nothing.');
      if (!saveSettings(s)) return res.status(500).json({ error: 'It could not be stopped. Try again, or remove its keys below.' });
      d.jobs = []; saveBook(d);
      audit('ai_worker_stopped', req);
      return res.json(adminView());
    }
    if (b.start === true) {
      if (!s.running) { s.running = true; s.startedAt = iso(); changed(s, by, 'Started the AI worker'); audit('ai_worker_started', req); }
    } else if (b.see !== undefined) {
      if (!b.see || typeof b.see !== 'object' || Array.isArray(b.see) || !Object.keys(b.see).length || Object.entries(b.see).some(([k, v]) => !isKey(SEES, k) || typeof v !== 'boolean')) return fail('Say what it may see, on or off.', 'see');
      for (const [k, v] of Object.entries(b.see)) if (s.see[k] !== v) { s.see[k] = v; said.push(`${v ? 'Lets' : 'No longer lets'} it see: ${SEES[k][0].replace(/^./, (c) => c.toLowerCase())}`); }
    } else if (b.most !== undefined) {
      if (!isLevel(b.most)) return fail('Choose the highest level.', 'most');
      if (b.most !== s.most) { s.most = b.most; said.push(`The highest level: ${LEVEL_NAME[b.most]}`); }
    } else if (b.limits !== undefined) {
      for (const [k, l] of Object.entries(LIMITS)) {
        const v = b.limits?.[k];
        if (v === undefined) continue;
        if (!Number.isInteger(v) || v < l.least || v > l.most) return fail(`${l.name}: a whole number from ${l.least} to ${l.most}.`, k);
        if (s.limits[k] !== v) { s.limits[k] = v; said.push(`${l.name}: ${v}`); }
      }
    } else return fail('Say what to change.');
    for (const what of said) { changed(s, by, what); audit('ai_worker_fence', req, { what }); }
    // the fence came nearer: what the manager had chosen above it goes down with it, and does not come back by itself
    if (said.length) for (const [k, level] of Object.entries(s.levels)) {
      const [task, line] = k.split(':'), now = levelNow(task, line, level, s2fence(s));
      if (now === level) continue;
      if (now === 'off') delete s.levels[k]; else s.levels[k] = now;
      changed(s, by, `"${TASKS[task].name}", ${LINE_NAME[line]}, went down to ${LEVEL_NAME[now]} with that`);
      d.jobs = d.jobs.filter((j) => now !== 'off' || j.task !== task || j.line !== line);
    }
    if (!saveSettings(s) || !saveBook(d)) return res.status(500).json({ error: 'It could not be saved. Try again.' });
    res.json(adminView());
  });

  return { aiOn, takeDraft: take, forgetLead: forget, sweep };
}
