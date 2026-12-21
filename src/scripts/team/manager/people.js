// Manager's team performance: for each person on the marketing teams, what
// they hold now and how the enquiries of the period went: buyers contacted
// within 24 hours of getting the enquiry, replies and calls, enquiries quoted,
// wins and losses. Enquiries count in the period they arrived; work (replies,
// quotes) and wins count in the period they happened. What nobody on the teams
// holds has rows of its own, so the totals are the Report's.
import { $, h, toast, timeAgo } from '../../admin/api.js';
import * as store from '../../admin/store.js';
import { barList, empty } from '../../admin/charts.js';
import { kpiCard, contactCard } from '../../admin/widgets.js';
import { int, pct, NO_DATA } from '../../../../lib/format.js';
import { inPeriod, closedIn, quotedIn, firstSent, sentQuote, personFigure, fromWebsite, othersSince, othersNote, CONTACT_TYPES } from '../../../../lib/lead-rules.js';
import { session, leads, followupsOf, OPEN, LINE_LABEL } from '../session.js';
import { money, wonMoney } from './pipeline.js';

const view = () => $('[data-view="people"]');
const CONTACT = new Set([...CONTACT_TYPES].filter((t) => t !== 'reply')); // replies are counted on their own
let all = [];

export async function show() {
  store.periodSelect(view().querySelector('[data-period]'), () => render());
  view().querySelector('[data-period]').value = String(store.getDays());
  view().setAttribute('aria-busy', 'true');
  try {
    all = await leads(true);
    render();
  } catch (e) { if (e.status !== 401) toast(e.message, 'error'); }
  finally { view().removeAttribute('aria-busy'); }
}

const winRate = (won, lost) => (won.length + lost.length ? (won.length / (won.length + lost.length)) * 100 : null);
function statsFor(m, days) {
  const since = Date.now() - days * 86400000;
  const held = all.filter((l) => l.assignee?.id === m.id);
  const arrived = inPeriod(held, days);
  const acts = all.flatMap((l) => (l.activity || []).filter((a) => a.by?.id === m.id && Date.parse(a.at) >= since));
  const quoted = quotedIn(all, days).filter((l) => firstSent(l).by?.id === m.id); // each enquiry once, whatever its versions
  const won = closedIn(held, 'won', days), lost = closedIn(held, 'lost', days);
  return {
    m,
    open: held.filter((l) => OPEN.includes(l.status)).length,
    overdue: followupsOf(all).filter((d) => d.lead.assignee?.id === m.id).length,
    taken: arrived.length, other: arrived.filter((l) => !fromWebsite(l)).length,
    contact: personFigure(arrived, m.id),
    replies: acts.filter((a) => a.type === 'reply').length,
    contacts: acts.filter((a) => CONTACT.has(a.type)).length,
    quotes: quoted.length,
    quoteValue: money(quoted, sentQuote),
    won, lost,
    winRate: winRate(won, lost),
    lastActive: acts.map((a) => a.at).sort().at(-1) || null,
  };
}

/** Enquiries no one on the teams holds: with no owner at all, or with someone who has left. */
function withoutPerson(days, people) {
  const here = new Set(people.map((m) => m.id));
  const due = followupsOf(all);
  return [['No owner', (l) => !l.assignee], ['Someone no longer on the teams', (l) => l.assignee && !here.has(l.assignee.id)]].map(([name, test]) => {
    const list = all.filter(test);
    const won = closedIn(list, 'won', days), lost = closedIn(list, 'lost', days);
    return { name, open: list.filter((l) => OPEN.includes(l.status)).length, overdue: due.filter((d) => test(d.lead)).length, won, lost, winRate: winRate(won, lost) };
  }).filter((r) => r.open || r.won.length || r.lost.length);
}

