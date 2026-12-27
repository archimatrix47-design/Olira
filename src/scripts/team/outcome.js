// How an enquiry ended: the questions asked when someone closes one, what was answered on the
// enquiry itself, and "New order for this client" for a buyer who orders again. What counts
// as an answer is decided by the server (lib/outcome-rules.js).
import { h, api, toast, confirmDialog } from '../admin/api.js';
import { askDialog } from '../admin/ask-dialog.js';
import { LOST_REASONS, NO_REASON, outcomeOf, reorderOf, latestQuote, closedAt } from '../../../lib/lead-rules.js';
import { CURRENCIES, money, longDate } from '../../../lib/quote-rules.js';
import { VAT_CURRENCY, hasVat } from '../../../lib/vat.js';
import { CLOSED, isMine, lineOf, putLead } from './session.js';

const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const field = (id, label, input, note) => h('div', { class: 'a-field' }, h('label', { for: id }, label), input, note ? h('p', { class: 'a-note' }, note) : null);

/**
 * What has to be said before an enquiry moves to this stage: the body for the server, or null when
 * the person changed their mind. Open stages ask nothing.
 */
export async function closing(l, status) {
  const body = { status };
  if (!CLOSED.includes(status) || status === l.status) return body;
  if (l.assignee && !isMine(l)) {
    if (!(await confirmDialog({ title: `${l.assignee.name} holds this enquiry. Close it anyway?`, body: `It moves to ${status === 'archived' ? 'Archived' : status === 'won' ? 'Won' : 'Lost'}, and the timeline says who closed it.`, confirm: 'Close it anyway' }))) return null;
    body.anyway = true;
  }
  if (status === 'archived') return body;
  const outcome = await askOutcome(l, status);
  return outcome && { ...body, outcome };
}

export const askOutcome = (l, status) => (status === 'lost' ? askLost(l) : askWon(l));

function askLost(l) {
  const was = outcomeOf(l), note = h('input', { class: 'input', id: 'lostNote', name: 'note', maxlength: '300', autocomplete: 'off' });
  note.value = was?.note || '';
  const choices = Object.entries(LOST_REASONS).map(([value, label]) => h('label', { class: 'a-check' }, h('input', { type: 'radio', name: 'reason', value, checked: was?.reason === value || null }), label));
  const list = h('fieldset', { class: 'a-fieldset a-choice' }, h('legend', { class: 'sr-only' }, 'Why was it lost?'), ...choices);
  return askDialog({
    title: 'Why was it lost?', confirm: was ? 'Save' : 'Mark as Lost',
    fields: [list, field('lostNote', 'One line more, if it helps (optional)', note)],
    read: () => {
      const reason = [...list.querySelectorAll('input')].find((i) => i.checked)?.value;
      if (!reason) throw new Error('Choose one reason.');
      return { reason, note: note.value.trim() };
    },
  });
}

function askWon(l) {
  const pack = lineOf(l) === 'pack', was = outcomeOf(l), q = latestQuote(l), from = was ? was.amount : q;
  const amount = h('input', { class: 'input num', id: 'wonAmount', name: 'amount', inputmode: 'decimal', autocomplete: 'off' });
  const currency = h('select', { class: 'input', id: 'wonCurrency', name: 'currency', 'aria-label': 'Currency' }, CURRENCIES.map((c) => h('option', { value: c, selected: (from?.currency || (pack ? 'ETB' : 'USD')) === c || null }, c)));
  const unknown = h('input', { type: 'checkbox', name: 'unknown', checked: (was && !was.amount) || null });
  const delivery = h('input', { class: 'input', id: 'wonDelivery', name: 'delivery', type: 'date' });
  const weeks = h('input', { class: 'input num', id: 'wonWeeks', name: 'weeks', inputmode: 'numeric', maxlength: '3', autocomplete: 'off' });
  amount.value = from?.total ? Number(from.total).toLocaleString('en-US', { maximumFractionDigits: 2 }) : '';
  delivery.value = was?.delivery || '';
  weeks.value = was?.reorder?.weeks || '';
  // VAT belongs to birr: every figure counts the amount before it (WO-30)
  const before = h('p', { class: 'a-note' }, 'The amount before VAT, as every figure counts it.');
  const sync = () => { amount.disabled = currency.disabled = unknown.checked; before.hidden = currency.value !== VAT_CURRENCY; };
  for (const el of [unknown, currency]) el.addEventListener('change', sync);
  sync();
  return askDialog({
    title: was ? 'What was agreed?' : 'Won: what was agreed?', confirm: was || l.status === 'won' ? 'Save' : 'Mark as Won',
    fields: [
      h('div', { class: 'a-money' }, field('wonAmount', 'Agreed amount', amount), h('div', { class: 'a-field' }, h('label', { for: 'wonCurrency' }, 'Currency'), currency)), before,
      !was && q ? h('p', { class: 'a-note' }, `From quote ${q.number || 'saved here'}. Change it if you agreed on something else.`) : null,
      h('label', { class: 'a-check' }, unknown, 'I do not know the amount yet'),
      field('wonDelivery', pack ? 'Expected delivery (optional)' : 'Expected shipment (optional)', delivery),
      pack ? field('wonWeeks', 'Likely to order again in how many weeks? (optional)', weeks, 'The buyer then comes back in Follow-ups. Counted from the delivery.') : null,
    ].filter(Boolean),
    read: () => {
      const typed = amount.value.replace(/[,\s]/g, ''), again = weeks.value.trim();
      if (!unknown.checked && !(Number(typed) > 0)) { amount.focus(); throw new Error('Enter the agreed amount, or tick that you do not know it yet.'); }
      if (delivery.validity?.badInput) { delivery.focus(); throw new Error('The date is not complete.'); }
      if (again && !(/^\d+$/.test(again) && Number(again) >= 1 && Number(again) <= 104)) { weeks.focus(); throw new Error('Weeks: a whole number from 1 to 104, or nothing.'); }
      return { ...(unknown.checked ? { unknown: true } : { amount: Number(typed), currency: currency.value }), delivery: delivery.value || null, weeks: again ? Number(again) : null };
    },
  });
}

