// Buyers: every company (or person) that has enquired, with all of their
// enquiries, quotes and where each stands, so a returning buyer is recognised
// and the history is not split across enquiries. Built in the browser from the
// enquiries this account can already see: a team sees its own line, the manager
// both. Enquiry text comes from strangers, so it is only ever written as text.
import { $, h, toast, formatDate, timeAgo } from '../admin/api.js';
import { leads, session, LINE_LABEL, stageName } from './session.js';
import { unsentQuote, noValueNote, finder } from '../../../lib/lead-rules.js';
import { groupBuyers, summarise, money, byValue, phoneLinks, NAME_ONLY, asLead, BEFORE } from './buyer-groups.js';
import { arrowKeys, backButton } from '../admin/tools.js';
import { openAddEnquiry, customerList } from './add-enquiry.js';
import { againButton } from './outcome.js';
import { mountCustomerImport } from './customers.js';
import { showOldRequests } from './old-requests.js';
import { CLOSED } from './session.js';
import { wholeMoney } from '../../../lib/text.js';

/* ---------------- the view ---------------- */
let buyers = [];
let selected = null;
let bound = false;
const boss = () => session.oversees;

export async function show({ params } = {}) {
  if (!bound) {
    bound = true;
    let t; $('#buyerSearch').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { renderList(); writeUrl(); }, 180); });
    $('#buyerSort').addEventListener('change', () => { renderList(); writeUrl(); });
    $('#buyerLine')?.addEventListener('change', () => { renderList(); writeUrl(); });
    arrowKeys($('#buyerList'), '.t-row', (key) => select(key, { push: false }));
    if (boss()) mountCustomerImport({ onSaved: again });
  }
  if (params?.get('q') != null) $('#buyerSearch').value = params.get('q');
  if (params?.get('sort') && $(`#buyerSort option[value="${CSS.escape(params.get('sort'))}"]`)) $('#buyerSort').value = params.get('sort');
  const view = $('[data-view="buyers"]');
  view.setAttribute('aria-busy', 'true');
  try {
    // the customers from before the website are known here, and counted nowhere until they order
    const [list, before] = await Promise.all([leads(), customerList(), boss() && showOldRequests({ onDeleted: again })]);
    buyers = groupBuyers([...list, ...before.map(asLead)]).map(summarise);
    const want = params?.get('b');
    // a buyer answers to every name it has: company, email address and phone number
    const named = (k) => (k && buyers.find((b) => b.keys.includes(k))?.key) || null;
    selected = named(want) || named(selected);
    renderList();
    renderDetail();
    if (named(want)) panes().classList.add('is-detail');
  } catch (e) { if (e.status !== 401) toast(e.message, 'error'); }
  finally { view.removeAttribute('aria-busy'); }
}

const again = () => show({ params: new URLSearchParams(location.hash.split('?')[1] || '') });
const panes = () => $('[data-view="buyers"] .t-inbox');
function writeUrl() {
  const p = new URLSearchParams();
  const q = $('#buyerSearch').value.trim(), s = $('#buyerSort').value;
  if (q) p.set('q', q);
  if (s !== 'recent') p.set('sort', s);
  if (selected) p.set('b', selected);
  history.replaceState(null, '', `#buyers${p.toString() ? `?${p}` : ''}`);
}

function filtered() {
  const q = $('#buyerSearch').value.trim().toLowerCase(), sort = $('#buyerSort').value, ln = $('#buyerLine')?.value || 'all';
  // a number however it is typed, and every product asked for, packing lists included (SX-6)
  const find = finder(q);
  let list = buyers.filter((b) => (ln === 'all' || b.lines.includes(ln)) && find([b.name, b.company, b.market, ...b.people.flatMap((p) => [p.name, p.email]), ...b.products, ...(b.before || []).map((x) => x.buys)], b.people.map((p) => p.phone)));
  if (sort === 'enquiries') list = list.sort((a, b) => b.leads.length - a.leads.length || b.last - a.last);
  else if (sort === 'value') list = list.sort(byValue(boss() ? ln : session.line));
  else if (sort === 'name') list = list.sort((a, b) => a.name.localeCompare(b.name));
  else list = list.sort((a, b) => b.last - a.last);
  return list;
}

