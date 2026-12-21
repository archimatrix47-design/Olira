// Manager's pipeline: every open enquiry as a card in its stage, with the value
// of the quotes in each stage, and what was won or lost in the last 30 days.
// A card opens the enquiry in Enquiries, where it is worked; its stage can also
// be changed on the card, with the same confirm step as the enquiry screen. The
// board scrolls sideways on narrow screens, with a fade on the side that has more.
import { $, $$, h, api, toast, formatDate, timeAgo } from '../../admin/api.js';
import { scoreOf, BAND_LABEL, scoreLabel, scoreReasons, STAGES, stageLabel, stageWaits, recentMoves, closedIn, valueByCurrency, worthOf, sentQuote, unsentQuote, withoutValue, noValueNote } from '../../../../lib/lead-rules.js';
import { int } from '../../../../lib/format.js';
import { confirmSelect } from '../../admin/stage-control.js';
import { closing } from '../outcome.js';
import { session, leads, putLead, followupsOf, lineOf, LINE_LABEL, teamOf } from '../session.js';
import { dueOf, dueText, groupOf } from '../../../../lib/follow-rules.js';

const COLUMNS = [
  { id: 'new', label: 'New', note: 'Arrived, nobody on it yet' },
  { id: 'read', label: 'Accepted', note: 'Someone has it, no contact yet' },
  { id: 'contacted', label: 'Contacted', note: 'In conversation' },
  { id: 'quoted', label: 'Quoted', note: 'Waiting on the buyer' },
  { id: 'won', label: 'Won', note: 'Last 30 days', closed: true },
  { id: 'lost', label: 'Lost', note: 'Last 30 days', closed: true },
];
const SHOWN = 12; // the most urgent per column; the rest are a click away in Enquiries
let bound = false;
let all = [];

export async function show({ params } = {}) {
  if (!bound) {
    bound = true;
    $$('input[name="pipeLine"]').forEach((r) => r.addEventListener('change', () => { render(); writeUrl(); }));
    $('#pipeOwner').addEventListener('change', () => { render(); writeUrl(); });
    const group = (line) => { const p = teamOf(line); return p.length ? h('optgroup', { label: LINE_LABEL[line] }, p.map((m) => h('option', { value: m.id }, m.name))) : null; };
    $('#pipeOwner').replaceChildren(h('option', { value: '' }, 'Anyone'), h('option', { value: 'none' }, 'Nobody yet'), ...[group('agri'), group('pack')].filter(Boolean));
    const board = $('#pipeBoard');
    board.addEventListener('scroll', edges, { passive: true });
    new ResizeObserver(edges).observe(board);
  }
  const ln = params?.get('line'), owner = params?.get('owner');
  $(`input[name="pipeLine"][value="${ln === 'agri' || ln === 'pack' ? ln : 'all'}"]`).checked = true;
  $('#pipeOwner').value = owner && $(`#pipeOwner option[value="${CSS.escape(owner)}"]`) ? owner : '';
  const board = $('#pipeBoard');
  board.setAttribute('aria-busy', 'true');
  try {
    all = await leads(true);
    render();
  } catch (e) { if (e.status !== 401) toast(e.message, 'error'); }
  finally { board.removeAttribute('aria-busy'); }
}

function writeUrl() {
  const p = new URLSearchParams();
  const ln = $('input[name="pipeLine"]:checked').value, owner = $('#pipeOwner').value;
  if (ln !== 'all') p.set('line', ln);
  if (owner) p.set('owner', owner);
  history.replaceState(null, '', `#pipeline${p.toString() ? `?${p}` : ''}`);
}

