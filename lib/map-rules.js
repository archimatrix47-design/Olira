// The rules of a request's map (WO-39): its steps, who does each, the documents each needs, and what
// is missing. Pure, without Node: the server (lib/request-map.js, lib/workspace.js, lib/work-moves.js),
// Follow-ups (lib/follow-rules.js), the staff screens and the tests all read the same rules here.
//
// A pattern is a list of steps, one list for exports and one for packaging (request-patterns.json).
//   { id, name, who, days, docs: ['Bank slip'], after: 'above' | [ids], tick?, pay? }
// A map is a COPY of a pattern on one enquiry, made the moment it starts (rec.map); changing the
// pattern never changes it. A step of a map also has:
//   state   todo | work | client | done | skip, with at and by (whoever set it) and a reason for skip
//   docs    [{ id, name, file? (a file of this enquiry) | note? (in words) | quote? (its number), at, by }]
//   money   { amount, currency, on } where the step is a payment: fields, so accounting can read them
// The map keeps its own history (map.log), drawn in the enquiry's timeline: the timeline itself holds
// 200 lines, and 20 steps would push the first contact with the buyer out of it.
import { addWorkDays, DEFAULT_WEEK } from './working-time.js';
import { staffDate, isDay, isKey, dayKey } from './format.js';
import { sentQuote, unsentQuote, sentOf, closedAt, lineOfLead } from './lead-rules.js';
import { CURRENCIES, money as cash } from './quote-rules.js';

export const LIMITS = { steps: 20, docs: 6, name: 60, word: 40, days: 120, reason: 200, note: 200, log: 400 };
export const STATES = { todo: 'Not started', work: 'In work', client: 'Waiting for the client', done: 'Done', skip: 'Not needed' };
/** What the website can see by itself, and so tick. */
export const TICKS = { quote: 'the quote is sent', won: 'the order is won', message: 'a call or message to the client is logged' };
/** A step that is a payment asks for the amount, the currency and the day. */
export const PAYS = { deposit: 'Deposit received', paid: 'Paid in full' };
export const ROLE_WORDS = ['Press', 'Driver', 'Accountant', 'Designer', 'Warehouse'];
export const PATTERN_NAME = { agri: 'Exports', pack: 'Packaging' };
/** What the website does by itself is written as its own. */
export const SITE = Object.freeze({ id: 'site', name: 'The website' });
const OPEN = ['new', 'read', 'contacted', 'quoted'];
const UNDO_MINUTES = 10;

const at = (v) => Date.parse(v);
const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const day = (t) => staffDate(t, { year: dayKey(t).slice(0, 4) !== dayKey().slice(0, 4) });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ---------------- the steps, checked ---------------- */

/** Who does a step: { kind: 'holder' } (whoever holds the request), 'client', 'role' with a word, or 'person' with their id. */
export function cleanWho(w, people = []) {
  if (!w || w.kind === 'holder') return { who: { kind: 'holder' } };
  if (w.kind === 'client') return { who: { kind: 'client' } };
  if (w.kind === 'role') { const name = text(w.name, LIMITS.word); return name ? { who: { kind: 'role', name } } : { error: 'Write who does it in a word, for example Press or Driver.' }; }
  if (w.kind === 'person') { const m = people.find((x) => x.id === w.id); return m ? { who: { kind: 'person', id: m.id, name: m.name } } : { error: 'Choose an active person of this line, or a manager.' }; }
  return { error: 'Choose who does this step.' };
}
/** Working days for a step: a whole number, or null for no day at all. */
export function cleanDays(v) {
  if (v === null || v === undefined || v === '') return { days: null };
  const n = typeof v === 'string' ? Number(v) : v;
  return Number.isInteger(n) && n >= 0 && n <= LIMITS.days ? { days: n } : { error: `Working days: a whole number from 0 to ${LIMITS.days}, or empty.` };
}
/** The documents a step needs, by name: each once. */
export function cleanDocs(list) {
  const docs = [...new Set((Array.isArray(list) ? list : []).map((d) => text(d, LIMITS.name + 1)).filter(Boolean))];
  if (docs.length > LIMITS.docs) return { error: `A step can need up to ${LIMITS.docs} documents.` };
  return docs.some((d) => d.length > LIMITS.name) ? { error: `The name of a document can have up to ${LIMITS.name} letters.` } : { docs };
}

