// BOX old-requests: the Privacy page says "We keep a request for 3 years after our last contact with
// you, then delete it" (WO-25). The website deletes nothing by itself: here the manager gets the list of
// what is due, looks at it, ticks and deletes. How long is KEEP_YEARS in lib/privacy.js, and nowhere else.
//
//   GET  /api/team/manager/old-requests          the manager: { years, total, items, most }
//   POST /api/team/manager/old-requests/delete   the manager: { requests: [id], customers: [id] }
//
// Deleting is what deleting one enquiry has always been (lib/workspace.js: the record with its quotes and
// its map, the files, the AI worker's drafts), and removing one customer from the list (lib/customer-list.js).
import { KEEP_YEARS } from './privacy.js';
import { dayKey } from './format.js';
import { lineOf, referenceOf } from './enquiry.js';
import { contactMarks, joined } from './buyer-match.js';

/** As many as are shown, and may be deleted, at a time. */
const MOST = 200;
const DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * The newest date written anywhere in a request (ms), 0 without one: received, a message or a call either
 * way, a quote, a step of the map, closed. Deleting cannot be undone, so nothing is left out that might have
 * been a contact, and a plan for a later day counts too. Only what the AI worker noted by itself does not.
 */
export function newestDate(v) {
  if (typeof v === 'string') return v.length <= 40 && DATE.test(v) ? Date.parse(v) || 0 : 0;
  if (!v || typeof v !== 'object' || v.type === 'ai-note') return 0;
  return Object.values(v).reduce((newest, x) => Math.max(newest, newestDate(x)), 0);
}

/** The first day that is still kept: the same day KEEP_YEARS ago, in Addis Ababa. */
const keptFrom = (now) => { const d = new Date(now); d.setUTCFullYear(d.getUTCFullYear() - KEEP_YEARS); return dayKey(d); };
const isOver = (last, now) => dayKey(last) < keptFrom(now);

/** An order: won, also when it was put away since. Its papers may have to stay longer, for the books. */
const isOrder = (rec) => rec.status === 'won' || (Array.isArray(rec.history) && rec.history.some((h) => h?.status === 'won'));

/**
 * What is due, the oldest contact first. The page says "our last contact with YOU": a newer request from the
 * same buyer (the same email address, business domain or phone number, as on the Buyers screen) keeps the
 * older ones. A customer from the spreadsheet follows the same rule; the day it was brought in counts as a
 * contact, and one without any date is not in the list.
 */
export function dueToDelete({ requests = [], customers = [], now = Date.now() }) {
  const kindOf = new Map([...requests.map((r) => [r, 'request']), ...customers.map((c) => [c, 'customer'])]);
  const due = [];
  for (const buyer of joined([...kindOf.keys()].filter((r) => r && typeof r === 'object'), contactMarks)) {
    const last = Math.max(...buyer.leads.map(newestDate));
    if (!isOver(last, now)) continue;
    for (const r of buyer.leads) {
      if (!newestDate(r)) continue; // no date says nothing about its age
      const kind = kindOf.get(r);
      due.push({ kind, id: String(r.id), line: lineOf(r), last: new Date(last).toISOString(), ...(kind === 'customer' ? { name: r.company || r.name || '' } : { ref: referenceOf(r), status: r.status || 'new', order: isOrder(r) }) });
    }
  }
  return due.sort((a, b) => a.last.localeCompare(b.last) || a.id.localeCompare(b.id));
}

export function registerOldRequests(app, { leads, roleAuth, makeRateLimiter, logError, deleteLead, customers }) {
  const manager = roleAuth(['manager'], 'Only the manager deletes old requests.');
  const safe = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const storeDown = (res, e, more = {}) => {
    logError('lead_store_unavailable', e);
    return res.status(503).json({ error: `The enquiry list cannot be reached right now. ${more.deleted ? `${more.deleted} deleted before that. ` : ''}Try again in a minute.`, code: 'store_unavailable', ...more });
  };
  const dueNow = async () => dueToDelete({ requests: await leads.all(), customers: customers.all() });
  const answer = (items) => ({ years: KEEP_YEARS, total: items.length, most: MOST, items: items.slice(0, MOST) });

  app.get('/api/team/manager/old-requests', manager, safe(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { return res.json(answer(await dueNow())); } catch (e) { return storeDown(res, e); }
  }));

  const ids = (v) => [...new Set((Array.isArray(v) ? v : []).filter((x) => typeof x === 'string' && x))];
  app.post('/api/team/manager/old-requests/delete', makeRateLimiter(20, 'old-requests'), manager, safe(async (req, res) => {
    const requests = ids(req.body?.requests), people = ids(req.body?.customers);
    if (!requests.length && !people.length) return res.status(400).json({ error: 'Tick what you want to delete first.' });
    if (requests.length + people.length > MOST) return res.status(400).json({ error: `Up to ${MOST} at a time.` });
    let deleted = 0;
    try {
      // looked at again now, not when the list was opened: whoever was in contact since stays
      const due = new Set((await dueNow()).map((x) => `${x.kind} ${x.id}`));
      for (const id of requests) {
        const rec = due.has(`request ${id}`) ? await leads.get(id) : null;
        if (rec && isOver(newestDate(rec), Date.now()) && await deleteLead(req, rec)) deleted++;
      }
      for (const id of people) if (due.has(`customer ${id}`) && customers.remove(req, id) === 'removed') deleted++;
      return res.json({ success: true, deleted, kept: requests.length + people.length - deleted, ...answer(await dueNow()) });
    } catch (e) { return storeDown(res, e, { deleted }); }
  }));
  return {};
}
