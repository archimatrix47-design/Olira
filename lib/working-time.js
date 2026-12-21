// The working week (WO-11, WO-29): opening hours per weekday, holidays and the follow-up limits of
// each line, and time counted in working hours and working days, in Addis Ababa time (UTC+3, no
// summer time). Pure: the server, the staff screens, the pages' build and the tests all read it, so
// nothing else writes the hours or the limits down. The manager changes them on "Working week"
// (lib/work-week.js keeps them in DATA_DIR/work-week.json).

const H = 3600000, DAY = 24 * H, ADDIS = 3 * H;
export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export const WEEKDAY_NAMES = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };

/**
 * What the site starts with: the owner's hours (21 Dec 2026) and WO-29's limits. accept: working
 * hours; contact (0 is the same working day), chase (first and second reminder after a quote was
 * sent) and quiet: working days.
 */
export const DEFAULT_WEEK = Object.freeze({
  hours: { mon: ['08:30', '17:30'], tue: ['08:30', '17:30'], wed: ['08:30', '17:30'], thu: ['08:30', '17:30'], fri: ['08:30', '17:30'], sat: ['08:30', '12:30'], sun: null },
  holidays: [],
  declined: [],
  limits: { pack: { accept: 1, contact: 0, chase: [2, 5], quiet: 5 }, agri: { accept: 4, contact: 1, chase: [3, 7], quiet: 10 } },
});

/**
 * Ethiopia's public holidays in 2027, offered to the manager as suggestions to accept; none counts
 * until accepted. The ones that follow the moon are marked "to confirm": their day is announced
 * shortly before.
 */
