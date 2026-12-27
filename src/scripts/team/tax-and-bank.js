// "Tax and bank details" (WO-30), the accountant's page and the manager's: the VAT registration, the
// rate and the tax number, and the bank details of each currency. A change of bank details waits
// until a manager who did not type it has confirmed it; the old and the new stand beside each other.
// Who may do what is decided by the server (lib/tax-and-bank.js); the page only shows it.
import { $, h, api, toast, busy, confirmDialog, onePress } from '../admin/api.js';
import { clean, isDirty, mayLeave, watch } from '../admin/tools.js';
import { BANK_CURRENCIES, BANK_FIELDS, bankLines } from '../../../lib/bank-details.js';
import { staffDate } from '../../../lib/format.js';
import { session } from './session.js';

let state = null, bound = false, editing = null; // editing: the currency whose form is open
const view = () => $('[data-view="taxbank"]');
const at = (t) => staffDate(t, { time: true });
const either = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} or ${list.at(-1)}` : list[0] || '');
const both = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0] || '');
const HINTS = { branch: 'Optional.', name: 'Exactly as the bank writes it.', account: 'As it stands on the bank\'s paper. Spaces are fine.', swift: 'Optional. A buyer abroad needs it: 8 or 11 letters and digits.' };

export async function show() {
  if (!bound) { bound = true; $('#tbTaxForm').addEventListener('submit', saveTax); $('#tbTaxForm').addEventListener('change', rateOpen); }
  view().setAttribute('aria-busy', 'true');
  try { const r = await api('/api/team/tax-and-bank'); if (!isDirty($('#tbTaxForm')) && !editing) render(r); else state = r; }
  catch (e) { if (e.status !== 401) toast(e.message, 'error'); }
  finally { view().removeAttribute('aria-busy'); }
}

function render(r) {
  state = r;
  const manager = session.oversees;
  $('#tbWho').textContent = r.mayType
    ? (manager ? 'There is no accountant yet, so a manager types these in. Another manager confirms the bank details.' : '')
    : `${both(r.accountants)} ${r.accountants.length > 1 ? 'look' : 'looks'} after these. A manager confirms the bank details.`;
  $('#tbWho').hidden = !$('#tbWho').textContent;
  renderTax();
  renderBanks();
  $('#tbLog').replaceChildren(...(r.log.length ? r.log.map((x) => h('li', {}, h('div', { class: 'grow' }, h('strong', {}, x.text), h('span', {}, `${x.by}, ${at(x.at)}`)))) : [h('li', { class: 'a-note' }, 'Nothing yet.')]));
}

/* ---------- VAT and the tax number ---------- */
const NOT_SAID = 'Nothing is chosen yet. Until it is, a birr quote can only say that VAT does not apply.';
function renderTax() {
  const t = state.tax, f = $('#tbTaxForm');
  f.hidden = !state.mayType; $('#tbTaxRead').hidden = state.mayType;
  const saved = t.at ? `Saved by ${t.by}, ${at(t.at)}.` : 'Nothing saved yet.';
  $('#tbTaxFacts').replaceChildren(...[['Registered for VAT', t.registered === true ? 'Yes' : t.registered === false ? 'No' : 'Not said yet'], ['VAT rate', t.rate === null ? 'Not entered' : `${t.rate}%`], ['Tax number', t.taxNumber || 'Not entered'], ['Last saved', saved]].map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))));
  for (const i of f.querySelectorAll('input[name=registered]')) i.checked = t.registered === (i.value === 'yes') && t.registered !== null;
  $('#tbRate').value = t.rate ?? ''; $('#tbTaxNumber').value = t.taxNumber || '';
  $('#tbTaxSaved').textContent = saved;
  rateOpen();
  clean(f);
}
const registered = () => { const i = [...$('#tbTaxForm').querySelectorAll('input[name=registered]')].find((x) => x.checked); return i ? i.value === 'yes' : null; };
function rateOpen() {
  const r = registered();
  $('#tbRate').disabled = r !== true;
  $('#tbRegisteredHint').textContent = r === null ? NOT_SAID : r ? '' : 'Then a birr quote says that VAT does not apply, and there is no rate.';
  $('#tbRegisteredHint').hidden = r === true;
}
async function saveTax(e) {
  e.preventDefault();
  const f = $('#tbTaxForm'), err = $('#tbTaxErr'), rate = $('#tbRate'), number = $('#tbTaxNumber');
  for (const i of [rate, number]) i.removeAttribute('aria-invalid');
  err.parentElement.hidden = true;
  const done = busy(f.querySelector('button[type=submit]'));
  try {
    const r = await api('/api/team/tax-and-bank', { method: 'POST', body: { tax: { registered: registered(), rate: rate.disabled ? '' : rate.value, taxNumber: number.value } } });
    clean(f); // what is on the page is what is saved
    if (editing) { state = r; renderTax(); } else render(r);
    toast(r.changed ? 'Saved. New quotes use it from now on.' : 'Nothing was changed.');
  } catch (x) {
    err.textContent = x.message; err.parentElement.hidden = false;
    const el = x.field === 'rate' ? rate : x.field === 'taxNumber' ? number : null;
    if (el) { el.setAttribute('aria-invalid', 'true'); el.focus(); }
  } finally { done(); }
}

/* ---------- the bank details of each currency ---------- */
const facts = (v) => h('dl', { class: 't-facts' }, bankLines(v).map(([k, x]) => h('div', {}, h('dt', {}, k), h('dd', {}, x))));

/** The old and the new beside each other, every changed line marked in words. */
function compare(now, next) {
  const cell = (v, k) => (v ? v[k] || 'None' : 'None');
  return h('table', { class: 't-tb-compare' },
    h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'What')), h('th', { scope: 'col' }, 'On quotes now'), h('th', { scope: 'col' }, 'Waiting'))),
    h('tbody', {}, Object.entries(BANK_FIELDS).map(([k, [label]]) => {
      const a = cell(now, k), b = cell(next, k), other = a !== b;
      return h('tr', { class: other ? 'is-other' : '' }, h('th', { scope: 'row' }, label), h('td', {}, a), h('td', {}, b, other ? h('small', {}, !next ? 'Taken off' : now ? 'Changed' : 'New') : null));
    })));
}

function renderBanks() { $('#tbBanks').replaceChildren(...Object.keys(BANK_CURRENCIES).map(card)); }

function card(c) {
  const now = state.bank[c], w = state.waiting[c], manager = session.oversees, name = BANK_CURRENCIES[c];
  const button = (label, fn, cls = 'btn-secondary') => h('button', { class: `btn ${cls}`, type: 'button', onclick: onePress(fn) }, label);
  const body = [];
  if (editing === c) body.push(form(c, w?.value || now?.value || {}));
  else if (w) {
    body.push(compare(now?.value, w.value), h('p', { class: 'a-note' }, `${both(w.typedBy)} ${w.value ? 'typed this in' : 'asked to take the bank details off quotes'} on ${at(w.at)}.`));
    if (w.mayConfirm) {
      body.push(h('p', {}, `Before you confirm: compare the number with the bank's own paper, and ask ${both(w.typedBy)} in person or by phone.`),
        h('div', { class: 'a-actions' }, button('Refuse', () => answer(c, w, false)), button('Confirm', () => answer(c, w, true), 'btn-primary')));
    } else {
      const waits = w.confirmers.length ? `It waits for ${either(w.confirmers)} to confirm it. Until then quotes keep what stands under "On quotes now".`
        : manager ? 'It waits, and nobody can confirm it: whoever typed something in can never confirm it, and there is no other manager account. Ask the site administrator to add one.'
          : 'It waits, and nobody can confirm it: there is no manager account. Ask the site administrator to add one.';
      body.push(h('p', { class: 't-tb-waits' }, manager && w.mine && w.confirmers.length ? `You typed this in yourself. ${waits}` : waits));
      const mine = [state.mayType ? button('Change it', () => edit(c)) : null, state.mayType || w.mine ? button('Take this change back', () => back(c), 'btn-ghost') : null].filter(Boolean);
      if (mine.length) body.push(h('div', { class: 'a-actions' }, ...mine));
    }
  } else {
    body.push(now ? facts(now.value) : h('p', { class: 'a-note' }, `Nothing yet: quotes in ${name} carry no bank details.`));
    if (now) body.push(h('p', { class: 'a-note' }, `Typed in by ${both(now.typedBy)}, confirmed by ${now.confirmedBy} on ${at(now.at)}.`));
    if (state.mayType) body.push(h('div', { class: 'a-actions' }, button(now ? 'Change them' : 'Type them in', () => edit(c)), now ? button('Take them off quotes', () => takeOff(c), 'btn-ghost') : null));
  }
  return h('section', { class: 'a-card t-tb-card', 'aria-labelledby': `h-tb-${c}`, 'data-currency': c },
    h('div', { class: 't-tb-head' }, h('h2', { id: `h-tb-${c}`, tabindex: '-1' }, `${name} (${c})`), w ? h('span', { class: 'a-tag' }, 'Waiting for a manager') : null), ...body);
}

