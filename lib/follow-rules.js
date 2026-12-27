// What each open enquiry is waiting for, and by when (WO-11): the rules behind Follow-ups, the
// badge, the dashboard's three numbers and the dates on the enquiry, in Quotes and in Pipeline. One
// place, counted in working hours and days of the working week (lib/working-time.js), so a Saturday
// afternoon enquiry is not late at 08:30 on Monday. Pure: the screens and the tests run it.
//
// For one enquiry, the first rule that applies decides:
//   saved     a quote saved and not sent           the line's contact limit after it was saved
//   answered  the buyer answered, we did not yet   the close of the next working day ("waiting for us")
//   step      a next step with its day             the close of that day; it replaces the rules below
//   retry     "Called, no answer"                  the next working day
//   accept    nobody holds it, nobody spoke to the buyer   the accept limit, in working hours from arrival
//   contact   nobody has spoken to the buyer       the contact limit from arrival, not from accepting
//   quote     a quote went out                     two reminders, then gone quiet; and 2 days before it runs out
//   quiet     spoken to, then nothing              the line's quiet limit after the last thing done
// Beside it, each step of its map whose day came (WO-39), also when the order is won: kind "mapstep",
// for the person who does the step, or whoever holds the request. Lost and archived ones have none.
// Groups: late (past due), today (due today), soon (within three working days); anything later is not shown.
// A buyer who answered stands under "Due today" until the close of the next working day, on top.
import { DEFAULT_WEEK, addWorkHours, addWorkDays, endOfWorkDay, nextWorkStart, dayNumber } from './working-time.js';
import { CONTACT_TYPES, firstContactAt, unsentQuote, sentQuote, sentOf, lineOfLead, reorderOf, stageLabel } from './lead-rules.js';
import { staffDate, staffTime } from './format.js';
import { stepsDue } from './map-rules.js';

export const OPEN = ['new', 'read', 'contacted', 'quoted'];
const DAY = 86400000, ADDIS = 3 * 3600000;
const at = (v) => Date.parse(v);
const dayStart = (key) => Date.parse(`${key}T00:00:00Z`) - ADDIS;

/** The last thing that happened between us and the buyer: our contact, "the buyer answered", or "no answer". */
function lastExchange(l) {
  let last = null;
  for (const a of l.activity || []) if ((CONTACT_TYPES.has(a.type) || a.type === 'answered' || a.type === 'noanswer') && (!last || at(a.at) >= at(last.at))) last = a;
  return last;
}
/** When the enquiry was last worked on: a contact, a quote, a stage change, its arrival. */
function lastTouch(l) {
  const times = [at(l.createdAt)];
  for (const a of l.activity || []) if (CONTACT_TYPES.has(a.type) || ['quote', 'accepted', 'answered', 'noanswer'].includes(a.type)) times.push(at(a.at));
  for (const x of l.history || []) times.push(at(x.at));
  return Math.max(...times.filter(Number.isFinite));
}
/** The buyer answered and nobody has written back since: the answer, or null. */
export const waitingForUs = (l) => { const x = lastExchange(l); return OPEN.includes(l.status) && x?.type === 'answered' ? x : null; };

