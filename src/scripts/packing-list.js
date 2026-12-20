// The packing list: several packaging products, each with a size, a quantity and
// how many print colours, sent together as one quote request.
//
// Kept in this browser only (localStorage), so it survives a reload or a visit
// to the studio. The minimum order for each line comes from the packaging team
// (packaging-data.js keeps it current); a line under its minimum is marked here,
// and the server refuses it too, so the check cannot be skipped. Where the team
// has set a price per 1,000, each line and the list show a running estimate,
// marked as an estimate: the quote confirms the price.
import { $, $$, h, track, formHooks } from './common.js';
import { byId, onProducts, minimumFor, units, fmt, quantityProblem, numberOnly } from './packaging-data.js';
import { chatAbout } from './reach.js';
import { priceFor, etb } from './catalogue-panel.js';
import { flyTo, bump } from './motion.js';

const KEY = 'olira-packing-list';
const dialog = $('#packingList');
const openBtn = $('#plOpen');
const FLEXO_MAX = Number(dialog?.dataset.flexoMax) || 4;

let lines = [];
try { const raw = JSON.parse(localStorage.getItem(KEY) || '[]'); if (Array.isArray(raw)) lines = raw; } catch (e) { lines = []; }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(lines)); } catch (e) { /* private window: the list lasts for this page */ } };

// drop lines whose product is gone; fix sizes that no longer exist
function reconcile() {
  lines = lines.filter((l) => l && byId(l.productId)).map((l) => {
    const p = byId(l.productId);
    const sizes = p.sizes || [];
    const sizeId = sizes.some((s) => s.id === l.sizeId) ? l.sizeId : sizes[0]?.id || '';
    return { productId: p.id, sizeId, qty: l.qty ?? '', colours: l.colours ?? '' };
  });
}

/** Problems with a line, in words, or ''. */
function problem(l) {
  const p = byId(l.productId);
  if (!p) return 'This product is no longer offered.';
  if (p.sizes?.length && !l.sizeId) return 'Choose a size.';
  const q = units(l.qty);
  if (!q) return quantityProblem(l.qty);
  const min = minimumFor(p, l.sizeId);
  if (min && q < min) return `Minimum order ${fmt(min)}. Raise the quantity to at least ${fmt(min)}.`;
  return '';
}
const QTY_PROBLEM = /quantity|number|Minimum/i; // the ones put right in the quantity box
/** The line's estimate at the team's price per 1,000, or null when there is no price or quantity. */
const lineEstimate = (l) => { const p = byId(l.productId), price = p && priceFor(p, l.sizeId), q = units(l.qty); return price && q ? Math.round((q / 1000) * price * 100) / 100 : null; };
const lineCost = (l) => {
  const p = byId(l.productId), price = p && priceFor(p, l.sizeId);
  if (!price) return 'Price in your quote';
  const est = lineEstimate(l);
  return est ? `About ${etb(est)}, at ${etb(price)} per 1,000` : `${etb(price)} per 1,000`;
};
/** The list's estimate: the sum of the priced lines, and how many lines it covers. */
function listEstimate() {
  const priced = lines.filter((l) => lineEstimate(l) != null);
  if (!priced.length) return null;
  return { sum: priced.reduce((n, l) => n + lineEstimate(l), 0), covers: priced.length, of: lines.length };
}
const estimateNote = (e) => (e.covers === e.of ? 'An estimate. Prices are confirmed in your quote.' : `An estimate for ${e.covers} of ${e.of} products. The others are priced in your quote.`);

const maxColours = (p) => (Number.isInteger(p?.printColours) ? p.printColours : FLEXO_MAX);
const colourLabel = (c) => (c === '' || c == null ? 'Print to discuss' : Number(c) === 0 ? 'Plain, no print' : `${c} colour${Number(c) === 1 ? '' : 's'}`);

/** Drops letters from a quantity box as they are typed, the cursor where it was. */
function keepNumber(box) {
  const v = box.value, clean = numberOnly(v);
  if (clean === v) return;
  const at = numberOnly(v.slice(0, box.selectionStart ?? v.length)).length;
  box.value = clean;
  box.setSelectionRange(at, at);
}

