// BOX site-log: gathers the figures for the performance log (lib/ai-log.js builds it)
// and keeps one line of main figures per day in ai-log.jsonl, for trends.
import fs from 'fs';
import path from 'path';
import { buildAiLog, snapshotOf } from './ai-log.js';
import { siteUrl } from './site-basics.js';
import { dayKey, dayStart } from './format.js';
import { before } from './periods.js';

const DAY = 86400000, KEPT_DAYS = 400; // the visitor counts are kept 400 days (lib/analytics.js)

export function registerSiteLog(app, { dataDir, distPath, readJsonFile, logError, leads, aggregateAnalytics, todayKey, firstTracked, catalogue, agriProducts, listCertificates, runHealthChecks, targetsFor = () => null }) {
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
  async function buildSiteLog({ days, day = null, span = null }) {
    // day: one finished day, whole, for the daily history; the log covers the days up to now.
    // span: the exact days of a week, a month or a quarter (lib/periods.js), for Ask the data
    const ago = (key) => Math.max(0, Math.round((dayStart(todayKey()) - dayStart(key)) / DAY));
    const now = day ? dayStart(day) + DAY - 1 : span ? span.until : Date.now();
    const offset = ago(day || span?.to || todayKey());
    // a week that is not over has visits on its days so far only; what came before it is a whole week
    const counted = span ? ago(span.from) - offset + 1 : days, prevDays = span ? before(span).days : days;
    const inquiries = await leads.all();
    let store = null;
    try { store = await leads.status(); } catch (e) { store = { ok: false }; }
    return buildAiLog({
      now, days: span ? span.days : days, prevDays, judged: span ? Date.now() : now,
      cur: aggregateAnalytics(counted, offset), prev: aggregateAnalytics(prevDays, offset + counted),
      inquiries,
      packaging: catalogue(),
      agri: agriProducts(),
      certificates: listCertificates(),
      emailStatus: readJsonFile(path.join(dataDir, 'email-status.json'), null),
      health: { failing: runHealthChecks().failing, store },
      targets: targetsFor(dayKey(Math.min(now, Date.now())).slice(0, 7)), // the month's own, as on the dashboard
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

  return { buildLog: ({ days, span }) => buildSiteLog({ days, span }), history: readAiHistory, fillHistory };
}