/** What each step waits for, as ids: { id: [ids] }. 'above' is the step above it in the list. */
export const waitsFor = (steps) => Object.fromEntries(steps.map((s, i) => [s.id, Array.isArray(s.after) ? s.after : i ? [steps[i - 1].id] : []]));
/** The names of the steps that wait for themselves, in order: ['Deposit', 'Printing', 'Deposit'], or null. */
export function circleIn(steps) {
  const waits = waitsFor(steps), name = new Map(steps.map((s) => [s.id, s.name])), seen = new Map();
  const walk = (id, path) => {
    if (seen.get(id) === 'on') return [...path.slice(path.indexOf(id)), id].map((x) => name.get(x));
    if (seen.has(id)) return null;
    seen.set(id, 'on');
    for (const b of waits[id] || []) { const c = walk(b, [...path, id]); if (c) return c; }
    seen.set(id, 'off');
    return null;
  };
  for (const s of steps) { const c = walk(s.id, []); if (c) return c; }
  return null;
}
/** The steps in an order that can be followed: what a step waits for stands before it, otherwise as listed. */
export function inOrder(steps) {
  const waits = waitsFor(steps), left = [...steps], out = [], placed = new Set();
  while (left.length) {
    const k = Math.max(0, left.findIndex((s) => waits[s.id].every((x) => placed.has(x)))); // a circle never gets here (circleIn)
    const [s] = left.splice(k, 1);
    placed.add(s.id); out.push(s);
  }
  return out;
}

/**
 * The steps of a pattern as the editor sends them, checked: { steps }, or { error, step (its place) }.
 * people: who may do a step (active, of the line, and the managers). known: the ids this pattern has
 * already; newId() makes a random one for a new step, so an id is never used twice.
 */
export function cleanSteps(list, { people = [], known = [], newId }) {
  if (!Array.isArray(list) || !list.length) return { error: 'A map needs at least one step.', step: 0 };
  if (list.length > LIMITS.steps) return { error: `A map can have up to ${LIMITS.steps} steps.`, step: LIMITS.steps };
  const ids = new Map();
  for (const [i, s] of list.entries()) {
    const key = typeof s?.id === 'string' ? s.id : `row-${i}`;
    if (ids.has(key)) return { error: 'Two steps have the same number inside. Load the pattern again.', step: i };
    ids.set(key, known.includes(key) ? key : newId());
  }
  const steps = [];
  for (const [i, s] of list.entries()) {
    const no = (error) => ({ error: `Step ${i + 1}${text(s?.name, 30) ? `, "${text(s.name, 30)}"` : ''}: ${error}`, step: i });
    const name = text(s?.name, LIMITS.name + 1);
    if (!name) return no('give it a name.');
    if (name.length > LIMITS.name) return no(`a name can have up to ${LIMITS.name} letters.`);
    if (steps.some((x) => x.name.toLowerCase() === name.toLowerCase())) return no('another step has this name already.');
    const w = cleanWho(s.who, people), d = cleanDays(s.days), docs = cleanDocs(s.docs);
    const bad = w.error || d.error || docs.error;
    if (bad) return no(bad.charAt(0).toLowerCase() + bad.slice(1));
    let after = 'above';
    if (Array.isArray(s.after)) {
      after = [...new Set(s.after)].map((x) => ids.get(x));
      if (after.some((x) => !x)) return no('a step it waits for is no longer in the list.');
    }
    if (s.tick && !isKey(TICKS, s.tick)) return no('choose what the website may tick.');
    if (s.pay && !isKey(PAYS, s.pay)) return no('choose which payment it is.');
    steps.push({ id: ids.get(typeof s.id === 'string' ? s.id : `row-${i}`), name, who: w.who, days: d.days, docs: docs.docs, after, ...(s.tick && { tick: s.tick }), ...(s.pay && { pay: s.pay }) });
  }
  const circle = circleIn(steps);
  if (circle) return { error: `A step cannot wait for itself: ${circle.join(' waits for ')}. Change what one of them comes after.`, step: steps.findIndex((s) => s.name === circle[0]) };
  return { steps };
}