/* ---------- the drawer ---------- */
function field(label, control) { const f = h('label', { class: 'pl-field' }, label); f.append(control); return f; }
function renderDialog() {
  const list = $('#plLines'), empty = $('#plEmpty');
  empty.hidden = lines.length > 0;
  $('#plFoot').hidden = lines.length === 0;
  list.replaceChildren(...lines.map((l, i) => {
    const p = byId(l.productId);
    const li = h('li', { class: 'pl-line' });
    li.dataset.index = String(i);
    const name = h('div', { class: 'pl-line-name' }, p.name);
    name.append(h('small', {}, familyName(p.family)));
    const rm = h('button', { class: 'pl-remove', type: 'button', 'aria-label': `Remove ${p.name}` });
    rm.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    rm.addEventListener('click', () => remove(i));

    const fields = h('div', { class: 'pl-fields' });
    const sizes = p.sizes || [];
    if (sizes.length) {
      const sel = h('select', { name: `size-${i}` });
      for (const s of sizes) {
        const dims = s.w && s.h ? ` (${[s.w, s.d, s.h].filter(Boolean).join(' x ')} cm)` : '';
        const o = h('option', { value: s.id }, `${s.label}${dims}`); o.selected = s.id === l.sizeId; sel.append(o);
      }
      sel.addEventListener('change', () => { l.sizeId = sel.value; save(); refreshLine(li, l); renderSummary(); renderEstimate(); });
      const sizeField = field('Size', sel);
      sizeField.classList.add('pl-size'); // a whole row: the size name with its measurements, never cut
      fields.append(sizeField);
    }
    const min = minimumFor(p, l.sizeId);
    const qty = h('input', { name: `qty-${i}`, inputmode: 'numeric', autocomplete: 'off', value: l.qty === '' ? '' : String(l.qty), placeholder: min ? fmt(min) : '5,000', 'aria-describedby': `plMin-${i}` });
    qty.addEventListener('input', () => { keepNumber(qty); l.qty = qty.value.trim(); save(); refreshLine(li, l, false); renderSummary(); renderEstimate(); });
    qty.addEventListener('blur', () => { const n = units(qty.value); if (n) { qty.value = fmt(n); l.qty = n; save(); } refreshLine(li, l, true); });
    fields.append(field('Quantity', qty));
    const col = h('select', { name: `colours-${i}` });
    for (const v of ['', '0', ...Array.from({ length: maxColours(p) }, (_, k) => String(k + 1))]) {
      const o = h('option', { value: v }, colourLabel(v)); o.selected = String(l.colours ?? '') === v; col.append(o);
    }
    col.addEventListener('change', () => { l.colours = col.value; save(); renderSummary(); });
    fields.append(field('Print', col));

    li.append(name, rm, fields, h('p', { class: 'pl-min', id: `plMin-${i}` }), h('p', { class: 'pl-cost', 'data-cost': '' }));
    refreshLine(li, l, false);
    return li;
  }));
  const n = lines.length;
  $('#plTotal').textContent = `${n} product${n === 1 ? '' : 's'}`;
  renderEstimate();
}
function renderEstimate() {
  const box = $('#plEstimate');
  if (!box) return;
  const e = listEstimate();
  box.hidden = !e;
  if (!e) return;
  $('#plEstimateSum').textContent = etb(e.sum);
  $('#plEstimateNote').textContent = estimateNote(e);
}
function refreshLine(li, l, showError = true) {
  const p = byId(l.productId), msgEl = $('.pl-min', li), qty = $('input', li);
  const min = minimumFor(p, l.sizeId);
  const err = problem(l);
  const hard = err && (showError || (units(l.qty) && min && units(l.qty) < min));
  msgEl.classList.toggle('is-error', !!hard);
  msgEl.textContent = hard ? err : min ? `Minimum order ${fmt(min)}` : 'Minimum order confirmed with your quote';
  if (hard && QTY_PROBLEM.test(err)) qty.setAttribute('aria-invalid', 'true'); else qty.removeAttribute('aria-invalid');
  qty.placeholder = min ? fmt(min) : '5,000';
  const cost = $('[data-cost]', li);
  if (cost) cost.textContent = lineCost(l);
}
let FAMILY_NAMES = {};
try { FAMILY_NAMES = JSON.parse(dialog?.dataset.families || '{}'); } catch (e) { FAMILY_NAMES = {}; }
const familyName = (id) => FAMILY_NAMES[id] || '';

