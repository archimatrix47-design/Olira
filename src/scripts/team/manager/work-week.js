// Manager: "Working week" (WO-11, WO-29): the opening hours per weekday, the limits of each line and
// the holidays, saved together. The 2027 public holidays are offered one by one to accept or to
// leave out; the ones that follow the moon say "to confirm". The rules are in lib/working-time.js.
import { $, h, api, toast, onePress } from '../../admin/api.js';
import { session } from '../session.js';
import { WEEKDAYS, WEEKDAY_NAMES, weekOf, dayInWords, hoursLine } from '../../../../lib/working-time.js';

let week = null, suggestions = [], bound = false;
const view = () => $('[data-view="workweek"]');

export async function show() {
  view().setAttribute('aria-busy', 'true');
  try {
    const r = await api('/api/team/work-week');
    week = structuredClone(r.week); suggestions = r.suggestions || [];
    said(r);
    render();
    if (!bound) { bound = true; $('#wwForm').addEventListener('submit', (e) => { e.preventDefault(); save(); }); $('#wwForm').addEventListener('input', () => { $('#wwWarn').textContent = ''; }); }
  } catch (e) { if (e.status !== 401) toast(e.message, 'error'); }
  finally { view().removeAttribute('aria-busy'); }
}
const said = (r) => { $('#wwSet').textContent = r.setAt ? `Saved ${new Date(r.setAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}${r.setBy?.name ? ` by ${r.setBy.name}` : ''}. Under the forms: "${hoursLine(r.week)}"` : `Not saved yet: the hours the owner gave on 21 December 2026 and the limits of work order WO-29 hold. Under the forms: "${hoursLine(r.week)}"`; };

function render() {
  const days = WEEKDAYS.map((d) => {
    const on = !!week.hours[d], [from, to] = week.hours[d] || ['08:30', '17:30'];
    const open = h('input', { type: 'checkbox', name: `${d}.open`, checked: on || null });
    const a = h('input', { class: 'input', type: 'time', name: `${d}.from`, value: from, disabled: !on || null, 'aria-label': `${WEEKDAY_NAMES[d]} opens at` });
    const b = h('input', { class: 'input', type: 'time', name: `${d}.to`, value: to, disabled: !on || null, 'aria-label': `${WEEKDAY_NAMES[d]} closes at` });
    open.addEventListener('change', () => { a.disabled = b.disabled = !open.checked; });
    return h('div', { class: 't-ww-day' }, h('label', { class: 'a-check' }, open, WEEKDAY_NAMES[d]), a, h('span', { 'aria-hidden': 'true' }, 'to'), b);
  });
  $('#wwDays').replaceChildren(...days);
  const num = (name, value, label, hint) => h('label', { class: 'a-field' }, h('span', {}, label), h('input', { class: 'input', name, value: String(value), inputmode: 'numeric', autocomplete: 'off' }), hint ? h('span', { class: 'hint' }, hint) : null);
  $('#wwLimits').replaceChildren(...[['pack', 'Packaging'], ['agri', 'Exports']].map(([line, title]) => {
    const l = week.limits[line];
    return h('fieldset', { class: 'a-fieldset t-ww-line' }, h('legend', { class: 'a-label' }, title),
      num(`${line}.accept`, l.accept, 'Accept within, working hours'), num(`${line}.contact`, l.contact, 'Contact the buyer within, working days', '0 is the same day'),
      num(`${line}.chase0`, l.chase[0], 'First reminder after a quote, working days'), num(`${line}.chase1`, l.chase[1], 'Second reminder, working days'),
      num(`${line}.quiet`, l.quiet, 'Gone quiet after, working days'));
  }));
  renderHolidays();
}

function renderHolidays() {
  $('#wwHolidays').replaceChildren(...(week.holidays.length ? week.holidays.map((x) => h('li', { class: 't-ww-holiday' },
    h('span', { class: 'grow' }, h('strong', {}, `${dayInWords(x.day)} ${x.day.slice(0, 4)}`), ` ${x.name}${x.confirm ? ' (to confirm)' : ''}`),
    h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'aria-label': `Remove ${x.name}`, onclick: () => { week.holidays = week.holidays.filter((y) => y.day !== x.day); renderHolidays(); } }, 'Remove'))) : [h('li', { class: 'a-note' }, 'No holidays yet.')]));
  const day = h('input', { class: 'input', type: 'date', 'aria-label': 'Day' }), name = h('input', { class: 'input', maxlength: '80', placeholder: 'Name of the holiday', 'aria-label': 'Name of the holiday', autocomplete: 'off' });
  $('#wwAdd').replaceChildren(day, name, h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => {
    if (!day.value || !name.value.trim()) return toast('Choose the day and give it a name.', 'error');
    week.holidays = [...week.holidays.filter((y) => y.day !== day.value), { day: day.value, name: name.value.trim() }].sort((a, b) => a.day.localeCompare(b.day)); renderHolidays();
  } }, 'Add the day'));
  const left = suggestions.filter((x) => !week.holidays.some((y) => y.day === x.day) && !week.declined.includes(x.day));
  $('#wwSuggest').replaceChildren(...(left.length ? [h('h3', {}, 'Suggested for 2027'), h('p', { class: 'a-note' }, 'Ethiopia\'s public holidays. Check each day before you accept it: those marked "to confirm" follow the moon and are announced shortly before.'),
    h('ul', { class: 'a-rows' }, left.map((x) => h('li', { class: 't-ww-holiday' },
      h('span', { class: 'grow' }, h('strong', {}, `${dayInWords(x.day)} ${x.day.slice(0, 4)}`), ` ${x.name}`, x.confirm ? h('span', { class: 'a-tag warn' }, 'To confirm') : null),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'aria-label': `Accept ${x.name}`, onclick: () => { week.holidays = [...week.holidays, x].sort((a, b) => a.day.localeCompare(b.day)); renderHolidays(); } }, 'Accept'),
      h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'aria-label': `Leave out ${x.name}`, onclick: () => { week.declined = [...week.declined, x.day]; renderHolidays(); } }, 'Leave out'))))] : []));
}

const save = onePress(async () => {
  const f = $('#wwForm'), v = (n) => f.querySelector(`[name="${n}"]`);
  const next = structuredClone(week);
  for (const d of WEEKDAYS) next.hours[d] = v(`${d}.open`).checked ? [v(`${d}.from`).value, v(`${d}.to`).value] : null;
  for (const line of ['pack', 'agri']) {
    const n = (k) => (/^\d+$/.test(v(`${line}.${k}`).value.trim()) ? Number(v(`${line}.${k}`).value) : NaN);
    next.limits[line] = { accept: n('accept'), contact: n('contact'), chase: [n('chase0'), n('chase1')], quiet: n('quiet') };
  }
  try {
    const r = await api('/api/team/work-week', { method: 'POST', body: { week: next } });
    week = structuredClone(r.week); suggestions = r.suggestions || []; session.week = weekOf(r.week);
    said(r); render();
    toast('Working week saved. Follow-ups count with it now; the forms show the hours after the nightly refresh.');
  } catch (e) {
    $('#wwWarn').textContent = e.message;
    const bad = e.field && f.querySelector(`[name^="${CSS.escape(e.field)}"]`);
    if (bad) bad.focus();
  }
});