/* ---------------- one map ---------------- */

/** The map a pattern starts, as a copy: nothing in it points back at the pattern. */
export function mapFrom(steps, { line, by = SITE, now = Date.now(), newId, people = null }) {
  const waits = waitsFor(steps), iso = new Date(now).toISOString();
  // someone who left since the pattern was made is not given a step: it falls to whoever holds the request
  const who = (w) => (w.kind === 'person' && people && !people.some((m) => m.id === w.id) ? { kind: 'holder' } : { ...w });
  return {
    line, at: iso, by, rev: 0, log: [],
    steps: inOrder(steps).map((s) => ({ id: s.id, name: s.name, who: who(s.who), days: s.days, docs: s.docs.map((name) => ({ id: newId(), name })), after: [...waits[s.id]], ...(s.tick && { tick: s.tick }), ...(s.pay && { pay: s.pay }), state: 'todo' })),
  };
}

export const isClosed = (s) => s.state === 'done' || s.state === 'skip';
export const hasDoc = (d) => !!(d.file || d.note || d.quote);
export const missingDocs = (s) => s.docs.filter((d) => !hasDoc(d));
export const stepOf = (map, id) => map?.steps.find((s) => s.id === id) || null;
/**
 * The steps in front of this one, and behind one that is not needed the ones in front of that, each once:
 * 20 steps that all wait for each other took seconds before (white-hat SEC-16, 27 Dec 2026).
 */
function inFront(map, s) {
  const seen = new Set(), out = [];
  const look = (x) => { for (const id of x.after) { const b = seen.has(id) ? null : stepOf(map, id); seen.add(id); if (!b) continue; out.push(b); if (b.state === 'skip') look(b); } };
  look(s);
  return out;
}
/** The steps in front of this one that are not done yet; behind one that is not needed, the ones in front of that. */
export function stillBefore(map, s) {
  const open = [];
  for (const x of inFront(map, s)) if (!isClosed(x)) open.push(x);
  return open;
}
/** A step whose turn it is: not done, and everything in front of it is. */
export const isReady = (map, s) => !isClosed(s) && !stillBefore(map, s).length;
/** A map with something left to do. */
export const mapOpen = (rec) => Array.isArray(rec?.map?.steps) && rec.map.steps.some((s) => !isClosed(s));
/** A map that is being worked: on an open enquiry or a won order; lost and archived ones rest. A request that has one is never thrown away to make room (lib/lead-store.js). */
export const mapRuns = (rec) => mapOpen(rec) && (OPEN.includes(rec.status) || rec.status === 'won');

/** Since when it is this step's turn (ms): the last of the steps in front of it, or the start of the map. */
const turnSince = (map, s) => Math.max(at(map.at), ...inFront(map, s).map((x) => at(x.at)).filter(Number.isFinite));
/** The state to show. A step of the client whose turn it is waits for the client without anyone saying so. */
export const stateOf = (map, s) => (s.state === 'todo' && s.who.kind === 'client' && isReady(map, s) ? 'client' : s.state);
export const sinceOf = (map, s) => (s.state === 'todo' ? turnSince(map, s) : at(s.at));
/** When a step should be ready (ms): its working days from when its turn came, or from when it was started early. null: no day. */
export function stepDue(map, s, week = DEFAULT_WEEK) {
  if (isClosed(s) || s.days === null || s.days === undefined) return null;
  if (isReady(map, s)) return addWorkDays(turnSince(map, s), s.days, week);
  return s.state === 'todo' ? null : addWorkDays(at(s.at), s.days, week);
}

/** Who looks after the request: its holder, unless they left since (a won order keeps their name, for the figures). */
export const keeperOf = (rec) => (rec?.assignee && rec.map?.left !== rec.assignee.id ? rec.assignee : null);
/** Who a step waits on, in words. */
export const whoIs = (rec, s) => (s.who.kind === 'client' ? 'Client' : s.who.kind === 'holder' ? keeperOf(rec)?.name || 'Nobody yet' : s.who.name);
/** Whose list a step is in: its person, otherwise whoever holds the request (they ask the client, the press, the driver). null: nobody. */
export const staffFor = (rec, s) => (s.who.kind === 'person' ? s.who.id : keeperOf(rec)?.id || null);