/* ---------- the list inside the quote form ---------- */
function renderSummary() {
  const box = $('[data-pl-summary]');
  if (!box) return;
  box.hidden = lines.length === 0;
  const qtyField = $('#p-qty')?.closest('.field');
  if (qtyField) qtyField.hidden = lines.length > 0; // each line carries its own quantity
  $('#plSummaryCount').textContent = `${lines.length} product${lines.length === 1 ? '' : 's'}`;
  // the quote form's message is optional while the list is attached (common.js)
  document.dispatchEvent(new CustomEvent('packinglist:changed', { detail: { lines: lines.length } }));
  const typing = document.activeElement?.closest?.('#plSummaryBody') && document.activeElement.id; // kept when the live catalogue re-draws the rows
  $('#plSummaryBody').replaceChildren(...lines.map((l, i) => {
    const p = byId(l.productId);
    const s = (p.sizes || []).find((x) => x.id === l.sizeId);
    const tr = h('tr');
    const td = h('td', {}, p.name);
    td.append(h('small', {}, [s?.label, colourLabel(l.colours)].filter(Boolean).join(', ')));
    const q = h('td', { class: 'pl-sum-q' });
    q.append(...summaryQty(l, i, p));
    tr.append(td, q);
    return tr;
  }), ...estimateRow());
  if (typing) document.getElementById(typing)?.focus({ preventScroll: true });
}
// the quantity is typed right here in the form (no name: the list is sent by formHooks.bundle)
function summaryQty(l, i, p) {
  const min = minimumFor(p, l.sizeId);
  const qty = h('input', { class: 'pl-sum-qty', id: `plSumQty-${i}`, inputmode: 'numeric', autocomplete: 'off', maxlength: '12', value: units(l.qty) ? fmt(units(l.qty)) : '', placeholder: min ? fmt(min) : 'Quantity', 'aria-label': `Quantity of ${p.name}`, 'aria-describedby': `plSumMsg-${i}` });
  const msg = h('small', { class: 'pl-sum-msg', id: `plSumMsg-${i}` });
  const check = (strict) => {
    const err = problem(l), q = units(l.qty);
    const show = err && (strict || (q && min && q < min));
    msg.textContent = show ? err : min ? `Minimum ${fmt(min)}` : '';
    msg.classList.toggle('is-error', !!show);
    if (show) qty.setAttribute('aria-invalid', 'true'); else qty.removeAttribute('aria-invalid');
  };
  qty.addEventListener('input', () => { keepNumber(qty); l.qty = qty.value.trim(); save(); check(false); $('#plSummaryBody .pl-summary-est')?.remove(); $('#plSummaryBody').append(...estimateRow()); });
  qty.addEventListener('blur', () => { const n = units(qty.value); if (n) { qty.value = fmt(n); l.qty = n; save(); } check(true); });
  qty.__check = check;
  check(false);
  return [qty, msg];
}
function estimateRow() {
  const e = listEstimate();
  if (!e) return [];
  const td = h('td', {}, 'Estimate');
  td.append(h('small', {}, estimateNote(e)));
  const tr = h('tr', { class: 'pl-summary-est' });
  tr.append(td, h('td', {}, etb(e.sum)));
  return [tr];
}

/* ---------- counts and the Add buttons ---------- */
function renderCount() {
  const c = $('.count', openBtn);
  if (!c) return;
  c.textContent = String(lines.length);
  c.toggleAttribute('data-zero', lines.length === 0);
  openBtn.setAttribute('aria-label', `Packing list, ${lines.length} product${lines.length === 1 ? '' : 's'}`);
  for (const b of $$('.pp-add')) {
    const inList = lines.some((l) => l.productId === b.dataset.id);
    b.setAttribute('aria-pressed', String(inList));
    $('span', b).textContent = inList ? 'In packing list' : 'Add to packing list';
  }
}
const renderAll = () => { renderCount(); renderSummary(); if (dialog?.open) renderDialog(); };

