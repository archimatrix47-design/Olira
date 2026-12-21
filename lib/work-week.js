// BOX work-week: the working week (WO-11, WO-29): the opening hours per weekday, the holidays and
// the follow-up limits of each line, in one place the manager edits on "Working week". Until the
// manager saves it, the owner's hours and WO-29's limits hold (lib/working-time.js). The 2027
// public holidays are offered as suggestions; a day counts only once the manager accepts it.
//
//   GET  /api/team/work-week   the teams and the manager: the week, and the suggestions left to answer
//   POST /api/team/work-week   the manager: the whole week, checked
//
// Stored in DATA_DIR/work-week.json. The pages' build reads it for the hours under the forms
// (src/lib/site-data.ts), and the buyer's confirmation for the closed-day sentence.
import path from 'node:path';
import { cleanWeek, weekOf, HOLIDAYS_2027 } from './working-time.js';

/** The holidays still to accept or decline: not past, not taken, not declined. */
export const suggestionsFor = (week, now = Date.now()) => {
  const today = new Date(now + 3 * 3600000).toISOString().slice(0, 10);
  return HOLIDAYS_2027.filter((x) => x.day >= today && !week.holidays.some((y) => y.day === x.day) && !(week.declined || []).includes(x.day));
};

export function registerWorkWeek(app, { dataDir, readJsonFile, writeJsonFile, audit, roleAuth, teamAuth }) {
  const file = path.join(dataDir, 'work-week.json');
  const saved = () => readJsonFile(file, null);
  const read = () => weekOf(saved());
  const manager = roleAuth(['manager'], 'Only the manager sets the working week.');

  app.get('/api/team/work-week', teamAuth, (req, res) => {
    const week = read(), s = saved();
    res.set('Cache-Control', 'no-store');
    res.json({ week, setAt: s?.setAt || null, setBy: s?.setBy || null, suggestions: req.user.role === 'manager' ? suggestionsFor(week) : [] });
  });

  app.post('/api/team/work-week', manager, (req, res) => {
    const r = cleanWeek(req.body?.week);
    if (r.error) return res.status(400).json({ error: r.error, field: r.field });
    const out = { ...r.week, setAt: new Date().toISOString(), setBy: { id: req.user.id, name: req.user.name } };
    if (!writeJsonFile(file, out)) return res.status(500).json({ error: 'The working week could not be saved.' });
    audit('work_week_saved', req, { by: req.user.id, holidays: r.week.holidays.length });
    res.json({ success: true, week: r.week, setAt: out.setAt, setBy: out.setBy, suggestions: suggestionsFor(r.week) });
  });

  // the week the server counts with: the buyer's confirmation asks it whether today is closed
  return { workWeek: read };
}