/** Who may give a step to someone else: a manager, whoever does it now or holds the request, and anyone of the line while nobody does. user: { id, role }. One rule for "Send" and for "Who does it" (white-hat SEC-15). */
export const mayPass = (rec, s, user) => user.role === 'manager' || [null, user.id].includes(staffFor(rec, s)) || keeperOf(rec)?.id === user.id;
export const passRefusal = (rec, s) => { const keeper = keeperOf(rec)?.name, does = s.who.kind === 'person' ? s.who.name : null; return `${does && does !== keeper ? `${does} does this step${keeper ? ` and ${keeper} holds the request` : ''}` : `${keeper || 'Nobody'} holds this request`}. Ask ${does && keeper && does !== keeper ? 'one of them' : 'them'}, or the manager, to give the step to someone else.`; };
export const sameWho = (a, b) => a.kind === b.kind && (a.id || '') === (b.id || '') && (a.kind !== 'role' || a.name === b.name);

/** "4 of 9 steps done" as numbers. A step that is not needed is left out of both. */
export function progressOf(map) {
  const skipped = map.steps.filter((s) => s.state === 'skip').length, of = map.steps.length - skipped;
  return { done: map.steps.filter((s) => s.state === 'done').length, of, skipped };
}
/** The steps whose turn it is, in order. */
export const nextSteps = (map) => map.steps.filter((s) => isReady(map, s));
/** "Deposit, waiting for the client since Tue 15 Dec". */
export function nextText(map, s = nextSteps(map)[0]) {
  if (!s) return '';
  const state = stateOf(map, s), since = staffDate(sinceOf(map, s), { weekday: true, year: false });
  return `${s.name}${state === 'client' ? `, waiting for the client since ${since}` : state === 'work' ? `, in work since ${since}` : ''}`;
}
/** "4 of 9 steps done. Next: Deposit, waiting for the client since Tue 15 Dec." */
export function headline(map) {
  const p = progressOf(map), next = nextSteps(map);
  const skip = p.skipped ? ` ${p.skipped} not needed.` : '';
  if (!next.length) return `All ${p.of} ${p.of === 1 ? 'step' : 'steps'} done.${skip}`;
  return `${p.done} of ${p.of} steps done.${skip} Next: ${nextText(map)}${next.length > 1 ? `; also ${next.slice(1).map((s) => s.name).join(', ')}` : ''}.`;
}

/** What one step waits for in Follow-ups and the morning email: [{ step, label, due, owner }], the steps with a day whose turn it is or that were started. */
export function stepsDue(rec, week = DEFAULT_WEEK) {
  if (!mapRuns(rec)) return [];
  return rec.map.steps.map((s) => ({ s, due: stepDue(rec.map, s, week) })).filter((x) => x.due !== null).map(({ s, due }) => {
    const state = stateOf(rec.map, s), miss = missingDocs(s);
    const more = [state === 'client' ? 'waiting for the client' : s.who.kind === 'role' ? s.who.name : null, miss.length ? `${miss.map((d) => d.name).join(', ')} missing` : null].filter(Boolean);
    return { step: s.id, label: `Step: ${s.name}${more.length ? ` (${more.join('; ')})` : ''}`, due, owner: staffFor(rec, s) };
  });
}

/* ---------------- changing a map ---------------- */

/** One line in the map's history: what it is about, what happened, who. */
export function logLine(map, { by, title, text: more, ...rest }, now = Date.now()) {
  map.rev = (map.rev || 0) + 1;
  map.log.push({ n: map.rev, at: new Date(now).toISOString(), by, title, ...(more && { text: more }), ...rest });
  if (map.log.length > LIMITS.log) map.log.splice(0, map.log.length - LIMITS.log);
}
const refuse = (error, more = {}) => ({ error, ...more });

