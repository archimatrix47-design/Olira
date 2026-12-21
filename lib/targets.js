// Monthly targets per business line, set by the manager: enquiries received,
// quotes sent, the value won and the share of buyers contacted within 24 hours (WO-29),
// month by month on the manager's Targets screen; empty until set. The dashboard and each team's
// Insights show progress against them; the numbers themselves are counted in
// the browser from the enquiries (src/scripts/team/targets-progress.js).
//
//   GET  /api/team/targets   the manager and both teams (a team gets its own line)
//   POST /api/team/targets   the manager only: { month: 'YYYY-MM', targets: { agri: {...}, pack: {...} } };
//                            without a month, the targets for every month that has none of its own (the first form)
import path from 'node:path';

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

export function registerTargets(app, { dataDir, readJsonFile, writeJsonFile, audit, roleAuth }) {
  const file = path.join(dataDir, 'targets.json');
  const raw = () => readJsonFile(file, {}) || {};
  const MONTH = /^20\d\d-(0[1-9]|1[0-2])$/;
  // a month's own targets, else the ones set for every month
  const read = (month) => { const r = raw(); return cleanTargets(MONTH.test(month || '') && r.months?.[month] ? r.months[month] : r).targets; };
  const months = () => Object.keys(raw().months || {}).filter((m) => MONTH.test(m)).sort();
  const anyone = roleAuth(['manager', 'agri', 'pack'], 'Targets are for the manager and the teams.');
  const manager = roleAuth(['manager'], 'Only a manager sets the targets.');

  app.get('/api/team/targets', anyone, (req, res) => {
    const month = MONTH.test(req.query.month || '') ? req.query.month : null, all = read(month || thisMonth());
    res.set('Cache-Control', 'no-store');
    res.json({ targets: req.user.role === 'manager' ? all : { [req.user.role]: all[req.user.role] }, ...(req.user.role === 'manager' && { months: months(), own: !!(raw().months?.[month || thisMonth()]) }) });
  });

  app.post('/api/team/targets', manager, (req, res) => {
    const r = cleanTargets(req.body?.targets), month = req.body?.month;
    if (r.error) return res.status(400).json({ error: r.error });
    if (month !== undefined && !MONTH.test(month)) return res.status(400).json({ error: 'Choose the month.' });
    const was = raw(), at = new Date().toISOString();
    const next = month ? { ...was, months: { ...(was.months || {}), [month]: { ...r.targets, updatedAt: at, by: req.user.id } } } : { ...was, ...r.targets, updatedAt: at, by: req.user.id };
    if (!writeJsonFile(file, next)) return res.status(500).json({ error: 'The targets could not be saved.' });
    audit('targets_saved', req, { by: req.user.id, ...(month && { month }) });
    res.json({ success: true, targets: r.targets });
  });
}
