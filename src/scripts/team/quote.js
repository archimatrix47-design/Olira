// Quote builder: line items and terms for the enquiry's line, saved on the
// enquiry, then sent with the reply or kept for later (quote-send.js), and printed as a one-page
// quote, which the browser can save as a PDF. No phone numbers are printed on the quote. What a quote opens
// with and the words on its paper are worked out in lib/quote-rules.js.
import { $, h, api, toast, onePress, confirmDialog } from '../admin/api.js';
import { askingAboutAccount } from './other-account.js';
import { bigJump } from '../../../lib/catalogue-facts.js';
import { staffDate } from '../../../lib/format.js';
import { session, lineOf, CLOSED, stageName } from './session.js';
import { againButton } from './outcome.js';
import { unwritable, writable, cannotWrite } from '../../../lib/quote-text.js';
import { canEmail } from './quote-send.js';
import { VAT_CURRENCY, VAT_KINDS, vatLabel, whyNoVat, workOut, quoteTotal, lineAmount, payable, waitsForVat } from '../../../lib/vat.js';
import { quoteLines, quoteSheet, companyLines, catalogueNote, priceToCheck, piecePrice, unitFor, money, MAX_QUOTE_LINES, CURRENCIES } from '../../../lib/quote-rules.js';

const today = () => new Date().toISOString().slice(0, 10);
const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

// the line's products, for the names offered and the team's prices. Packaging prices are for our
// quotes only (WO-21): the public list has none, so the packaging team and the manager read the
// staff list (the products on the website, as before) with the prices and the day they were confirmed
const catalogues = {};
async function products(line) {
  if (catalogues[line]) return catalogues[line];
  try {
    catalogues[line] = line === 'pack'
      ? (await api('/api/packaging-products?scope=all')).filter((p) => p.site !== false)
      : await api('/api/products');
  } catch (e) { return []; } // asked again with the next enquiry
  return catalogues[line];
}

// the VAT choices there are: whether Olira is registered and the rate, as the accountant entered them (WO-30)
let known = null, knownAt = 0;
async function quoteTerms(again = false) {
  if (again || !known || Date.now() - knownAt > 60000) { known = (await api('/api/team/quote-terms')).vat; knownAt = Date.now(); }
  return known;
}

/** What the quote form opens with. */
export function defaults(l) {
  const pack = lineOf(l) === 'pack';
  const prev = l.quote;
  if (prev) return JSON.parse(JSON.stringify(prev));
  // copied from an earlier order: its lines and prices, with a new date to hold them
  if (l.again?.quote) return { ...JSON.parse(JSON.stringify(l.again.quote)), validUntil: inDays(pack ? 14 : 7) };
  // the enquiry's own fields first (agriculture form); older enquiries wrote them into the message
  const port = l.port || (String(l.message || '').match(/Destination port:\s*(.+)/i) || [])[1]?.trim() || '';
  const incoterm = ['FOB Djibouti', 'CFR', 'CIF'].includes(l.incoterm) ? l.incoterm : 'FOB Djibouti';
  return {
    currency: pack ? 'ETB' : 'USD',
    items: quoteLines(l, catalogues[lineOf(l)]),
    extra: '', extraLabel: pack ? 'Printing plates' : '',
    validUntil: inDays(pack ? 14 : 7),
    terms: pack ? { port, leadTime: '', payment: '' } : { incoterm, port, payment: '', shipment: l.window || '', packing: '' },
    notes: '',
  };
}

