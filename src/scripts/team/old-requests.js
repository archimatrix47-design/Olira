// The manager's list of old requests under Buyers (WO-25): the Privacy page says a request is deleted
// KEEP_YEARS after the last contact, and here a person does it. One quiet line, only when something is
// due (lib/old-requests.js says what); opened, it is a list to look at, tick and delete. Nothing is ticked
// at first, and an order is never ticked for anybody: its papers may have to stay longer for the books.
import { $, $$, h, api, toast, busy, confirmDialog } from '../admin/api.js';
import { staffDate } from '../../../lib/format.js';
import { dropLead, stageName, LINE_LABEL } from './session.js';
import { customerList } from './add-enquiry.js';

/** "3 requests and 1 customer". */
const count = (n, one) => (n ? `${n} ${one}${n === 1 ? '' : 's'}` : '');
const said = (items) => [count(items.filter((x) => x.kind === 'request').length, 'request'), count(items.filter((x) => x.kind === 'customer').length, 'customer')].filter(Boolean).join(' and ');
const keyOf = (x) => `${x.kind} ${x.id}`;

/** Asks what is due and shows the line, or nothing. It never stops the Buyers screen. */
export async function showOldRequests({ onDeleted } = {}) {
  const box = $('#oldRequests');
  if (!box) return;
  try { render(box, await api('/api/team/manager/old-requests'), onDeleted); }
  catch { box.hidden = true; }
}

function render(box, r, onDeleted) {
  const list = $('#oldRequestsList');
  box.hidden = !r.total;
  if (!r.total) { box.open = false; list.replaceChildren(); return; }
  const { items, years } = r, more = r.total - items.length, orders = items.some((x) => x.order);
  $('#oldRequestsLine').textContent = `${more ? `${r.total} requests and customers` : said(items)} had ${r.total === 1 ? 'its' : 'their'} last contact more than ${years} years ago`;

  const row = (x) => h('li', {},
    h('label', { class: 't-old-tick' }, h('input', { type: 'checkbox', name: 'old', value: keyOf(x), 'aria-label': `Delete ${x.ref || x.name || 'this customer'}` })),
    x.kind === 'request' ? h('a', { class: 't-old-ref', href: `#inbox?lead=${encodeURIComponent(x.id)}` }, x.ref) : h('span', { class: 't-old-ref' }, x.name || 'Customer'),
    h('span', { class: `a-tag ${x.line}` }, LINE_LABEL[x.line]),
    h('span', { class: x.order ? 't-chip t-flag' : 't-chip' }, x.order ? 'Order' : x.kind === 'customer' ? 'Customer list' : stageName(x.status)),
    h('span', { class: 't-old-when' }, 'Last contact ', h('time', { datetime: x.last }, staffDate(x.last))));
  const all = h('button', { class: 'btn btn-ghost btn-sm', type: 'button', hidden: items.every((x) => x.order) }, orders ? 'Tick all except the orders' : 'Tick all');
  const del = h('button', { class: 'btn btn-danger btn-sm', type: 'button' }, 'Delete');
  const ticks = () => $$('input[name="old"]', list);
  const ticked = () => { const on = new Set(ticks().filter((t) => t.checked).map((t) => t.value)); return items.filter((x) => on.has(keyOf(x))); };
  const update = () => { const now = ticked(); del.disabled = !now.length; del.textContent = now.length ? `Delete ${said(now)}` : 'Delete'; };

  list.replaceChildren(...[
    h('p', { class: 'a-note' }, `Our Privacy page says that we delete a request ${years} years after our last contact with the buyer. Nothing is deleted by itself: open a request to look at it, tick what can go, then delete.${orders ? ' Orders are not ticked for you: ask the accountant how long their papers must be kept.' : ''}`),
    h('ul', { class: 't-old-list', onchange: update }, items.map(row)),
    more ? h('p', { class: 'a-note' }, `These are the ${items.length} oldest. The other ${more} follow when these are deleted.`) : null,
    h('div', { class: 'a-actions' }, all, del),
  ].filter(Boolean));

  all.addEventListener('click', () => {
    const order = new Set(items.filter((x) => x.order).map(keyOf));
    for (const t of ticks()) t.checked = !order.has(t.value);
    update();
  });
  del.addEventListener('click', async () => {
    const chosen = ticked(), won = chosen.filter((x) => x.order).length;
    if (!chosen.length) return;
    const ok = await confirmDialog({
      title: `Delete ${said(chosen)}?`,
      body: `${chosen.length === 1 ? 'It is' : 'They are'} removed for good, with the files, quotes and maps. This cannot be undone.${won ? ` ${chosen.length === 1 ? 'It is an order' : won === 1 ? 'One is an order' : `${won} are orders`}: be sure that the accountant no longer needs the papers.` : ''}`,
    });
    if (!ok) return;
    const done = busy(del, 'Deleting');
    const idsOf = (kind) => chosen.filter((x) => x.kind === kind).map((x) => x.id);
    try {
      const out = await api('/api/team/manager/old-requests/delete', { method: 'POST', body: { requests: idsOf('request'), customers: idsOf('customer') } });
      toast(`${out.deleted} deleted.${out.kept ? ` ${out.kept} not deleted: there was contact since, or it was gone already.` : ''}`);
      idsOf('request').filter((id) => !out.items.some((x) => x.id === id)).forEach(dropLead);
      await customerList(true); await onDeleted?.();
      const next = box.hidden ? $('#h-buyers') : $('#oldRequestsLine');
      if (box.hidden) next.tabIndex = -1;
      next.focus();
    } catch (e) { toast(e.message, 'error'); done(); update(); }
  });
  update();
}
