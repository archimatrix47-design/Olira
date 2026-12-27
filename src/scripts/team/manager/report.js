// Manager's report: the enquiry pipeline for the period, for both lines or one.
// How many arrived, how fast the team answered, how good they were, where they
// came from and what they asked for.
import { $, $$, h, toast } from '../../admin/api.js';
import * as store from '../../admin/store.js';
import { columns, barList, tableFor, empty } from '../../admin/charts.js';
import { kpiCard, contactCard, bucketsFor } from '../../admin/widgets.js';
import { int, pct, hours, delta, staffDate, NO_DATA } from '../../../../lib/format.js';
import { weekSpan, monthSpan, lastDays, before, readSpan, daysText } from '../../../../lib/periods.js';
import { periodFigures, moneyText } from '../../../../lib/period-figures.js';
import { VALUES_NOTE } from '../../../../lib/vat.js';
import { fromWebsite, sourceOf, SOURCE_LABEL, twoParts, twoPartsText, othersSince, othersNote } from '../../../../lib/lead-rules.js';
import { STAGES, lineOfLead, scoreOf, contactSpeed, firstContactAt, closedIn, inPeriod, ageHours, productDemand, whyLost, whyLostByProduct } from '../../../../lib/lead-rules.js';
import { OPEN } from '../session.js';

let everything = [];
let bound = false;
const view = () => $('[data-view="report"]');
const line = () => $('input[name="reportLine"]:checked').value;

/* The period: the last 7, 30, 90 or 365 days (kept from screen to screen), a week or a month as the
   business counts them, or the days a link gave: the Scorecard and Ask the data open the Report for
   exactly the days they counted (WO-18). */
const CALENDAR = { w0: () => weekSpan(), w1: () => weekSpan(Date.now(), 1), m0: () => monthSpan(), m1: () => monthSpan(Date.now(), 1) };
let own = null; // { from, to } while a week, a month or a link's days are chosen
const period = () => (own && readSpan(own.from, own.to).span) || lastDays(store.getDays());
function choosePeriod(select) {
  const now = own && Object.keys(CALENDAR).find((k) => { const s = CALENDAR[k](); return s.from === own.from && s.to === own.to; });
  const linked = select.querySelector('option[value="own"]');
  if (linked) { linked.hidden = !own || !!now; if (own && !now) linked.textContent = daysText(own); }
  select.value = own ? now || 'own' : String(store.getDays());
}

export async function show({ params } = {}) {
  if (!bound) {
    bound = true;
    $$('input[name="reportLine"]').forEach((r) => r.addEventListener('change', () => { render(); writeUrl(); }));
    $('#reportPeriod').addEventListener('change', (e) => {
      const v = e.currentTarget.value;
      if (v === 'own') return;
      own = CALENDAR[v] ? CALENDAR[v]() : null;
      if (!own) store.setDays(Number(v));
      choosePeriod($('#reportPeriod')); render(); writeUrl();
    });
  }
  const asked = readSpan(params?.get('from'), params?.get('to'));
  own = asked.span ? { from: asked.span.from, to: asked.span.to } : null;
  choosePeriod($('#reportPeriod'));
  const ln = params?.get('line');
  $(`input[name="reportLine"][value="${ln === 'agri' || ln === 'pack' ? ln : 'all'}"]`).checked = true;
  view().setAttribute('aria-busy', 'true');
  try {
    const d = await store.inquiries();
    everything = Array.isArray(d?.inquiries) ? d.inquiries : [];
    render();
  } catch (e) { if (e.status !== 401) toast(e.message, 'error'); }
  finally { view().removeAttribute('aria-busy'); }
}

function writeUrl() {
  const p = new URLSearchParams(own ? { from: own.from, to: own.to } : { days: String(store.getDays()) });
  if (line() !== 'all') p.set('line', line());
  history.replaceState(null, '', `#report?${p}`);
}