export function quoteBuilder(l, { onSaved, onSend, draft, typed } = {}) {
  // a closed enquiry keeps the quote it closed with; a new quote for this client is a new order (SX-1)
  if (CLOSED.includes(l.status)) return h('div', { class: 't-quote-closed' }, h('p', { class: 'a-note' }, `This enquiry is ${stageName(l.status)}, so its quote stays as it was. A new quote for this client is a new order.`), againButton(l, onSaved));
  const pack = lineOf(l) === 'pack';
  const q = draft || defaults(l);
  const wrap = h('details', { class: 't-quote', 'data-quote': '', open: draft || !l.quote ? null : null });
  const summary = h('summary', {}, l.quote ? `Quote ${l.quote.number}, ${money(l.quote.currency, payable(l.quote))}, saved ${staffDate(l.quote.at)}` : 'Build a quote');
  const listId = `names-${l.id}`;
  const datalist = h('datalist', { id: listId });
  products(lineOf(l)).then((list) => {
    datalist.replaceChildren(...list.map((p) => h('option', { value: p.name })));
    // the catalogue came after the form: its prices and measurements go into what nobody has changed yet
    if (!l.quote && !draft && !l.again?.quote) quoteLines(l, list).forEach((it, i) => opened[i]?.__fill(it));
  });

  const rows = h('div', { class: 't-lines' });
  let opened = []; // the lines the form opened with, also when some were removed since
  const total = h('strong', { class: 't-quote-total' }), before = h('span', { class: 't-quote-before', hidden: true });
  const currency = h('select', { class: 'input', 'aria-label': 'Currency' }, CURRENCIES.map((c) => h('option', { value: c, selected: q.currency === c || null }, c)));

  let lineNo = 0;
  const addRow = (it = {}) => {
    const n = ++lineNo;
    let from = it; // what the website filled in; a field still the same may be filled again
    const note = h('span', { class: 't-price-note' });
    const cell = (name, label, attrs = {}) => {
      const id = `q-${name}-${l.id}-${n}`;
      const i = h('input', { class: 'input', id, name, ...attrs });
      i.value = it[name] ?? '';
      i.addEventListener('input', recalc);
      return h('div', { class: `t-cell t-cell-${name}` }, h('label', { for: id }, label), i, name === 'price' ? note : null);
    };
    const remove = h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'aria-label': 'Remove this line' }, 'Remove');
    const line = h('div', { class: 't-line', role: 'group', 'aria-label': 'Quote line' },
      cell('item', 'Product', { list: listId, maxlength: '160', placeholder: pack ? 'Flat handle bags' : 'Humera sesame' }),
      cell('detail', 'Details', { maxlength: '240', placeholder: pack ? 'Medium, brown kraft, 2 colours' : 'Grade, purity, crop year' }),
      cell('qty', 'Quantity', { inputmode: 'decimal', class: 'input num' }),
      cell('unit', 'Unit', { maxlength: '20' }),
      cell('price', 'Unit price', { inputmode: 'decimal', class: 'input num' }),
      h('div', { class: 't-cell t-cell-total' }, h('span', {}, 'Line total'), h('output', { class: 't-line-total' })),
      h('div', { class: 't-cell t-cell-remove' }, remove));
    remove.addEventListener('click', () => { if (rows.children.length > 1) { line.remove(); recalc(); } });
    const input = (name) => line.querySelector(`[name=${name}]`), same = (name) => input(name).value === String(from[name] ?? '');
    // the catalogue's price beside the field, marked when it is older than 30 days or undated (WO-21)
    const showNote = () => { note.textContent = catalogueNote(from.per1000, from.confirmed); note.classList.toggle('is-check', !!from.per1000 && priceToCheck(from.confirmed)); };
    // a catalogue price is in birr: in another currency it is only shown, never filled in
    const price = () => (currency.value === 'ETB' ? piecePrice(from.per1000) : '');
    line.__fill = (next) => {
      for (const name of ['item', 'detail', 'qty', 'unit']) if (same(name)) input(name).value = next[name] ?? '';
      const untouched = input('price').value === '' || same('price');
      from = next; showNote();
      if (untouched) input('price').value = price();
      recalc();
    };
    line.__currency = () => { if (from.per1000 && ['', String(piecePrice(from.per1000))].includes(input('price').value)) input('price').value = price(); };
    // a product typed by hand: bags are counted in bags, the rest in pieces
    if (pack) input('item').addEventListener('change', () => { if (['bags', 'pieces'].includes(input('unit').value)) input('unit').value = unitFor({ name: input('item').value }); });
    showNote();
    line.__per1000 = () => from.per1000;
    rows.append(line);
    recalc();
  };
  const field = (label, name, value, attrs = {}) => {
    const id = `${name}-${l.id}`;
    const input = h(attrs.tag || 'input', { class: 'input', id, name, ...attrs, tag: null });
    input.value = value ?? '';
    return h('div', { class: 'a-field' }, h('label', { for: id }, label), input);
  };
  const extraAmount = h('input', { class: 'input num', name: 'extra', inputmode: 'decimal', 'aria-label': 'Amount of the other charge', placeholder: 'Amount' });
  extraAmount.value = q.extra || '';
  extraAmount.addEventListener('input', recalc);
  const extraLabel = h('input', { class: 'input', name: 'extraLabel', maxlength: '80', 'aria-label': 'Other charge', placeholder: pack ? 'Printing plates' : 'Other charges' });
  extraLabel.value = q.extraLabel || '';

  /* VAT (WO-30): asked on a quote in birr, with nothing chosen before; a draft can be saved without it */
  const vatNote = h('p', { class: 'a-note', id: `vat-note-${l.id}` }), saved = l.quote?.vat;
  let vatTerms = null, vatDown = false; // what the server says there is to choose from
  const vatOpts = VAT_KINDS.map((kind) => { const input = h('input', { type: 'radio', name: 'vat', value: kind }), text = h('span', {}, vatLabel(kind)); input.checked = (typeof q.vat === 'string' ? q.vat : q.vat?.kind) === kind; input.addEventListener('change', recalc); return { kind, input, text }; });
  const vatField = h('fieldset', { class: 'a-fieldset t-vat', 'aria-describedby': `vat-note-${l.id}` }, h('legend', { class: 'a-label' }, 'VAT'), h('div', { class: 't-vat-choices' }, vatOpts.map((o) => h('label', { class: 'a-check' }, o.input, o.text))), vatNote);
  const vatKind = () => (currency.value === VAT_CURRENCY ? vatOpts.find((o) => o.input.checked)?.kind || '' : '');
  const vatRate = () => (['added', 'included'].includes(vatKind()) ? vatTerms?.rate ?? null : null);
  function drawVat() {
    const why = vatTerms ? whyNoVat(vatTerms) : vatDown ? 'The VAT rate could not be read. Open the enquiry again to choose.' : 'Reading the VAT rate.', rate = whyNoVat(vatTerms) ? null : vatTerms.rate;
    for (const { kind, input, text } of vatOpts) {
      text.textContent = vatLabel(kind, rate);
      if (kind === 'none') continue;
      input.disabled = !!why;
      if (why && (vatTerms || vatDown)) input.checked = false; // no rate any more: the choice has to be made again
    }
    vatField.hidden = currency.value !== VAT_CURRENCY;
    vatNote.textContent = [why,
      saved?.rate && rate && saved.rate !== rate ? `This quote was saved with ${saved.rate}%. The rate is ${rate}% now: save it again to use it.` : '',
      !l.quote && l.again?.quote?.vatBefore === 'included' ? 'In the quote this was copied from, VAT was included in the prices.' : '',
      vatKind() ? '' : 'Choose one before the quote goes to the buyer. You can save it without.'].filter(Boolean).join(' ');
  }

  // nothing typed is not 0
  const number = (v) => (String(v).trim() === '' ? NaN : Number(String(v).replace(/[,\s]/g, '')));
  function read() {
    const items = [...rows.children].map((tr) => ({
      item: tr.querySelector('[name=item]').value.trim(), detail: tr.querySelector('[name=detail]').value.trim(),
      qty: number(tr.querySelector('[name=qty]').value), unit: tr.querySelector('[name=unit]').value.trim(),
      price: number(tr.querySelector('[name=price]').value),
    })).filter((it) => it.item);
    const val = (n) => wrap.querySelector(`[name=${n}]`)?.value.trim() || '';
    return {
      currency: currency.value, items, extra: Number(String(extraAmount.value).replace(/,/g, '')) || 0, extraLabel: extraLabel.value.trim(),
      vat: vatKind(), vatRate: vatRate(), validUntil: val('validUntil'), notes: val('notes'), toName: val('toName'), toCompany: val('toCompany'),
      terms: pack ? { port: val('port'), leadTime: val('leadTime'), payment: val('payment') } : { incoterm: val('incoterm'), port: val('port'), payment: val('payment'), shipment: val('shipment'), packing: val('packing') },
    };
  }
  function recalc() {
    const typed = [];
    for (const tr of rows.children) {
      const qty = Number(String(tr.querySelector('[name=qty]').value).replace(/,/g, '')) || 0;
      const price = Number(String(tr.querySelector('[name=price]').value).replace(/,/g, '')) || 0;
      tr.querySelector('.t-line-total').textContent = qty && price ? money(currency.value, lineAmount({ qty, price })) : '';
      typed.push({ qty, price });
    }
    const sum = quoteTotal(typed, Number(String(extraAmount?.value || '').replace(/,/g, ''))), kind = vatKind(), r = workOut(sum, vatRate() ? kind : 'none', vatRate());
    before.hidden = !vatRate();
    before.textContent = vatRate() ? `Before VAT ${money(currency.value, r.before)}, VAT ${vatRate()}%${kind === 'included' ? ' included' : ''} ${money(currency.value, r.vat)}` : '';
    total.textContent = `Total ${money(currency.value, r.total)}`;
    drawVat();
  }
  currency.addEventListener('change', () => { for (const tr of rows.children) tr.__currency(); recalc(); });
  (q.items?.length ? q.items : [{}]).forEach(addRow);
  opened = [...rows.children];

  quoteTerms().then((t) => { vatTerms = t; }, () => { vatDown = true; }).then(recalc);

  const table = rows;

  const terms = pack
    ? h('div', { class: 'a-three' }, field('Delivery to', 'port', q.terms?.port, { maxlength: '80' }), field('Lead time', 'leadTime', q.terms?.leadTime, { maxlength: '80', placeholder: '15 working days after artwork approval' }), field('Payment', 'payment', q.terms?.payment, { maxlength: '120', placeholder: '50% with order, 50% before delivery' }))
    : h('div', { class: 'a-three' },
      (() => { const id = `incoterm-${l.id}`; const s = h('select', { class: 'input', id, name: 'incoterm' }, ['FOB Djibouti', 'CFR', 'CIF', 'EXW Addis Ababa', 'FCA Addis Ababa'].map((v) => h('option', { value: v, selected: q.terms?.incoterm === v || null }, v))); return h('div', { class: 'a-field' }, h('label', { for: id }, 'Incoterm'), s); })(),
      field('Port or place', 'port', q.terms?.port, { maxlength: '80', placeholder: 'Destination port for CFR and CIF' }),
      field('Payment', 'payment', q.terms?.payment, { maxlength: '120', placeholder: 'LC at sight, or CAD' }),
      field('Shipment', 'shipment', q.terms?.shipment, { maxlength: '120', placeholder: 'Within 30 days of confirmed order' }),
      field('Packing', 'packing', q.terms?.packing, { maxlength: '160', placeholder: '50 kg PP bags' }));

  // without an email address there is nothing to send from here: the PDF goes by WhatsApp or by hand
  const mail = canEmail(l);
  const send = mail ? h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save and send') : null;
  const later = h('button', { class: `btn ${mail ? 'btn-secondary' : 'btn-primary'}`, type: mail ? 'button' : 'submit' }, mail ? 'Save for later' : 'Save the quote');
  if (mail) later.addEventListener('click', () => store(false));
  // a name in letters the PDF does not have is typed in Latin letters, for the paper only
  const spelled = [['Name of the buyer in Latin letters', 'toName', l.name, '100'], ['Company in Latin letters', 'toCompany', l.company, '120']]
    .filter(([, , value]) => value && !writable(value)).map(([label, name, , maxlength]) => field(label, name, q[name], { maxlength }));

  const form = h('form', { class: 't-quote-form', novalidate: true },
    h('div', { class: 't-quote-top' }, h('div', { class: 'a-field' }, h('label', {}, 'Currency', currency)), field('Valid until', 'validUntil', q.validUntil, { type: 'date', min: today() })),
    table,
    h('div', { class: 'row', style: '--gap:8px;flex-wrap:wrap' }, h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => (rows.children.length < MAX_QUOTE_LINES ? addRow({ unit: pack ? 'pieces' : 'MT' }) : toast(`A quote can hold up to ${MAX_QUOTE_LINES} lines.`, 'error')) }, 'Add a line')),
    h('div', { class: 't-extra' }, extraLabel, extraAmount),
    vatField,
    terms,
    spelled.length ? h('div', { class: 'a-three' }, ...spelled) : null,
    spelled.length ? h('p', { class: 'a-note' }, 'The PDF has no letters for what the buyer typed, so the quote uses these instead.') : null,
    draft?.ai ? h('p', { class: 'a-note' }, 'It began as a draft of the AI worker, with the prices your team entered. Read it through; the choice about VAT is yours.') : null,
    field('Notes for the buyer', 'notes', q.notes, { tag: 'textarea', maxlength: '1500', rows: '3' }),
    h('div', { class: 't-quote-foot' }, h('div', {}, before, total), h('div', { class: 'a-actions' }, send, later)),
    mail ? null : h('p', { class: 'a-note' }, 'This enquiry has no email address. Save the quote, then download or share the PDF and press "I sent it another way".'),
    l.quote ? h('p', { class: 'a-note' }, 'Saving a change makes a new version with its own number. The earlier version stays in the timeline.') : null);

  form.addEventListener('submit', (e) => { e.preventDefault(); store(mail); });
  // typed in by someone, so kept on this device until saved (SX-2); what the form opened with is not a draft
  if (typed) wrap.dataset.typed = '1';
  if (draft?.ai) wrap.dataset.ai = draft.ai; // began as a draft of the AI worker (WO-37): told to the server when it is saved
  form.addEventListener('input', () => { wrap.dataset.typed = '1'; });
  // saving is not sending: the enquiry becomes Quoted when the quote goes to the buyer;
  // a second press while the first is on its way is ignored (SX-12)
  const store = onePress(async (andSend) => {
    const quote = read();
    if (!quote.items.length) return toast('Add at least one line with a product.', 'error');
    const bad = quote.items.find((it) => !it.qty || !(it.price >= 0));
    if (bad) return toast(`Give "${bad.item}" a quantity and a unit price.`, 'error');
    // a draft may wait for it; what goes to the buyer may not
    if (andSend && quote.currency === VAT_CURRENCY && !quote.vat) { toast('Choose about VAT: added, included, or does not apply.', 'error'); return (vatOpts.find((o) => !o.input.disabled) || vatOpts[0]).input.focus(); }
    const problems = andSend ? unwritable(l, { ...quote, by: session.user }, session.user?.email) : [];
    if (problems.length) return toast(cannotWrite(problems), 'error');
    if (!(await pricesLookRight(quote))) return;
    for (const b of [send, later]) if (b) b.disabled = true;
    try {
      const r = await askingAboutAccount((more) => api(`/api/team/inquiries/${encodeURIComponent(l.id)}/quote`, { method: 'POST', body: { quote, ...(wrap.dataset.ai && { draft: wrap.dataset.ai }), ...more } }));
      if (!r) return;
      delete wrap.dataset.typed; delete wrap.dataset.ai; // saved: no longer a draft
      if (andSend) return onSend?.(r.inquiry);
      toast(r.unchanged ? `Nothing was changed, so quote ${r.inquiry.quote.number} stays as it is.` : `Quote ${r.inquiry.quote.number} saved. ${waitsForVat(r.inquiry.quote) ? 'Choose about VAT before it goes to the buyer.' : 'It is not sent yet.'}`);
      onSaved?.(r.inquiry);
    } catch (x) { toast(x.message, 'error'); if (/^draft_/.test(x.data?.code || '')) delete wrap.dataset.ai; if (x.data?.code === 'vat_rate') quoteTerms(true).then((t) => { vatTerms = t; recalc(); }, () => {}); }
    finally { for (const b of [send, later]) if (b) b.disabled = false; }
  });

  /**
   * SX-3: a unit price more than twice or less than half the price list's (in birr), or the same
   * product's price in the version saved before: a zero too many? Asked once for each number.
   */
  const asked = new Set();
  async function pricesLookRight(quote) {
    const before = l.quote && l.quote.currency === quote.currency ? l.quote.items || [] : [];
    // a line typed by hand is compared with the catalogue product of the same name
    const cat = quote.currency === 'ETB' ? await products(lineOf(l)).catch(() => []) : [];
    const listed = (item) => (cat || []).find((p) => String(p.name || '').toLowerCase() === item.toLowerCase())?.pricePer1000 || null;
    const odd = [];
    [...rows.children].forEach((tr) => {
      const item = tr.querySelector('[name=item]').value.trim(), price = number(tr.querySelector('[name=price]').value);
      if (!item || !(price > 0)) return;
      const per1000 = quote.currency === 'ETB' ? tr.__per1000() || listed(item) : null;
      const list = per1000 ? piecePrice(per1000) : null;
      const last = before.find((it) => it.item === item)?.price;
      const [ref, where] = list ? [list, 'the price list says'] : last ? [last, 'the version before said'] : [];
      const key = `${item}|${price}`;
      if (ref && bigJump(ref, price) && !asked.has(key)) odd.push({ key, text: `${item}: ${money(quote.currency, price)} per ${quote.items.find((it) => it.item === item)?.unit?.replace(/s$/, '') || 'unit'}, where ${where} ${money(quote.currency, ref)}` });
    });
    if (!odd.length) return true;
    const ok = await confirmDialog({ title: odd.length === 1 ? 'Is this price right?' : `Are these ${odd.length} prices right?`, body: `${odd.map((x) => x.text).join('. ')}. That is more than twice, or less than half. Is that right?`, confirm: odd.length === 1 ? 'Yes, it is right' : 'Yes, they are right' });
    if (ok) for (const x of odd) asked.add(x.key);
    return ok;
  }

  // what is in the form word for word, to put back when the enquiry is drawn again
  wrap.__draft = () => (wrap.open ? { ...read(), ...(wrap.dataset.ai && { ai: wrap.dataset.ai }), items: [...rows.children].map((tr) => ({ ...Object.fromEntries(['item', 'detail', 'qty', 'unit', 'price'].map((k) => [k, tr.querySelector(`[name=${k}]`).value])), per1000: tr.__per1000() })) } : null);
  if (draft) wrap.open = true;
  wrap.append(summary, datalist, form);
  return wrap;
}

