// Manager's Scorecard (WO-18): the last eight weeks or months side by side, for one business line
// or both. The server counts it (lib/scorecard.js); this only writes it down, on the screen and on
// one sheet of paper. A figure nobody counted reads "Not known", with the reason under the table;
// a counted 0 reads 0. Counts and totals only: there are no names in it.
import { $, $$, h, api, toast } from '../../admin/api.js';
import { int, pct, decimal, believable, shortDate, longDate, staffDate, UNDER_COUNTED, CHANNEL_NAMES, MONTHS } from '../../../../lib/format.js';
import { MEANS, moneyText } from '../../../../lib/period-figures.js';
import { VALUES_NOTE } from '../../../../lib/vat.js';
import { daysText, monthName } from '../../../../lib/periods.js';

const LINE = { all: 'Both lines', agri: 'Agriculture', pack: 'Packaging' };
const known = {}; // by week and by month, as the server last sent it
let bound = false, asked = 0;
const chosen = (name) => $(`input[name="${name}"]:checked`).value;

export async function show({ params } = {}) {
  if (!bound) {
    bound = true;
    $$('input[name="scLine"], input[name="scBy"]').forEach((r) => r.addEventListener('change', () => { writeUrl(); load(); }));
    $('#scPrint').addEventListener('click', print);
    $('#scMeans').replaceChildren(...Object.entries(LABELS).flatMap(([k, label]) => [h('dt', {}, label), h('dd', {}, MEANS[k])]));
  }
  const ln = params?.get('line'), by = params?.get('by');
  $(`input[name="scLine"][value="${ln === 'agri' || ln === 'pack' ? ln : 'all'}"]`).checked = true;
  $(`input[name="scBy"][value="${by === 'month' ? 'month' : 'week'}"]`).checked = true;
  await load();
}

function writeUrl() {
  const p = new URLSearchParams();
  if (chosen('scBy') === 'month') p.set('by', 'month');
  if (chosen('scLine') !== 'all') p.set('line', chosen('scLine'));
  history.replaceState(null, '', `#scorecard${p.size ? `?${p}` : ''}`);
}

async function load() {
  const by = chosen('scBy'), turn = ++asked, view = $('[data-view="scorecard"]');
  if (known[by]) render();
  view.setAttribute('aria-busy', 'true');
  try {
    const data = await api(`/api/team/manager/scorecard?by=${by}`);
    known[by] = data;
    if (turn === asked) render(); // the other view was chosen meanwhile
  } catch (e) { if (e.status !== 401 && turn === asked) { toast(e.message, 'error'); if (!known[by]) $('#scTable').replaceChildren(h('p', { class: 'v-empty' }, e.message)); } }
  finally { if (turn === asked) view.removeAttribute('aria-busy'); }
}

function render() {
  const data = known[chosen('scBy')], line = chosen('scLine');
  if (!data) return;
  const box = $('#scTable');
  box.replaceChildren(scoreTable(data, line, { links: true }));
  box.scrollLeft = box.scrollWidth; // on a phone the running week is the one in view
  $('#scNotes').replaceChildren(...notesOf(data, line).map((t) => h('p', { class: 'a-note' }, t)));
  $('#scPrint').disabled = false;
}

/* ---------- the rows, as words ---------- */

const LABELS = {
  received: 'Enquiries received', contacted: 'Buyers contacted within 24 hours', waiting: 'Waiting now', quoted: 'Enquiries quoted', quoteRate: 'Quote rate',
  won: 'Won', winRate: 'Win rate', topLost: 'Most lost for', quotedWaiting: 'Quoted and waiting', repeatBuyers: 'Repeat buyers', per100: 'Website enquiries per 100 visitors',
};
const UNKNOWN = { text: 'Not known', unknown: true };
const NOT_COUNTED = UNDER_COUNTED[0].toUpperCase() + UNDER_COUNTED.slice(1);
const share = (s) => pct(s * 100, 0);
// more enquiries than visitors cannot be: the visits were under-counted, and that is said instead of a number
const rateCell = (n, of) => { const r = of ? (n / of) * 100 : null, small = [`${int(n)} of ${int(of)}`]; return r === null ? { text: n ? NOT_COUNTED : 'No visits', quiet: true } : believable(r) ? { text: decimal(r), small } : { text: NOT_COUNTED, small, quiet: true }; };

