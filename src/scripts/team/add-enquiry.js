// "Add an enquiry" (WO-14): a client who calls, writes on WhatsApp or Telegram, or walks in. Phone
// first: while the number is typed the form says who it may be, and offers "Add to the open
// enquiry", "New order for this client" or "Someone else" (an office phone is shared). A name and
// one line are enough to save; the rest can follow. The client gets no email from this.
import { h, api, toast } from '../admin/api.js';
import { session, notTold, leads, putLead, teamOf, LINE_LABEL, LINE_NAME } from './session.js';
import { whoIsIt, asLead } from './buyer-groups.js';
import { WAYS, PROMISES } from '../../../lib/lead-rules.js';
import { dayKey } from '../../../lib/format.js';
import { pressCode } from './outcome.js';

const LOG_AS = { call: 'call', whatsapp: 'whatsapp', telegram: 'whatsapp', visit: 'meeting', fair: 'meeting', mailbox: 'email' }; // the rest were spoken to: a call
const PICTURE = '.pdf,.ai,.eps,.svg,.png,.jpg,.jpeg,.webp,image/*';
let customers = null;
/** The customers from before the website this account may see (loaded once a page). */
export const customerList = (force = false) => ((!force && customers) || (customers = api('/api/team/customers').then((r) => r.customers || []).catch(() => { customers = null; return []; })));

