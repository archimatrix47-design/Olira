// Packaging workspace: prices and minimums. Every product in one list, grouped by
// family, with its minimum order, its price per 1,000 units, its lead time and,
// where they differ, a minimum and a price per size. Change as many as needed and
// save once: only the products that changed are sent, each to
// POST /api/team/packaging-products/:id/minimums, which changes nothing else.
// The price is for our quotes only, never on the website (WO-21); it carries the day
// it was last confirmed, and "Still right" confirms it unchanged.
import { $, $$, h, api, toast, busy, confirmDialog } from '../admin/api.js';
import { clean } from '../admin/tools.js';
import { mountFactsImport } from './facts-import.js';
import { priceToCheck, bigJump, changeWords } from '../../../lib/catalogue-facts.js';

const FAMILY = { bags: 'Paper bags', food: 'Bakery and food boxes', medical: 'Medical packets', foil: 'Aluminium foil bags' };
const num = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
// what each kind of field accepts: null when blank, NaN when not acceptable
const READ = {
  units: (v) => { const t = String(v ?? '').replace(/[\s,]/g, ''); if (!t) return null; const n = Number(t); return Number.isInteger(n) && n > 0 && n <= 10_000_000 ? n : NaN; },
  price: (v) => { const t = String(v ?? '').replace(/[\s,]/g, ''); if (!t) return null; const n = Number(t); return Number.isFinite(n) && n > 0 && n <= 10_000_000 ? Math.round(n * 100) / 100 : NaN; },
  days: (v) => { const t = String(v ?? '').trim(); if (!t) return null; const n = Number(t); return Number.isInteger(n) && n >= 1 && n <= 365 ? n : NaN; },
};
const PROBLEM = {
  units: 'A whole number of units, for example 5,000, or blank.',
  price: 'An amount in birr for 1,000 units, for example 1,250, or blank.',
  days: 'A whole number of working days, 1 to 365, or blank.',
};
const say = (msg) => { const s = $('#tMinLive'); s.textContent = ''; setTimeout(() => { s.textContent = msg; }, 50); };
const form = () => $('#tMinForm');

let rows = [];
let bound = false;

export async function show() {
  const box = $('#tMinList');
  if (!bound) {
    bound = true;
    form().addEventListener('submit', submit);
    form().addEventListener('input', mark);
    mountFactsImport({
      download: '/api/team/packaging-products/facts.csv', upload: '/api/team/packaging-products/facts', filename: 'olira-packaging-facts.csv',
      downloadBtn: $('#tFactsDownload'), importBtn: $('#tFactsImport'), fileInput: $('#tFactsFile'), preview: $('#tFactsPreview'),
      // the screen shows the saved values: anything typed here and not saved is replaced
      onSaved: async () => { form().removeAttribute('data-dirty'); clean(form()); await show(); },
    });
  }
  if (form().hasAttribute('data-dirty')) return; // keep unsaved changes when coming back
  try {
    const list = await api('/api/packaging-products?scope=team');
    rows = (Array.isArray(list) ? list : []).map(rowFor);
    form().querySelector('.a-savebar').hidden = !rows.length;
    if (!rows.length) { box.replaceChildren(h('p', { class: 'note' }, 'No packaging products yet. Add them under Packaging products.')); return; }
    const families = [...new Set(rows.map((r) => r.p.family || 'bags'))];
    // one folding section per family; the first that still needs filling in opens
    const filled = (r) => [...r.el.querySelectorAll('input')].some((i) => i.value.trim());
    const tally = (list) => `${list.length} product${list.length === 1 ? '' : 's'}, ${list.filter(filled).length} filled in`;
    let opened = false;
    box.replaceChildren(...families.map((f) => {
      const mine = rows.filter((r) => (r.p.family || 'bags') === f);
      const open = !opened && mine.some((r) => !filled(r));
      if (open) opened = true;
      const count = h('span', { class: 't-min-count' }, tally(mine));
      const fold = h('details', { class: 't-min-fold', open: open || null },
        h('summary', {}, h('h2', { id: `minfam-${f}` }, FAMILY[f] || f), count),
        ...mine.map((r) => r.el));
      fold.addEventListener('input', () => { count.textContent = tally(mine); });
      return h('section', { class: 'a-card t-min-group', 'aria-labelledby': `minfam-${f}` }, fold);
    }));
    if (!opened) box.querySelector('details')?.setAttribute('open', '');
    mark();
    clean(form());
  } catch (e) {
    if (e.status !== 401) box.replaceChildren(h('p', { class: 'note' }, e.message));
  }
}

function field(id, product, label, value, hint, kind, unit) {
  const input = h('input', { class: 'input', id, inputmode: kind === 'price' ? 'decimal' : 'numeric', maxlength: '14', autocomplete: 'off', value: value ? num(value) : '', placeholder: hint });
  const err = h('p', { class: 'err', id: `${id}-err`, hidden: true });
  input.setAttribute('aria-describedby', err.id);
  const control = unit ? h('div', { class: 't-unit', style: `--unit:${unit.length}` }, input, h('span', { 'aria-hidden': 'true' }, unit)) : input;
  // the product's name is part of every field's name, for screen readers
  return { wrap: h('div', { class: 'a-field' }, h('label', { for: id }, h('span', { class: 'sr-only' }, `${product}, `), label), control, err), input, err, kind };
}