/* ---------- on the enquiry ---------- */

const agreed = (o) => (o.amount ? money(o.amount.currency, o.amount.total) : 'Not known yet');
/** The same for the timeline: { title, text }. */
export function outcomeWords(a, by) {
  if (a.status === 'lost') return { title: `${a.corrected ? 'Reason changed' : 'Lost'}${by}: ${LOST_REASONS[a.reason] || NO_REASON}`, text: a.note || null };
  if (a.status === 'won') return { title: `${a.corrected ? 'Agreement changed' : 'Won'}${by}: ${a.amount ? agreed(a) : 'amount not known yet'}`, text: [a.delivery && `Expected delivery ${longDate(a.delivery)}.`, a.weeks && `Likely to order again in ${plural(a.weeks, 'week')}.`].filter(Boolean).join(' ') || null };
  return { title: `Closed${by}`, text: null };
}

/** What happened, on a won or lost enquiry, and the button that corrects it. */
export function outcomePanel(l, { onChange }) {
  if (!['won', 'lost'].includes(l.status)) return null;
  const o = outcomeOf(l), pack = lineOf(l) === 'pack', q = latestQuote(l), day = longDate(new Date(closedAt(l)).toISOString());
  const fact = (k, v) => h('div', {}, h('dt', {}, k), h('dd', {}, v));
  const change = h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: async () => {
    const outcome = await askOutcome(l, l.status);
    if (!outcome) return;
    try { const r = await api(`/api/team/inquiries/${encodeURIComponent(l.id)}`, { method: 'POST', body: { status: l.status, outcome } }); onChange(r.inquiry); toast('Saved.'); } catch (e) { toast(e.message, 'error'); }
  } }, o ? 'Change' : l.status === 'lost' ? 'Add the reason' : 'Add what was agreed');
  const facts = l.status === 'lost'
    ? [fact('Lost on', day), fact('Reason', o ? LOST_REASONS[o.reason] || NO_REASON : NO_REASON), o?.note ? fact('Note', o.note) : null]
    : [fact('Won on', day), fact('Agreed amount', o ? agreed(o) : q ? `Not recorded. Its quote says ${money(q.currency, q.total)}${hasVat(q) ? ' before VAT' : ''}` : 'Not recorded'),
      fact(pack ? 'Expected delivery' : 'Expected shipment', longDate(o?.delivery) || 'Not given'),
      o?.reorder ? fact('Likely to order again', `In ${plural(o.reorder.weeks, 'week')}, around ${longDate(o.reorder.on)}`) : null];
  // "New order for this client" stands under Quote, where a new quote would be made (SX-1)
  return h('div', { class: 't-outcome-panel' }, h('dl', { class: 't-facts' }, facts.filter(Boolean)), h('div', { class: 'a-actions' }, change));
}

/** A random code for one press: the server answers a press sent twice once (lib/send-once.js). */
export const pressCode = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
/**
 * "New order for this client" on a won, lost or archived enquiry (SX-1): a new enquiry with the old
 * lines and prices, the old one untouched. For a next order the team expected, the way to the copy
 * once there is one.
 */
export function againButton(l, onDone) {
  const made = reorderOf(l)?.copied;
  if (made) return h('a', { class: 'btn btn-ghost btn-sm', href: `#inbox?lead=${encodeURIComponent(made.lead)}` }, 'Open the new order');
  const code = pressCode(); // one press, however often it is sent
  return h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'aria-label': `New order for this client: ${l.name || 'this buyer'}`, onclick: async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const r = await api(`/api/team/inquiries/${encodeURIComponent(l.id)}/again`, { method: 'POST', body: { code } });
      putLead(r.inquiry);
      if (!r.made) { onDone?.(r.inquiry); toast(`This order was made already, and is with the other team now: ${r.movedOn}.`); return; }
      putLead(r.made); onDone?.(r.inquiry);
      toast(r.unchanged ? 'This order was copied already. Here it is.' : 'A new order for this client. Check the lines and prices, then save and send the quote.');
      location.hash = `#inbox?lead=${encodeURIComponent(r.made.id)}`;
    } catch (x) { toast(x.message, 'error'); btn.disabled = false; }
  } }, 'New order for this client');
}