/** The day and time now in the form's own words, for "When did they contact us?" (the computer's clock). */
const localNow = (t = Date.now()) => { const d = new Date(t - new Date(t).getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };

/**
 * Open the form. prefill: { name, company, phone, email, product, items, way, line } for "New order
 * for this client" from Buyers. onAdded(rec): the new enquiry, or the open one a note went to.
 */
export async function openAddEnquiry({ prefill = {}, onAdded } = {}) {
  const boss = session.oversees, code = pressCode();
  let line = boss ? (prefill.line || '') : session.line;
  const field = (label, input, hint) => h('label', { class: 'a-field' }, h('span', {}, label), input, hint ? h('span', { class: 'hint' }, hint) : null);
  const input = (name, attrs = {}) => h('input', { class: 'input', name, ...attrs });

  const lineBox = boss ? h('fieldset', { class: 'a-seg t-add-line' }, h('legend', { class: 'sr-only' }, 'Business line'),
    ...['agri', 'pack'].map((v) => h('label', {}, h('input', { type: 'radio', name: 'line', value: v, checked: line === v || null, required: true }), h('span', {}, LINE_LABEL[v])))) : null;
  const phone = input('phone', { type: 'tel', inputmode: 'tel', autocomplete: 'off', maxlength: '40', placeholder: '0911 000 000', 'aria-describedby': 'addWho' });
  const who = h('div', { class: 't-add-who', id: 'addWho', role: 'status', 'aria-live': 'polite' });
  const way = h('select', { class: 'input', name: 'way' }, Object.entries(WAYS).map(([v, t]) => h('option', { value: v, selected: (prefill.way || 'call') === v || null }, t)));
  const name = input('name', { autocomplete: 'off', maxlength: '100', required: true });
  const product = input('product', { autocomplete: 'off', maxlength: '200', list: 'addProducts', placeholder: 'For example: pizza boxes, 3,000' });
  const quantity = input('quantity', { autocomplete: 'off', maxlength: '60', inputmode: 'text' });
  const note = h('textarea', { class: 'input', name: 'note', rows: '3', maxlength: '2000', placeholder: 'What they said, in a line or two' });
  const promise = h('select', { class: 'input', name: 'promise' }, h('option', { value: 'none' }, 'Nothing'), Object.entries(PROMISES).map(([v, t]) => h('option', { value: v }, t)));
  const promiseOn = input('promiseOn', { type: 'date', value: dayKey(), min: dayKey(), 'aria-label': 'By which day' });
  const promiseDay = h('label', { class: 'a-field t-add-on', hidden: true }, h('span', {}, 'By'), promiseOn);
  promise.addEventListener('change', () => { promiseDay.hidden = promise.value === 'none'; });
  const email = input('email', { type: 'email', inputmode: 'email', autocomplete: 'off', maxlength: '200' });
  const company = input('company', { autocomplete: 'off', maxlength: '100' });
  const contactedAt = input('contactedAt', { type: 'datetime-local', value: localNow(), max: localNow(Date.now() + 600000) });
  const files = h('input', { type: 'file', name: 'files', id: 'addFiles', class: 'sr-only', accept: PICTURE, multiple: true });
  const fileNames = h('span', { class: 'hint', id: 'addFileNames' });
  files.addEventListener('change', () => { fileNames.textContent = [...files.files].slice(0, 3).map((f) => f.name).join(', '); });
  const holder = boss ? h('select', { class: 'input', name: 'holder' }) : null;
  const fillHolders = () => { if (holder) holder.replaceChildren(h('option', { value: '' }, 'Nobody yet'), ...(line ? teamOf(line) : []).map((m) => h('option', { value: m.id }, m.name))); };
  fillHolders();
  const products = h('datalist', { id: 'addProducts' });
  const fillProducts = async () => {
    if (line !== 'pack') return products.replaceChildren();
    try { const list = await api('/api/packaging-products?scope=all'); products.replaceChildren(...list.filter((p) => p.site !== false).map((p) => h('option', { value: p.name }))); } catch (e) {}
  };
  fillProducts();
  for (const [el, v] of [[phone, prefill.phone], [name, prefill.name], [company, prefill.company], [email, prefill.email], [product, prefill.product], [quantity, prefill.quantity]]) if (v) el.value = v;

  const warn = h('p', { class: 'a-warn', role: 'alert' });
  const save = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Add the enquiry');
  const cancel = h('button', { class: 'btn btn-secondary', type: 'button' }, 'Cancel');
  const more = h('details', { class: 't-add-more', open: prefill.email || prefill.company ? true : null }, h('summary', {}, 'Email, company, when they got in touch'),
    field('Email', email, 'Leave it empty if they have none.'), field('Company', company), field('When did they contact us?', contactedAt, 'Now, unless it was earlier: an order from last week keeps its own day.'));
  const form = h('form', { class: 't-add-form', novalidate: true },
    h('h2', { id: 'addTitle' }, 'Add an enquiry'),
    h('p', { class: 'a-note' }, boss ? 'A client who called, wrote or came in. They get no email from this.' : `A client who called, wrote or came in. It is yours, in ${LINE_NAME[session.line]}, and the client gets no email from this.`),
    lineBox, field('Phone', phone), who, field('How they reached us', way), field('Name', name),
    field('What do they want?', product), field('Quantity', quantity), field('Note', note),
    h('div', { class: 't-add-promise' }, field('What did you promise?', promise), promiseDay),
    h('div', { class: 't-add-file' }, files, h('label', { class: 'btn btn-secondary btn-sm', for: 'addFiles' }, 'Add a photo or file'), fileNames),
    holder ? field('Who takes it', holder, 'Someone on its team, or nobody yet: it then waits in Not handed out.') : null,
    more, products, warn,
    h('div', { class: 'a-actions t-add-actions' }, cancel, save));
  const dlg = h('dialog', { class: 'a-dialog t-add-dialog', 'aria-labelledby': 'addTitle' }, form);
  document.body.append(dlg);

  // "who is it": from six digits of a number, or a whole email address
  let known = [], chosen = null, lookup = 0;
  const all = await leads().catch(() => []), cust = await customerList();
  const answer = (text, onclick, cls = 'btn-secondary') => h('button', { class: `btn ${cls} btn-sm`, type: 'button', onclick }, text);
  function showWho() {
    const n = ++lookup;
    if (chosen) return;
    known = whoIsIt({ phone: phone.value, email: email.value }, all, cust);
    if (n !== lookup) return;
    who.replaceChildren(...known.map((k) => h('div', { class: 't-add-known' },
      h('p', {}, h('strong', {}, 'Known client: '), k.said),
      h('div', { class: 'a-actions' },
        k.open ? answer('Add to the open enquiry', () => addToOpen(k), 'btn-primary') : null,
        answer('New order for this client', () => newOrder(k), k.open ? 'btn-secondary' : 'btn-primary'),
        answer('Someone else', () => { chosen = 'else'; who.replaceChildren(h('p', { class: 'a-note' }, 'Someone else on this number: a new client.')); name.focus(); })))));
  }
  phone.addEventListener('input', showWho);
  email.addEventListener('change', showWho);
  showWho();
  function newOrder(k) {
    chosen = k;
    const p = k.person;
    if (!name.value) name.value = p.name || '';
    if (!company.value && p.company) { company.value = p.company; more.open = true; }
    if (!email.value && p.email) { email.value = p.email; more.open = true; }
    if (!product.value && p.product && !/^(Agricultural products|Packaging|Several products)$/i.test(p.product)) product.value = p.product;
    if (k.customer && !k.latest) way.value = 'customer';
    if (boss && !line && p.line) { line = p.line; form.querySelector(`input[name="line"][value="${p.line}"]`).checked = true; fillHolders(); fillProducts(); }
    who.replaceChildren(h('p', { class: 'a-note' }, `A new order for ${k.name}. Their earlier ones stay as they are.`));
    (product.value ? note : product).focus();
  }
  async function addToOpen(k) {
    const text = note.value.trim() || `${WAYS[way.value]}.`;
    try {
      const r = await api(`/api/team/inquiries/${encodeURIComponent(k.open.id)}/activity`, { method: 'POST', body: { type: LOG_AS[way.value] || 'call', text } });
      await upload(r.inquiry, files.files);
      putLead(r.inquiry);
      toast(`Added to the open enquiry of ${k.name}.`);
      dlg.close(); onAdded?.(r.inquiry);
    } catch (e) { warn.textContent = e.message; }
  }

  form.addEventListener('change', (e) => { if (e.target.name === 'line') { line = e.target.value; fillHolders(); fillProducts(); showWho(); } });
  form.addEventListener('input', () => { warn.textContent = ''; });
  cancel.addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', () => dlg.remove());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (save.disabled) return; // a second press while the first is on its way
    if (boss && !line) { warn.textContent = 'Choose the line: agriculture or packaging.'; return lineBox.querySelector('input').focus(); }
    if (!phone.value.trim() && !email.value.trim()) { warn.textContent = 'Give a phone number or an email address: one is enough.'; return phone.focus(); }
    if (!name.value.trim()) { warn.textContent = 'Write the client\'s name.'; return name.focus(); }
    if (!product.value.trim() && !note.value.trim()) { warn.textContent = 'Write in one line what they want.'; return product.focus(); }
    const when = contactedAt.value ? new Date(contactedAt.value).toISOString() : '';
    const body = {
      code, line, phone: phone.value, name: name.value, email: email.value, company: company.value, product: product.value, quantity: quantity.value, note: note.value, way: way.value,
      contactedAt: when, ...(promise.value !== 'none' && { promise: { what: promise.value, on: promiseOn.value } }), ...(holder?.value && { holder: holder.value }),
    };
    save.disabled = true;
    try {
      const r = await api('/api/team/new-enquiry', { method: 'POST', body });
      putLead(r.inquiry);
      const added = await upload(r.inquiry, files.files);
      toast(`Added: ${r.inquiry.name}${added ? `, with ${added} file${added === 1 ? '' : 's'}` : ''}. ${r.inquiry.assignee ? 'You can quote it now.' : 'It waits in Not handed out.'}${notTold(r.told)}`, notTold(r.told) ? 'error' : undefined);
      dlg.close(); onAdded?.(added ? (await leads()).find((x) => x.id === r.inquiry.id) || r.inquiry : r.inquiry);
    } catch (x) {
      warn.textContent = x.message;
      const bad = x.field && form.querySelector(`[name="${CSS.escape(x.field)}"]`);
      if (bad) bad.focus();
      save.disabled = false;
    }
  });
  dlg.showModal();
  (boss && !line ? lineBox.querySelector('input') : phone).focus();
}

/** The photo or files taken with the enquiry, one by one through the enquiry's own files; how many were added. */
async function upload(rec, list) {
  let n = 0;
  for (const file of [...(list || [])].slice(0, 3)) {
    if (file.size > 15 * 1024 * 1024) { toast(`${file.name} is over 15 MB and was not added.`, 'error'); continue; }
    const fd = new FormData(); fd.append('file', file); fd.append('kind', /^image\//.test(file.type) ? 'artwork' : 'document');
    try { const r = await api(`/api/team/inquiries/${encodeURIComponent(rec.id)}/files`, { method: 'POST', form: fd }); if (r.inquiry) putLead(r.inquiry); n++; }
    catch (e) { toast(`${file.name}: ${e.message}`, 'error'); }
  }
  return n;
}

export { asLead };
