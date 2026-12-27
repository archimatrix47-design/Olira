// BOX scorecard: the calendar periods the business is counted in (WO-18). A week runs from Monday
// to Sunday and a day from midnight to midnight in Addis Ababa (lib/format.js), whatever the zone
// of the server or the browser. One place, so that the Scorecard, the Report, the targets and Ask
// the data mean the same days by "last week". Pure: the browser, the server and the tests use it.
//
// A span: { from, to } its first and last day, { start, end } its first millisecond and the first one
// after it, { days } how many, { until } its last millisecond (what lib/lead-rules.js counts back
// from), and { soFar }: it is not over yet.
import { dayKey, dayStart, isDay, staffDate } from './format.js';

const DAY = 86400000;
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const addDays = (key, n) => dayKey(dayStart(key) + n * DAY);

/** The days from..to, both counted. */
export function spanOf(from, to, now = Date.now()) {
  const start = dayStart(from), end = dayStart(to) + DAY;
  return { from, to, start, end, until: end - 1, days: Math.round((end - start) / DAY), soFar: start <= now && now < end };
}
export const daySpan = (now = Date.now(), back = 0) => { const d = addDays(dayKey(now), -back); return spanOf(d, d, now); };
/** The week `back` weeks ago, Monday to Sunday; 0 is this one. */
export function weekSpan(now = Date.now(), back = 0) {
  const today = dayKey(now), sinceMonday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7, from = addDays(today, -sinceMonday - 7 * back);
  return spanOf(from, addDays(from, 6), now);
}
const ymd = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10); // a month below 0 or above 11 rolls into the year beside it
const yearMonth = (now) => dayKey(now).split('-').map(Number);
export const monthSpan = (now = Date.now(), back = 0) => { const [y, m] = yearMonth(now); return spanOf(ymd(y, m - 1 - back, 1), ymd(y, m - back, 0), now); };
export const quarterSpan = (now = Date.now(), back = 0) => { const [y, m] = yearMonth(now), first = Math.floor((m - 1) / 3) * 3 - 3 * back; return spanOf(ymd(y, first, 1), ymd(y, first + 3, 0), now); };
export const yearSpan = (now = Date.now(), back = 0) => { const [y] = yearMonth(now); return spanOf(`${y - back}-01-01`, `${y - back}-12-31`, now); };
/** The last `days` days up to this moment: what "Last 30 days" has always meant on the screens. */
export const lastDays = (days, now = Date.now()) => ({ from: dayKey(now - days * DAY + DAY), to: dayKey(now), start: now - days * DAY, end: now, until: now, days, soFar: false, rolling: true });

/** What kind of period a span is: 'day', 'week', 'month', 'quarter', 'year', or 'days' for any other. */
export function kindOf(s) {
  if (s.rolling) return 'days';
  if (s.days === 1) return 'day';
  const at = s.start;
  return [['week', weekSpan], ['month', monthSpan], ['quarter', quarterSpan], ['year', yearSpan]].find(([, f]) => { const x = f(at); return x.from === s.from && x.to === s.to; })?.[0] || 'days';
}
/** The period before it, of the same kind: the week before a week, October before November. */
export function before(s, now = Date.now()) {
  if (s.rolling) return { ...lastDays(s.days, s.start), rolling: true };
  const f = { week: weekSpan, month: monthSpan, quarter: quarterSpan, year: yearSpan }[kindOf(s)];
  return f ? { ...f(s.start, 1), soFar: false } : spanOf(addDays(s.from, -s.days), addDays(s.from, -1), now);
}
/** The last `count` weeks or months, oldest first; the last one is the current one, so far. */
export const spansBack = (by, count, now = Date.now()) => Array.from({ length: count }, (_, k) => (by === 'month' ? monthSpan : weekSpan)(now, count - 1 - k));

/** "14 to 20 Dec 2026", "30 Nov to 6 Dec 2026", "24 Dec 2026": its days. */
export function daysText(s) {
  const at = (key, o) => staffDate(dayStart(key) + DAY / 2, o);
  if (s.from === s.to) return at(s.from);
  const same = s.from.slice(0, 7) === s.to.slice(0, 7), year = s.from.slice(0, 4) === s.to.slice(0, 4);
  return `${same ? Number(s.from.slice(8)) : at(s.from, { year: !year })} to ${at(s.to)}`;
}
export const monthName = (key) => `${MONTH_NAMES[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
/** The name of a span as a person says it: "this week so far", "last month", "November 2026", "14 to 20 Dec 2026". */
export function spanName(s, now = Date.now()) {
  if (s.rolling) return s.days === 365 ? 'the last 12 months' : `the last ${s.days} days`;
  const kind = kindOf(s), is = (f, back) => { const x = f(now, back); return x.from === s.from && x.to === s.to; };
  if (kind === 'day') return is(daySpan, 0) ? 'today so far' : is(daySpan, 1) ? 'yesterday' : daysText(s);
  const f = { week: weekSpan, month: monthSpan, quarter: quarterSpan, year: yearSpan }[kind];
  if (f && is(f, 0)) return `this ${kind} so far`;
  if (f && is(f, 1)) return `last ${kind}`;
  return kind === 'month' ? monthName(s.from) : kind === 'year' ? s.from.slice(0, 4) : daysText(s);
}

/** A period from outside ({ from, to }), or { error }: two days that exist, in order, begun, and at most `most` days. */
export function readSpan(from, to, { now = Date.now(), most = 366 } = {}) {
  if (!isDay(from) || !isDay(to)) return { error: 'Give the first and the last day, such as 2026-12-14.' };
  if (to < from) return { error: 'The first day comes after the last one.' };
  const s = spanOf(from, to, now);
  if (s.start > now) return { error: 'That period has not started yet.' };
  if (s.days > most) return { error: `At most ${most} days at a time.` };
  return { span: s };
}