/** Totals by currency, as "USD 92,500 and ETB 1,200,000". quoteOf: what an enquiry is worth, or sentQuote. */
export function money(list, quoteOf = worthOf) {
  const parts = Object.entries(valueByCurrency(list, quoteOf)).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${Math.round(n).toLocaleString('en-US')}`);
  return parts.length ? parts.join(' and ') : '';
}
/** What these wins are worth, and how many have no known value: "ETB 120,000, 1 won without a value". */
export const wonMoney = (won) => [money(won), noValueNote(withoutValue(won))].filter(Boolean).join(', ');
const age = (l) => {
  const d = (Date.now() - Date.parse(l.createdAt)) / 86400000;
  return d < 1 ? `${Math.max(1, Math.round(d * 24))} h` : `${Math.round(d)} d`;
};

function render() {
  const ln = $('input[name="pipeLine"]:checked').value, owner = $('#pipeOwner').value;
  const list = all.filter((l) => (ln === 'all' || lineOf(l) === ln) && (!owner || (owner === 'none' ? !l.assignee : l.assignee?.id === owner)));
  const overdue = new Set(followupsOf(list).map((d) => d.lead.id));
  const now = Date.now();
  const cols = COLUMNS.map((c) => ({
    ...c,
    items: (c.closed ? closedIn(list, c.id, 30, 0, now) : list.filter((l) => l.status === c.id))
      // overdue first, then the oldest: what has waited longest is most at risk
      .sort((a, b) => (overdue.has(b.id) - overdue.has(a.id)) || Date.parse(a.createdAt) - Date.parse(b.createdAt)),
  }));
  const open = cols.filter((c) => !c.closed).reduce((n, c) => n + c.items.length, 0);
  const openValue = money(cols.find((c) => c.id === 'quoted').items, sentQuote); // what the buyers have, not what is only saved
  // Won and Lost are outcomes, not work: a line above the board (last 30 days), so the
  // four working columns fit on a laptop screen
  const outcome = (id) => {
    const c = cols.find((x) => x.id === id), v = id === 'won' ? wonMoney(c.items) : money(c.items);
    return h('a', { class: `t-outcome t-outcome-${id}`, href: `#inbox?filter=closed${ln !== 'all' ? `&line=${ln}` : ''}` }, c.label, ' (30 days): ', h('strong', {}, int(c.items.length)), v ? `, ${v}` : '');
  };
  $('#pipeSummary').replaceChildren(...[
    h('span', {}, h('strong', {}, int(open)), ' open'),
    h('span', {}, h('strong', {}, int(overdue.size)), ' overdue'),
    openValue ? h('span', {}, 'Quoted and waiting: ', h('strong', {}, openValue)) : null,
    outcome('won'), outcome('lost')].filter(Boolean));

  // how long each stage's enquiries have been in it: where the work stands still
  const waits = Object.fromEntries(stageWaits(list).map((w) => [w.id, w]));
  const typical = (id) => { const w = waits[id]; if (!w?.count) return ''; const d = Math.round(w.medianDays); return d < 1 ? 'Typically under a day here' : `Typically ${int(d)} day${d === 1 ? '' : 's'} here`; };

  $('#pipeBoard').replaceChildren(...cols.filter((c) => !c.closed).map((c) => {
    const value = c.id === 'quoted' ? money(c.items, sentQuote) : '';
    // the most urgent first; then what moved into this stage in the last day, so movement is seen
    const top = c.items.slice(0, SHOWN);
    const fresh = recentMoves(c.items.slice(SHOWN), now); // the newest moves first, so today's quote is never cut
    const more = c.items.length - top.length - fresh.length;
    return h('section', { class: `t-col t-col-${c.id}`, 'aria-labelledby': `pipe-${c.id}` },
      h('header', {},
        h('h2', { id: `pipe-${c.id}` }, c.label, h('b', {}, int(c.items.length))),
        h('p', {}, value || c.note),
        typical(c.id) ? h('p', { class: 't-col-wait' }, typical(c.id)) : null),
      c.items.length
        ? h('ul', {}, top.map((l) => card(l, overdue.has(l.id))))
        : h('p', { class: 't-col-empty' }, 'None'),
      fresh.length ? h('p', { class: 't-col-fresh' }, 'Moved here in the last day') : null,
      fresh.length ? h('ul', {}, fresh.map((l) => card(l, overdue.has(l.id)))) : null,
      more > 0 ? h('a', { class: 'btn btn-ghost btn-sm', href: `#inbox?filter=${c.closed ? 'closed' : 'open'}${ln !== 'all' ? `&line=${ln}` : ''}` }, `${more} more in Enquiries`) : null);
  }));
  edges();
}

