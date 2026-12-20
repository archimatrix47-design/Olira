// BOX site-log: gathers the figures for the performance log (lib/ai-log.js builds it)
// and keeps one line of main figures per day in ai-log.jsonl, for trends.
import fs from 'fs';
import path from 'path';
import { buildAiLog, snapshotOf } from './ai-log.js';
import { cleanTargets } from './targets.js';
import { siteUrl } from './site-basics.js';
import { dayKey, dayStart } from './format.js';

const DAY = 86400000, KEPT_DAYS = 400; // the visitor counts are kept 400 days (lib/analytics.js)

export function registerSiteLog(app, { dataDir, distPath, readJsonFile, logError, leads, aggregateAnalytics, todayKey, firstTracked, catalogue, agriProducts, listCertificates, runHealthChecks }) {
  const aiHistoryPath = path.join(dataDir, 'ai-log.jsonl');
  const builtPages = new Map();
  /** A page the build really made (so a made-up address in the analytics never reaches the log). */
  function isBuiltPage(p) {
    if (builtPages.has(p)) return builtPages.get(p);
    const file = path.join(distPath, p.endsWith('/') ? path.join(p, 'index.html') : p);
    const ok = file.startsWith(distPath) && fs.existsSync(file);
    if (builtPages.size < 2000) builtPages.set(p, ok);
    return ok;
  }
  async function buildSiteLog({ days, day = null }) {
    // day: one finished day, whole, for the daily history; the log covers the days up to now
    const now = day ? dayStart(day) + DAY - 1 : Date.now();
    const offset = day ? Math.round((dayStart(todayKey()) - dayStart(day)) / DAY) : 0;
    const inquiries = await leads.all();
    let store = null;
    try { store = await leads.status(); } catch (e) { store = { ok: false }; }
    return buildAiLog({
      now, days,
      cur: aggregateAnalytics(days, offset), prev: aggregateAnalytics(days, offset + days),
      inquiries,
      packaging: catalogue(),
      agri: agriProducts(),
      certificates: listCertificates(),
      emailStatus: readJsonFile(path.join(dataDir, 'email-status.json'), null),
      health: { failing: runHealthChecks().failing, store },
      targets: cleanTargets(readJsonFile(path.join(dataDir, 'targets.json'), {}) || {}).targets,
      isKnownPath: isBuiltPage,
      firstTracked: firstTracked(),
      site: siteUrl(),
    });
  }
  function readAiHistory() {
    try {
      return fs.readFileSync(aiHistoryPath, 'utf8').split('\n').filter(Boolean)
        .map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean)
        .sort((a, b) => String(a.date).localeCompare(String(b.date))).slice(-800); // a day filled in late was added at the end
    } catch (e) { return []; }
  }
  /** Adds a line for yesterday, and for every day since the first line that has none (the server
   *  was off): the counts are kept long enough to work it out. Lines are only ever added. */
  async function fillHistory() {
    const have = new Set(readAiHistory().map((h) => h.date));
    const yesterday = dayKey(Date.now() - DAY);
    const first = [...have].filter((d) => dayStart(d) > Date.now() - KEPT_DAYS * DAY).sort()[0] || yesterday;
    try {
      for (let t = dayStart(first); dayKey(t) <= yesterday; t += DAY) {
        const day = dayKey(t);
        if (have.has(day)) continue;
        const line = snapshotOf(await buildSiteLog({ days: 1, day }), { late: day < yesterday });
        if (line.date === day) fs.appendFileSync(aiHistoryPath, JSON.stringify(line) + '\n');
      }
    } catch (e) { logError('ai-history', e); }
  }
  if (process.env.NODE_ENV !== 'test') {
    setTimeout(fillHistory, 60000).unref();
    setInterval(fillHistory, 3600000).unref();
  }

  return { buildLog: ({ days }) => buildSiteLog({ days }), history: readAiHistory, fillHistory };
}
