// The manager's "Import customers" under Buyers (WO-14, point 9): the customers from before the
// website, from a CSV file saved from Excel or Google Sheets. The server reads the file and says what
// it would add and what it refuses (a name or number missing, the same phone or email twice, a client
// already known); nothing is saved until "Add these customers". Never shown on the website.
import { $, h, api, toast, busy, getToken } from '../admin/api.js';
import { customerList } from './add-enquiry.js';
import { LINE_LABEL } from './session.js';

export function mountCustomerImport({ onSaved } = {}) {
  const panel = $('#customerImport'), open = $('#buyerImport');
  if (!panel || !open || open.dataset.bound) return;
  open.dataset.bound = '1';
  open.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    open.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) { const hd = $('#h-import'); hd.tabIndex = -1; hd.focus(); }
  });
  open.setAttribute('aria-expanded', 'false');
  open.setAttribute('aria-controls', 'customerImport');
  $('#customerTemplate').addEventListener('click', async () => {
    try {
      const r = await fetch('/api/team/customers/template', { headers: { Authorization: `Bearer ${getToken()}` } });
      if (!r.ok) throw new Error('The template could not be made. Try again.');
      const url = URL.createObjectURL(await r.blob());
      const a = h('a', { href: url, download: 'olira-customers.csv' }); document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { toast(e.message, 'error'); }
  });
  const file = $('#customerFile'), preview = $('#customerPreview');
  let text = '', name = '';
  const line = () => $('input[name="customerLine"]:checked')?.value || '';
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    if (!line()) { toast('First choose the line they buy from: agriculture or packaging.', 'error'); return $('input[name="customerLine"]').focus(); }
    if (f.size > 900_000) return toast('That file is over 900 KB. Split it in two and import each part.', 'error');
    text = await f.text(); name = f.name;
    try { render(await api('/api/team/customers/import', { method: 'POST', body: { csv: text, line: line(), save: false } })); }
    catch (e) { preview.replaceChildren(h('p', { class: 'a-warn', role: 'alert' }, e.message)); }
  });

  function render(r) {
    const n = r.add.length, bad = r.refused.length, ln = LINE_LABEL[line()];
    const parts = [h('h3', { tabindex: '-1' }, `From ${name}: ${n} to add${bad ? `, ${bad} left out` : ''}`)];
    parts.push(h('p', {}, n ? `These ${n} ${n === 1 ? 'customer' : 'customers'} of ${ln} will be added. Check them, then add them.` : 'Nothing in this file can be added.'));
    if (n) parts.push(h('div', { class: 'a-scroll' }, h('table', { class: 'a-table' },
      h('caption', { class: 'sr-only' }, 'Customers to add'),
      h('thead', {}, h('tr', {}, ['Name', 'Company', 'Phone', 'Email', 'What they buy'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, r.add.slice(0, 200).map((c) => h('tr', {}, [c.name, c.company, c.phone, c.email, c.buys].map((v) => h('td', {}, v || ''))))))));
    if (n > 200) parts.push(h('p', { class: 'hint' }, `And ${n - 200} more.`));
    if (bad) parts.push(h('details', { class: 't-import-refused', open: !n || null }, h('summary', {}, `${bad} ${bad === 1 ? 'row is' : 'rows are'} left out`),
      h('ul', {}, r.refused.slice(0, 100).map((x) => h('li', {}, `Row ${x.row}${x.name ? `, ${x.name}` : ''}: ${x.reason}`)))));
    const actions = h('div', { class: 'a-actions' });
    if (n) {
      const save = h('button', { class: 'btn btn-primary', type: 'button' }, `Add ${n} ${n === 1 ? 'customer' : 'customers'}`);
      save.addEventListener('click', async () => {
        if (save.disabled) return;
        const done = busy(save, 'Adding');
        try {
          const out = await api('/api/team/customers/import', { method: 'POST', body: { csv: text, line: line(), save: true } });
          if (!out.saved) throw new Error('Nothing was added. Choose the file again to see why.');
          preview.replaceChildren(); panel.hidden = true; open.setAttribute('aria-expanded', 'false');
          toast(`${out.add.length} ${out.add.length === 1 ? 'customer' : 'customers'} added. They show under Buyers as "Customer before the website".`);
          await customerList(true); await onSaved?.();
          open.focus();
        } catch (e) { toast(e.message, 'error'); done(); }
      });
      actions.append(save);
    }
    const cancel = h('button', { class: 'btn btn-secondary', type: 'button' }, n ? 'Cancel' : 'Close');
    cancel.addEventListener('click', () => { preview.replaceChildren(); $('label[for="customerFile"]').focus(); });
    actions.append(cancel);
    parts.push(actions);
    preview.replaceChildren(...parts);
    parts[0].focus();
  }
}
