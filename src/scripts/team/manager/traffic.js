// Traffic: where visitors come from, what they read, when they visit, and what
// they do on the page.
import { $, h, toast } from '../../admin/api.js';
import * as store from '../../admin/store.js';
import { barList, stackBar, heatmap, tableFor, empty } from '../../admin/charts.js';
import { kpiCard, freshness } from '../../admin/widgets.js';
import { int, pct, decimal, duration, delta, NO_DATA, WEEKDAYS, hourLabel, CHANNEL_NAMES, CHANNEL_HELP, countryName, languageName, pageName } from '../../../../lib/format.js';

const view = () => $('[data-view="traffic"]');

export async function show() {
  store.periodSelect(view().querySelector('[data-period]'), () => load());
  view().querySelector('[data-period]').value = String(store.getDays());
  await load();
}

async function load() {
  const days = store.getDays();
  view().setAttribute('aria-busy', 'true');
  try {
    const a = await store.analytics(days);
    freshness(view(), a, days);
    renderKpis(a);
    renderChannels(a);
    renderReferrers(a);
    renderPages(a);
    renderHeat(a);
    renderMarkets(a);
    renderActions(a);
    renderCampaigns(a);
    renderDevices(a);
    renderSpeed(a);
  } catch (e) {
    if (e.status !== 401) toast(e.message, 'error');
  } finally {
    view().removeAttribute('aria-busy');
  }
}

function renderKpis(a) {
  const t = a.totals, p = a.previous;
  $('#trKpis').replaceChildren(
    kpiCard({ label: 'Page views', value: int(t.views), delta: delta(t.views, p.views), spark: a.series.map((d) => d.views) }),
    kpiCard({ label: 'Visitors', value: int(t.uniques), delta: delta(t.uniques, p.uniques), spark: a.series.map((d) => d.uniques), context: 'Counted once per day each' }),
    kpiCard({ label: 'Pages per visitor', value: t.viewsPerVisitor == null ? NO_DATA : String(t.viewsPerVisitor), delta: t.viewsPerVisitor == null || p.viewsPerVisitor == null ? null : delta(t.viewsPerVisitor, p.viewsPerVisitor), context: 'Typical sites see 1.5 to 3' }),
    kpiCard({ label: 'Average time on a page', value: duration(t.avgSeconds), delta: t.avgSeconds == null || p.avgSeconds == null ? null : delta(t.avgSeconds, p.avgSeconds, { unit: duration }), context: 'Only while the page is visible' }),
    kpiCard({ label: 'Read to the end', value: t.deepRate == null ? NO_DATA : pct(t.deepRate, 0), context: 'Scrolled at least three quarters of the page, over all pages' }),
  );
}

function renderChannels(a) {
  const total = Object.values(a.channels).reduce((n, v) => n + v, 0);
  const items = Object.entries(a.channels).sort((x, y) => y[1] - x[1]).map(([k, v]) => ({
    label: CHANNEL_NAMES[k] || k, value: v, title: CHANNEL_HELP[k],
    display: `${int(v)}  (${pct((v / total) * 100, 0)})`,
    delta: delta(v, a.previousChannels?.[k] || 0), note: CHANNEL_HELP[k],
  }));
  $('#trChannels').replaceChildren(
    total ? stackBar(items.map((i) => ({ label: i.label, value: i.value })), { label: 'Page views by source' }) : empty('Sources are recorded from the next visit.'),
    total ? h('div', { style: 'margin-top:16px' }, barList(items)) : h('span'),
    total ? tableFor('Page views by source', ['Source', 'Page views', 'Share', 'Previous period'], items.map((i) => [i.label, int(i.value), pct((i.value / total) * 100, 0), int(a.previousChannels?.[Object.keys(CHANNEL_NAMES).find((k) => CHANNEL_NAMES[k] === i.label)] || 0)])) : h('span'));
}