/** The table's rows for one line: [{ key, label, sub, cells: [{ text, small: [], unknown }] }], a cell for each week or month. */
export function rowsOf(data, line) {
  const figs = data.lines[line], cells = (f) => figs.map((x, k) => { const c = f(x, data.columns[k]); return { small: [], ...c, small: (c.small || []).filter(Boolean) }; });
  const row = (key, f, more = {}) => ({ key, label: LABELS[key], cells: cells(f), ...more });
  // each currency on its own line, never added
  const money = (sums, missing) => [...Object.entries(sums).map(([c, v]) => moneyText({ [c]: v })), missing ? `${int(missing)} without a value` : ''];
  const channels = [...new Set(figs.flatMap((x) => Object.keys(x.sources || {})))];
  const sources = Object.keys(CHANNEL_NAMES).filter((c) => channels.includes(c));
  return [
    row('received', (x) => ({ text: int(x.received), small: [x.received !== x.website && `${int(x.website)} website`] })),
    row('contacted', (x, c) => (x.contacted.of ? { text: share(x.contacted.share), small: [`${int(x.contacted.count)} of ${int(x.contacted.of)}`] }
      : { text: c.soFar && x.website ? 'Too early' : 'None to count', quiet: true })),
    row('waiting', (x) => (x.waiting === null ? UNKNOWN : { text: int(x.waiting) })),
    row('quoted', (x) => ({ text: int(x.quoted), small: money(x.quotedValue, x.quotedWithoutValue) })),
    row('quoteRate', (x) => (x.quoteRate.of ? { text: share(x.quoteRate.share), small: [`${int(x.quoteRate.quoted)} of ${int(x.quoteRate.of)}`] } : { text: 'None to count', quiet: true })),
    row('won', (x) => ({ text: int(x.won), small: money(x.wonValue, x.wonWithoutValue) })),
    row('winRate', (x) => (x.winRate === null ? { text: 'None closed', quiet: true } : { text: share(x.winRate), small: [`${int(x.won)} of ${int(x.won + x.lost)}`] })),
    row('topLost', (x) => (x.topLost ? { text: x.topLost.labels.join(', '), small: [`${int(x.topLost.count)} of ${int(x.lost)}`], words: true } : { text: 'None lost', quiet: true })),
    row('quotedWaiting', (x) => ({ text: int(x.quotedWaiting) })),
    row('repeatBuyers', (x) => ({ text: int(x.repeatBuyers) })),
    row('per100', (x) => (x.visitors === null ? UNKNOWN : rateCell(x.website, x.visitors))),
    ...sources.map((c) => ({ key: `per100:${c}`, label: CHANNEL_NAMES[c], sub: true, cells: cells((x) => (x.sources === null ? UNKNOWN : rateCell(x.sources[c]?.enquiries || 0, x.sources[c]?.visits || 0))) })),
  ];
}

/** Why a figure is not known, and what a row leaves out: only what applies to what is shown. */
export function notesOf(data, line) {
  const figs = data.lines[line], n = data.notes, period = data.by === 'month' ? 'month' : 'week', out = [];
  if (figs.some((x) => x.waiting === null)) out.push(`Waiting now: how many follow-ups were late when a ${period} ended is written down each night, ${n.waitingSince ? `since ${longDate(n.waitingSince)}` : 'from now on'}. Where nothing was written down it is not known.`);
  if (figs.some((x) => x.visitors === null)) out.push(n.visitsSince ? `Visitors are counted from ${longDate(n.visitsSince)}. A ${period} that began earlier has no rate.` : 'No visitors have been counted yet, so there is no rate.');
  if (n.sourcesSince && figs.some((x) => x.visitors !== null && x.sources === null)) out.push(`Visits by source are right from ${longDate(n.sourcesSince)}: before that, pages opened inside the website counted as direct.`);
  out.push(`Per 100 visitors counts website enquiries only${line === 'all' ? '' : `, those of ${LINE[line].toLowerCase()}, against the visitors of the whole website`}. A source is known when the enquiry was sent on the day of the visit; the others are in the total. ${VALUES_NOTE}`);
  return out;
}

/* ---------- the table, on the screen and on paper ---------- */

const month = (key) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
export function scoreTable(data, line, { links = false } = {}) {
  const head = data.columns.map((c) => {
    const name = data.by === 'month' ? month(c.from) : `${c.from.slice(0, 7) === c.to.slice(0, 7) ? Number(c.from.slice(8)) : shortDate(c.from)} to ${shortDate(c.to)}`;
    const words = [name, c.soFar ? h('small', {}, 'so far') : null].filter(Boolean);
    if (!links) return h('th', { scope: 'col' }, ...words);
    const q = new URLSearchParams({ from: c.from, to: c.to, ...(line !== 'all' && { line }) });
    return h('th', { scope: 'col' }, h('a', { href: `#report?${q}`, 'aria-label': `${data.by === 'month' ? monthName(c.from) : daysText(c)}${c.soFar ? ', so far' : ''}: open the Report` }, ...words));
  });
  return h('table', { class: 't-score-table' },
    h('caption', { class: 'sr-only' }, `Scorecard, ${LINE[line]}, by ${data.by}`),
    h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, data.by === 'month' ? 'Month' : 'Week'), ...head)),
    h('tbody', {}, rowsOf(data, line).map((r) => h('tr', { class: r.sub ? 'is-sub' : null }, h('th', { scope: 'row' }, r.label),
      r.cells.map((c) => h('td', { class: [c.unknown && 'is-unknown', c.quiet && 'is-quiet', c.words && 'is-words'].filter(Boolean).join(' ') || null }, c.text, ...c.small.map((s) => h('small', {}, s))))))));
}

function print() {
  const data = known[chosen('scBy')], line = chosen('scLine');
  if (!data) return;
  $('#printSheet').replaceChildren(h('div', { class: 't-score-print' },
    h('h1', {}, `Scorecard: ${line === 'all' ? 'agriculture and packaging' : LINE[line].toLowerCase()}`),
    h('p', {}, `${data.by === 'month' ? 'Months' : 'Weeks, Monday to Sunday'}, Addis Ababa time. Counted ${staffDate(data.at, { time: true })}.`),
    scoreTable(data, line),
    ...notesOf(data, line).map((t) => h('p', { class: 't-score-foot' }, t))));
  const title = document.title;
  document.title = `Olira scorecard ${data.columns.at(-1).to}`;
  window.print();
  document.title = title;
}
