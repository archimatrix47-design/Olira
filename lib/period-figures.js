// BOX scorecard: the business figures of one period, counted in one place (WO-18). The Scorecard,
// the Report and Ask the data all show what this answers, so a week has one number on every screen.
// What each figure means is not decided here but in lib/lead-rules.js (won and lost by the day
// closed, a quote by the day it was sent) and lib/buyer-match.js (who is the same buyer); this only
// asks them for the period. Counts and totals: no name of a buyer or of staff ever comes out.
// Pure: the server, the browser and the tests use it.
import { inPeriod, quotedIn, closedIn, contactFigure, valueByCurrency, withoutValue, sentQuote, firstSent, whyLost, twoParts } from './lead-rules.js';
import { buyerTimes, repeatIn } from './buyer-match.js';
import { wholeMoney } from './text.js';

/** The stage an enquiry was in at a moment (ms), or null before it arrived. One without a history has always been where it is. */
export function stageAt(i, t) {
  if (!(Date.parse(i?.createdAt) <= t)) return null;
  const hist = (Array.isArray(i.history) ? i.history : []).filter((x) => Number.isFinite(Date.parse(x?.at)));
  const past = hist.filter((x) => Date.parse(x.at) <= t);
  if (past.length === hist.length) return i.status || 'new'; // nothing has changed since
  return past.length ? past.reduce((a, b) => (Date.parse(b.at) >= Date.parse(a.at) ? b : a)).status : 'new';
}
/** Quoted and waiting on the buyer at a moment: in the stage Quoted. */
export const quotedWaitingAt = (list, t) => list.filter((i) => stageAt(i, t) === 'quoted').length;

/**
 * The figures of these enquiries in one span (lib/periods.js), or in the `days` up to `until`.
 * now: the clock, for what must be a day old before it is judged. buyers: buyerTimes(list), when
 * the same list is counted for many periods.
 */
export function periodFigures(list, { days, until }, { now = Date.now(), buyers = buyerTimes(list) } = {}) {
  const arrived = inPeriod(list, days, 0, until), quoted = quotedIn(list, days, 0, until);
  const won = closedIn(list, 'won', days, 0, until), lost = closedIn(list, 'lost', days, 0, until);
  const c = contactFigure(arrived, now), answered = arrived.filter((i) => firstSent(i)).length, why = whyLost(lost);
  const share = (n, of) => (of ? n / of : null);
  return {
    received: arrived.length, website: twoParts(arrived).website,
    contacted: { count: c.inTime, of: c.of, share: c.share, notYet: c.notYet },
    // each enquiry once, on the day its first quote was sent, with the value of the newest quote the buyer has
    quoted: quoted.length, quotedValue: valueByCurrency(quoted, sentQuote), quotedWithoutValue: quoted.filter((i) => !(Number(sentQuote(i)?.total) > 0)).length,
    // of the enquiries that arrived in the period, how many have had a quote since: a new week fills up over the next ones
    quoteRate: { quoted: answered, of: arrived.length, share: share(answered, arrived.length) },
    won: won.length, wonValue: valueByCurrency(won), wonWithoutValue: withoutValue(won),
    lost: lost.length, winRate: share(won.length, won.length + lost.length),
    // the reason given most often; more than one when they are level
    topLost: why.length ? { count: why[0].count, labels: why.filter((r) => r.count === why[0].count).map((r) => r.label) } : null,
    lostReasons: why.map(({ label, count }) => ({ label, count })),
    quotedWaiting: quotedWaitingAt(list, Math.min(until, now)),
    repeatBuyers: repeatIn(buyers, { days, until }),
  };
}

/* ---------- in words, the same on the Scorecard, the Report and in Ask the data ---------- */

/** "USD 92,500 and ETB 120,000": side by side, never added; '' when there is none. */
export const moneyText = (byCurrency) => Object.entries(byCurrency || {}).filter(([, v]) => Math.round(v)).map(([c, v]) => wholeMoney(c, v)).join(' and ');
/** What the rows mean, once, for the screens that show them. */
export const MEANS = {
  received: 'Every enquiry that arrived: the website, calls, visits and new orders.',
  contacted: 'Website enquiries at least a day old whose buyer had a reply, call or message within 24 hours.',
  waiting: 'Late follow-ups, as on the Follow-ups screen. For a week that is over: how many were late when it ended.',
  quoted: 'Counted once, on the day the first quote was sent. A quote that is only saved does not count.',
  quoteRate: 'Of the enquiries that arrived, how many have been quoted since. A recent week still fills up.',
  won: 'By the day it was marked Won, whenever it arrived.',
  winRate: 'Won, out of the won and lost together.',
  topLost: 'The reason staff gave most often for what was marked Lost.',
  quotedWaiting: 'In the stage Quoted: the buyer has the price and has not decided.',
  repeatBuyers: 'Buyers who wrote and had written before, known by their email address or phone number.',
  per100: 'Website enquiries for every 100 visitors. Clients who call or walk in are not in this row.',
};