function renderReferrers(a) {
  const items = a.topReferrers.filter((r) => r.name !== 'direct').map((r) => ({ label: r.name, value: r.count }));
  const direct = a.topReferrers.find((r) => r.name === 'direct')?.count || 0;
  $('#trReferrers').replaceChildren(
    barList(items, { emptyText: 'No other website has linked a visitor here in this period.' }),
    h('p', { class: 'v-note' }, `${int(direct)} page views came with no referrer (typed in, bookmarks, WhatsApp and other apps).`),
    items.length ? tableFor('Referring websites', ['Website', 'Page views'], items.map((i) => [i.label, int(i.value)])) : h('span'));
}

function renderPages(a) {
  if (!a.pages.length) { $('#trPages').replaceChildren(empty('No page views in this period yet.')); return; }
  const bands = (b) => {
    const total = b.reduce((n, v) => n + v, 0);
    const el = h('span', { class: 'v-bands', role: 'img', 'aria-label': total ? `Time on page: ${['under 10 seconds', '10 to 30 seconds', '30 to 60 seconds', '1 to 3 minutes', 'over 3 minutes'].map((l, i) => `${Math.round((b[i] / total) * 100)}% ${l}`).join(', ')}` : 'No time data' });
    b.forEach((v) => { const s = h('span'); s.style.width = total ? `${(v / total) * 100}%` : '0'; el.append(s); });
    return el;
  };
  const table = h('table', { class: 'a-table' },
    h('caption', { class: 'sr-only' }, 'Pages with engagement'),
    h('thead', {}, h('tr', {}, ['Page', 'Views', 'Landed here first', 'Engaged', 'Average time', 'Read to the end', 'Time spent'].map((c, i) => h('th', { scope: 'col', class: i && i < 6 ? 'num' : '' }, c)))),
    h('tbody', {}, a.pages.map((p) => h('tr', {},
      h('th', { scope: 'row' }, pageName(p.path)),
      h('td', { class: 'num' }, int(p.views)),
      h('td', { class: 'num' }, int(p.entries)),
      h('td', { class: 'num' }, p.engagedRate == null ? NO_DATA : pct(p.engagedRate, 0)),
      h('td', { class: 'num' }, duration(p.avgSeconds)),
      h('td', { class: 'num' }, p.deepRate == null ? NO_DATA : pct(p.deepRate, 0)),
      h('td', {}, bands(p.timeBuckets))))));
  // the home page's agriculture tiles: opening a product line from the first screen
  const homeViews = a.pages.find((p) => p.path === '/')?.views || 0, peeks = a.events?.home_product || 0;
  $('#trPages').replaceChildren(h('div', { class: 'a-scroll' }, table),
    peeks ? h('p', { class: 'v-note' }, `On the home page, ${int(peeks)} ${peeks === 1 ? 'visit' : 'visits'}${homeViews ? ` (${pct((peeks / homeViews) * 100, 0)} of home page views)` : ''} opened a product line (sesame, pulses, spices or coffee) from the first screen.`) : h('span'));
}