/** The amount of a payment step, checked: { money } or { error, field }. */
export function cleanMoney(m, now = Date.now()) {
  const n = ['number', 'string'].includes(typeof m?.amount) ? Math.round(Number(m.amount) * 100) / 100 : NaN;
  if (!m || m.amount === '' || m.amount === null || !(n > 0 && n <= 1e12)) return refuse('Enter the amount that was received.', { field: 'amount' });
  if (!CURRENCIES.includes(m.currency)) return refuse('Choose the currency.', { field: 'currency' });
  if (!isDay(m.on) || m.on < '2020-01-01') return refuse('Give the day the money came in.', { field: 'on' });
  if (m.on > dayKey(now)) return refuse('That day is still to come. Give the day the money came in.', { field: 'on' });
  return { money: { amount: n, currency: m.currency, on: m.on } };
}
const moneyWords = (m) => `${cash(m.currency, m.amount)}, ${staffDate(`${m.on}T09:00:00Z`)}`;

/**
 * A person sets the state of a step. "Done" needs its documents; a step may be done before the one in
 * front of it when they say so (anyway). Returns {} or { error, code }.
 */
export function setState(rec, s, { state, reason, money, anyway }, by, now = Date.now()) {
  const map = rec.map, from = s.state;
  if (!isKey(STATES, state)) return refuse('Choose a state for this step.');
  const before = structuredClone(s);
  let kept = null, why = '';
  if (state === 'done') {
    const missing = missingDocs(s);
    if (missing.length) return refuse(`${missing.map((d) => d.name).join(' and ')} ${missing.length === 1 ? 'is' : 'are'} missing. Add ${missing.length === 1 ? 'it' : 'them'} first, or write a note where there is no file.`, { code: 'missing' });
    if (s.pay) { const m = cleanMoney(money, now); if (m.error) return refuse(m.error, { code: 'money', field: m.field }); kept = m.money; }
    const first = from === 'done' ? [] : stillBefore(map, s);
    if (first.length && anyway !== true) return refuse(`${first.map((x) => `"${x.name}"`).join(' and ')} ${first.length === 1 ? 'is' : 'are'} not done yet. Mark "${s.name}" done anyway?`, { code: 'before' });
  }
  if (state === 'skip') { why = text(reason, LIMITS.reason); if (!why) return refuse('Say why it is not needed.', { code: 'reason', field: 'reason' }); }
  if (state === from && same(kept, s.money ?? null) && why === (s.reason || '')) return { unchanged: true };
  const was = s.money;
  delete s.reason; delete s.money; delete s.site;
  Object.assign(s, { state, at: new Date(now).toISOString(), by }, kept && { money: kept }, why && { reason: why });
  s.hand = true; // a person decided: the website does not tick or untick it any more
  logLine(map, { by, step: s.id, from, to: state, title: `${s.name}: ${STATES[from]} to ${STATES[state]}`, text: [why, kept && moneyWords(kept), was && !kept && `${moneyWords(was)} taken back`].filter(Boolean).join('. ') }, now);
  map.last = { step: s.id, by: by.id, at: s.at, rev: map.rev, was: before };
  return {};
}
/** "Undo" for the last tick: by who made it, within ten minutes, while nothing else happened to the map. */
export function undoLast(map, by, now = Date.now()) {
  const u = map.last, s = u && stepOf(map, u.step);
  if (!s || u.by !== by.id) return refuse('There is no change of yours to undo on this map.');
  if (now - at(u.at) > UNDO_MINUTES * 60000) return refuse('That was more than ten minutes ago: set the step by hand.');
  if (map.rev !== u.rev) return refuse('Something else changed on this map since: set the step by hand.');
  const from = s.state;
  for (const k of Object.keys(s)) delete s[k];
  Object.assign(s, u.was);
  delete map.last;
  logLine(map, { by, step: s.id, from, to: s.state, title: `${s.name}: back to ${STATES[s.state]}`, text: 'Undone.' }, now);
  return {};
}

