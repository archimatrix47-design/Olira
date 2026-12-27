// When a page last changed, from the days its products were saved (WO-15). Search engines
// ignore a sitemap that says "today" about every page every day, so a page carries the day
// of its newest save, and none at all when no save is known. Read at build by the sitemap
// and the AI guide. Days are Addis Ababa days, as everywhere (lib/format.js).
import { dayKey } from './format.js';

/** The day a record was last saved, "2026-12-21", or '' when it does not say (or says a day to come). */
export function savedDay(record, now = Date.now()) {
  const at = record?.updatedAt;
  if (typeof at !== 'string' || Date.parse(at) > now) return '';
  return dayKey(at);
}

/** The newest of the records' days, or '' when none says. */
export const newestDay = (records, now = Date.now()) => (Array.isArray(records) ? records : []).map((r) => savedDay(r, now)).sort().pop() || '';