function form(c, v) {
  const field = ([k, [label, most, needed]]) => {
    const id = `tb-${c}-${k}`, hint = HINTS[k];
    return h('div', { class: 'a-field' }, h('label', { for: id }, label), h('input', { class: 'input', id, name: k, maxlength: String(most), autocomplete: 'off', value: v[k] || '', required: needed || null, 'aria-describedby': hint ? `${id}-hint` : null }), hint ? h('p', { class: 'hint', id: `${id}-hint` }, hint) : null);
  };
  const err = h('p', { class: 'err', role: 'alert' }), errBox = h('div', { class: 'a-field t-tb-err', hidden: true }, err);
  const f = h('form', { class: 'a-form t-tb-form', novalidate: true }, h('div', { class: 'a-group' }, Object.entries(BANK_FIELDS).map(field), errBox),
    h('div', { class: 'a-actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: async () => { if (await mayLeave(f)) close(c); } }, 'Cancel'), h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save, then a manager confirms')));
  watch(f); clean(f);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const bank = Object.fromEntries(Object.keys(BANK_FIELDS).map((k) => [k, f.elements[k].value]));
    for (const k of Object.keys(BANK_FIELDS)) f.elements[k].removeAttribute('aria-invalid');
    errBox.hidden = true;
    const done = busy(f.querySelector('button[type=submit]'));
    try { const r = await send(`/bank/${c}`, { bank }); clean(f); close(c, r); toast(r.mail === 'same' ? 'Nothing was changed: this already waits for a manager.' : saved(c)); }
    catch (x) { err.textContent = x.message; errBox.hidden = false; const el = f.elements[x.field]; if (el?.setAttribute) { el.setAttribute('aria-invalid', 'true'); el.focus(); } }
    finally { done(); }
  });
  return f;
}
const send = (path, body) => api(`/api/team/tax-and-bank${path}`, { method: 'POST', body });
/** After a change was typed in: who has to confirm it, and whether they hear of it by email. */
function saved(c) {
  const w = state.waiting[c];
  if (!w?.confirmers.length) return 'Saved. It waits, and nobody can confirm it yet: see the page.';
  return `Saved. It waits for ${either(w.confirmers)}. ${{ told: 'They get an email.', lately: 'They had an email about it a few minutes ago.', 'no mail': 'Email is not set up on this website, so tell them yourself.' }[state.mail] || ''}`.trim();
}