/** Put something in a document of a step: a file of this enquiry, or a note where there is no file. doc: null adds one the pattern did not ask for. */
export function fillDoc(rec, s, { doc, name, file, note }, by, { now = Date.now(), newId }) {
  const words = text(note, LIMITS.note);
  const f = file ? (rec.files || []).find((x) => x.id === file) : null;
  if (file && !f) return refuse('That file is not on this request.', { code: 'file' });
  if (!f && !words) return refuse('Choose a file, or write a note.');
  let d = doc ? s.docs.find((x) => x.id === doc) : null;
  if (doc && !d) return refuse('That document is no longer on this step.');
  if (!d) {
    if (s.docs.length >= LIMITS.docs) return refuse(`A step can hold up to ${LIMITS.docs} documents.`);
    d = { id: newId(), name: text(name, LIMITS.name) || (f ? f.name.replace(/\.[a-z0-9]{1,5}$/i, '').slice(0, LIMITS.name) : 'Note'), extra: true };
    s.docs.push(d);
  }
  delete d.file; delete d.note; delete d.quote;
  Object.assign(d, f ? { file: f.id } : { note: words }, { at: new Date(now).toISOString(), by });
  logLine(rec.map, { by, step: s.id, title: `${s.name}: ${d.name} added`, text: f ? f.name : words }, now);
  return { doc: d };
}
/** A document is gone (its file was removed, or it was the wrong one): it is missing again, and a step that was done is open again. */
export function emptyDoc(map, s, d, { by, why, now = Date.now() }) {
  delete d.file; delete d.note; delete d.quote; delete d.at; delete d.by;
  if (d.extra) s.docs = s.docs.filter((x) => x !== d);
  const opens = s.state === 'done' && !d.extra, from = s.state;
  if (opens) { delete s.money; delete s.site; Object.assign(s, { state: 'work', at: new Date(now).toISOString(), by, hand: true }); }
  logLine(map, { by, step: s.id, ...(opens && { from, to: 'work' }), title: `${s.name}: ${d.name} ${d.extra ? 'taken off' : 'is missing again'}`, text: `${why}${opens ? ' The step is open again.' : ''}` }, now);
}

/** The step a client's, press's or colleague's work sits in: who does it and in how many working days. */
export function setWork(rec, s, { who, days, name }, by, now = Date.now()) {
  const said = [];
  if (name && name !== s.name) { said.push(`called "${name}", was "${s.name}"`); s.name = name; }
  if (who && !same(who, s.who)) { const was = whoIs(rec, s); s.who = who; said.push(`${was} to ${whoIs(rec, s)}`); }
  if (days !== undefined && days !== s.days) { said.push(days === null ? 'no day' : `${days} working ${days === 1 ? 'day' : 'days'}, was ${s.days === null ? 'no day' : s.days}`); s.days = days; }
  if (!said.length) return { unchanged: true };
  logLine(rec.map, { by, step: s.id, title: `${s.name} changed`, text: said.join('; ') }, now);
  return {};
}
/** One more step on this request only, after one step (or first), and in front of what waited for that one. */
export function addStep(map, { name, who, days, docs, after }, by, { now = Date.now(), newId }) {
  if (map.steps.length >= LIMITS.steps) return refuse(`A map can have up to ${LIMITS.steps} steps.`);
  if (map.steps.some((s) => s.name.toLowerCase() === name.toLowerCase())) return refuse('Another step has this name already.', { field: 'name' });
  const front = after ? stepOf(map, after) : null;
  if (after && !front) return refuse('The step it comes after is no longer on this map.', { field: 'after' });
  const s = { id: newId(), name, who, days, docs: docs.map((d) => ({ id: newId(), name: d })), after: front ? [front.id] : [], state: 'todo', added: true };
  for (const x of map.steps) if (!isClosed(x) && (front ? x.after.includes(front.id) : !x.after.length)) x.after = front ? x.after.map((id) => (id === front.id ? s.id : id)) : [s.id];
  map.steps.splice(front ? map.steps.indexOf(front) + 1 : 0, 0, s);
  logLine(map, { by, step: s.id, title: `${name}: a new step on this request`, text: front ? `After ${front.name}.` : 'First.' }, now);
  return { step: s };
}
/** The open steps that are this person's to do, by name. */
export const stepsWith = (rec, id) => (rec?.map?.steps || []).filter((s) => !isClosed(s) && s.who.kind === 'person' && s.who.id === id);
/**
 * Someone who left or changed teams does no step any more: their open steps fall to whoever holds the
 * request. A won order they held keeps their name, but nobody looks after its map until it is handed
 * to someone. The names of the steps; [] when nothing changed.
 */
