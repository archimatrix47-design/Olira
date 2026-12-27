// Which source and which campaign brought visits and enquiries (work order WO-17): two cards that
// the manager's Traffic and a team's Insights share. The figures come from the server, which
// keeps a team to its own line; the rules are in lib/came-from.js.
import { h, toast } from '../admin/api.js';
import { barList, tableFor, empty } from '../admin/charts.js';
import { int, longDate, NO_DATA } from '../../../lib/format.js';
import { PLACES, campaignTag, taggedLink, sourceName } from '../../../lib/came-from.js';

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

/** The link maker under the campaigns: a page, a place and a name make a tagged link, to copy or to save
 *  as a QR code. Drawn once: what somebody is typing stays when the period changes. */
export function renderLinkMaker(box, links) {
  if (!links?.pages?.length || box.dataset.ready) return;
  box.dataset.ready = '1';
  const id = (x) => `${box.id || 'link'}-${x}`;
  const page = h('select', { class: 'input', id: id('page') }, links.pages.map((p) => h('option', { value: p.path }, p.label)));
  const place = h('select', { class: 'input', id: id('place') }, PLACES.map((p) => h('option', { value: p.id }, p.label)));
  const name = h('input', { class: 'input', id: id('name'), maxlength: '60', autocomplete: 'off', placeholder: 'Paper bags January', 'aria-describedby': id('hint') });
  const hint = h('p', { class: 'hint', id: id('hint') });
  const link = h('input', { class: 'input', id: id('link'), readonly: true, onfocus: (e) => e.target.select() });
  const code = h('canvas', { class: 't-qr', role: 'img' });
  const made = h('div', { class: 't-link-made', hidden: true });
  let drawn = 0;
  const draw = async () => {
    const url = taggedLink({ base: links.base, path: page.value, place: place.value, name: name.value }), turn = ++drawn;
    hint.textContent = name.value.trim() && !url ? 'Use letters from a to z or numbers: the name goes into the address.' : url ? `Counted as ${campaignTag(name.value)}. Buyers can see the name in the address.` : 'Give each post or print its own name, so you can tell them apart.';
    hint.classList.toggle('err', !!name.value.trim() && !url);
    made.hidden = !url;
    link.value = url || '';
    if (!url) return;
    try {
      const { drawQr } = await import('./qr.js');
      if (turn !== drawn) return; // typed on since
      drawQr(code, url, 300);
      code.setAttribute('aria-label', `QR code of the link for ${campaignTag(name.value)}`);
    } catch { toast('The QR code could not be drawn. The link itself works.', 'error'); }
  };
  const copy = h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
    try { await navigator.clipboard.writeText(link.value); toast('Link copied. Paste it where buyers will see it.'); } catch { link.focus(); link.select(); toast('Press Ctrl and C to copy the marked link.'); }
  } }, 'Copy the link');
  const save = h('button', { class: 'btn btn-secondary', type: 'button', onclick: async () => {
    try {
      const { drawQr } = await import('./qr.js');
      const blob = await new Promise((done) => { drawQr(document.createElement('canvas'), link.value, 1200).toBlob(done, 'image/png'); });
      const href = URL.createObjectURL(blob), a = h('a', { href, download: `olira-qr-${campaignTag(name.value)}.png` });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(href), 1000);
      toast('QR code saved.');
    } catch { toast('The QR code could not be saved. Try again.', 'error'); }
  } }, 'Save the QR code');
  made.append(h('div', { class: 't-link-out' }, h('div', { class: 'a-field' }, h('label', { for: id('link') }, 'The link'), link), h('div', { class: 'a-actions' }, copy, save), h('p', { class: 'a-note' }, 'In print, make the code at least 2 cm wide and try it with a phone first.')), code);
  for (const el of [page, place]) el.addEventListener('change', draw);
  name.addEventListener('input', draw);
  box.replaceChildren(h('h3', { class: 'v-sub' }, 'Make a tagged link'),
    h('p', { class: 'a-note' }, 'A link that says where it stood. The visits and enquiries it brings are counted above.'),
    h('div', { class: 't-link-form' },
      h('div', { class: 'a-field' }, h('label', { for: id('page') }, 'Page'), page),
      h('div', { class: 'a-field' }, h('label', { for: id('place') }, 'Where you will put it'), place),
      h('div', { class: 'a-field' }, h('label', { for: id('name') }, 'Campaign name'), name, hint)),
    made);
  draw();
}

/** The campaigns table: visits from each tagged link beside the enquiries it brought. */
export function renderCampaigns(box, a, own = false) {
  if (!a.campaigns?.length) { box.replaceChildren(empty('No tagged links were used in this period.')); return; }
  const rows = a.campaigns.map((c) => {
    const [source, medium, campaign] = c.name.split(' / '), said = (x) => x && x !== '(none)';
    return { ...c, name: said(campaign) ? campaign : campaign ? 'No campaign name' : c.name, from: campaign ? [sourceName(source), said(medium) ? medium : null].filter(Boolean).join(', ') : null };
  });
  const outside = rows.some((r) => r.count === null), num = (n) => h('td', { class: 'num' }, n == null ? NO_DATA : int(n));
  box.replaceChildren(
    h('div', { class: 'a-scroll' }, h('table', { class: 'a-table t-campaigns' },
      h('caption', { class: 'sr-only' }, 'Visits and enquiries by campaign'),
      h('thead', {}, h('tr', {}, ['Campaign', 'Visits', 'Enquiries'].map((c, i) => h('th', { scope: 'col', class: i ? 'num' : '' }, c)))),
      h('tbody', {}, rows.map((r) => h('tr', {}, h('th', { scope: 'row' }, r.name, r.from ? h('small', {}, r.from) : null), num(r.count), num(r.enquiries)))))),
    h('p', { class: 'v-note' }, `${own ? 'Visits that arrived on your pages, and enquiries to your team. ' : ''}Covers enquiries sent on the day of the visit.${outside ? ` ${NO_DATA} under Visits: the visit was not counted here${own ? ', for example because the link led to another page' : ''}.` : ''}`));
}
