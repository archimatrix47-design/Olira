// How an enquiry ended (work order WO-10): why it was lost, what was agreed when it was won, and
// when the buyer may order again. The server decides here what is valid; the staff screens ask the
// questions (src/scripts/team/outcome.js). What the figures make of it: lib/lead-rules.js.
import { clean } from './site-basics.js';
import { dayKey } from './format.js';
import { LOST_REASONS, closedAt, lineOfLead } from './lead-rules.js';
import { CURRENCIES } from './quote-rules.js';

const DAY = 86400000, MAX_WEEKS = 104, YEARS_AHEAD = 5;

/** A day that exists ("2027-02-30" does not), not from before the website and at most five years ahead. */
export function realDay(v, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '')) return false;
  const t = Date.parse(v);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v && v >= '2020-01-01' && t <= now + YEARS_AHEAD * 366 * DAY;
}
/** The day a number of weeks after another: "2027-01-15", 8 is "2027-03-12". */
export const weeksAfter = (day, weeks) => new Date(Date.parse(day) + weeks * 7 * DAY).toISOString().slice(0, 10);

/**
 * What staff said when they closed an enquiry, checked: { outcome } to keep on it, or { error, code }.
 * line: the enquiry's. A win needs its amount or the word that nobody knows it yet; the day and the
 * weeks may stay empty. Nothing here asks for an email address or for anything the form sent.
 */
export function checkOutcome(status, said, line, now = Date.now()) {
  const o = said && typeof said === 'object' ? said : {};
  if (status === 'lost') {
    if (typeof o.reason !== 'string' || !Object.hasOwn(LOST_REASONS, o.reason)) return { error: 'Choose why it was lost.', code: 'reason_needed' };
    const note = clean(o.note, 300);
    return { outcome: { status, reason: o.reason, ...(note && { note }) } };
  }
  if (status !== 'won') return { outcome: null };
  let amount = null;
  if (o.unknown !== true) {
    const n = typeof o.amount === 'number' ? o.amount : NaN, total = Math.round(n * 100) / 100;
    if (!(total > 0 && total <= 1e12)) return { error: 'Enter the agreed amount, or say that you do not know it yet.', code: 'amount_needed' };
    if (!CURRENCIES.includes(o.currency)) return { error: 'Choose the currency of the agreed amount.', code: 'amount_needed' };
    amount = { currency: o.currency, total };
  }
  const empty = (v) => v === undefined || v === null || v === '';
  if (!empty(o.delivery) && !realDay(o.delivery, now)) return { error: 'The delivery date is not a date we can use. Choose it again.', code: 'bad_date' };
  if (!empty(o.weeks) && !(Number.isInteger(o.weeks) && o.weeks >= 1 && o.weeks <= MAX_WEEKS)) return { error: `Weeks until the next order: a whole number from 1 to ${MAX_WEEKS}, or nothing.`, code: 'bad_weeks' };
  if (!empty(o.weeks) && line !== 'pack') return { error: 'A next order is expected for packaging only.', code: 'bad_weeks' };
  return { outcome: { status, amount, delivery: empty(o.delivery) ? null : o.delivery, ...(!empty(o.weeks) && { weeks: o.weeks }) } };
}

/**
 * Write the outcome on an enquiry that is in that stage already. The day of the next order counts
 * from the delivery, or from the day it was won while no delivery date is known.
 */
export function keepOutcome(rec, outcome, by, now = Date.now()) {
  const { weeks, ...rest } = outcome;
  rec.outcome = { ...rest, at: new Date(now).toISOString(), by };
  if (weeks) rec.outcome.reorder = { weeks, on: weeksAfter(outcome.delivery || dayKey(closedAt(rec)), weeks) };
}

/** The new enquiry for a buyer who orders again: who they are, what they bought and the quote to start from, in the old order's line. The old order is only read. */
export function orderAgain(rec, { id, ref, at, holder }) {
  const keep = (names) => Object.fromEntries(names.filter((k) => rec[k]).map((k) => [k, rec[k]]));
  const q = rec.quote, quote = q && { currency: q.currency, items: q.items, extra: q.extra, extraLabel: q.extraLabel, terms: q.terms, notes: q.notes, ...(q.toName && { toName: q.toName }), ...(q.toCompany && { toCompany: q.toCompany }) };
  return { id, createdAt: at, name: '', email: '', company: '', product: '', phone: '', message: '', ...keep(['name', 'email', 'company', 'product', 'phone', 'port']), line: lineOfLead(rec), ...(rec.bundle?.length && { bundle: rec.bundle }), status: holder ? 'read' : 'new', ...(holder && { assignee: { ...holder, at } }), source: 'reorder', again: { id: rec.id, ref, ...(quote && { quote }) } };
}