export const HOLIDAYS_2027 = [
  { day: '2027-01-07', name: 'Ethiopian Christmas (Genna)' },
  { day: '2027-01-19', name: 'Epiphany (Timkat)' },
  { day: '2027-03-02', name: 'Victory of Adwa' },
  { day: '2027-03-09', name: 'Eid al-Fitr', confirm: true },
  { day: '2027-04-30', name: 'Ethiopian Good Friday' },
  { day: '2027-05-01', name: 'International Labour Day' },
  { day: '2027-05-02', name: 'Ethiopian Easter (Fasika)' },
  { day: '2027-05-05', name: 'Patriots\' Victory Day' },
  { day: '2027-05-16', name: 'Eid al-Adha', confirm: true },
  { day: '2027-05-28', name: 'Derg Downfall Day' },
  { day: '2027-08-14', name: 'Birth of the Prophet (Mawlid)', confirm: true },
  { day: '2027-09-12', name: 'Ethiopian New Year (Enkutatash)' }, // the 12th in a year before a leap year
  { day: '2027-09-28', name: 'Finding of the True Cross (Meskel)' },
];

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const minutes = (hhmm) => { const m = TIME.exec(hhmm || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const realDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const whole = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

/** A working week as sent by the manager's form, checked: { week } or { error, field }. */
export function cleanWeek(w) {
  if (!w || typeof w !== 'object') return { error: 'Send the working week.' };
  const hours = {};
  for (const d of WEEKDAYS) {
    const v = w.hours?.[d];
    if (v === null || v === undefined || v === false) { hours[d] = null; continue; }
    if (!Array.isArray(v) || v.length !== 2 || minutes(v[0]) === null || minutes(v[1]) === null) return { error: `${WEEKDAY_NAMES[d]}: write the hours as 08:30 and 17:30, or mark the day closed.`, field: d };
    if (minutes(v[1]) - minutes(v[0]) < 30) return { error: `${WEEKDAY_NAMES[d]}: the closing time must be at least half an hour after the opening time.`, field: d };
    hours[d] = [v[0], v[1]];
  }
  if (!WEEKDAYS.some((d) => hours[d])) return { error: 'At least one day must be open.', field: 'mon' };
  const holidays = [];
  for (const x of Array.isArray(w.holidays) ? w.holidays : []) {
    const name = String(x?.name || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
    if (!realDay(x?.day)) return { error: 'A holiday needs a real day.', field: 'holidays' };
    if (!name) return { error: `Give the holiday on ${x.day} a name.`, field: 'holidays' };
    if (!holidays.some((y) => y.day === x.day)) holidays.push({ day: x.day, name, ...(x.confirm === true && { confirm: true }) });
  }
  if (holidays.length > 60) return { error: 'Up to 60 holidays.', field: 'holidays' };
  holidays.sort((a, b) => a.day.localeCompare(b.day));
  const declined = [...new Set((Array.isArray(w.declined) ? w.declined : []).filter(realDay))].slice(0, 60);
  const limits = {};
  for (const line of ['pack', 'agri']) {
    const l = w.limits?.[line] || {}, label = line === 'pack' ? 'Packaging' : 'Exports';
    if (!whole(l.accept, 1, 24)) return { error: `${label}: accept within 1 to 24 working hours.`, field: `${line}.accept` };
    if (!whole(l.contact, 0, 10)) return { error: `${label}: contact within 0 (the same day) to 10 working days.`, field: `${line}.contact` };
    if (!Array.isArray(l.chase) || l.chase.length !== 2 || !l.chase.every((n) => whole(n, 1, 30)) || l.chase[1] <= l.chase[0]) return { error: `${label}: the two reminders after a quote are 1 to 30 working days, the second later than the first.`, field: `${line}.chase` };
    if (!whole(l.quiet, 1, 60)) return { error: `${label}: gone quiet after 1 to 60 working days.`, field: `${line}.quiet` };
    limits[line] = { accept: l.accept, contact: l.contact, chase: [l.chase[0], l.chase[1]], quiet: l.quiet };
  }
  return { week: { hours, holidays, declined, limits } };
}

/** The week to count with: a saved one, or the default. */
export const weekOf = (saved) => (saved && cleanWeek(saved).week) || DEFAULT_WEEK;

/* ---------- the clock, in Addis Ababa ---------- */

/** The day number of a moment in Addis Ababa (days since 1 January 1970 there). */
export const dayNumber = (t) => Math.floor((t + ADDIS) / DAY);
export const dayKeyOf = (n) => new Date(n * DAY).toISOString().slice(0, 10);
const weekdayOf = (n) => WEEKDAYS[(n + 3) % 7]; // 1 January 1970 was a Thursday
const dayStartMs = (n) => n * DAY - ADDIS;

/** When a day opens and closes, as moments; null when it is closed (its weekday, or a holiday). */
export function openSpan(n, week = DEFAULT_WEEK) {
  const h = week.hours?.[weekdayOf(n)];
  if (!h || (week.holidays || []).some((x) => x.day === dayKeyOf(n))) return null;
  return [dayStartMs(n) + minutes(h[0]) * 60000, dayStartMs(n) + minutes(h[1]) * 60000];
}
const anyOpen = (week) => WEEKDAYS.some((d) => week.hours?.[d]);
const LOOK = 400; // days: a year of holidays cannot stop the clock

/** Open at this moment? */
export function isOpen(t, week = DEFAULT_WEEK) { const s = openSpan(dayNumber(t), week); return !!s && t >= s[0] && t < s[1]; }

/** The first working day from the day of t (that day itself when it is open and not over): [start, end]. */
function workDayFrom(t, week) {
  for (let n = dayNumber(t), i = 0; i < LOOK; n++, i++) { const s = openSpan(n, week); if (s && t < s[1]) return s; }
  return null;
}
/** The moment `hours` working hours after t. */
export function addWorkHours(t, hours, week = DEFAULT_WEEK) {
  if (!anyOpen(week)) return t + hours * H;
  let left = hours * H, at = t;
  for (let i = 0; i < LOOK; i++) {
    const s = workDayFrom(at, week);
    if (!s) break;
    const from = Math.max(at, s[0]);
    if (from + left <= s[1]) return from + left;
    left -= s[1] - from; at = s[1];
  }
  return t + hours * H;
}
/** The close of the working day t falls in, or of the next one when t is after hours or on a closed day. */
export function endOfWorkDay(t, week = DEFAULT_WEEK) { const s = anyOpen(week) && workDayFrom(t, week); return s ? s[1] : dayStartMs(dayNumber(t) + 1); }
/** The close of the working day `days` working days after the day of t (0: the same working day, as above). */
export function addWorkDays(t, days, week = DEFAULT_WEEK) {
  let end = endOfWorkDay(t, week);
  for (let i = 0; i < days; i++) end = endOfWorkDay(end + 1, week);
  return end;
}
/** The opening of the next working day after the day of t. */
export function nextWorkStart(t, week = DEFAULT_WEEK) {
  if (!anyOpen(week)) return dayStartMs(dayNumber(t) + 1);
  for (let n = dayNumber(t) + 1, i = 0; i < LOOK; n++, i++) { const s = openSpan(n, week); if (s) return s[0]; }
  return dayStartMs(dayNumber(t) + 1);
}

/** The next day the office answers, from t: today while it is still open, else the next working day. { key, start } */
export function nextAnswerDay(t, week = DEFAULT_WEEK) {
  const s = workDayFrom(t, week);
  return s ? { key: dayKeyOf(dayNumber(s[0])), start: s[0], today: dayNumber(s[0]) === dayNumber(t) } : null;
}
/** Is the whole of today closed (a closed weekday or a holiday)? */
export const closedToday = (t, week = DEFAULT_WEEK) => !openSpan(dayNumber(t), week);

/* ---------- in words, for buyers ---------- */

const plain = (hhmm) => hhmm.replace(/^0(\d)/, '$1');
/** "We answer Monday to Friday, 8:30 to 17:30, and Saturday, 8:30 to 12:30, Addis Ababa time (UTC+3)." */
export function hoursLine(week = DEFAULT_WEEK) {
  const runs = [];
  for (const d of WEEKDAYS) {
    const h = week.hours?.[d], last = runs.at(-1);
    if (!h) { runs.push(null); continue; }
    if (last && last.h[0] === h[0] && last.h[1] === h[1] && runs.at(-1) !== null) last.to = d;
    else runs.push({ from: d, to: d, h });
  }
  const parts = runs.filter(Boolean).map((r) => `${WEEKDAY_NAMES[r.from]}${r.to !== r.from ? ` to ${WEEKDAY_NAMES[r.to]}` : ''}, ${plain(r.h[0])} to ${plain(r.h[1])}`);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}` : parts[0];
  return `We answer ${list}, Addis Ababa time (UTC+3).`;
}
/** "Monday 4 January": the day the office answers, for the buyer's confirmation. */
export const dayInWords = (key) => new Date(`${key}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