/** Mark the sides of the board that have more columns beyond them (a fade in team.css). */
function edges() {
  const b = $('#pipeBoard');
  if (!b) return;
  const max = b.scrollWidth - b.clientWidth;
  b.toggleAttribute('data-more-left', b.scrollLeft > 4);
  b.toggleAttribute('data-more-right', max - b.scrollLeft > 4);
}

/** Change a card's stage; the server writes it into the enquiry's history. null: nothing was changed. */
async function move(l, status) {
  const body = await closing(l, status); // closing one asks what happened first
  if (!body) return null;
  try {
    const r = await api(`/api/team/inquiries/${encodeURIComponent(l.id)}`, { method: 'POST', body });
    putLead(r.inquiry);
    const i = all.findIndex((x) => x.id === l.id);
    if (i >= 0) all[i] = r.inquiry;
    render();
    const msg = `${l.name || 'The enquiry'} moved to ${stageLabel(status)}.`;
    // the toast stack is a live region: screen readers hear it once; "Undo" puts it back (SX-12)
    toast(msg, 'ok', { action: ['Undo', async () => {
      try {
        const u = await api(`/api/team/inquiries/${encodeURIComponent(l.id)}/undo`, { method: 'POST', body: {} });
        putLead(u.inquiry); const k = all.findIndex((x) => x.id === l.id); if (k >= 0) all[k] = u.inquiry; render();
        toast(`Back to ${stageLabel(l.status)}.`);
      } catch (x) { toast(x.message, 'error'); }
    }] });
    // keep the keyboard where the card went (closed stages may hide it from the board)
    const card = $(`#pipeBoard [data-lead="${CSS.escape(l.id)}"] .t-card`);
    const target = card || $(`#pipe-${status}`);
    if (target) { if (!card) target.tabIndex = -1; target.focus(); }
  } catch (e) {
    toast(e.message, 'error');
    render();
  }
}

function card(l, late) {
  const sc = scoreOf(l);
  const who = l.name || 'Unknown';
  const spoken = [who, l.company, LINE_LABEL[lineOf(l)], l.assignee ? `held by ${l.assignee.name}` : 'not handed out',
    l.quote ? `${unsentQuote(l) ? 'quote saved, not sent' : 'quoted'} ${l.quote.currency} ${Number(l.quote.total).toLocaleString('en-US')}` : null, late ? 'follow-up overdue' : null,
    `arrived ${timeAgo(l.createdAt)}`].filter(Boolean).join(', ');
  const stage = confirmSelect({ options: STAGES.map((s) => [s.id, s.label]), value: l.status, label: `Stage for ${who}`, onConfirm: (v) => move(l, v) });
  return h('li', { class: 't-card-wrap', 'data-lead': l.id }, h('a', { class: `t-card${late ? ' is-late' : ''}`, href: `#inbox?lead=${encodeURIComponent(l.id)}`, 'aria-label': spoken },
    h('span', { class: 't-card-top' }, h('strong', {}, who), h('time', { datetime: l.createdAt, title: formatDate(l.createdAt) }, age(l))),
    l.company ? h('span', { class: 't-card-co' }, l.company) : null,
    h('span', { class: 't-card-meta' },
      h('span', { class: `a-tag ${lineOf(l)}` }, LINE_LABEL[lineOf(l)]),
      h('span', { class: `a-score ${sc.band}`, title: `${BAND_LABEL[sc.band]}. ${scoreReasons(sc).join(', ')}` }, scoreLabel(sc)),
      unsentQuote(l) ? h('span', { class: 'a-tag warn' }, 'Saved, not sent') : null,
      l.quote ? h('span', { class: 't-card-money' }, `${l.quote.currency} ${Math.round(l.quote.total).toLocaleString('en-US')}`) : null),
    h('span', { class: 't-card-owner' }, l.assignee ? l.assignee.name : 'Not handed out', late ? h('em', {}, 'Overdue') : null),
    // the same date as in Follow-ups and on the enquiry (WO-11)
    (() => { const d = dueOf(l, { week: session.week }); if (!d || d.hidden) return null; const group = groupOf(d.due, Date.now(), session.week); return group === 'later' ? null : h('span', { class: `t-card-due is-${group}` }, dueText({ ...d, group })); })()),
  h('div', { class: 't-card-stage' }, stage.select, stage.button));
}

