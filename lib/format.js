// One formatter per metric type (dataviz.md §5): units, precision, the true
// minus sign, and "no data" kept distinct from zero.
export const NO_DATA = 'No data';
const nf0 = new Intl.NumberFormat();
const nf1 = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const compactFmt = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const MINUS = '−';
const signed = (s) => s.replace(/^-/, MINUS);

export const int = (v) => (v == null || Number.isNaN(v) ? NO_DATA : signed(nf0.format(Math.round(v))));
export const compact = (v) => (v == null ? NO_DATA : Math.abs(v) < 10000 ? int(v) : signed(compactFmt.format(v)));
export const pct = (v, digits = 1) => (v == null || !Number.isFinite(v) ? NO_DATA : `${signed(new Intl.NumberFormat(undefined, { maximumFractionDigits: digits }).format(v))}%`);
export const decimal = (v) => (v == null || !Number.isFinite(v) ? NO_DATA : signed(nf1.format(v)));

/** One of the words this list knows (its keys): text only. A list with that word in it once passed (white-hat SEC-13, 27 Dec 2026). */
export const isKey = (map, v) => typeof v === 'string' && Object.hasOwn(map, v);

/** A day that exists, as "2027-01-15": neither "2027-02-30" nor "2027-13-45" is one (white-hat, 27 Dec 2026). */
export function isDay(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v;
}

export function duration(seconds) {
  if (seconds == null || !Number.isFinite(seconds)) return NO_DATA;
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60), r = s % 60;
  return r ? `${m}m ${r}s` : `${m}m`;
}
export function hours(h) {
  if (h == null || !Number.isFinite(h)) return NO_DATA;
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  if (h < 48) return `${nf1.format(h)} h`;
  return `${nf0.format(Math.round(h / 24))} days`; // whole days: "80 days", not "79.9 days"
}

/**
 * A rate per 100 (enquiries per 100 visitors, views or opens). Over 100 cannot be
 * true: the visits were under-counted (tracking blocked, or the counter started
 * later than the enquiries), so that is said instead of the number.
 */
export const UNDER_COUNTED = 'under-counted';
export const per100 = (v, what = 'Visits') => (v == null || !Number.isFinite(v) ? NO_DATA : v > 100 ? `${what} ${UNDER_COUNTED}` : decimal(v));
export const believable = (v) => v != null && Number.isFinite(v) && v <= 100;

/**
 * Change against the previous period. `higherIsBetter` decides the colour, never
 * the sign. When the earlier figure is small (under SMALL_BASE) a percentage says
 * little (3 to 45 is "+1,400%"), so the change is given as a number ("+42"), in
 * `unit` (a formatter for its size, e.g. hours) when the figure has one.
 * Returns { text, spoken, tone: 'good' | 'bad' | 'flat', dir }.
 */
export const SMALL_BASE = 20;
export function delta(cur, prev, { higherIsBetter = true, points = false, unit = (v) => nf1.format(v) } = {}) {
  if (cur == null || prev == null || !Number.isFinite(cur) || !Number.isFinite(prev)) return { text: 'No comparison', spoken: 'no earlier data to compare', tone: 'flat', dir: 0 };
  let change, text, small = 0.5;
  if (points) { change = cur - prev; small = 0.05; text = `${signed(nf1.format(Math.abs(change) < 0.05 ? 0 : change))} pts`; }
  else if (Math.abs(prev) < SMALL_BASE) { change = cur - prev; small = 0.05; text = `${change > 0 ? '+' : change < 0 ? MINUS : ''}${unit(Math.abs(change))}`; }
  else { change = ((cur - prev) / prev) * 100; text = `${change > 0 ? '+' : ''}${signed(nf0.format(Math.round(change)))}%`; }
  const dir = Math.abs(change) < small ? 0 : Math.sign(change);
  const tone = dir === 0 ? 'flat' : (dir > 0) === higherIsBetter ? 'good' : 'bad';
  const spoken = dir === 0 ? 'about the same as the previous period' : `${dir > 0 ? 'up' : 'down'} ${text.replace(/^[+−]/, '')} on the previous period`;
  return { text: dir === 0 ? 'No change' : text, spoken, tone, dir };
}