/** One enquiry's next due thing: { kind, label, due, forced? } or null. */
export function dueOf(l, { now = Date.now(), week = DEFAULT_WEEK } = {}) {
  if (!OPEN.includes(l.status)) return null;
  const L = week.limits?.[lineOfLead(l)] || DEFAULT_WEEK.limits[lineOfLead(l)];
  const contactBy = (from) => (L.contact === 0 ? Math.max(endOfWorkDay(from, week), addWorkHours(from, L.accept, week)) : addWorkDays(from, L.contact, week));
  const saved = unsentQuote(l);
  if (saved) return { kind: 'saved', label: 'Quote saved, not sent', due: contactBy(at(saved.at) || at(l.createdAt)) };
  const answer = waitingForUs(l);
  if (answer) return { kind: 'answered', label: 'The buyer answered: waiting for us', due: endOfWorkDay(nextWorkStart(at(answer.at), week), week), forced: 'today' };
  if (l.nextStep?.on) return { kind: 'step', label: `Next step: ${l.nextStep.text || 'get back to the client'}`, due: endOfWorkDay(dayStart(l.nextStep.on), week) };
  const last = lastExchange(l);
  if (last?.type === 'noanswer') {
    const from = nextWorkStart(at(last.at), week);
    return now < from ? { kind: 'retry', label: 'Called, no answer: try again', due: endOfWorkDay(from, week), hidden: true } : { kind: 'retry', label: 'Called, no answer: try again', due: endOfWorkDay(from, week) };
  }
  // nobody holds it and nobody has spoken to the buyer; one handed back after a conversation follows the conversation
  const spoken = firstContactAt(l) !== null;
  if (!l.assignee && !spoken) return { kind: 'accept', label: 'Waiting to be accepted', due: addWorkHours(at(l.createdAt), L.accept, week) };
  if (!spoken) return { kind: 'contact', label: `${stageLabel(l.status)}, buyer not contacted yet`, due: contactBy(at(l.createdAt)) };
  const q = sentQuote(l), sent = q && sentOf(l, q);
  if (sent) {
    // sentOf gives the moment in milliseconds
    const since = (l.activity || []).filter((a) => CONTACT_TYPES.has(a.type) && a.type !== 'quote-sent' && at(a.at) > sent.at).length;
    const chase = since < 2 ? { kind: 'quote', label: since ? 'Quote sent: second reminder' : 'Quote sent: first reminder', due: addWorkDays(sent.at, L.chase[since], week) } : { kind: 'quiet', label: `Gone quiet after the quote: ${L.quiet} working days`, due: addWorkDays(lastTouch(l), L.quiet, week) };
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.validUntil || '')) {
      const ends = dayStart(q.validUntil) + DAY; // the end of its last day
      if (now >= ends) return { kind: 'expired', label: `Quote ${q.number} expired`, due: ends, quote: q.number };
      const warn = endOfWorkDay(ends - 3 * DAY, week);
      if (warn < chase.due) return { kind: 'expiry', label: `Quote ${q.number} runs out on ${q.validUntil}`, due: warn, quote: q.number };
    }
    return chase;
  }
  return { kind: 'quiet', label: `Gone quiet: nothing for ${L.quiet} working days`, due: addWorkDays(lastTouch(l), L.quiet, week) };
}

/** The group of a due moment: late, today, soon (within three working days) or later. */
export function groupOf(due, now = Date.now(), week = DEFAULT_WEEK) {
  if (now > due) return 'late';
  if (dayNumber(due) <= dayNumber(now)) return 'today';
  return due <= addWorkDays(now, 3, week) ? 'soon' : 'later';
}

/**
 * Follow-ups for whoever looks: the enquiries they follow (their own and the ones nobody holds; a
 * manager all), each once, and the steps of maps that are theirs, most urgent first:
 * [{ lead, kind, label, due, group, owner }]. owner: the id of who it waits on, null for nobody. Orders
 * likely to come again (WO-10) are never late: due today from their day.
 */
export function plan(list, { now = Date.now(), week = DEFAULT_WEEK, me = null, oversees = false } = {}) {
  const out = [];
  for (const l of list || []) {
    for (const s of stepsDue(l, week)) {
      if (!oversees && s.owner && s.owner !== me) continue;
      const group = groupOf(s.due, now, week);
      if (group !== 'later') out.push({ lead: l, kind: 'mapstep', ...s, group });
    }
    if (!oversees && l.assignee && l.assignee.id !== me) continue;
    const owner = l.assignee?.id || null;
    const d = dueOf(l, { now, week });
    if (d && !d.hidden) {
      const group = d.forced && now <= d.due ? d.forced : groupOf(d.due, now, week);
      if (group !== 'later') out.push({ lead: l, ...d, group, owner });
      continue;
    }
    const r = !d && reorderOf(l);
    if (r && !r.copied && dayStart(r.on) <= now) out.push({ lead: l, kind: 'reorder', label: 'Likely to order again', due: dayStart(r.on), group: 'today', owner });
  }
  // a buyer who answered goes on top of the group: someone is waiting on us
  const rank = { late: 0, today: 1, soon: 2 }, first = (d) => (d.kind === 'answered' ? 0 : 1);
  return out.sort((a, b) => rank[a.group] - rank[b.group] || first(a) - first(b) || a.due - b.due);
}

/** When a follow-up is due, in words: "Late since Mon 4 Jan, 17:30", "Today by 17:30", "Wed 6 Jan". */
export function dueText({ due, group }, now = Date.now()) {
  // the staff tools' one date style (lib/format.js)
  const time = staffTime(due);
  const day = staffDate(due, { weekday: true, year: false });
  if (group === 'late') return `Late since ${dayNumber(due) === dayNumber(now) ? '' : `${day}, `}${time}`;
  // a buyer who answered stands under "Due today" though it may be due by tomorrow's close
  if (group === 'today' && dayNumber(due) === dayNumber(now)) return `Today by ${time}`;
  return `${day}, by ${time}`;
}

/** The manager's number: buyers who answered and wait for us. */
export const buyersWaiting = (list) => (list || []).filter((l) => waitingForUs(l)).length;