function renderHeat(a) {
  // show the week starting Monday, the way buyers plan it
  const order = [1, 2, 3, 4, 5, 6, 0];
  const matrix = order.map((d) => a.heatmap[d]);
  const labels = order.map((d) => WEEKDAYS[d]);
  const total = matrix.flat().reduce((n, v) => n + v, 0);
  if (!total) { $('#trHeat').replaceChildren(empty('Times are recorded from the next visit.')); return; }
  const byHour = Array.from({ length: 24 }, (_, hr) => matrix.reduce((n, row) => n + row[hr], 0));
  // busiest 3-hour window across the week
  let best = 0;
  for (let hr = 0; hr < 24; hr++) if (byHour[hr] + byHour[(hr + 1) % 24] + byHour[(hr + 2) % 24] > byHour[best] + byHour[(best + 1) % 24] + byHour[(best + 2) % 24]) best = hr;
  const windowShare = ((byHour[best] + byHour[(best + 1) % 24] + byHour[(best + 2) % 24]) / total) * 100;
  const byDay = matrix.map((row) => row.reduce((n, v) => n + v, 0));
  const topDay = labels[byDay.indexOf(Math.max(...byDay))];
  $('#trHeat').replaceChildren(
    heatmap(matrix, { rowLabels: labels, label: `Page views by weekday and hour in Addis Ababa time. Busiest window ${hourLabel(best)} to ${hourLabel((best + 3) % 24)}, busiest day ${topDay}.` }),
    h('p', { class: 'v-note' }, `${pct(windowShare, 0)} of views arrive between ${hourLabel(best)} and ${hourLabel((best + 3) % 24)}. ${topDay} is the busiest day. Many buyers are in other time zones, so this is when a quick reply lands best.`),
    tableFor('Page views by weekday and hour', ['Day', ...Array.from({ length: 24 }, (_, i) => hourLabel(i))], matrix.map((row, r) => [labels[r], ...row.map(int)])));
}

function renderMarkets(a) {
  const langs = a.languages.map((l) => ({ label: languageName(l.name), value: l.count, title: l.name }));
  const blocks = [h('h3', { class: 'a-label', style: 'margin-bottom:10px' }, 'Browser language'), barList(langs, { emptyText: 'Languages are recorded from the next visit.' })];
  if (a.countries.length) {
    blocks.push(h('h3', { class: 'a-label', style: 'margin:18px 0 10px' }, 'Country'), barList(a.countries.map((c) => ({ label: countryName(c.name), value: c.count })), { tone: 'b' }));
  } else {
    blocks.push(h('p', { class: 'v-note' }, 'Country appears here if the site is served through a CDN such as Cloudflare, which reports it without sharing the IP address.'));
  }
  if (langs.length) blocks.push(tableFor('Browser language', ['Language', 'Page views'], langs.map((l) => [l.label, int(l.value)])));
  $('#trMarkets').replaceChildren(...blocks);
}

function actionItems(names, a, { higherIsBetter = true } = {}) {
  return names.map(([key, label]) => ({ label, value: a.events?.[key] || 0, delta: delta(a.events?.[key] || 0, a.previousEvents?.[key] || 0, { higherIsBetter }) }))
    .filter((i) => i.value || i.delta.dir);
}
function renderActions(a) {
  const contact = actionItems([
    ['reveal_whatsapp', 'Opened WhatsApp number'], ['reveal_phone', 'Opened phone number'], ['email', 'Clicked the email address'],
    ['telegram', 'Opened Telegram'], ['form_start_agri', 'Started the agriculture form'], ['form_start_pack', 'Started the packaging form'],
  ], a);
  const errors = actionItems([['form_invalid', 'Form sent with missing or wrong fields'], ['form_refused', 'The form refused a request'], ['form_fail', 'Form could not be sent']], a, { higherIsBetter: false });
  $('#trContact').replaceChildren(
    barList(contact, { emptyText: 'No contact actions recorded in this period yet.' }),
    errors.length ? h('div', { style: 'margin-top:18px' }, h('h3', { class: 'a-label', style: 'margin-bottom:10px' }, 'Form problems'), barList(errors, { tone: 'context' })) : h('span'),
    contact.length ? tableFor('Contact actions', ['Action', 'Count'], [...contact, ...errors].map((i) => [i.label, int(i.value)])) : h('span'));
  const studio = actionItems([
    ['studio_change', 'Changed the product or print'], ['studio_logo', 'Uploaded a logo'], ['studio_artwork', 'Uploaded finished artwork'], ['view_3d', 'Turned a box in 3D'], ['lid_3d', 'Opened a box lid in 3D'], ['flat_3d', 'Laid a package flat in 3D'], ['art_3d', 'Tried their print on a 3D package'], ['save_3d', 'Saved a picture of a 3D package'], ['quote_3d', 'Took a 3D design to the quote form'], ['studio_download', 'Downloaded a mockup'],
    ['studio_quote', 'Asked for a quote from the design'], ['studio_quote_only', 'Asked for a quote on a quote only bag'],
  ], a);
  // the logo check: uploads that would print badly, and how many took the fix
  const logos = actionItems([['studio_logo_warn', 'Logo would print badly'], ['studio_logo_fix', 'Fixed it with one click']], a);
  const views = a.pages.find((p) => p.path === '/packaging/')?.views || 0;
  const used = a.events?.studio_change || 0, quotes = (a.events?.studio_quote || 0) + (a.events?.studio_quote_only || 0);
  const warned = a.events?.studio_logo_warn || 0, fixed = a.events?.studio_logo_fix || 0, uploads = a.events?.studio_logo || 0;
  $('#trStudio').replaceChildren(
    barList(studio, { tone: 'b', emptyText: 'No one has used the mockup studio in this period yet.' }),
    views ? h('p', { class: 'v-note' }, `${pct((used / views) * 100, 0)} of packaging page views changed the design. ${int(quotes)} went on to ask for a quote.`) : h('span'),
    logos.length ? h('div', { style: 'margin-top:18px' }, h('h3', { class: 'a-label', style: 'margin-bottom:10px' }, 'Logo check'), barList(logos, { tone: 'context' }),
      h('p', { class: 'v-note' }, `${int(warned)} of ${int(uploads)} uploaded ${uploads === 1 ? 'logo' : 'logos'} ${warned === 1 ? 'was' : 'were'} on a white box or too pale for kraft paper, and ${int(fixed)} ${fixed === 1 ? 'was' : 'were'} fixed with one click. The team sees which enquiries these were.`)) : h('span'),
    studio.length ? tableFor('Bag designer use', ['Action', 'Count'], [...studio, ...logos].map((i) => [i.label, int(i.value)])) : h('span'),
    packingList(a, views));
}

