// Manager: "Targets" (WO-29): four figures for each line, month by month: enquiries, quotes sent,
// value won and buyers contacted within 24 hours. A month starts empty; beside each field stands
// what the month before did, so a target is set from what happened. January is for measuring.
import { $, h, api, toast, onePress } from '../../admin/api.js';
import { staffDate } from '../../../../lib/format.js';
import { leads, LINE_LABEL } from '../session.js';
import { renderTargets } from '../targets.js';
import { progress } from '../../../../lib/targets-progress.js';
import { CURRENCIES } from '../../../../lib/quote-rules.js';

const ADDIS = 3 * 3600000;
const monthKey = (t) => new Date(t + ADDIS).toISOString().slice(0, 7);
const shift = (key, n) => { const [y, m] = key.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const nameOf = (key) => new Date(`${key}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
/** The last moment of a month, or now for this month: what progress() counts up to. */
const upTo = (key) => Math.min(Date.now(), Date.parse(`${shift(key, 1)}-01T00:00:00Z`) - ADDIS - 1);
const FIELDS = [['enquiries', 'Enquiries received'], ['quotes', 'Quotes sent'], ['wonValue', 'Value won'], ['contacted', 'Buyers contacted within 24 hours, %']];

let bound = false;
export async function show() {
  const sel = $('#tgMonth'), now = monthKey(Date.now());
  if (!bound) {
    bound = true;
    sel.replaceChildren(...[-3, -2, -1, 0, 1, 2].map((n) => shift(now, n)).map((k) => h('option', { value: k, selected: k === shift(now, 1) || null }, `${nameOf(k)}${k === now ? ' (this month)' : ''}`)));
    sel.addEventListener('change', () => month(sel.value));
  }
  await month(sel.value);
}

async function month(key) {
  try {
    const [r, all] = await Promise.all([api(`/api/team/targets?month=${key}`), leads()]);
    const before = shift(key, -1), past = Date.parse(`${key}-01T00:00:00Z`) - ADDIS <= Date.now(), over = key < monthKey(Date.now());
    // a month that is over says what was written down then, not what would be counted today
    const did = (k, line) => (k === before && r.before ? r.before.lines[line] : progress(all, {}, line, upTo(k)));
    // what this month did so far, against its targets (a month still to come has nothing yet)
    $('#tgNow').replaceChildren(...(past ? [h('div', { class: 'a-card' }, h('h2', {}, over ? `${nameOf(key)}, the result` : `${nameOf(key)} so far`),
      over ? h('p', { class: 'a-note' }, r.result ? `Written down on ${staffDate(r.result.keptAt)}, against the targets of that month. A new target does not change it.${r.result.targets ? '' : ' The targets were changed after the month ended, so the ones that held are not known.'}` : 'The month has just ended. The result is written down tomorrow, when every enquiry is a day old.') : null,
      (() => { const box = h('div'); renderTargets(box, { targets: r.targets, leads: all, lines: ['agri', 'pack'], now: upTo(key), kept: r.result }); return box; })())] : []));
    const form = $('#tgForm');
    form.hidden = over; // nothing to set: the server refuses it, too
    if (over) { form.replaceChildren(); return; }
    const field = (line, [k, label]) => {
      const id = `tg2-${line}-${k}`, input = h('input', { class: 'input', id, name: `${line}.${k}`, inputmode: 'numeric', autocomplete: 'off', placeholder: 'No target' });
      input.value = r.own ? r.targets?.[line]?.[k] ?? '' : '';
      const was = did(before, line)[k];
      const hint = k === 'contacted' ? (was?.done == null ? 'Not enough enquiries last month to say.' : `${nameOf(before)}: ${was.done}%`) : `${nameOf(before)}: ${Number(was?.done || 0).toLocaleString('en-US')}${k === 'wonValue' ? ` ${was.currency}` : ''}`;
      return h('div', { class: 'a-field' }, h('label', { for: id }, label), input, h('span', { class: 'hint' }, hint));
    };
    const currency = (line) => h('div', { class: 'a-field' }, h('label', { for: `tg2-${line}-currency` }, 'Currency of the value won'),
      h('select', { class: 'input', id: `tg2-${line}-currency`, name: `${line}.currency` }, CURRENCIES.map((c) => h('option', { value: c, selected: (r.targets?.[line]?.currency || (line === 'pack' ? 'ETB' : 'USD')) === c || null }, c))));
    const warn = h('p', { class: 'a-warn', role: 'alert' });
    form.replaceChildren(
      h('h2', {}, `Targets for ${nameOf(key)}`),
      key.endsWith('-01') ? h('p', { class: 'a-note' }, 'January is for measuring: leave it empty, and set February from what January shows.') : null,
      r.own ? null : h('p', { class: 'a-note' }, 'No targets of its own yet for this month.'),
      h('div', { class: 't-tg-lines' }, ...['agri', 'pack'].map((line) => h('fieldset', { class: 'a-fieldset' }, h('legend', { class: 'a-label' }, LINE_LABEL[line]), ...FIELDS.map((f) => field(line, f)), currency(line)))),
      warn,
      h('div', { class: 'a-actions' }, h('button', { class: 'btn btn-primary', type: 'submit' }, `Save the targets for ${nameOf(key)}`)));
    form.oninput = () => { warn.textContent = ''; };
    form.onsubmit = onePress(async (e) => {
      e.preventDefault();
      const val = (n) => form.elements[n].value.replace(/[\s,%]/g, '');
      const targets = Object.fromEntries(['agri', 'pack'].map((line) => [line, { ...Object.fromEntries(FIELDS.map(([k]) => [k, val(`${line}.${k}`)])), currency: form.elements[`${line}.currency`].value }]));
      try {
        await api('/api/team/targets', { method: 'POST', body: { month: key, targets } });
        toast(`Targets for ${nameOf(key)} saved. The dashboard and the teams' Insights use them in that month.`);
        await month(key);
      } catch (x) { warn.textContent = x.message; }
    });
  } catch (e) { if (e.status !== 401) toast(e.message, 'error'); }
}