// the day the prices were last confirmed, and "Check this price" after 30 days, as the quote says it
const confirmedLine = (p) => {
  const priced = !!(p.pricePer1000 || (p.sizes || []).some((s) => s.pricePer1000));
  if (!priced) return '';
  const day = Date.parse(p.priceConfirmed || '') ? new Date(p.priceConfirmed).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Addis_Ababa' }) : '';
  return `${day ? `Price confirmed ${day}` : 'Price not dated yet'}${priceToCheck(p.priceConfirmed) ? '. Check this price.' : '.'}`;
};

function rowFor(p) {
  const sized = (p.sizes || []).length > 0;
  const main = field(`min-${p.id}`, p.name, 'Minimum order', p.minOrder, 'Agreed per quote', 'units');
  // for our quotes only: never on the website (WO-21)
  const price = field(`price-${p.id}`, p.name, sized ? 'Price for our quotes, per 1,000, any size' : 'Price for our quotes, per 1,000', p.pricePer1000, 'In the quote', 'price', 'ETB');
  const dated = h('p', { class: 't-min-dated', id: `dated-${p.id}` }, confirmedLine(p));
  const still = h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'aria-describedby': dated.id }, 'Still right');
  const confirm = h('div', { class: 't-min-confirm', hidden: !confirmedLine(p) || null }, dated, still);
  const lead = field(`lead-${p.id}`, p.name, 'Ready in', p.leadTimeDays, 'Per quote', 'days', 'working days');
  const sizes = (p.sizes || []).map((s) => {
    const name = `${s.label}${s.w && s.h ? ` (${[s.w, s.d, s.h].filter(Boolean).join(' x ')} cm)` : ''}`;
    return {
      s,
      min: field(`min-${p.id}-${s.id}`, `${p.name}, ${s.label}`, 'Minimum', s.minOrder, 'As product', 'units'),
      price: field(`price-${p.id}-${s.id}`, `${p.name}, ${s.label}`, 'Per 1,000', s.pricePer1000, 'As product', 'price', 'ETB'),
      name,
    };
  });
  const el = h('div', { class: 't-min-row', 'data-id': p.id },
    h('div', { class: 't-min-name' }, h('strong', {}, p.name), h('span', {}, sized ? `${sizes.length} size${sizes.length === 1 ? '' : 's'}` : 'One size')),
    h('div', { class: 't-min-product' }, main.wrap, price.wrap, confirm, lead.wrap),
    sized
      ? h('div', { class: 't-min-sizes' }, ...sizes.map((x) => h('fieldset', { class: 't-min-size' }, h('legend', {}, x.name), x.min.wrap, x.price.wrap)))
      : h('span'));
  // what each number is called in "Pizza boxes, Medium: price 14,000 to 140,000", and where it was saved (SX-3)
  main.what = 'minimum order'; main.saved = () => p.minOrder; price.what = 'price per 1,000'; price.saved = () => p.pricePer1000; lead.what = 'ready in (working days)'; lead.saved = () => p.leadTimeDays;
  for (const x of sizes) {
    x.min.what = `${x.s.label}, minimum`; x.min.saved = () => (p.sizes || []).find((z) => z.id === x.s.id)?.minOrder;
    x.price.what = `${x.s.label}, price per 1,000`; x.price.saved = () => (p.sizes || []).find((z) => z.id === x.s.id)?.pricePer1000;
  }
  const r = { p, main, price, lead, sizes, el, confirm, dated, fields: [main, price, lead, ...sizes.flatMap((x) => [x.min, x.price])] };
  r.values = () => r.fields.map((f) => f.input.value.replace(/[\s,]/g, ''));
  r.initial = JSON.stringify(r.values());
  // "Still right": the prices are sent with Save and dated today, unchanged
  r.stillRight = false;
  still.addEventListener('click', () => { r.stillRight = true; dated.textContent = 'Confirmed when you save.'; mark(); });
  r.changed = () => r.stillRight || JSON.stringify(r.values()) !== r.initial;
  return r;
}

/** Mark the rows that changed, and say how many. */
function mark() {
  let n = 0;
  for (const r of rows) { const c = r.changed(); r.el.classList.toggle('is-changed', c); if (c) n++; }
  $('#tMinDirty').textContent = n ? `${n} product${n === 1 ? '' : 's'} changed` : 'Unsaved changes';
}

