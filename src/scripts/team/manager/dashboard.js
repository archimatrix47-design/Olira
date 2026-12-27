// Manager's dashboard: how both businesses are doing and what needs the
// manager today. KPIs against the previous period, the team's load, the main
// trend, both business-line journeys and a needs attention list. Website
// settings belong to the administrator; the catalogues to the marketing teams.
import { $, h, toast } from '../../admin/api.js';
import * as store from '../../admin/store.js';
import { trendChart, funnel, tableFor, empty, barList, stackBar } from '../../admin/charts.js';
import { kpiCard, contactCard, freshness } from '../../admin/widgets.js';
import { int, pct, decimal, duration, hours, delta, per100, believable, NO_DATA, shortDate, longDate, dayKey, WEEKDAYS, hourLabel, CHANNEL_NAMES, languageName, pageName } from '../../../../lib/format.js';
import { fromWebsite, twoParts, twoPartsText, othersSince, othersNote } from '../../../../lib/lead-rules.js';
import { inPeriod, lineOfLead, ageHours, scoreOf, stageWaitsByLine, ageBands, addressSeemsWrong, unsentOf, closedUnanswered } from '../../../../lib/lead-rules.js';
import { referenceOf } from '../../../../lib/enquiry.js';
import { monthOf } from '../../../../lib/targets-progress.js';
import { session, followupsOf, followupPlan, OPEN, LINE_LABEL, LINE_NAME } from '../session.js';
import { buyersWaiting } from '../../../../lib/follow-rules.js';
import { certAlerts } from '../../admin/cert-alerts.js';
import { getJSON } from '../../common.js';
import { api } from '../../admin/api.js';
import { renderTargets } from '../targets.js';
import { ordersCard } from './orders-card.js';
import { seen } from '../news.js';

const view = () => $('[data-view="dashboard"]');

let newsBound = false;
export async function show() {
  // the quiet bar "1 new enquiry" was pressed (WO-12)
  if (!newsBound) { newsBound = true; addEventListener('team:news-show', (e) => { if (e.detail?.view === 'dashboard') { store.invalidate('inquiries'); load(); } }); }
  store.periodSelect(view().querySelector('[data-period]'), () => load());
  view().querySelector('[data-period]').value = String(store.getDays());
  await load();
}

async function load() {
  const days = store.getDays();
  view().setAttribute('aria-busy', 'true');
  try {
    const [a, inbox, prods, bags, certs, tg, unlisted] = await Promise.all([store.analytics(days), store.inquiries(), store.products().catch(() => []), store.packaging().catch(() => null), getJSON('/api/certifications').catch(() => null), api('/api/team/targets').catch(() => null), api('/api/certifications/unlisted').catch(() => null)]);
    const leads = Array.isArray(inbox?.inquiries) ? inbox.inquiries : [];
    seen(inbox?.at); // "anything new?" asks from here (WO-12)
    freshness(view(), a, days);
    renderKpis(a, leads, days);
    showTargets(tg?.targets || {}, leads);
    renderTeam(leads);
    $('#ovOrders').replaceChildren(...ordersCard(leads, { week: session.week }));
    renderWait(leads);
    renderTrend(a, leads);
    renderFacts(a, leads, days);
    renderFunnels(a);
    renderAttention(a, leads, prods, days, bags, certs, unlisted);
  } catch (e) {
    if (e.status !== 401) toast(e.message, 'error');
  } finally {
    $('#ovAttention > .v-skeleton')?.remove(); // shows the cards below even when the dashboard could not load
    view().removeAttribute('aria-busy');
  }
}

// this month against the targets the manager sets (targets.js)
function showTargets(targets, leads) {
  const box = $('#ovTargets');
  const cards = (t) => renderTargets(box, { targets: t, leads, lines: ['agri', 'pack'], onEdit: () => { location.hash = '#targets'; } }); // set on the Targets screen (WO-29)
  cards(targets);
}

function dailyCounts(series, leads) {
  const byDay = {};
  for (const l of leads) { const k = dayKey(l.createdAt); byDay[k] = (byDay[k] || 0) + 1; }
  return series.map((d) => byDay[d.date] || 0);
}

