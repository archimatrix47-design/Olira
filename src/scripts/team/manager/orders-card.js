// The manager's dashboard, "Requests in work" (WO-10 point 3, on the map of WO-39): "Won, not yet paid"
// and "Due this week", each a line that opens exactly the requests it counts. The amounts are the ones
// staff typed; orders whose map says nothing about the payment are named, never counted as paid.
import { h } from '../../admin/api.js';
import { int } from '../../../../lib/format.js';
import { valueByCurrency, withoutValue, latestQuote } from '../../../../lib/lead-rules.js';
import { hasVat } from '../../../../lib/vat.js';
import { stepsDue, notYetPaid, paymentUnknown, moneyIn, dueThisWeek } from '../../../../lib/map-rules.js';
import { dueText, groupOf } from '../../../../lib/follow-rules.js';

const sums = (by) => Object.entries(by).sort((a, b) => b[1] - a[1]).map(([c, n]) => (c === 'unknown' ? `${int(Math.round(n))} without a currency` : `${c} ${int(Math.round(n))}`)).join(' and ');

/** The words of the two lines, from the enquiries. */
export function orderLines(leads, { now = Date.now(), week } = {}) {
  const unpaid = notYetPaid(leads), rows = dueThisWeek(leads, { now, week }), late = rows.filter((r) => r.late).length, unknown = paymentUnknown(leads).length;
  const deposits = {};
  for (const m of unpaid.flatMap((l) => moneyIn(l.map)).filter((x) => x.pay === 'deposit')) deposits[m.currency] = (deposits[m.currency] || 0) + m.amount;
  const worth = sums(valueByCurrency(unpaid)), none = withoutValue(unpaid), got = sums(deposits);
  const vat = unpaid.some((l) => hasVat(latestQuote(l))) ? ' before VAT' : ''; // the deposits beside it were paid with it
  const first = rows[0], step = first && stepsDue(first.rec, week).find((d) => d.due === first.due);
  const group = first && groupOf(first.due, now, week);
  return {
    unpaid: { count: unpaid.length, text: unpaid.length ? [worth ? `Worth ${worth}${vat}${none ? `, ${int(none)} without a value` : ''}.` : `${none === 1 ? 'It has' : 'They have'} no value yet.`, got ? `Deposits received: ${got}.` : 'No deposit received yet.'].join(' ') : 'No won order waits for its last payment.' },
    due: { count: rows.length, late, text: first ? `${late ? `${int(late)} late. ` : ''}First: ${first.rec.company || first.rec.name || 'Unknown'}. ${step.label}. ${dueText({ due: first.due, group: group === 'later' ? 'soon' : group }, now)}.` : 'No step has its day this week.' },
    unknown: unknown ? `${int(unknown)} won ${unknown === 1 ? 'order has' : 'orders have'} no step for the last payment on a map, so ${unknown === 1 ? 'it is' : 'they are'} not counted here. ` : '',
  };
}

export function ordersCard(leads, { now = Date.now(), week } = {}) {
  const l = orderLines(leads, { now, week });
  const line = (label, x, show, warn) => h('li', {}, h('a', { class: 'a-row-link rm-order', href: `#work?show=${show}` },
    h('strong', { class: `rm-order-n${warn ? ' is-warn' : ''}` }, int(x.count)), h('div', { class: 'grow' }, h('strong', {}, label), h('span', {}, x.text))));
  return [h('ul', { class: 'a-rows' }, line('Won, not yet paid', l.unpaid, 'unpaid', false), line('Due this week', l.due, 'week', l.due.late > 0)),
    h('p', { class: 'a-note' }, `${l.unknown}The amounts are typed by staff.`)];
}