/* ---------- actions ---------- */
function add(id, fromEl) {
  const p = byId(id);
  if (!p) return;
  const i = lines.findIndex((l) => l.productId === id);
  if (i >= 0) { open(i); return; }
  lines.push({ productId: id, sizeId: p.sizes?.[0]?.id || '', qty: minimumFor(p, p.sizes?.[0]?.id) || '', colours: '' });
  save();
  track({ event: 'bundle_add' });
  const counter = $('.count', openBtn);
  flyTo(fromEl, counter, p.name, () => bump(counter));
  renderAll();
  announce(`${p.name} added to the packing list. ${lines.length} product${lines.length === 1 ? '' : 's'} in the list.`);
}
/** A product page's "Request a quote": the product is on the list beside whatever is there, in
    `size` or its first one, and its quantity box in the form waits for a number. */
function ask(id, size) {
  const p = byId(id);
  if (!p) return;
  let i = lines.findIndex((l) => l.productId === id);
  if (i < 0) {
    const sizeId = (p.sizes || []).some((s) => s.id === size) ? size : p.sizes?.[0]?.id || '';
    i = lines.push({ productId: id, sizeId, qty: minimumFor(p, sizeId) || '', colours: '' }) - 1;
    save();
    track({ event: 'bundle_add' });
    renderAll();
    announce(`${p.name} added to the packing list. ${lines.length} product${lines.length === 1 ? '' : 's'} in the list.`);
  }
  const go = () => {
    const box = $(`#plSumQty-${i}`);
    if (!box) return;
    if (document.activeElement !== box) {
      box.focus({ preventScroll: true });
      box.select(); // a minimum already filled in is typed over
      box.__check(false); // the browser dropped the focus, not the visitor: nothing is wrong yet
    }
    const r = box.getBoundingClientRect();
    if (r.top < 90 || r.bottom > innerHeight) box.scrollIntoView({ block: 'center', behavior: 'instant' });
  };
  // While the page still arrives the browser goes to #quote itself, which drops the focus, and the
  // live catalogue can move things: no gliding meanwhile, and look again a few times, until the
  // visitor does something.
  const root = document.documentElement, busy = new AbortController();
  root.style.scrollBehavior = 'auto';
  busy.signal.addEventListener('abort', () => { root.style.scrollBehavior = ''; });
  go();
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(type, () => busy.abort(), { signal: busy.signal, passive: true });
  const settle = () => { for (const ms of [0, 250, 800, 1600]) setTimeout(() => { if (!busy.signal.aborted) go(); if (ms === 1600) busy.abort(); }, ms); };
  if (document.readyState === 'complete') settle(); else addEventListener('load', settle, { signal: busy.signal });
}
// a removed line can be put back for a few seconds, where it was, as it was
let undoTimer = 0;
const undoBar = h('div', { class: 'pl-undo', hidden: '' });
$('#plLines')?.before(undoBar);
function remove(i) {
  const p = byId(lines[i]?.productId);
  const [gone] = lines.splice(i, 1);
  save();
  track({ event: 'bundle_remove' });
  renderAll();
  renderDialog();
  clearTimeout(undoTimer);
  const undo = h('button', { class: 'btn btn-secondary btn-sm', type: 'button' }, 'Undo');
  undo.addEventListener('click', () => {
    clearTimeout(undoTimer);
    lines.splice(Math.min(i, lines.length), 0, gone);
    save(); renderAll(); renderDialog();
    undoBar.hidden = true;
    announce(`${p?.name || 'Product'} is back in the packing list.`);
    ($$('.pl-line .pl-remove', dialog)[Math.min(i, lines.length - 1)] || $('#plClose')).focus();
  });
  undoBar.replaceChildren(h('span', {}, `${p?.name || 'Product'} removed.`), undo);
  undoBar.hidden = false;
  undoTimer = setTimeout(() => { undoBar.hidden = true; }, 8000);
  announce(`${p?.name || 'Product'} removed. Undo is available for a few seconds.`);
  undo.focus();
}
function open(focusIndex) {
  if (!dialog) return;
  renderDialog();
  if (!dialog.open) dialog.showModal();
  const li = focusIndex != null ? $(`.pl-line[data-index="${focusIndex}"]`, dialog) : null;
  (li ? $('input', li) : $('#plClose')).focus();
}
const live = $('#plStatus');
function announce(msg) { if (!live) return; live.textContent = ''; setTimeout(() => { live.textContent = msg; }, 60); }