export function freeSteps(rec, member, { by, why, now = Date.now() }) {
  const freed = stepsWith(rec, member.id), alone = mapOpen(rec) && rec.assignee?.id === member.id && rec.map.left !== member.id;
  if (alone) { rec.map.left = member.id; if (!freed.length) logLine(rec.map, { by, title: 'Nobody looks after this map now', text: `${member.name}: ${why}.` }, now); }
  for (const s of freed) { s.who = { kind: 'holder' }; logLine(rec.map, { by, step: s.id, title: `${s.name}: nobody does it now`, text: `${member.name}: ${why}. It falls to whoever holds the request.` }, now); }
  return freed.map((s) => s.name);
}
/** The request goes to the other line: its map is put aside whole, and kept. */
export function putAside(rec, { by, why, now = Date.now() }) {
  if (!rec.map) return;
  logLine(rec.map, { by, title: 'The map was put aside', text: why }, now);
  delete rec.map.last;
  rec.maps = [...(Array.isArray(rec.maps) ? rec.maps : []), { ...rec.map, aside: new Date(now).toISOString() }].slice(-5);
  delete rec.map;
}

/* ---------------- what the website knows ---------------- */

/** When the thing this step asks for happened, as the enquiry says it (ms), or null. */
function factOf(rec, s) {
  if (s.tick === 'quote') { const q = sentQuote(rec); return q ? sentOf(rec, q).at : null; }
  if (s.tick === 'won') return rec.status === 'won' ? closedAt(rec) : null;
  return null;
}
/**
 * After anything happened to the enquiry: a file that is gone leaves its document missing, the quote
 * that was sent is the quote step's document, and the website ticks what it knows itself, when the
 * step's documents are there. It never unticks what a person ticked (noteOn says what changed); it
 * takes back only its own "the order is won" when the enquiry is open again. said: true when a call or
 * message to the client was just logged. by: who did what happened. Changes rec; true when it did.
 */
export function syncMap(rec, { by = SITE, now = Date.now(), said = false } = {}) {
  const map = rec?.map, rev = map?.rev;
  if (!Array.isArray(map?.steps)) return false;
  const have = new Set((rec.files || []).map((f) => f.id)), sent = sentQuote(rec);
  for (const s of map.steps) {
    for (const d of [...s.docs]) if (d.file && !have.has(d.file)) emptyDoc(map, s, d, { by, why: 'The file was removed from the request.', now });
    if (s.tick === 'quote' && sent && !s.hand) {
      const d = s.docs.find((x) => x.quote) || s.docs.find((x) => !hasDoc(x) && !x.extra);
      if (d && d.quote !== sent.number) { d.quote = sent.number; Object.assign(d, { at: new Date(now).toISOString(), by: SITE }); logLine(map, { by: SITE, step: s.id, title: `${s.name}: ${d.name} added`, text: `Quote ${sent.number}` }, now); }
    }
    if (s.tick === 'won' && s.site && s.state === 'done' && OPEN.includes(rec.status)) {
      Object.assign(s, { state: 'todo', at: new Date(now).toISOString(), by: SITE }); delete s.site;
      logLine(map, { by: SITE, step: s.id, from: 'done', to: 'todo', title: `${s.name}: Done to Not started`, text: 'The request is open again.' }, now);
    }
  }
  const tick = (s, when) => {
    const from = s.state;
    Object.assign(s, { state: 'done', at: new Date(when).toISOString(), by: SITE, site: true });
    logLine(map, { by: SITE, step: s.id, from, to: 'done', title: `${s.name}: ${STATES[from]} to Done`, text: `The website saw that ${TICKS[s.tick]}.` }, now);
  };
  for (const s of map.steps) { const f = !isClosed(s) && !s.hand && !missingDocs(s).length ? factOf(rec, s) : null; if (f) tick(s, f); }
  if (said) { const s = map.steps.find((x) => x.tick === 'message' && !x.hand && isReady(map, x) && !missingDocs(x).length); if (s) tick(s, now); }
  return map.rev !== rev;
}
/** What the website sees about a step that its state does not say, in a line, or ''. */
export function noteOn(rec, s) {
  if (s.state === 'done') {
    const newer = s.tick === 'quote' && unsentQuote(rec);
    if (newer) return `Quote ${newer.number} was saved since and is not sent.`;
    return s.tick === 'won' && OPEN.includes(rec.status) ? 'The request is not marked Won.' : '';
  }
  return !isClosed(s) && factOf(rec, s) && missingDocs(s).length ? `The website saw that ${TICKS[s.tick]}.` : '';
}
/** "Undo" of a change of stage: the map as it stood at rev, without the lines that came after. */
export function backTo(rec, rev) {
  if (rev === null) { delete rec.map; return; }
  syncMap(rec);
  rec.map.log = rec.map.log.filter((x) => x.n <= rev);
  rec.map.rev = rev;
}