function renderKpis(a, leads, days) {
  const cur = inPeriod(leads, days), prev = inPeriod(leads, days, days);
  const t = a.totals, p = a.previous;
  const rate = (n, v) => (v ? (n / v) * 100 : null);
  // visitors turn into website enquiries: a client who called or came in is left out (WO-14)
  const curRate = rate(cur.filter(fromWebsite).length, t.uniques), prevRate = rate(prev.filter(fromWebsite).length, p.uniques);
  const split = { agri: cur.filter((l) => lineOfLead(l) === 'agri').length, pack: cur.filter((l) => lineOfLead(l) === 'pack').length };

  $('#ovKpis').replaceChildren(
    kpiCard({ label: 'Visitors', value: int(t.uniques), delta: delta(t.uniques, p.uniques), spark: a.series.map((d) => d.uniques), context: `${int(t.views)} page views, ${t.viewsPerVisitor ?? 0} per visitor` }),
    kpiCard({ label: 'Enquiries', value: int(cur.length), delta: delta(cur.length, prev.length), spark: dailyCounts(a.series, leads), context: `${twoPartsText(twoParts(cur))}. Agriculture ${split.agri}, packaging ${split.pack}` }),
    // over 100 means visits went uncounted (tracking blocked, or counted later than the enquiries): said, not shown
    kpiCard({ label: 'Enquiries per 100 visitors', value: per100(curRate), delta: believable(curRate) && believable(prevRate) ? delta(curRate, prevRate, { points: true }) : null, context: curRate > 100 ? 'More enquiries than counted visitors: some visits were not tracked, so the rate cannot be read' : 'How well visits turn into enquiries' }),
    kpiCard({ label: 'Engaged visits', value: t.engagedRate == null ? NO_DATA : pct(t.engagedRate, 0), delta: t.engagedRate == null || p.engagedRate == null ? null : delta(t.engagedRate, p.engagedRate, { points: true }), spark: a.series.map((d) => (d.leaves ? (d.engaged / d.leaves) * 100 : 0)), sparkLabel: 'Engaged share per day', context: t.avgSeconds == null ? 'Stayed 15 seconds or read half the page' : `Average ${duration(t.avgSeconds)} on a page` }),
    // over every enquiry a day old or more; accepting one is not contacting the buyer (lib/lead-rules.js)
    contactCard(cur, prev),
  );
  $('#ovOthers').textContent = `${othersNote(othersSince(leads))} Enquiries per 100 visitors and "contacted within 24 hours" count website enquiries only.`;
}

// who holds what: open enquiries per person, overdue follow-ups, and the ones nobody has
// Where the open enquiries wait: each stage's count, typical and longest days in it, one bar
// per line (an export deal takes months, an order of bags days), and their ages; the lead
// sentence names the line and stage holding most of the waiting.
const DO_NEXT = { new: 'Hand them out.', read: 'Contact the buyers.', contacted: 'Send the quotes, or close the ones that went nowhere.', quoted: 'Chase the quotes.' };
const daysText = (d) => (d == null ? 'no time' : d < 1 ? 'under a day' : `${int(Math.round(d))} day${Math.round(d) === 1 ? '' : 's'}`);
function renderWait(leads) {
  const box = $('#ovWait'), lead = $('#ovWaitLead');
  const rows = stageWaitsByLine(leads);
  if (!rows.some((r) => r.count)) { lead.textContent = ''; box.replaceChildren(empty('No open enquiries: nothing is waiting.')); return; }
  const due = followupsOf(leads);
  const late = (r) => due.filter((d) => d.lead.status === r.id && lineOfLead(d.lead) === r.line).length;
  const worst = rows.filter((r) => r.count).sort((x, y) => y.count * (y.medianDays || 0) - x.count * (x.medianDays || 0))[0];
  lead.textContent = `Most of the waiting is at ${worst.label} in ${LINE_NAME[worst.line]}: ${int(worst.count)} enquir${worst.count === 1 ? 'y' : 'ies'}, typically ${daysText(worst.medianDays)} there. ${DO_NEXT[worst.id] || ''}`;
  box.replaceChildren(
    barList(rows.map((r) => ({
      label: `${r.label}, ${LINE_NAME[r.line]}`, value: r.count,
      note: r.count ? `Typically ${daysText(r.medianDays)} in this stage, the oldest ${daysText(r.oldestDays)}${late(r) ? `. ${int(late(r))} overdue` : ''}` : 'None waiting here',
    }))),
    h('p', { class: 't-wait-sub' }, 'Open enquiries by age, since they arrived'),
    stackBar(ageBands(leads).map((b) => ({ label: b.label, value: b.count })), { label: 'Open enquiries by age' }));
}