function renderList() {
  const list = filtered(), ul = $('#buyerList');
  $('#buyerSummary').textContent = `${list.length} of ${buyers.length} ${buyers.length === 1 ? 'buyer' : 'buyers'} shown.`;
  $('#buyerCount').textContent = String(buyers.length);
  if (!list.length) {
    ul.replaceChildren(h('li', { class: 't-list-empty' }, h('strong', {}, buyers.length ? 'No buyer matches' : 'No buyers yet'), buyers.length ? 'Try another name, email or product.' : 'Everyone who sends an enquiry appears here, grouped by company.'));
    return;
  }
  ul.replaceChildren(...list.map((b) => {
    if (!b.leads.length) return h('li', {}, h('button', { type: 'button', class: 't-row', 'data-id': b.key, 'aria-label': `${b.name}, ${BEFORE}`, 'aria-current': b.key === selected ? 'true' : null, onclick: (e) => select(b.key, { focus: true, event: e }) },
      h('span', { class: 't-row-top' }, h('strong', {}, b.name)),
      h('span', { class: 't-row-sub' }, [b.company && b.people[0]?.name ? b.people[0].name : null, b.products.join(', ')].filter(Boolean).join(', ')),
      h('span', { class: 't-row-meta' }, h('span', { class: 't-chip' }, BEFORE), boss() ? b.lines.map((ln) => h('span', { class: `a-tag ${ln}` }, LINE_LABEL[ln])) : null)));
    const spoken = [b.name, b.market, `${b.leads.length} ${b.leads.length === 1 ? 'enquiry' : 'enquiries'}`, b.open ? `${b.open} open` : null, b.won ? `${b.won} won` : null, `last contact ${timeAgo(new Date(b.last).toISOString())}`].filter(Boolean).join(', ');
    return h('li', {}, h('button', { type: 'button', class: 't-row', 'data-id': b.key, 'aria-label': spoken, 'aria-current': b.key === selected ? 'true' : null, onclick: (e) => select(b.key, { focus: true, event: e }) },
      h('span', { class: 't-row-top' }, h('strong', {}, b.name), h('time', { datetime: new Date(b.last).toISOString() }, timeAgo(new Date(b.last).toISOString()))),
      h('span', { class: 't-row-sub' }, [b.company && b.people[0]?.name ? b.people[0].name : null, b.market].filter(Boolean).join(', ') || b.people[0]?.email || ''),
      h('span', { class: 't-row-meta' },
        h('span', { class: 't-chip' }, `${b.leads.length} ${b.leads.length === 1 ? 'enquiry' : 'enquiries'}`),
        b.open ? h('span', { class: 't-chip' }, `${b.open} open`) : null,
        b.won ? h('span', { class: 'a-tag stage-won' }, `${b.won} won`) : null,
        b.before?.length ? h('span', { class: 't-chip' }, BEFORE) : null,
        boss() ? b.lines.map((ln) => h('span', { class: `a-tag ${ln}` }, LINE_LABEL[ln])) : null)));
  }));
}

function select(key, { focus, push = true } = {}) {
  selected = key;
  renderList(); renderDetail(); writeUrl();
  if (push) panes().classList.add('is-detail');
  if (focus) { const hd = $('#buyerDetail h2'); if (hd) { hd.tabIndex = -1; hd.focus({ preventScroll: true }); } }
}
function back() {
  panes().classList.remove('is-detail');
  $(`#buyerList .t-row[data-id="${CSS.escape(selected || '')}"]`)?.focus({ preventScroll: true });
}