// the catalogue and packing list: what visitors add, send, and where a minimum order stops them
function packingList(a, views) {
  const items = actionItems([
    ['catalogue_filter', 'Filtered the catalogue by group'], ['bundle_add', 'Added a product to a packing list'], ['bundle_add_page', 'Of those, from a product page'],
    ['bundle_remove', 'Removed a product'], ['bundle_below_min', 'Stopped by a minimum order'], ['bundle_send', 'Sent a packing list for a quote'],
  ], a);
  if (!items.length) return h('div', { style: 'margin-top:18px' }, h('h3', { class: 'a-label', style: 'margin-bottom:10px' }, 'Packing list'), empty('No one has used the packing list in this period yet.'));
  const added = a.events?.bundle_add || 0, sent = a.events?.bundle_send || 0, stopped = a.events?.bundle_below_min || 0;
  return h('div', { style: 'margin-top:18px' },
    h('h3', { class: 'a-label', style: 'margin-bottom:10px' }, 'Packing list'),
    barList(items, { tone: 'b' }),
    h('p', { class: 'v-note' }, `${int(added)} ${added === 1 ? 'product was' : 'products were'} added to packing lists and ${int(sent)} ${sent === 1 ? 'list was' : 'lists were'} sent for a quote${views ? `, from ${int(views)} packaging page ${views === 1 ? 'view' : 'views'}` : ''}.${stopped ? ` A minimum order stopped a visitor ${int(stopped)} ${stopped === 1 ? 'time' : 'times'}; the packaging team can review minimums in their workspace.` : ''}`),
    tableFor('Packing list use', ['Action', 'Count'], items.map((i) => [i.label, int(i.value)])));
}