function renderTeam(leads) {
  const box = $('#ovTeam');
  const due = followupsOf(leads);
  const people = session.members.filter((m) => m.role === 'agri' || m.role === 'pack');
  const rows = people.map((m) => ({
    m,
    open: leads.filter((l) => l.assignee?.id === m.id && OPEN.includes(l.status)).length,
    overdue: due.filter((d) => d.owner === m.id).length,
  })).sort((x, y) => y.overdue - x.overdue || y.open - x.open || x.m.name.localeCompare(y.m.name));
  const saved = unsentOf(leads).length, plan = followupPlan(leads), waiting = buyersWaiting(leads), silent = closedUnanswered(leads, monthOf().start).length;
  const loose = (line) => leads.filter((l) => !l.assignee && OPEN.includes(l.status) && lineOfLead(l) === line).length;
  const chip = (label, n, href, warn) => h('a', { class: `t-team-chip${warn ? ' is-warn' : ''}`, href }, h('strong', {}, int(n)), h('span', {}, label));
  box.replaceChildren(
    h('div', { class: 't-team-strip' },
      chip('agriculture not handed out', loose('agri'), '#inbox?filter=unassigned&line=agri', loose('agri') > 0),
      chip('packaging not handed out', loose('pack'), '#inbox?filter=unassigned&line=pack', loose('pack') > 0),
      // the three numbers of Follow-ups (WO-11), and the buyers who wrote back and wait for us
      ...['late', 'today', 'soon'].map((g) => { const n = plan.filter((d) => d.group === g).length; return chip({ late: 'late', today: 'due today', soon: 'in the next three days' }[g], n, '#followups', g !== 'soon' && n > 0); }),
      chip(waiting === 1 ? 'buyer waiting for our answer' : 'buyers waiting for our answer', waiting, '#followups', waiting > 0),
      saved ? chip(saved === 1 ? 'quote saved, not sent' : 'quotes saved, not sent', saved, '#quotes?show=saved', true) : null),
    ...(silent ? [h('p', { class: 't-silent' }, h('a', { href: '#inbox?filter=closed&answer=none' }, `Closed without any answer: ${int(silent)} this month`))] : []),
    rows.length
      ? h('ul', { class: 't-team-list', 'aria-label': 'Open enquiries per person' }, rows.map(({ m, open, overdue }) => h('li', {},
        h('a', { class: 't-team-link', href: `#inbox?filter=open&owner=${encodeURIComponent(m.id)}` },
          h('span', { class: `a-avatar ${m.role}`, 'aria-hidden': 'true' }, m.name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('')),
          h('span', { class: 'grow' }, h('strong', {}, m.name), h('span', {}, LINE_LABEL[m.role])),
          h('span', { class: 't-team-n' }, h('strong', {}, int(open)), ' open'),
          overdue ? h('span', { class: 'a-tag warn' }, `${overdue} overdue`) : null))))
      : h('p', { class: 'a-note' }, 'No one is on the marketing teams yet. The site administrator adds them under Staff accounts.'));
}

function renderTrend(a, leads) {
  const dates = a.series.map((d) => d.date);
  const current = a.series.map((d) => d.uniques);
  const previous = a.previousSeries.map((d) => d.uniques);
  const marks = dailyCounts(a.series, leads.filter(fromWebsite)); // the dots are website enquiries, against website visitors
  const box = $('#ovTrend');
  if (!current.some(Boolean) && !previous.some(Boolean)) { box.replaceChildren(empty('No visits recorded in this period yet.')); return; }
  const total = current.reduce((n, v) => n + v, 0), prevTotal = previous.reduce((n, v) => n + v, 0);
  box.replaceChildren(
    trendChart({ dates, current, previous, marks, width: box.clientWidth, label: `Daily visitors: ${int(total)} this period against ${int(prevTotal)} in the previous period, with ${marks.reduce((n, v) => n + v, 0)} website enquiries.`, unit: 'visitors', markLabel: 'website enquiries' }),
    tableFor('Daily visitors and enquiries', ['Date', 'Visitors', 'Previous period', 'Page views', 'Website enquiries'], a.series.map((d, i) => [shortDate(d.date), int(d.uniques), int(previous[i]), int(d.views), int(marks[i])])));
}