const fact = (k, v) => h('div', {}, h('dt', {}, k), h('dd', {}, v));
function phone(p) {
  const links = phoneLinks(p.lead);
  return h('span', { class: 't-inline' }, links ? h('a', { href: links.tel }, p.phone) : p.phone, links?.chat ? h('a', { class: 'btn btn-ghost btn-sm', href: links.chat, target: '_blank', rel: 'noopener' }, 'WhatsApp') : null);
}
function renderDetail() {
  const box = $('#buyerDetail');
  const b = buyers.find((x) => x.key === selected);
  if (!b) { box.replaceChildren(h('div', { class: 'a-empty' }, h('strong', {}, 'Choose a buyer'), 'Their people, every enquiry and quote, and where each stands open here.')); return; }
  // "New order for this client" (WO-14, point 3): the last order's lines in a new quote, the old one untouched;
  // a customer from before the website, or one without a closed order, starts the form with their details
  const last = b.leads.find((l) => CLOSED.includes(l.status) && l.quote), p = b.people[0] || {};
  const order = last ? againButton(last) : h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => openAddEnquiry({ prefill: { name: p.name, company: b.company || '', phone: p.phone, email: p.email, product: b.products[0] || '', line: b.lines[0], way: b.leads.length ? 'call' : 'customer' }, onAdded: (rec) => { location.hash = `#inbox?lead=${encodeURIComponent(rec.id)}`; } }) }, 'New order for this client');
  box.replaceChildren(
    backButton('Buyers', back),
    h('header', { class: 't-detail-head' },
      h('div', {}, h('h2', {}, b.name), h('p', {}, [b.market, b.lines.map((ln) => LINE_LABEL[ln]).join(' and ')].filter(Boolean).join(', ')),
        h('p', { class: 't-chips' },
          b.before?.length ? h('span', { class: 't-chip' }, BEFORE) : null,
          h('span', { class: 't-chip' }, `${b.leads.length} ${b.leads.length === 1 ? 'enquiry' : 'enquiries'}`),
          h('span', { class: 't-chip' }, `${b.open} open`),
          b.won ? h('span', { class: 'a-tag stage-won' }, `${b.won} won`) : null,
          b.lost ? h('span', { class: 't-chip' }, `${b.lost} lost`) : null)),
      h('div', { class: 'a-actions' }, order)),
    h('section', { class: 't-section' }, h('h3', {}, 'People'),
      h('ul', { class: 't-people-list' }, b.people.map((p) => h('li', {},
        h('strong', {}, p.name || 'No name given'),
        p.email ? h('a', { href: `mailto:${p.email}` }, p.email) : null,
        p.phone ? phone(p) : null,
        p.nameOnly ? h('p', { class: 't-mail-note' }, NAME_ONLY) : null)))),
    b.before?.length ? h('section', { class: 't-section' }, h('h3', {}, BEFORE),
      h('dl', { class: 't-facts' }, ...b.before.flatMap((c) => [c.buys ? fact('What they buy', c.buys) : null, c.note ? fact('Note', c.note) : null, fact('In the list since', `${formatDate(c.at)}${c.by?.name ? `, imported by ${c.by.name}` : ''}`)]))) : null,
    h('section', { class: 't-section' }, h('h3', {}, 'At a glance'),
      h('dl', { class: 't-facts' },
        fact('First enquiry', b.first ? `${formatDate(b.first)}, ${timeAgo(b.first)}` : 'Unknown'),
        fact('Last contact', b.leads.length ? timeAgo(new Date(b.last).toISOString()) : 'No enquiry in the tools yet'),
        fact('Quoted', money(b.quoted) || 'Nothing quoted yet'),
        fact('Won', [money(b.wonValue), noValueNote(b.wonWithoutValue)].filter(Boolean).join(', ') || 'Nothing won yet'),
        b.products.length ? fact('Asked about', b.products.join(', ')) : null,
        b.ports.length ? fact('Ports', b.ports.join(', ')) : null)),
    h('section', { class: 't-section' }, h('h3', {}, 'Enquiries'),
      h('div', { class: 'a-scroll' }, h('table', { class: 'a-table' },
        h('caption', { class: 'sr-only' }, `Enquiries from ${b.name}`),
        h('thead', {}, h('tr', {}, ['Received', 'Product', 'Stage', 'Handled by', 'Latest quote'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, b.leads.map((l) => h('tr', {},
          h('td', {}, h('a', { href: `#inbox?lead=${encodeURIComponent(l.id)}` }, formatDate(l.createdAt))),
          h('td', {}, l.product || 'Not specified'),
          h('td', {}, h('span', { class: `a-tag stage-${l.status}` }, stageName(l.status))),
          h('td', {}, l.assignee?.name || 'Nobody yet'),
          h('td', {}, l.quote ? `${l.quote.number}, ${wholeMoney(l.quote.currency, l.quote.total)}${unsentQuote(l) ? ', saved, not sent' : ''}` : ''))))))),
  );
}