/* ---------- print ---------- */
let company = null;
async function companyDetails() {
  if (company) return company;
  try {
    const [c, b] = await Promise.all([fetch('/api/contact-details').then((r) => r.json()), fetch('/api/branding').then((r) => r.json()).catch(() => ({}))]);
    company = companyLines(c, b);
  } catch (e) { company = companyLines(); }
  return company;
}

export async function printQuote(l, q) {
  if (!q) return toast('Save the quote first.', 'error');
  // the tax number and the bank details are given for this paper only, and not for a draft without the choice about VAT
  let own = {};
  if (q.paper) { try { own = await api(`/api/team/inquiries/${encodeURIComponent(l.id)}/quotes/${encodeURIComponent(q.number)}/paper`); } catch (x) { return toast(x.message, 'error'); } }
  const s = quoteSheet(l, q, await companyDetails(), q.by?.id === session.user?.id ? session.user?.email : '', own);
  const sheet = $('#printSheet');
  // replaceChildren writes "null" for a part that is not there, so only the parts that are there go in
  sheet.replaceChildren(...[
    h('header', { class: 'p-head' },
      h('img', { src: s.logo, alt: '', width: '120' }),
      h('div', {}, h('strong', {}, s.business), ...s.from.map((x) => h('span', {}, x)))),
    h('div', { class: 'p-title' }, h('h1', {}, 'Quotation'), h('dl', {}, s.facts.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))))),
    s.to.length ? h('div', { class: 'p-to' }, h('span', {}, 'Prepared for'), h('strong', {}, s.to[0]), ...s.to.slice(1).map((x) => h('span', {}, x))) : null,
    h('table', { class: 'p-items' },
      h('thead', {}, h('tr', {}, ['Product', 'Quantity', 'Unit price', 'Amount'].map((x, i) => h('th', { class: i ? 'num' : '' }, x)))),
      h('tbody', {},
        s.rows.map((r) => h('tr', {},
          h('td', {}, h('strong', {}, r.item), r.detail ? h('span', {}, r.detail) : null),
          ...[r.qty, r.price, r.amount].map((x) => h('td', { class: 'num' }, x)))),
        s.extra ? h('tr', {}, h('td', {}, s.extra.label), h('td'), h('td'), h('td', { class: 'num' }, s.extra.amount)) : null),
      h('tfoot', {}, s.sums.map(([k, v]) => h('tr', { class: 'p-sum' }, h('td', { colspan: '3' }, k), h('td', { class: 'num' }, v))), h('tr', {}, h('td', { colspan: '3' }, 'Total'), h('td', { class: 'num' }, s.total)))),
    s.terms.length ? h('dl', { class: 'p-terms' }, s.terms.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v)))) : null,
    s.notes ? h('p', { class: 'p-notes' }, s.notes) : null,
    s.bank.length ? h('section', { class: 'p-bank' }, h('strong', {}, 'Bank details'), h('dl', { class: 'p-terms' }, s.bank.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))))) : null,
    s.accept ? h('p', { class: 'p-accept' }, s.accept) : null,
    h('footer', { class: 'p-foot' }, s.foot, s.kind ? h('span', {}, s.kind) : null),
  ].filter(Boolean));
  const img = sheet.querySelector('img');
  await new Promise((r) => { if (img.complete) r(); else { img.onload = r; img.onerror = r; } });
  const title = document.title;
  document.title = `${q.number} ${l.company || l.name || ''}`.trim();
  window.print();
  document.title = title;
}
