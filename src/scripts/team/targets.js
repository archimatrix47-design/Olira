// The month against its targets, one card per line: the manager's dashboard
// (both lines, with the way to the Targets screen) and each team's Insights (its own line).
import { h } from '../admin/api.js';
import { progress, monthOf } from '../../../lib/targets-progress.js';
import { noValueNote, twoPartsText, othersSince, othersNote } from '../../../lib/lead-rules.js';
import { LINE_LABEL } from './session.js';
import { num } from '../../../lib/text.js';

const n = (v) => num(v || 0);

function meter(label, r, unit = '', over = false) {
  if (r.done == null) return h('div', { class: 't-target is-unset' }, h('div', { class: 't-target-head' }, h('span', {}, label), h('strong', {}, over ? 'No enquiry from the website' : 'Not enough enquiries yet')));
  const shown = r.target == null ? `${n(r.done)}${unit}, no target set` : `${n(r.done)}${unit} of ${n(r.target)}${unit}`;
  // a share is reached or not; a count is on pace when it is as far along as the days already gone
  const pace = r.target == null ? '' : r.done >= r.target ? 'Reached' : over || unit === '%' ? 'Below the target' : r.onPace ? 'On pace' : `Behind pace: about ${n(Math.ceil(r.expected))}${unit} by today`;
  const bar = h('i', { 'aria-hidden': 'true' }), fill = h('b');
  fill.style.width = `${Math.min(100, Math.round((r.share || 0) * 100))}%`;
  bar.append(fill);
  return h('div', { class: `t-target${r.target == null ? ' is-unset' : r.done >= r.target ? ' is-done' : r.onPace && !over ? '' : ' is-behind'}` },
    h('div', { class: 't-target-head' }, h('span', {}, label), h('strong', {}, shown)),
    bar,
    pace ? h('small', {}, pace) : null);
}

/** One card per line in `box`. `targets` from /api/team/targets; `leads` this account's enquiries. kept: the result of a month that is over, as the server wrote it down (WO-18), instead of a count. */
export function renderTargets(box, { targets, leads, lines, onEdit, now = Date.now(), kept = null }) {
  const cards = lines.map((line) => {
    const t = targets?.[line] || {};
    const p = kept ? { ...kept.lines[line], month: monthOf(now) } : progress(leads, t, line, now);
    const wonUnit = ` ${p.wonValue.currency}`;
    return h('div', { class: 't-targets-line' },
      h('h3', {}, `${LINE_LABEL[line]}, ${p.month.name}`),
      meter('Enquiries received', p.enquiries, '', !!kept),
      p.parts.all ? h('p', { class: 'a-note' }, `${twoPartsText(p.parts)}.`) : null,
      meter('Quotes sent', p.quotes, '', !!kept),
      meter('Value won', p.wonValue, wonUnit, !!kept),
      meter('Buyers contacted within 24 hours', p.contacted, '%', !!kept),
      p.wonValue.otherCurrency ? h('p', { class: 'a-note' }, `${p.wonValue.otherCurrency} won enquiry${p.wonValue.otherCurrency === 1 ? ' was' : 's were'} agreed or quoted in another currency and ${p.wonValue.otherCurrency === 1 ? 'is' : 'are'} not in this sum.`) : null,
      p.wonValue.withoutValue ? h('p', { class: 'a-note' }, `${noValueNote(p.wonValue.withoutValue)}: not in this sum.`) : null);
  });
  // no edit button on a team's Insights: nothing is passed (replaceChildren would write "null")
  box.replaceChildren(...[h('div', { class: 't-targets' }, ...cards), h('p', { class: 'a-note t-others' }, othersNote(othersSince(leads))), onEdit ? h('div', { class: 'a-actions' }, h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: onEdit }, 'Set targets')) : null].filter(Boolean));
}