async function submit(e) {
  e.preventDefault();
  const changed = rows.filter((r) => r.changed());
  if (!changed.length) { toast('Nothing has changed yet.'); return; }
  let first = null;
  for (const r of changed) for (const f of r.fields) {
    const bad = Number.isNaN(READ[f.kind](f.input.value));
    f.err.hidden = !bad; f.err.textContent = bad ? PROBLEM[f.kind] : '';
    if (bad) { f.input.setAttribute('aria-invalid', 'true'); first ||= f.input; } else f.input.removeAttribute('aria-invalid');
  }
  if (first) { first.closest('details')?.setAttribute('open', ''); return first.focus(); } // a folded family opens to show its error
  // a price or minimum more than twice or less than half the saved one: a zero too many? Asked once (SX-3)
  const jumps = changed.flatMap((r) => r.fields.filter((f) => f.kind !== 'days' && bigJump(f.saved(), READ[f.kind](f.input.value)) && f.asked !== f.input.value).map((f) => ({ r, f })));
  if (jumps.length) {
    const words = jumps.map(({ r, f }) => `${r.p.name}: ${num(f.saved())} becomes ${num(READ[f.kind](f.input.value))} (${f.what}).`);
    const ok = await confirmDialog({ title: jumps.length === 1 ? 'Is this number right?' : `Are these ${jumps.length} numbers right?`, body: `${words.join(' ')} That is more than twice, or less than half, what was saved. Is that right?`, confirm: jumps.length === 1 ? 'Yes, it is right' : 'Yes, they are right' });
    if (!ok) { const f = jumps[0].f; f.input.closest('details')?.setAttribute('open', ''); f.input.focus(); f.input.select?.(); return; }
    for (const { f } of jumps) f.asked = f.input.value;
  }
  const done = busy($('#tMinSave'));
  const saved = [], failed = [], what = [], undone = [];
  const val = (f) => READ[f.kind](f.input.value) ?? '';
  for (const r of changed) {
    try {
      const body = {
        minOrder: val(r.main), pricePer1000: val(r.price), leadTimeDays: val(r.lead),
        sizes: Object.fromEntries(r.sizes.map(({ s, min }) => [s.id, val(min)])),
        prices: Object.fromEntries(r.sizes.map(({ s, price }) => [s.id, val(price)])),
        ...(r.stillRight ? { confirmPrice: true } : {}),
      };
      const res = await api(`/api/team/packaging-products/${encodeURIComponent(r.p.id)}/minimums`, { method: 'POST', body });
      const before = r.fields.map((f) => f.saved());
      Object.assign(r.p, res.product);
      // what changed, in numbers: "Pizza boxes: price per 1,000 14,000 to 140,000"
      r.fields.forEach((f, i) => { const now = f.saved(); if ((before[i] ?? null) !== (now ?? null)) what.push(`${r.p.name}, ${f.what}: ${changeWords(before[i], now)}`); });
      undone.push(r);
      r.stillRight = false;
      r.dated.textContent = confirmedLine(r.p);
      r.confirm.hidden = !confirmedLine(r.p);
      const show = (f, v) => { f.input.value = v ? num(v) : ''; };
      show(r.main, res.product.minOrder); show(r.price, res.product.pricePer1000); show(r.lead, res.product.leadTimeDays);
      for (const x of r.sizes) { const now = (res.product.sizes || []).find((z) => z.id === x.s.id); show(x.min, now?.minOrder); show(x.price, now?.pricePer1000); }
      r.initial = JSON.stringify(r.values());
      saved.push(r.p.name);
    } catch (x) {
      if (x.status === 401) break;
      failed.push(`${r.p.name}: ${x.message}`);
    }
  }
  done();
  mark();
  if (!failed.length) clean(form());
  if (saved.length) {
    const msg = saved.length === 1 ? `${saved[0]}: prices and minimums saved. The packaging page shows the minimums now; prices stay in our quotes.` : `Prices and minimums saved for ${saved.length} products. The packaging page shows the minimums now; prices stay in our quotes.`;
    const changes = what.length ? ` ${what.slice(0, 4).join('. ')}${what.length > 4 ? `. And ${what.length - 4} more` : ''}.` : '';
    toast(`${msg}${changes}`, 'ok', what.length ? { action: ['Undo', () => undo(undone)] } : {}); say(`${msg}${changes}`);
  }
  if (failed.length) toast(`Not saved: ${failed.join('. ')}`, 'error');
  $$('.t-min-row.is-changed .input', form())[0]?.focus();
}

/** "Undo" after a save (SX-3): each product back to what it was, the day its price was confirmed too. */
async function undo(list) {
  const back = [], failed = [];
  for (const r of list) {
    try {
      const res = await api(`/api/team/packaging-products/${encodeURIComponent(r.p.id)}/minimums/undo`, { method: 'POST', body: {} });
      Object.assign(r.p, res.product);
      const put = (f) => { const v = f.saved(); f.input.value = v ? num(v) : ''; delete f.asked; };
      r.fields.forEach(put);
      r.dated.textContent = confirmedLine(r.p);
      r.confirm.hidden = !confirmedLine(r.p);
      r.initial = JSON.stringify(r.values());
      back.push(r.p.name);
    } catch (x) {
      if (x.status === 401) return;
      // saved again since (a colleague, the product form, a spreadsheet): what is on this screen may be old
      failed.push(`${r.p.name}: ${x.message}${x.status === 409 ? ' Reload the page to see its numbers as they are now.' : ''}`);
    }
  }
  mark();
  if (back.length) { const m = `Undone: ${back.join(', ')} ${back.length === 1 ? 'is' : 'are'} as before.`; toast(m); say(m); }
  if (failed.length) toast(failed.join(' '), 'error');
}