function renderCampaigns(a) {
  if (!a.campaigns.length) {
    $('#trCampaigns').replaceChildren(empty('No tagged campaign links in this period.'),
      h('p', { class: 'v-note' }, 'To measure a WhatsApp broadcast, trade directory or ad, add tags to the link, for example oliraagroindustry.com/agriculture/?utm_source=whatsapp&utm_medium=broadcast&utm_campaign=sesame-october'));
    return;
  }
  const rows = a.campaigns.map((c) => { const [source, medium, campaign] = c.name.split(' / '); return [campaign, source, medium, int(c.count)]; });
  $('#trCampaigns').replaceChildren(h('div', { class: 'a-scroll' }, h('table', { class: 'a-table' },
    h('caption', { class: 'sr-only' }, 'Campaign visits'),
    h('thead', {}, h('tr', {}, ['Campaign', 'Source', 'Medium', 'Page views'].map((c, i) => h('th', { scope: 'col', class: i === 3 ? 'num' : '' }, c)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, h('th', { scope: 'row' }, r[0]), h('td', {}, r[1]), h('td', {}, r[2]), h('td', { class: 'num' }, r[3])))))));
}

// Page speed as visitors' own browsers measured it, phones and computers apart: for each measure
// the time (or shift) that three in four page views stayed within, and Google's mark for it.
const SPEED = [
  ['lcp', 'Main content shown', 'ms', 'The main picture or heading is on the screen'],
  ['cls', 'Layout shift', '', 'How much the page moves while it loads'],
  ['ttfb', 'First answer', 'ms', 'The server starts to send the page'],
  ['inp', 'Taps and clicks', 'ms', 'The page reacts to a tap or a click'],
];
const MARKS = { good: ['Good', ''], 'needs improvement': ['Needs work', ' warn'], poor: ['Poor', ' warn'] };
function speedText(m, unit) {
  const over = m.p75AtMost == null, v = over ? m.p75Over : m.p75AtMost;
  return `${over ? 'Over' : 'Within'} ${unit ? (v < 1000 ? `${int(v)} ms` : `${decimal(v / 1000)} s`) : v}`;
}
function renderSpeed(a) {
  const box = $('#trSpeed'), kinds = [['mobile', 'Phone'], ['desktop', 'Computer']];
  if (!kinds.some(([k]) => a.speed?.[k])) { box.replaceChildren(empty('No page view was measured in this period yet.')); return; }
  const cell = (m, unit) => h('td', {}, m ? [speedText(m, unit), ' ', h('span', { class: `a-tag${MARKS[m.rating][1]}` }, MARKS[m.rating][0])] : NO_DATA);
  box.replaceChildren(h('div', { class: 'a-scroll' }, h('table', { class: 'a-table a-speed' },
    h('caption', { class: 'sr-only' }, 'Page speed on phones and computers'),
    h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Measure'), kinds.map(([, label]) => h('th', { scope: 'col' }, label)))),
    h('tbody', {}, SPEED.map(([key, label, unit, what]) => h('tr', {},
      h('th', { scope: 'row' }, label, h('small', {}, what)), kinds.map(([k]) => cell(a.speed?.[k]?.[key], unit))))))),
    h('p', { class: 'v-note' }, `Three in four page views were within these figures. Measured on ${kinds.map(([k, label]) => `${int(a.speed?.[k]?.pageViews || 0)} ${label.toLowerCase()} page ${a.speed?.[k]?.pageViews === 1 ? 'view' : 'views'}`).join(' and ')}. Some browsers, such as Safari on iPhones, report only part of these.`));
}

function renderDevices(a) {
  const parts = [['desktop', 'Computer'], ['mobile', 'Phone'], ['tablet', 'Tablet']].map(([k, label]) => ({ label, value: a.devices[k] || 0 }));
  $('#trDevices').replaceChildren(h('h3', { class: 'a-label', style: 'margin-bottom:10px' }, 'Devices'), stackBar(parts, { label: 'Page views by device' }));
  const entries = a.entries.map((e) => ({ label: pageName(e.name), value: e.count }));
  $('#trEntries').replaceChildren(h('h3', { class: 'a-label', style: 'margin-bottom:10px' }, 'First page of the visit'), barList(entries, { emptyText: 'First pages are recorded from the next visit.' }));
}