openBtn?.addEventListener('click', () => open());
$('#plClose')?.addEventListener('click', () => dialog.close());
dialog?.addEventListener('click', (e) => { if (e.target === dialog || e.target.closest('[data-pl-close]')) dialog.close(); }); // the backdrop, or a link out
$('#plSend')?.addEventListener('click', () => {
  const bad = lines.findIndex((l) => problem(l));
  if (bad >= 0) { renderDialog(); $$('.pl-line', dialog).forEach((li, i) => refreshLine(li, lines[i], true)); $(`.pl-line[data-index="${bad}"] input`, dialog)?.focus(); track({ event: 'bundle_below_min' }); return; }
  dialog.close();
  formHooks.again?.(); // a request was just sent: the form comes back for the next one
  const form = $('#inquiry');
  if (form) form.dataset.product = 'Packaging';
  track({ event: 'bundle_send' });
  $('#quote')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  $('#inquiry input[name="name"]')?.focus({ preventScroll: true });
});
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('.pp-add');
  if (b) add(b.dataset.id, b);
  if (e.target.closest?.('[data-pl-edit]')) open();
});

/* ---------- the quote form ---------- */
formHooks.bundle = () => {
  if (!lines.length) return null;
  const bad = lines.find((l) => problem(l));
  if (bad) return { error: `${byId(bad.productId)?.name}: ${problem(bad)}` };
  return { items: lines.map((l) => ({ productId: l.productId, sizeId: l.sizeId || undefined, qty: units(l.qty), colours: l.colours === '' ? undefined : Number(l.colours) })) };
};
/** The list as the buyer wrote it: one line of words per product, with its quantity. */
formHooks.listLines = () => lines.map((l) => {
  const p = byId(l.productId), size = (p.sizes || []).find((s) => s.id === l.sizeId)?.label, q = units(l.qty);
  return { what: [p.name, size, l.colours === '' || l.colours == null ? '' : colourLabel(l.colours).toLowerCase()].filter(Boolean).join(', '), qty: q ? fmt(q) : '' };
});
/** The same as plain text, for a WhatsApp message or an email written by the buyer; '' without a list. */
export const listText = () => formHooks.listLines().map((l) => `- ${l.what}${l.qty ? `: ${l.qty}` : ''}`).join('\n');
formHooks.listText = listText;
chatAbout.list = listText; // WhatsApp opens with the list in the message
formHooks.bundleProblem = () => {
  track({ event: 'bundle_below_min' });
  const i = lines.findIndex((l) => problem(l));
  // a quantity is fixed where it is, in the form; a size is chosen in the list
  const qty = QTY_PROBLEM.test(problem(lines[i])) && $(`#plSumQty-${i}`);
  if (qty) { qty.__check?.(true); qty.focus(); return; }
  open(i);
};
formHooks.rejected = (reply) => {
  if (reply.productId) open(Math.max(0, lines.findIndex((l) => l.productId === reply.productId)));
};
formHooks.sent = () => { lines = []; save(); renderAll(); };

/* ---------- start ---------- */
reconcile(); save(); renderAll();
onProducts(() => { reconcile(); save(); renderAll(); });
// the catalogue re-drew its panels: mark the ones already in the list
document.addEventListener('catalogue:rendered', renderCount);
// the status bar on the other pages links here with ?list=open
{
  const u = new URL(location.href);
  if (u.searchParams.get('list') === 'open') {
    u.searchParams.delete('list');
    history.replaceState(history.state, '', u);
    if (lines.length) open();
  }
}

export const packingList = { add, ask, open, count: () => lines.length };