function renderFacts(a, leads, days) {
  const fact = (dt, dd, sub) => h('div', {}, h('dt', {}, dt), h('dd', {}, dd, sub ? h('small', {}, sub) : null));
  const topOf = (obj) => Object.entries(obj || {}).sort((x, y) => y[1] - x[1])[0];
  const out = [];
  const ch = topOf(a.channels);
  const chTotal = Object.values(a.channels || {}).reduce((n, v) => n + v, 0);
  out.push(fact('Biggest source', ch ? CHANNEL_NAMES[ch[0]] || ch[0] : NO_DATA, ch ? `${pct((ch[1] / chTotal) * 100, 0)} of visits${a.sourcesFrom ? `, right from ${longDate(a.sourcesFrom)}` : ''}` : 'Recorded from now on'));
  let best = null;
  a.heatmap.forEach((row, r) => row.forEach((v, c) => { if (v && (!best || v > best.v)) best = { r, c, v }; }));
  out.push(fact('Busiest time', best ? `${WEEKDAYS[best.r]} ${hourLabel(best.c)}` : NO_DATA, best ? 'Addis Ababa time. A good hour to be ready to reply' : 'Recorded from now on'));
  const markets = {};
  for (const l of inPeriod(leads, days)) { const m = scoreOf(l).details.market; if (m) markets[m.name] = (markets[m.name] || 0) + 1; }
  const mk = topOf(markets), lang = a.languages?.[0];
  out.push(fact('Leading market', mk ? mk[0] : lang ? languageName(lang.name) : NO_DATA, mk ? `${mk[1]} ${mk[1] === 1 ? 'enquiry' : 'enquiries'} by phone code or email domain` : lang ? 'Most common browser language' : 'No enquiries or language data yet'));
  // a product nobody opened is not a most viewed one, however often the form named it
  const prod = (a.products || []).filter((p) => p.clicks > 0).sort((x, y) => y.clicks - x.clicks)[0];
  out.push(fact('Most viewed product', prod ? prod.name : NO_DATA, prod ? `Opened ${int(prod.clicks)} times, ${int(prod.inquiries)} ${prod.inquiries === 1 ? 'enquiry' : 'enquiries'}` : 'No product details opened yet'));
  const page = a.pages?.filter((p) => p.leaves >= 3).sort((x, y) => (y.engagedRate ?? 0) - (x.engagedRate ?? 0))[0];
  out.push(fact('Most engaging page', page ? pageName(page.path) : NO_DATA, page ? `${pct(page.engagedRate, 0)} engaged, ${duration(page.avgSeconds)} average` : 'Needs a few more visits'));
  $('#ovFacts').replaceChildren(...out);
}

function renderFunnels(a) {
  const f = a.funnel || {};
  // the period still holds days from before each line had its own product step
  const from = a.journeysFrom ? longDate(a.journeysFrom) : null;
  const agri = [
    { label: 'Visitors', value: f.visit || 0 },
    { label: 'Saw agriculture', value: f.agri || 0 },
    { label: 'Opened a product', value: f.product || 0 },
    { label: 'Reached for contact', value: f.contactAgri || 0, hint: 'Call, WhatsApp, email or form' },
    { label: 'Sent an enquiry', value: f.enquiryAgri || 0 },
  ];
  const pack = [
    { label: 'Visitors', value: f.visit || 0 },
    { label: 'Saw packaging', value: f.pack || 0 },
    { label: 'Opened a product', value: f.productPack || 0, partial: !!from, hint: from ? `Counted from ${from}` : null },
    { label: 'Used the mockup studio', value: f.studio || 0 },
    { label: 'Reached for contact', value: f.contactPack || 0, hint: 'Call, WhatsApp, email or form' },
    { label: 'Sent an enquiry', value: f.enquiryPack || 0 },
  ];
  const render = (el, steps, name, cls, note) => {
    el.className = cls;
    el.replaceChildren(funnel(steps, { label: `${name} journey` }), note ? h('p', { class: 'v-note' }, note) : h('span'), tableFor(`${name} journey`, ['Step', 'Visitors'], steps.map((s) => [s.label, int(s.value)])));
  };
  render($('#ovFunnelAgri'), agri, 'Agriculture', '', from && `Right from ${from}. Before that day, visitors who opened a packaging product were counted here too, and those days cannot be worked out again.`);
  render($('#ovFunnelPack'), pack, 'Packaging', 'a-funnel-pack');
}