function render() {
  const days = store.getDays();
  const people = session.members.filter((m) => m.role === 'agri' || m.role === 'pack');
  const rows = people.map((m) => statsFor(m, days)).sort((a, b) => a.m.role.localeCompare(b.m.role) || b.open - a.open || a.m.name.localeCompare(b.m.name));
  const others = withoutPerson(days, people);
  const cur = inPeriod(all, days), prev = inPeriod(all, days, days);
  const loose = all.filter((l) => !l.assignee && OPEN.includes(l.status)).length;
  // the same rule and the same total as the Report, whoever holds the enquiry
  const won = closedIn(all, 'won', days).length, lost = closedIn(all, 'lost', days).length;

  $('#peopleKpis').replaceChildren(
    kpiCard({ label: 'People on the teams', value: int(people.length), context: `${people.filter((m) => m.role === 'agri').length} agriculture, ${people.filter((m) => m.role === 'pack').length} packaging` }),
    kpiCard({ label: 'Not handed out', value: int(loose), context: loose ? 'Open enquiries nobody holds' : 'Every open enquiry has someone on it' }),
    contactCard(cur, prev),
    kpiCard({ label: 'Win rate', value: won + lost ? pct((won / (won + lost)) * 100, 0) : NO_DATA, context: won + lost ? `${won} won, ${lost} lost this period` : 'Nothing closed this period' }),
  );
  $('#peopleOthers').textContent = `${othersNote(othersSince(all))} "Taken this period" says how many of them came another way.`;

  const table = $('#peopleTable');
  if (!rows.length) {
    table.replaceChildren(empty('No one is on the marketing teams yet. The site administrator adds them under Staff accounts.'));
  } else {
    const cols = ['Person', 'Open now', 'Overdue', 'Taken this period', 'Contacted within 24\u00a0h', 'Replies and calls', 'Quoted', 'Won', 'Win rate', 'Last active'];
    table.replaceChildren(h('table', { class: 'a-table t-people' },
      h('caption', { class: 'sr-only' }, 'Team performance for the period'),
      h('thead', {}, h('tr', {}, cols.map((t, i) => h('th', { scope: 'col', class: i && i < 9 ? 'num' : '' }, t)))),
      h('tbody', {}, rows.map((r) => h('tr', {},
        h('th', { scope: 'row' }, h('span', { class: 't-person' }, h('a', { href: `#inbox?filter=open&owner=${encodeURIComponent(r.m.id)}` }, r.m.name), h('span', { class: `a-tag ${r.m.role}` }, LINE_LABEL[r.m.role]))),
        h('td', { class: 'num' }, int(r.open)),
        h('td', { class: 'num' }, r.overdue ? h('span', { class: 'a-tag warn' }, int(r.overdue)) : '0'),
        h('td', { class: 'num' }, r.other ? `${int(r.taken)} (${int(r.other)} other)` : int(r.taken)),
        h('td', { class: 'num' }, r.contact.share == null ? NO_DATA : pct(r.contact.share * 100, 0), r.contact.of ? h('small', {}, `${int(r.contact.inTime)} of ${int(r.contact.of)}`) : null),
        h('td', { class: 'num' }, `${int(r.replies)} / ${int(r.contacts)}`),
        h('td', { class: 'num' }, int(r.quotes), r.quoteValue ? h('small', {}, r.quoteValue) : null),
        h('td', { class: 'num' }, int(r.won.length)),
        h('td', { class: 'num' }, r.winRate == null ? NO_DATA : pct(r.winRate, 0)),
        h('td', {}, r.lastActive ? timeAgo(r.lastActive) : 'Not in this period'))),
      others.map((r) => h('tr', {},
        h('th', { scope: 'row' }, r.name),
        h('td', { class: 'num' }, int(r.open)),
        h('td', { class: 'num' }, r.overdue ? h('span', { class: 'a-tag warn' }, int(r.overdue)) : '0'),
        ...Array.from({ length: 4 }, () => h('td', {})), // what only a person has
        h('td', { class: 'num' }, int(r.won.length)),
        h('td', { class: 'num' }, r.winRate == null ? NO_DATA : pct(r.winRate, 0)),
        h('td', {}))))),
    h('p', { class: 'v-note' }, 'Contacted within 24 h: of the enquiries each person got at least a day ago, the share whose buyer had a reply, call or message within 24 hours of them getting it. Quoted counts an enquiry once, when its first quote was sent, whatever the number of versions.'),
    h('p', { class: 'v-note' }, 'Replies are emails sent from the workspace; calls include WhatsApp, meetings and emails from their own mailbox that they logged.'));
  }

  $('#peopleLoad').replaceChildren(rows.length
    ? h('div', {},
      barList([...rows.map((r) => ({ label: r.m.name, value: r.open, part: r.overdue, note: r.overdue ? `${int(r.overdue)} overdue` : null })), ...(loose ? [{ label: 'Not handed out', value: loose }] : [])].sort((a, b) => b.value - a.value), { emptyText: 'Nothing open.' }),
      rows.some((r) => r.overdue) ? h('p', { class: 'v-bars-key' }, h('i', { class: 'is-part', 'aria-hidden': 'true' }), 'Overdue', h('i', { 'aria-hidden': 'true' }), 'On time') : null)
    : empty('No one on the teams yet.'));
  const winners = [...rows.map((r) => ({ name: r.m.name, won: r.won })), ...others].filter((r) => r.won.length).map((r) => ({ label: r.name, value: r.won.length, display: [int(r.won.length), wonMoney(r.won)].filter(Boolean).join(', ') }));
  $('#peopleWon').replaceChildren(winners.length ? barList(winners, { tone: 'b' }) : empty('Nothing marked Won in this period.'));
}
