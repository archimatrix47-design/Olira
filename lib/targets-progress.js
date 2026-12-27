// Progress against the month's targets, counted from the enquiries: received this
// month, quoted this month (each enquiry once, when its first quote was sent), and the value of
// enquiries won this month (the agreed amount, else the newest quote, in the target's
// currency; a win in another currency, or without a known value, is counted separately so it is
// not silently added at the wrong rate, or as 0). Pure, for the tests. What counts as quoted, won and in which line: lib/lead-rules.js.
import { lineOfLead, closedAt, firstSent, worthOf, withoutValue, twoParts, contactFigure } from './lead-rules.js';
import { monthSpan, monthName } from './periods.js';

/** The month `now` is in, in Addis Ababa: its first moment, the first one after it, and how far through it we are (0 to 1). */
export function monthOf(now = Date.now()) {
  const m = monthSpan(now);
  return { start: m.start, end: m.end, elapsed: Math.min(1, Math.max(0, (now - m.start) / (m.end - m.start))), name: monthName(m.from) };
}

/** { enquiries, quotes, wonValue: { done, target, ... }, month } for one line, up to `now`. judged: the clock for "a day old", later than `now` when a month that is over is counted. */
export function progress(leads, target = {}, line = 'agri', now = Date.now(), judged = now) {
  const m = monthOf(now);
  const mine = (leads || []).filter((l) => lineOfLead(l) === line);
  const arrived = mine.filter((l) => Date.parse(l.createdAt) >= m.start && Date.parse(l.createdAt) <= now), enquiries = arrived.length;
  const quotes = mine.filter((l) => { const q = firstSent(l); return q && q.at >= m.start && q.at <= now; }).length;
  const won = mine.filter((l) => l.status === 'won' && closedAt(l) >= m.start && closedAt(l) <= now);
  const currency = target.currency || (line === 'pack' ? 'ETB' : 'USD');
  const value = won.filter((l) => worthOf(l)?.currency === currency).reduce((n, l) => n + (Number(worthOf(l).total) || 0), 0);
  const elsewhere = won.filter((l) => worthOf(l) && worthOf(l).currency !== currency).length;
  const row = (done, t) => ({ done, target: t ?? null, share: t ? done / t : null, expected: t ? t * m.elapsed : null, onPace: t ? done >= t * m.elapsed : null });
  return {
    month: m, parts: twoParts(arrived),
    enquiries: row(enquiries, target.enquiries),
    quotes: row(quotes, target.quotes),
    wonValue: { ...row(Math.round(value), target.wonValue), currency, won: won.length, otherCurrency: elsewhere, withoutValue: withoutValue(won) },
    // a share, not a count: on pace is simply at or above it so far (WO-29); website enquiries only, as everywhere
    contacted: (() => { const f = contactFigure(arrived, judged); const done = f.share == null ? null : Math.round(f.share * 100), t = target.contacted ?? null; return { done, target: t, of: f.of, share: t && done != null ? done / t : null, expected: t, onPace: t == null || done == null ? null : done >= t }; })(),
  };
}