function render() {
  const p = period(), days = p.days, ln = line();
  const all = ln === 'all' ? everything : everything.filter((l) => lineOfLead(l) === ln);
  const both = ln === 'all';
  // a week that is not over is compared with nothing: three days are not a week
  const was = p.soFar ? null : before(p), than = (now, then) => (was ? delta(now, then) : null);
  const cur = inPeriod(all, days, 0, p.until), prev = was ? inPeriod(all, was.days, 0, was.until) : [];
  // by the day they were closed, whenever they arrived: a deal takes weeks
  const won = closedIn(all, 'won', days, 0, p.until).length, gone = closedIn(all, 'lost', days, 0, p.until), lost = gone.length;
  const winRate = won + lost ? (won / (won + lost)) * 100 : null;
  const avg = (list) => (list.length ? list.reduce((n, l) => n + scoreOf(l).score, 0) / list.length : null);
  const avgScore = avg(cur), prevAvg = avg(prev);
  const open = all.filter((l) => OPEN.includes(l.status)).length;

  $('#enKpis').replaceChildren(
    kpiCard({ label: 'Enquiries', value: int(cur.length), delta: than(cur.length, prev.length), context: `${twoPartsText(twoParts(cur))}${both ? `. Agriculture ${cur.filter((l) => lineOfLead(l) === 'agri').length}, packaging ${cur.filter((l) => lineOfLead(l) === 'pack').length}` : ''}` }),
    kpiCard({ label: 'Open pipeline', value: int(open), context: `${all.filter((l) => l.status === 'new').length} new, ${all.filter((l) => l.status === 'quoted').length} quoted, across all time` }),
    contactCard(cur, prev),
    kpiCard({ label: 'Win rate', value: winRate == null ? NO_DATA : pct(winRate, 0), context: won + lost ? `${won} won, ${lost} lost this period` : 'Mark enquiries Won or Lost to measure it' }),
    kpiCard({ label: 'Average lead score', value: avgScore == null ? NO_DATA : String(Math.round(avgScore)), delta: avgScore == null || prevAvg == null ? null : than(avgScore, prevAvg), context: 'Out of 100, from the details buyers give' }),
  );
  // what the Scorecard and Ask the data say about the same days, counted by the same rules (lib/period-figures.js)
  const f = periodFigures(all, p), noValue = (n) => (n ? `${int(n)} without a value` : '');
  const money = (sums, missing, none) => [moneyText(sums), noValue(missing)].filter(Boolean).join(', ') || none;
  $('#enDeals').replaceChildren(
    kpiCard({ label: 'Enquiries quoted', value: int(f.quoted), context: money(f.quotedValue, f.quotedWithoutValue, 'By the day the first quote was sent') }),
    kpiCard({ label: 'Quote rate', value: f.quoteRate.share == null ? NO_DATA : pct(f.quoteRate.share * 100, 0), context: f.quoteRate.of ? `${int(f.quoteRate.quoted)} of the ${int(f.quoteRate.of)} that arrived have been quoted since` : 'No enquiries in this period' }),
    kpiCard({ label: 'Won', value: int(f.won), context: money(f.wonValue, f.wonWithoutValue, 'By the day it was marked Won') }),
    kpiCard({ label: 'Quoted and waiting', value: int(f.quotedWaiting), context: p.soFar || p.rolling ? 'Now, across all time' : `At the end of ${staffDate(p.until, { year: false })}` }),
    kpiCard({ label: 'Repeat buyers', value: int(f.repeatBuyers), context: 'Wrote in this period, and before it' }),
  );
  // from which day clients who did not use the website are in these figures, and how this period's came (WO-14)
  $('#enOthers').textContent = `${othersNote(othersSince(everything))} Enquiries per 100 visitors and "contacted within 24 hours" count website enquiries only. ${VALUES_NOTE}`;
  const ways = {};
  for (const l of cur) ways[sourceOf(l)] = (ways[sourceOf(l)] || 0) + 1;
  $('#enWays').replaceChildren(barList(Object.entries(ways).sort((x, y) => y[1] - x[1]).map(([k, v]) => ({ label: SOURCE_LABEL[k], value: v })), { emptyText: 'No enquiries in this period.' }));

  // volume over time, by business line
  const buckets = bucketsFor(days, p.rolling ? null : p).map((b) => {
    const inB = all.filter((l) => { const t = Date.parse(l.createdAt); return t >= b.start && t < b.end; });
    return { label: b.label, values: both ? [inB.filter((l) => lineOfLead(l) === 'agri').length, inB.filter((l) => lineOfLead(l) === 'pack').length] : [inB.length] };
  });
  const series = both ? ['Agriculture', 'Packaging'] : [ln === 'pack' ? 'Packaging' : 'Agriculture'];
  $('#enVolume').replaceChildren(cur.length
    ? h('div', {}, columns(buckets, { series, width: $('#enVolume').clientWidth, label: `Enquiries over time: ${cur.length} in this period` }),
      tableFor('Enquiries over time', ['Period', ...series], buckets.map((b) => [b.label, ...b.values.map(int)])))
    : empty('No enquiries in this period.'));

  // pipeline
  const inStage = { ...Object.fromEntries(STAGES.map((s) => [s.id, cur.filter((l) => l.status === s.id).length])), won, lost };
  const max = Math.max(1, ...Object.values(inStage));
  $('#enPipeline').replaceChildren(
    h('div', { class: 'v-bigstat' }, h('strong', {}, winRate == null ? NO_DATA : pct(winRate, 0)), h('span', {}, 'of closed enquiries were won')),
    cur.length || won || lost ? h('ol', { class: 'v-pipe', 'aria-label': 'Enquiries by stage' }, STAGES.map((s) => {
      const n = inStage[s.id];
      const b = h('b'); b.style.width = `${(n / max) * 100}%`;
      return h('li', { class: s.id === 'won' ? 'is-won' : s.open ? '' : 'is-closed' }, h('span', {}, s.label), h('i', { 'aria-hidden': 'true' }, b), h('span', {}, int(n)));
    })) : empty('No enquiries in this period.'));

  // why we lose: what staff said when they closed it, by line and by product
  const reasons = (list) => barList(whyLost(list).map((r) => ({ label: r.label, value: r.count })));
  $('#enLost').replaceChildren(...(lost ? [
    ...(both ? ['agri', 'pack'].map((l) => [l, gone.filter((x) => lineOfLead(x) === l)]).filter(([, list]) => list.length)
      .flatMap(([l, list]) => [h('h3', { class: 'v-sub' }, `${l === 'pack' ? 'Packaging' : 'Agriculture'}, ${int(list.length)} lost`), reasons(list)]) : [reasons(gone)]),
    h('h3', { class: 'v-sub' }, 'By product'),
    h('table', { class: 'a-table t-lost' }, h('caption', { class: 'sr-only' }, 'Why we lose, by product'),
      h('thead', {}, h('tr', {}, ['Product', 'Lost', 'Why'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, whyLostByProduct(gone).slice(0, 12).map((p) => h('tr', {}, h('th', { scope: 'row' }, p.product), h('td', {}, int(p.lost)), h('td', {}, p.why.map((r) => `${r.label} ${int(r.count)}`).join(', ')))))),
  ] : [empty('Nothing was lost in this period.')]));

  // response speed
  const waiting = cur.filter((l) => OPEN.includes(l.status) && firstContactAt(l) === null);
  const speedItems = contactSpeed(cur).map((r) => (r.label === 'Not contacted yet' && r.value && waiting.length ? { ...r, note: `The oldest still open has waited ${hours(Math.max(...waiting.map(ageHours)))}` } : r));
  $('#enSpeed').replaceChildren(
    cur.length ? barList(speedItems, { max: Math.max(1, ...speedItems.map((i) => i.value)) }) : empty('No enquiries in this period.'),
    h('p', { class: 'v-note' }, 'Studies of inbound sales leads find that a reply within the first hour makes a lead several times more likely to turn into business than a reply the next day.'),
    cur.length ? tableFor('Response speed', ['Time to the first contact', 'Enquiries'], speedItems.map((i) => [i.label, int(i.value)])) : h('span'));

  // lead quality
  const bands = { strong: 0, fair: 0, thin: 0 };
  const missing = {};
  cur.forEach((l) => {
    const sc = scoreOf(l); bands[sc.band]++;
    sc.checks.filter((c) => !c.ok).forEach((c) => { missing[c.gap] = (missing[c.gap] || 0) + 1; });
  });
  const gaps = Object.entries(missing).sort((x, y) => y[1] - x[1]).slice(0, 3);
  $('#enQuality').replaceChildren(
    cur.length ? barList([
      { label: 'Strong (70 and over)', value: bands.strong },
      { label: 'Fair (40 to 69)', value: bands.fair },
      { label: 'Thin (under 40)', value: bands.thin },
    ], { max: Math.max(1, cur.length) }) : empty('No enquiries in this period.'),
    gaps.length ? h('p', { class: 'v-note' }, `Most often missing: ${gaps.map(([k, n]) => `${k} (${n})`).join(', ')}. Asking for these in the first reply speeds up quoting.`) : h('span'));

  // markets and products
  const markets = {}, ports = {}, products = productDemand(cur); // a packing list counts for every product in it
  cur.forEach((l) => {
    const d = scoreOf(l).details;
    if (d.market) markets[d.market.name] = (markets[d.market.name] || 0) + 1;
    if (d.port) ports[d.port] = (ports[d.port] || 0) + 1;
  });
  const top = (o, n = 5) => Object.entries(o).sort((x, y) => y[1] - x[1]).slice(0, n).map(([label, value]) => ({ label, value }));
  $('#enMarkets').replaceChildren(
    h('h3', { class: 'a-label', style: 'margin-bottom:10px' }, 'Markets'),
    barList(top(markets), { emptyText: 'No phone codes or country email domains yet.' }),
    h('h3', { class: 'a-label', style: 'margin:16px 0 10px' }, 'Asked for'),
    barList(top(products), { tone: 'b', emptyText: 'No enquiries in this period.' }),
    Object.keys(ports).length ? h('p', { class: 'v-note' }, `Destination ports named: ${top(ports, 6).map((p) => `${p.label} (${p.value})`).join(', ')}.`) : h('span'));
}