/* ---------------- all requests in work ---------------- */

/** Money that came in on a map: [{ pay, amount, currency, on }]. */
export const moneyIn = (map) => (map?.steps || []).filter((s) => s.pay && s.state === 'done' && s.money).map((s) => ({ pay: s.pay, ...s.money }));
/** Won and not yet paid in full, as far as the maps say: a won order whose "paid" step is still open. */
export const notYetPaid = (list) => (list || []).filter((r) => r.status === 'won' && (r.map?.steps || []).some((s) => s.pay === 'paid' && !isClosed(s)));
/** Won orders that cannot say whether they are paid: no map, or a map without a step for the last payment. */
export const paymentUnknown = (list) => (list || []).filter((r) => r.status === 'won' && !(r.map?.steps || []).some((s) => s.pay === 'paid'));
/** Won orders without a map: from before the maps, or never started. */
export const wonWithoutMap = (list) => (list || []).filter((r) => r.status === 'won' && !r.map);

/** What the steps whose turn it is, or that were started, still need: [{ step, doc: its name }]. */
export const missingNow = (map) => map.steps.filter((s) => !isClosed(s) && (isReady(map, s) || s.state !== 'todo')).flatMap((s) => missingDocs(s).map((d) => ({ step: s, doc: d.name })));
/** "Bank slip is missing", "Mockup and The client's yes are missing", "Logo, Mockup and 2 more are missing"; '' when nothing is. */
export const missingText = (list) => (list.length ? `${list.slice(0, 2).map((m) => m.doc).join(list.length > 2 ? ', ' : ' and ')}${list.length > 2 ? ` and ${list.length - 2} more` : ''} ${list.length === 1 ? 'is' : 'are'} missing` : '');

/**
 * "Requests in work": [{ rec, line, next, late, due, missing, waiting, people }], the latest first, then
 * by the day the next thing is due, then those without a day, the longest running first.
 */
export function inWork(list, { now = Date.now(), week = DEFAULT_WEEK } = {}) {
  return (list || []).filter(mapRuns).map((rec) => {
    const next = nextSteps(rec.map), dues = stepsDue(rec, week).map((d) => d.due), due = dues.length ? Math.min(...dues) : null;
    const going = rec.map.steps.filter((s) => !isClosed(s) && (isReady(rec.map, s) || s.state !== 'todo'));
    return {
      rec, line: lineOfLead(rec), next, due, late: due !== null && now > due,
      missing: missingNow(rec.map),
      waiting: going.some((s) => stateOf(rec.map, s) === 'client'),
      people: [...new Set(rec.map.steps.filter((s) => !isClosed(s)).map((s) => staffFor(rec, s)).concat(keeperOf(rec)?.id || null))].filter(Boolean),
    };
  }).sort((a, b) => b.late - a.late || (a.due ?? Infinity) - (b.due ?? Infinity) || at(a.rec.map.at) - at(b.rec.map.at) || 0);
}
/** The end of this week (ms): Sunday midnight in Addis Ababa. */
export function weekEnd(now = Date.now()) {
  const today = dayKey(now), weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday 0
  return Date.parse(`${today}T00:00:00+03:00`) + (7 - weekday) * 86400000;
}
/** The requests in work with a step whose day falls this week, the late ones too. */
export const dueThisWeek = (list, { now = Date.now(), week = DEFAULT_WEEK } = {}) => inWork(list, { now, week }).filter((r) => r.due !== null && r.due < weekEnd(now));
/** The day a step was closed or is due, as the screens write it. */
export const dayWords = day;