// The counting day runs from midnight to midnight in Addis Ababa (UTC+3, no daylight saving),
// for the visitor counts, the charts and the daily history alike.
const ADDIS = 3 * 3600000;
/** The counting day of a moment (milliseconds, a date or its text), as "2026-12-21"; '' when it is no date. */
export function dayKey(t = Date.now()) {
  const ms = new Date(t).getTime();
  return Number.isFinite(ms) ? new Date(ms + ADDIS).toISOString().slice(0, 10) : '';
}
/** When a counting day starts, in milliseconds. */
export const dayStart = (key) => Date.parse(`${key}T00:00:00Z`) - ADDIS;

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// One date style across the staff tools: the day before the month, three-letter months (Sep, never
// "Sept"), the 24-hour clock, in Addis Ababa time, whatever the browser's language or zone. Follow-ups
// showed "Late since Tue 4 Aug, 17:30" beside "Arrived Jul 25, 2026, 12:16 PM" (main session, batch 7).
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const inAddis = (t) => { const ms = new Date(t).getTime(); return Number.isFinite(ms) ? new Date(ms + ADDIS) : null; };
const two = (n) => String(n).padStart(2, '0');
/** "17:30", Addis Ababa time; '' when it is no date. */
export const staffTime = (t) => { const d = inAddis(t); return d ? `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}` : ''; };
/** "Tue 4 Aug 2026, 17:30": the weekday, the year and the time as asked; '' when it is no date. */
export function staffDate(t, { weekday = false, year = true, time = false } = {}) {
  const d = inAddis(t);
  if (!d) return '';
  const day = `${weekday ? `${WEEKDAYS[d.getUTCDay()]} ` : ''}${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${year ? ` ${d.getUTCFullYear()}` : ''}`;
  return time ? `${day}, ${staffTime(t)}` : day;
}
/** A counting day ("2026-09-04") in the same style: "4 Sep", "Fri 4 Sep 2026". */
const noon = (key) => `${key}T09:00:00Z`; // midday in Addis Ababa, whatever the zone
export const shortDate = (key) => staffDate(noon(key), { year: false });
export const longDate = (key) => staffDate(noon(key), { weekday: true });
export const hourLabel = (h) => `${String(h).padStart(2, '0')}:00`;

const regionNames = (() => { try { return new Intl.DisplayNames(['en'], { type: 'region' }); } catch (e) { return null; } })();
const languageNames = (() => { try { return new Intl.DisplayNames(['en'], { type: 'language' }); } catch (e) { return null; } })();
export const countryName = (cc) => { try { return regionNames?.of(cc) || cc; } catch (e) { return cc; } };
export const languageName = (tag) => { try { return languageNames?.of(tag) || tag; } catch (e) { return tag; } };

export const PAGE_NAMES = { '/': 'Home', '/agriculture/': 'Agriculture', '/packaging/': 'Packaging', '/404.html': 'Page not found' };
export const pageName = (p) => PAGE_NAMES[p] || p;
export const CHANNEL_NAMES = { direct: 'Direct', search: 'Search engines', social: 'Social media', referral: 'Other websites', campaign: 'Campaign links', paid: 'Paid ads', email: 'Email' };
export const CHANNEL_HELP = {
  direct: 'Typed in, bookmarked, or opened from an app such as WhatsApp that hides where the link came from',
  search: 'Google, Bing and other search engines',
  social: 'Facebook, LinkedIn, X, YouTube, Telegram and similar',
  referral: 'Links on other websites, such as directories and trade platforms',
  campaign: 'Links carrying utm_ tags',
  paid: 'Links tagged as paid (utm_medium cpc, ppc, paid or ads)',
  email: 'Newsletters and webmail links',
};
