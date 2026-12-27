// Which source and which campaign brought visits and enquiries (work order WO-17): two cards that
// the manager's Traffic and a team's Insights share. The figures come from the server, which
// keeps a team to its own line; the rules are in lib/came-from.js.
import { h } from '../admin/api.js';
import { barList, tableFor, empty } from '../admin/charts.js';
import { int, longDate, NO_DATA } from '../../../lib/format.js';

/** From which day the visits by source are right, or null when the whole period is. */
export const sourcesNote = (a) => (a.sourcesFrom ? h('p', { class: 'v-note' }, `Visits by source are right from ${longDate(a.sourcesFrom)}. Before that, every page opened inside the website counted as Direct as well, so Direct is too high.`) : null);

const visitsWord = (n) => `${int(n)} ${n === 1 ? 'visit' : 'visits'}`;

/** "Enquiries by source". visits: visits by channel in the same period, over the whole website. */
export function renderEnquirySources(box, a, visits = {}) {
  if (!a.enquirySources) { box.replaceChildren(empty('The enquiries cannot be read right now. Try again in a minute.')); return; }
  const rows = a.enquirySources;
  box.replaceChildren(
    barList(rows.map((r) => ({ label: r.label, value: r.count, note: r.channel && visits[r.channel] && !a.sourcesFrom ? `The website had ${visitsWord(visits[r.channel])} from there` : null })), { emptyText: 'No enquiries in this period.' }),
    h('p', { class: 'v-note' }, `Covers enquiries sent on the day of the visit.${rows.some((r) => r.key === 'website:unknown') ? ' Source not known: the buyer wrote on another day, their browser blocks counters, or they wrote before the website noted sources.' : ''}`),
    rows.length ? tableFor('Enquiries by source', ['Source', 'Enquiries'], rows.map((r) => [r.label, int(r.count)])) : h('span'));
}

/** The campaigns table: visits from each tagged link beside the enquiries it brought. */
export function renderCampaigns(box, a, own = false) {
  if (!a.campaigns?.length) { box.replaceChildren(empty('No tagged links were used in this period.')); return; }
  const rows = a.campaigns.map((c) => { const [source, medium, campaign] = c.name.split(' / '); return [campaign || c.name, source, medium, c.count, c.enquiries]; });
  const outside = rows.some((r) => r[3] === null);
  box.replaceChildren(
    h('div', { class: 'a-scroll' }, h('table', { class: 'a-table t-campaigns' },
      h('caption', { class: 'sr-only' }, 'Visits and enquiries by campaign'),
      h('thead', {}, h('tr', {}, ['Campaign', 'Source', 'Medium', 'Visits', 'Enquiries'].map((c, i) => h('th', { scope: 'col', class: i > 2 ? 'num' : '' }, c)))),
      h('tbody', {}, rows.map((r) => h('tr', {}, h('th', { scope: 'row' }, r[0]), h('td', {}, r[1] || NO_DATA), h('td', {}, r[2] || NO_DATA), h('td', { class: 'num' }, r[3] === null ? NO_DATA : int(r[3])), h('td', { class: 'num' }, r[4] == null ? NO_DATA : int(r[4]))))))),
    h('p', { class: 'v-note' }, `${own ? 'Visits that arrived on your pages, and enquiries to your team. ' : ''}Covers enquiries sent on the day of the visit.${outside ? ` ${NO_DATA} under Visits: the visit was not counted here${own ? ', for example because the link led to another page' : ''}.` : ''}`));
}
