// Who is signed in to the workspace, and the enquiries loaded for them: a
// team member's line, or both lines for a manager.
import { api } from '../admin/api.js';
import { STAGES, reorderOf } from '../../../lib/lead-rules.js';
import { dayKey, dayStart } from '../../../lib/format.js';
import { plan } from '../../../lib/follow-rules.js';
import { DEFAULT_WEEK } from '../../../lib/working-time.js';

// line: 'agri' | 'pack' | 'manager'. oversees: a manager, who works both lines.
export const session = { user: null, members: [], line: 'agri', oversees: false, week: DEFAULT_WEEK }; // week: the working week, loaded at sign-in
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

/** Won orders whose buyer is likely to order again about now, from the day the team gave: shown in Follow-ups until it is copied as a new quote. */
export function reordersDue(list, now = Date.now()) {
  const today = dayKey(now);
  return list.filter((l) => { const r = reorderOf(l); return r && !r.copied && r.on <= today && (session.oversees || !l.assignee || isMine(l)); })
    .map((l) => ({ lead: l, kind: 'reorder', label: 'Likely to order again', due: dayStart(l.outcome.reorder.on) })).sort((a, b) => a.due - b.due);
}
/** Everything Follow-ups shows for this person, in its groups: late, today, soon (lib/follow-rules.js). */
export const followupPlan = (list, now = Date.now()) => plan(list, { now, week: session.week, me: session.user?.id, oversees: session.oversees });
/** What is late: past its due moment. Orders likely to come again are never late. */
export const followupsOf = (list, now = Date.now()) => followupPlan(list, now).filter((d) => d.group === 'late');
/** The badge: late and due today. */
export const followupCount = (list, now = Date.now()) => followupPlan(list, now).filter((d) => d.group !== 'soon').length;