const onSite = (bags) => (bags || []).filter((p) => p.site !== false);

function renderAttention(a, leads, prods, days, bags, certs, unlisted) {
  const items = [];
  const add = (level, title, text, href, action) => items.push({ level, title, text, href, action });
  // not taken within the time the working week gives each line to accept (WO-11), not a fixed 4 hours
  const lateToTake = new Set(followupsOf(leads).filter((d) => d.kind === 'accept').map((d) => d.lead.id));
  const loose = leads.filter((l) => lateToTake.has(l.id)).sort((x, y) => Date.parse(x.createdAt) - Date.parse(y.createdAt));
  if (loose.length) add('high', `${loose.length} ${loose.length === 1 ? 'enquiry has' : 'enquiries have'} not been taken in time`, `Oldest arrived ${hours(ageHours(loose[0]))} ago. Hand ${loose.length === 1 ? 'it' : 'them'} to someone: buyers answered within an hour are several times more likely to go ahead.`, '#inbox?filter=unassigned', 'Hand out');
  const fresh = leads.filter((l) => l.status === 'new' && !l.assignee && !lateToTake.has(l.id));
  if (fresh.length) add('medium', `${fresh.length} new ${fresh.length === 1 ? 'enquiry' : 'enquiries'} still in time to be taken`, 'The teams are notified by email. Check someone takes each one.', '#inbox?filter=unassigned', 'See them');
  const due = followupsOf(leads).filter((d) => d.kind !== 'accept');
  const held = due.filter((d) => d.lead.assignee), unheld = due.length - held.length;
  const overdue = (n) => `${int(n)} ${n === 1 ? 'follow-up is' : 'follow-ups are'} overdue`;
  if (held.length) {
    // who holds the most overdue ones, so the manager knows whom to ask
    const by = {};
    for (const d of held) by[d.lead.assignee.name] = (by[d.lead.assignee.name] || 0) + 1;
    const top = Object.entries(by).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([n, c]) => `${n} (${c})`);
    add('medium', `${overdue(held.length)} on enquiries someone has taken`, `Buyers waiting on a first contact, a quote to chase or a conversation gone quiet. Most are with ${top.join(', ')}.`, '#followups', 'See follow-ups');
  }
  // the same follow-ups on enquiries that nobody holds: there is no one to ask, they need handing out
  if (unheld) add('medium', `${overdue(unheld)} on enquiries not handed out`, 'Buyers waiting on a first contact, a quote to chase or a conversation gone quiet, with nobody holding the enquiry. Hand each one to someone.', '#inbox?filter=unassigned', 'Hand out');
  const undelivered = inPeriod(leads, days).filter((l) => l.emailed === false);
  if (undelivered.length) add('high', `${undelivered.length} ${undelivered.length === 1 ? 'enquiry' : 'enquiries'} did not reach anyone by email`, 'They are safe here. Ask the site administrator to check Email delivery so the next ones arrive.', '#inbox?filter=all', 'See them');
  // the other mail mark: the team was told, the buyer's own confirmation did not go out
  const wrong = inPeriod(leads, days).filter((l) => addressSeemsWrong(l) && OPEN.includes(l.status));
  if (wrong.length) add('medium', wrong.length === 1 ? `The address of ${wrong[0].name || 'a buyer'} seems wrong` : `${wrong.length} buyers' addresses seem wrong`, `Their confirmation could not be delivered, so a reply by email will probably not arrive either. Call ${wrong.length === 1 ? 'them' : `them: ${wrong.slice(0, 3).map((l) => l.name || referenceOf(l)).join(', ')}${wrong.length > 3 ? ' and others' : ''}`}.`, wrong.length === 1 ? `#inbox?lead=${encodeURIComponent(wrong[0].id)}` : '#inbox?filter=open', wrong.length === 1 ? 'Open it' : 'See them');
  const fails = a.events?.form_fail || 0, refused = a.events?.form_refused || 0;
  const visits = (n) => `${int(n)} ${n === 1 ? 'time' : 'times'}`;
  if (fails) add('high', `Sending failed ${visits(fails)}`, 'Visitors pressed Send and the form could not deliver it. It offered them WhatsApp, email or a call instead. Ask the site administrator to check Email delivery.', null, null);
  if (refused) add('medium', `The form refused a request ${visits(refused)}`, 'The website did not accept what the visitor sent, and told them why. The mail settings are not the cause. If it keeps happening, ask whoever looks after the website to check the form.', null, null);
  const noPhoto = (prods || []).filter((p) => !p.image);
  if (noPhoto.length) add('medium', `${noPhoto.length} agriculture ${noPhoto.length === 1 ? 'product has' : 'products have'} no photo`, `${noPhoto.map((p) => p.name).join(', ')}. The agriculture team adds photos in its workspace.`, '#products', 'See products');
  const noPackPhoto = onSite(bags).filter((p) => !p.image);
  if (noPackPhoto.length) {
    add('medium', `${noPackPhoto.length} packaging ${noPackPhoto.length === 1 ? 'product has' : 'products have'} no photo`,
      `${noPackPhoto.map((p) => p.name).join(', ')}. ${noPackPhoto.length === 1 ? 'It shows' : 'They show'} as a text tile in the catalogue. The packaging team adds photos in its workspace.`,
      '#products', 'See products');
  }
  // certificates are the proof importers check: the manager hears about gaps first
  for (const c of certAlerts(certs, { forManager: true, unlisted })) add(c.level, c.title, c.text, null, null);
  const stopped = a.events?.bundle_below_min || 0;
  if (stopped >= 3) add('medium', `A minimum order stopped visitors ${int(stopped)} times`, 'They tried to send a packing list below the minimum order for a product. Agree with the packaging team whether the minimums still suit the business.', '#products', 'See products');
  const warned = a.events?.studio_logo_warn || 0, fixed = a.events?.studio_logo_fix || 0;
  if (warned >= 3 && fixed < warned / 2) add('medium', `${int(warned)} uploaded logos would print badly`, `The studio flagged a white box or a very pale logo and offered a fix; ${int(fixed)} ${fixed === 1 ? 'visitor' : 'visitors'} used it. The team should ask for a transparent PNG or vector file when replying to those quotes.`, `#traffic?days=${days}`, 'See designer');
  const cold = (a.products || []).filter((p) => p.clicks >= 10 && p.inquiries === 0);
  const packNames = new Set((bags || []).map((p) => p.name));
  if (cold.length) add('medium', `${cold[0].name} gets attention but no enquiries`, `Opened ${cold[0].clicks} times this period. Its description, minimum order and photo are worth a look with the ${packNames.has(cold[0].name) ? 'packaging' : 'agriculture'} team.`, `#products?days=${days}`, 'Review');
  if (a.previous.uniques >= 20 && a.totals.uniques < a.previous.uniques * 0.7) add('medium', `Visitors fell ${Math.round((1 - a.totals.uniques / a.previous.uniques) * 100)}% on the previous period`, 'See which source dropped on the Traffic page.', `#traffic?days=${days}`, 'See traffic');
  if (!items.length) add('ok', 'Nothing needs attention', 'Every enquiry has someone on it, nothing is overdue and the catalogues are complete.', null, null);
  // the most urgent first; five show, so the numbers stay on the first screen
  items.sort((x, y) => LEVEL_RANK[x.level] - LEVEL_RANK[y.level]);
  const row = (i) => h('li', { class: `is-${i.level}` },
    h('div', {}, h('strong', {}, i.title), h('span', {}, i.text)),
    i.href ? h('a', { class: `btn btn-sm ${i.level === 'high' ? 'btn-primary' : 'btn-secondary'}`, href: i.href }, i.action) : null);
  const rows = items.map(row);
  if (items.length > ATTENTION_SHOWN) {
    const rest = rows.slice(ATTENTION_SHOWN);
    const btn = h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'aria-controls': 'ovAttention' });
    const sync = () => {
      rest.forEach((r) => { r.hidden = !attentionOpen; });
      btn.setAttribute('aria-expanded', String(attentionOpen));
      btn.textContent = attentionOpen ? 'Show the five most urgent' : `Show all ${items.length}`;
    };
    btn.addEventListener('click', () => { attentionOpen = !attentionOpen; sync(); });
    sync();
    rows.push(h('li', { class: 'a-attn-more' }, btn));
  }
  $('#ovAttention').replaceChildren(...rows);
}
const LEVEL_RANK = { high: 0, medium: 1, ok: 2 };
const ATTENTION_SHOWN = 5;
let attentionOpen = false; // kept while the dashboard re-renders