function edit(c) {
  if (editing && editing !== c) { toast(`Finish or cancel ${BANK_CURRENCIES[editing]} first.`, 'error'); $(`#tb-${editing}-bank`)?.focus(); return; }
  editing = c; renderBanks(); $(`#tb-${c}-bank`).focus();
}
function close(c, r = state) { editing = null; if (isDirty($('#tbTaxForm'))) { state = r; renderBanks(); } else render(r); $(`#h-tb-${c}`).focus(); }

async function run(c, fn, ok) {
  try { const r = await fn(); close(c, r); toast(typeof ok === 'function' ? ok(r) : ok); }
  catch (x) { toast(x.message, 'error'); if (x.status === 409) { const r = await api('/api/team/tax-and-bank').catch(() => null); if (r) close(c, r); } }
}
/** What a confirmed change says: what is on quotes now, and whether the others heard of it. */
export const confirmed = (c, on, mail) => `Confirmed. Quotes in ${BANK_CURRENCIES[c]} carry ${on ? 'these' : 'no'} bank details from now on. ${{ told: 'The other managers and the accountant get an email.', nobody: 'Nobody else could be told: there is no other manager and no accountant.', 'no mail': 'Email is not set up on this website, so tell the other managers and the accountant yourself.' }[mail] || ''}`.trim();
const answer = (c, w, yes) => run(c, () => send(`/bank/${c}/answer`, { id: w.id, confirm: yes }), yes ? (r) => confirmed(c, !!w.value, r.mail) : 'Refused. Quotes keep what they had.');
const back = (c) => run(c, () => send(`/bank/${c}`, { back: true }), 'Taken back. Quotes keep what they had.');
async function takeOff(c) {
  if (!(await confirmDialog({ title: `Take the bank details for ${BANK_CURRENCIES[c]} off quotes?`, body: 'A manager has to confirm it. Until then quotes keep them.', confirm: 'Ask a manager' }))) return;
  await run(c, () => send(`/bank/${c}`, { remove: true }), () => saved(c));
}
