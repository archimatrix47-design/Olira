// Who is signed in to the workspace, and the enquiries loaded for them: a
// team member's line, or both lines for a manager.
import { api } from '../admin/api.js';
import { STAGES, firstContactAt, unsentQuote, unsentOf, reorderOf, CONTACT_TYPES } from '../../../lib/lead-rules.js';
import { dayKey, dayStart } from '../../../lib/format.js';

// line: 'agri' | 'pack' | 'manager'. oversees: a manager, who works both lines.
export const session = { user: null, members: [], line: 'agri', oversees: false };
export const OPEN = ['new', 'read', 'contacted', 'quoted'];
export const CLOSED = ['won', 'lost', 'archived'];
export const LINE_NAME = { agri: 'agriculture', pack: 'packaging' };
export const LINE_LABEL = { agri: 'Agriculture', pack: 'Packaging' };
/** The business line of an enquiry. The server sends it with every enquiry. */
export const lineOf = (l) => (l?.line === 'pack' || l?.line === 'agri' ? l.line : session.line === 'pack' ? 'pack' : 'agri');

let cache = null, loading = null;
export async function leads(force = false) {
  if (cache && !force) return cache;
  if (!loading || force) {
    // a manager gets both lines; the server ignores the line for anyone else
    const url = session.oversees ? '/api/team/inquiries' : `/api/team/inquiries?line=${session.line}`;
    loading = api(url).then((r) => { cache = Array.isArray(r.inquiries) ? r.inquiries : []; loading = null; return cache; })
      .catch((e) => { loading = null; throw e; });
  }
  return loading;
}
/** Replace one enquiry in the cache after the server returned it. */
export function putLead(rec) {
  if (!cache) return;
  const i = cache.findIndex((x) => x.id === rec.id);
  if (i >= 0) cache[i] = rec; else cache.unshift(rec);
}
/** Take one enquiry out of the cache after a manager deleted it. */
export function dropLead(id) {
  if (cache) cache = cache.filter((x) => x.id !== id);
}
export const isMine = (l) => !!session.user && l.assignee?.id === session.user.id;
/** Open and nobody has accepted it: the one definition behind every "To accept" count. */
export const toAccept = (l) => OPEN.includes(l.status) && !l.assignee;
export const stageName = (id) => STAGES.find((s) => s.id === id)?.label || id;
/** Active people who can hold an enquiry of this line. */
export const teamOf = (line) => session.members.filter((m) => m.role === line);

const WORK_TYPES = new Set(['reply', 'call', 'whatsapp', 'email', 'meeting', 'quote', 'quote-sent', 'accepted', 'first']);
/** When the enquiry was last actually worked on: a reply, call, quote or stage change. */
export function lastTouch(l) {
  const times = [Date.parse(l.createdAt)];
  for (const a of l.activity || []) if (WORK_TYPES.has(a.type)) times.push(Date.parse(a.at));
  for (const x of l.history || []) times.push(Date.parse(x.at));
  return Math.max(...times.filter(Number.isFinite));
}
/** The buyer has heard from us (lib/lead-rules.js): accepting or saving a quote is not contact. */
export const hasContact = (l) => firstContactAt(l) !== null;
const H = 3600000;

/** Saved quotes that were not sent, on the enquiries this person follows up: also the ones saved just now. */
export const savedQuotes = (list) => unsentOf(list).filter((l) => session.oversees || !l.assignee || isMine(l));
/** Won orders whose buyer is likely to order again about now, from the day the team gave: shown in Follow-ups until it is copied as a new quote. */
export function reordersDue(list, now = Date.now()) {
  const today = dayKey(now);
  return list.filter((l) => { const r = reorderOf(l); return r && !r.copied && r.on <= today && (session.oversees || !l.assignee || isMine(l)); })
    .map((l) => ({ lead: l, kind: 'reorder', label: 'Likely to order again', due: dayStart(l.outcome.reorder.on) })).sort((a, b) => a.due - b.due);
}
/** How many lines Follow-ups has for this person. */
export const followupCount = (list) => followupsOf(list).length + reordersDue(list).length;
/** The last "Called, no answer", when nobody was reached after it; or null. */
export function unanswered(l) {
  const acts = (l.activity || []).filter((a) => a.type === 'noanswer' || CONTACT_TYPES.has(a.type));
  const last = acts.reduce((x, a) => (!x || Date.parse(a.at) >= Date.parse(x.at) ? a : x), null);
  return last?.type === 'noanswer' ? last : null;
}
/** Follow-up rules for open enquiries: what is waiting on the team, most urgent first. */
export function followupsOf(list, now = Date.now()) {
  const out = [];
  for (const l of list) {
    if (!OPEN.includes(l.status)) continue;
    if (!session.oversees && l.assignee && !isMine(l)) continue;
    const age = now - Date.parse(l.createdAt), quiet = now - lastTouch(l);
    const saved = unsentQuote(l);
    // whatever the stage: the buyer is waiting for a quote that is ready
    if (saved) { const at = Date.parse(saved.at) + 24 * H; if (!(now < at)) out.push({ lead: l, kind: 'saved', label: 'Quote saved, not sent', due: Number.isFinite(at) ? at : now }); }
    // a call nobody answered (SX-7): try again from the next day, until someone reaches them
    else if (unanswered(l)) { const at = dayStart(dayKey(Date.parse(unanswered(l).at) + 24 * H)); if (now >= at) out.push({ lead: l, kind: 'retry', label: 'Called, no answer: try again', due: at }); }
    // what was promised to the client, on its day; until then the fixed rules wait (WO-14)
    else if (l.nextStep?.on) { if (l.nextStep.on <= dayKey(now)) out.push({ lead: l, kind: 'step', label: `Promised: ${l.nextStep.text || 'get back to the client'}`, due: dayStart(l.nextStep.on) }); }
    else if (l.status === 'new' && age > 4 * H) out.push({ lead: l, kind: 'accept', label: 'Waiting to be accepted', due: Date.parse(l.createdAt) + 4 * H });
    else if (l.status === 'read' && !hasContact(l) && quiet > 24 * H) out.push({ lead: l, kind: 'contact', label: 'Accepted, buyer not contacted yet', due: lastTouch(l) + 24 * H });
    else if (l.status === 'quoted' && quiet > 5 * 24 * H) out.push({ lead: l, kind: 'quote', label: 'Quote sent, time to follow up', due: lastTouch(l) + 5 * 24 * H });
    else if (l.status === 'contacted' && quiet > 7 * 24 * H) out.push({ lead: l, kind: 'quiet', label: 'Gone quiet for a week', due: lastTouch(l) + 7 * 24 * H });
  }
  return out.sort((a, b) => a.due - b.due);
}
