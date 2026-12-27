// BOX scorecard (WO-18): the business week by week and month by month, for the manager. The last
// 8 weeks or months side by side, for each line and for both together. It counts nothing its own
// way: the figures come from lib/period-figures.js, which the Report and Ask the data use too, the
// late follow-ups from lib/follow-rules.js, and the visitors from the box analytics.
//
//   GET /api/team/manager/scorecard?by=week|month   the manager only: counts and totals, never a name
//
// What only a day itself can tell is written down when it is over (DATA_DIR/scorecard.json): how many
// follow-ups were late at its end. Where nothing was written down, or the visits of a week were not
// counted, the answer says so (null and why): never a 0 that nobody counted.
import path from 'node:path';
import { lineOfLead, fromWebsite } from './lead-rules.js';
import { plan } from './follow-rules.js';
import { DEFAULT_WEEK } from './working-time.js';
import { dayKey, dayStart, isDay, CHANNEL_NAMES } from './format.js';
import { addDays, spansBack } from './periods.js';
import { periodFigures } from './period-figures.js';
import { buyerTimes } from './buyer-match.js';

const DAY = 86400000, HOUR = 3600000;
export const COLUMNS = 8;
const KEPT_DAYS = 400; // as long as the visits (lib/analytics.js)
const NOTED_UNTIL = 12; // o'clock: later that day the late ones of the night have been worked on
const LINES = { all: () => true, agri: (l) => lineOfLead(l) === 'agri', pack: (l) => lineOfLead(l) === 'pack' };

/** Late follow-ups at a moment, as on the manager's Follow-ups screen: { agri, pack }. */
export function waitingNow(list, { now = Date.now(), week = DEFAULT_WEEK } = {}) {
  const out = { agri: 0, pack: 0 };
  for (const d of plan(list, { now, week, oversees: true })) if (d.group === 'late') out[lineOfLead(d.lead)]++;
  return out;
}

/**
 * The scorecard: { by, at, columns: [{ from, to, soFar }], lines: { all, agri, pack: [figures] },
 * notes }. visitsOf(days, offset): the box analytics' count of whole days; waiting: what was written
 * down, by day; firstTracked: the first day with visits by source, or null.
 */
export function scorecardOf(list, { by = 'week', now = Date.now(), week = DEFAULT_WEEK, waiting = {}, visitsOf = null, firstTracked = null } = {}) {
  const spans = spansBack(by, COLUMNS, now), today = dayStart(dayKey(now)), late = waitingNow(list, { now, week });
  const visits = spans.map((s) => {
    const last = s.soFar ? today : dayStart(s.to), days = Math.round((last - s.start) / DAY) + 1, offset = Math.round((today - last) / DAY);
    // half a week of visits beside a whole week of enquiries is no rate
    if (!visitsOf || !firstTracked || s.from < firstTracked || s.start < now - KEPT_DAYS * DAY) return { visitors: null, sourcesFrom: null, channels: null };
    const a = visitsOf(days, offset);
    return { visitors: a.uniques, sourcesFrom: a.sourcesFrom || null, channels: a.sourcesFrom ? null : a.channels || {} };
  });
  const lines = {};
  for (const [line, mine] of Object.entries(LINES)) {
    const own = list.filter(mine), buyers = buyerTimes(own);
    lines[line] = spans.map((s, k) => {
      const f = periodFigures(own, s, { now, buyers }), v = visits[k];
      const noted = Object.hasOwn(waiting, s.to) ? waiting[s.to] : null;
      const count = s.soFar ? late : noted;
      const web = v.channels && own.filter((l) => { const t = Date.parse(l.createdAt); return fromWebsite(l) && t >= s.start && t < s.end; });
      return {
        ...f,
        waiting: count ? (line === 'all' ? count.agri + count.pack : count[line]) : null,
        visitors: v.visitors,
        // by what brought them: visits, and the enquiries sent on the day of the visit; null while the visits by source are not right yet
        sources: web && Object.fromEntries(Object.keys(CHANNEL_NAMES).map((c) => [c, { visits: Number(v.channels[c]) || 0, enquiries: web.filter((l) => l.came?.channel === c).length }]).filter(([, x]) => x.visits || x.enquiries)),
      };
    });
  }
  const noted = Object.keys(waiting).filter(isDay).sort()[0] || null;
  return { by, at: new Date(now).toISOString(), columns: spans.map(({ from, to, soFar }) => ({ from, to, soFar })), lines, notes: { waitingSince: noted, visitsSince: firstTracked, sourcesSince: visits.map((v) => v.sourcesFrom).filter(Boolean).sort().at(-1) || null } };
}

export function registerScorecard(app, { dataDir, readJsonFile, writeJsonFile, logError, roleAuth, leads, workWeek = () => DEFAULT_WEEK, aggregateAnalytics, firstTracked }) {
  const file = path.join(dataDir, 'scorecard.json');
  const manager = roleAuth(['manager'], 'The scorecard is for managers.');
  const read = () => { const w = readJsonFile(file, null)?.waiting; return w && typeof w === 'object' && !Array.isArray(w) ? w : {}; };

  /**
   * Write down how many follow-ups were late at the end of yesterday, once, and only until noon: later
   * in the day they have been worked on, and the number would be too good. A day the website slept
   * through has none, and the screen says so.
   */
  async function noteWaiting(now = Date.now()) {
    const today = dayKey(now), day = addDays(today, -1), kept = read();
    if (Object.hasOwn(kept, day) || now - dayStart(today) >= NOTED_UNTIL * HOUR) return false;
    const list = await leads.all(), oldest = addDays(today, -KEPT_DAYS), again = read();
    const next = Object.fromEntries(Object.entries({ ...again, [day]: waitingNow(list, { now: dayStart(today) - 1, week: workWeek() }) }).filter(([d]) => d >= oldest).sort());
    return writeJsonFile(file, { waiting: next });
  }
  const note = () => noteWaiting().catch((e) => { logError('scorecard_note', e); return false; });
  if (process.env.NODE_ENV !== 'test') {
    setTimeout(note, 45000).unref();
    setInterval(note, 15 * 60000).unref();
  }

  app.get('/api/team/manager/scorecard', manager, async (req, res) => {
    const by = req.query.by ?? 'week';
    if (by !== 'week' && by !== 'month') return res.status(400).json({ error: 'By week or by month.' });
    res.set('Cache-Control', 'no-store');
    try {
      await note();
      res.json(scorecardOf(await leads.all(), { by, week: workWeek(), waiting: read(), visitsOf: aggregateAnalytics, firstTracked: firstTracked() }));
    } catch (e) { logError('scorecard', e); res.status(503).json({ error: 'The scorecard cannot be counted just now (the enquiry store did not answer). Try again in a few minutes.' }); }
  });

  return { noteWaiting };
}
