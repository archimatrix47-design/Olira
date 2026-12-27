// Monthly targets per business line, set by the manager: enquiries received,
// quotes sent, the value won and the share of buyers contacted within 24 hours (WO-29),
// month by month on the manager's Targets screen; empty until set. The dashboard and each team's
// Insights show progress against them; the numbers themselves are counted in
// the browser from the enquiries (src/scripts/team/targets-progress.js).
//
//   GET  /api/team/targets   the manager and both teams (a team gets its own line)
//   POST /api/team/targets   the manager only: { month: 'YYYY-MM', targets: { agri: {...}, pack: {...} } };
//                            without a month, the targets for every month that has none of its own (the first form)
//
// When a month is over, its targets and what came of them are written down once (WO-18) and never
// worked out again: a new target does not change what was reached under the old one. That happens
// from the second day of the new month, when every enquiry is old enough to have been answered.
import path from 'node:path';
import { progress } from './targets-progress.js';
import { monthSpan, monthName } from './periods.js';

export const CURRENCIES = ['USD', 'EUR', 'ETB'];
const LINES = ['agri', 'pack'];
const whole = (v, max) => { if (v === '' || v === null || v === undefined) return null; const n = Number(String(v).replace(/[\s,]/g, '')); return Number.isInteger(n) && n >= 0 && n <= max ? n : NaN; };

/** Returns { targets } or { error }. Blank means "no target". */
export function cleanTargets(raw) {
  const out = {};
  for (const line of LINES) {
    const t = raw?.[line] || {};
    const enquiries = whole(t.enquiries, 100000), quotes = whole(t.quotes, 100000), wonValue = whole(t.wonValue, 1e12), contacted = whole(t.contacted, 100);
    if ([enquiries, quotes, wonValue].some(Number.isNaN)) return { error: 'Targets are whole numbers, or blank for no target.' };
    if (Number.isNaN(contacted)) return { error: 'Buyers contacted within 24 hours is a share from 0 to 100, or blank for no target.' };
    const currency = CURRENCIES.includes(t.currency) ? t.currency : line === 'pack' ? 'ETB' : 'USD';
    out[line] = { enquiries, quotes, wonValue, currency, contacted };
  }
  return { targets: out };
}

/** This month in Addis Ababa: "2027-02". */
export const thisMonth = (now = Date.now()) => new Date(now + 3 * 3600000).toISOString().slice(0, 7);

const MONTHS_BACK = 3; // the ones the Targets screen shows

export function registerTargets(app, { dataDir, readJsonFile, writeJsonFile, audit, logError = () => {}, roleAuth, leads = null }) {
  const file = path.join(dataDir, 'targets.json');
  const raw = () => readJsonFile(file, {}) || {};
  const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;
  // a month's own targets, else the ones set for every month
  const read = (month) => { const r = raw(); return cleanTargets(MONTH.test(month || '') && r.months?.[month] ? r.months[month] : r).targets; };
  const resultOf = (month) => { const r = raw().results; return r && MONTH.test(month || '') && Object.hasOwn(r, month) ? r[month] : null; };
  /** The targets that held in a month that is over: its own, else the ones for every month, unless those were changed after it. */
  const heldIn = (r, m) => (r.months?.[m.from.slice(0, 7)] ? cleanTargets(r.months[m.from.slice(0, 7)]).targets : Date.parse(r.updatedAt) >= m.end ? null : cleanTargets(r).targets);
  /** Write down the result of each month that is over and has none yet: { keptAt, targets, lines: { agri, pack } }. */
  async function keepResults(now = Date.now()) {
    const due = () => { const r = raw(); return Array.from({ length: MONTHS_BACK }, (_, k) => monthSpan(now, k + 1)).filter((m) => now >= m.end + 86400000 && !Object.hasOwn(r.results || {}, m.from.slice(0, 7))); };
    if (!leads || !due().length) return 0;
    const all = await leads.all(), r = raw(), results = { ...(r.results || {}) }, open = due(); // looked at again after the wait
    for (const m of open) {
      const targets = heldIn(r, m), lines = {};
      for (const line of LINES) { const { month, ...p } = progress(all, targets?.[line] || {}, line, m.until, now); lines[line] = p; }
      results[m.from.slice(0, 7)] = { keptAt: new Date(now).toISOString(), targets, lines };
    }
    return open.length && writeJsonFile(file, { ...r, results }) ? open.length : 0;
  }
  const keep = () => keepResults().catch((e) => { logError('target_results', e); return 0; });
  if (process.env.NODE_ENV !== 'test') {
    setTimeout(keep, 50000).unref();
    setInterval(keep, 3600000).unref();
  }
  const months = () => Object.keys(raw().months || {}).filter((m) => MONTH.test(m)).sort();
  const anyone = roleAuth(['manager', 'agri', 'pack'], 'Targets are for the manager and the teams.');
  const manager = roleAuth(['manager'], 'Only a manager sets the targets.');

  app.get('/api/team/targets', anyone, async (req, res) => {
    const month = typeof req.query.month === 'string' && MONTH.test(req.query.month) ? req.query.month : thisMonth(), boss = req.user.role === 'manager';
    if (boss) await keep();
    const all = read(month);
    res.set('Cache-Control', 'no-store');
    // result: what was kept of this month when it was over; before: of the month before it
    res.json({ targets: boss ? all : { [req.user.role]: all[req.user.role] }, ...(boss && { months: months(), own: !!(raw().months?.[month]), result: resultOf(month), before: resultOf(monthSpan(Date.parse(`${month}-15T00:00:00Z`), 1).from.slice(0, 7)) }) });
  });

  app.post('/api/team/targets', manager, (req, res) => {
    const r = cleanTargets(req.body?.targets), month = req.body?.month;
    if (r.error) return res.status(400).json({ error: r.error });
    if (month !== undefined && (typeof month !== 'string' || !MONTH.test(month))) return res.status(400).json({ error: 'Choose the month.' });
    if (month && month < thisMonth()) return res.status(409).json({ error: `${monthName(month)} is over. Its targets and its result stay as they were.` });
    const was = raw(), at = new Date().toISOString();
    // the targets for every month change: a month that is over keeps the ones it had
    if (!month) for (const m of Array.from({ length: MONTHS_BACK }, (_, k) => monthSpan(Date.now(), k + 1))) {
      const key = m.from.slice(0, 7), held = heldIn(was, m);
      if (held && !was.months?.[key] && was.updatedAt) was.months = { ...(was.months || {}), [key]: { ...held, updatedAt: was.updatedAt, by: was.by } };
    }
    const next = month ? { ...was, months: { ...(was.months || {}), [month]: { ...r.targets, updatedAt: at, by: req.user.id } } } : { ...was, ...r.targets, updatedAt: at, by: req.user.id };
    if (!writeJsonFile(file, next)) return res.status(500).json({ error: 'The targets could not be saved.' });
    audit('targets_saved', req, { by: req.user.id, ...(month && { month }) });
    res.json({ success: true, targets: r.targets });
  });

  // targetsFor: the targets that hold in a month ("2027-02"), for the box site-log
  return { targetsFor: read, keepResults };
}
