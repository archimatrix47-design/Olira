// Agriculture products: the agriculture page's stack, in order, looked after
// by the agriculture team. The list on the left; the chosen product (or a new
// one) in the editor beside it. How the products perform is on the manager's
// Products page.
import { $, h, api, toast, confirmDialog, busy, uploadImage } from '../admin/api.js';
import { scrollBehavior } from '../admin/motion.js';
import { watch, clean, touch, mayLeave } from '../admin/tools.js';
import { agriCompleteness, completeLine } from '../../../lib/completeness.js';
import { fillFirst } from './fill-first.js';
import { SPEC_FIELDS, exportGaps } from '../../../lib/agri-spec.js';
import { thumbUrl } from '../../../lib/thumb-url.js';
import { mountFactsImport } from './facts-import.js';
import { unlistedCerts } from './unlisted-certs.js';
import { pagesRefresh } from './pages-refresh.js';

let items = [];
let editingId = null;
let mode = null; // null (nothing open), 'add' or 'edit'
let bound = false;
const form = $('#productForm');
const field = (name) => form.elements.namedItem(name);

export async function show() {
  if (!bound) {
    bound = true; bind();
    mountFactsImport({
      download: '/api/products/facts.csv', upload: '/api/products/facts', filename: 'olira-agriculture-facts.csv',
      downloadBtn: $('#aFactsDownload'), importBtn: $('#aFactsImport'), fileInput: $('#aFactsFile'), preview: $('#aFactsPreview'),
      onSaved: load,
    });
  }
  pagesRefresh();
  await load();
}

async function load() {
  try {
    items = await api('/api/products?scope=team'); // as typed: the public list leaves out words about a certificate that ended
    if (!Array.isArray(items)) items = [];
    renderList();
  } catch (e) { toast(e.message, 'error'); }
}

const iconBtn = (label, path, onclick, disabled) => h('button', { class: 'btn btn-ghost btn-icon', type: 'button', 'aria-label': label, title: label, onclick, disabled },
  (() => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('width', '18'); s.setAttribute('height', '18'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', path); s.append(p); return s; })());

function renderList(focusId, focusWhich) {
  const list = $('#productList');
  const done = $('#productComplete');
  done.hidden = !items.length; done.textContent = completeLine(items, agriCompleteness);
  fillFirst($('#productFirst'), { items, check: agriCompleteness, onOpen: (p) => edit(p) });
  exportFacts($('#productExport'));
  unlistedCerts($('#productCerts'), (id) => { const p = items.find((x) => x.id === id); if (p) edit(p); });
  if (!items.length) {
    list.replaceChildren(h('li', { class: 'a-empty' }, h('strong', {}, 'No products yet'), 'Add the first product with Add product.'));
    return;
  }
  list.replaceChildren(...items.map((p, i) => h('li', { class: `a-prow${p.id === editingId ? ' is-editing' : ''}`, 'data-id': p.id },
    h('button', { class: 'a-prow-open', type: 'button', 'aria-label': `Edit ${p.name}`, 'aria-current': p.id === editingId ? 'true' : null, onclick: () => edit(p) },
      h('span', { class: 'pos', 'aria-hidden': 'true' }, String(i + 1)),
      p.image ? h('img', { src: thumbUrl(p.image, 120), alt: '', width: '52', height: '52', loading: 'lazy' }) : h('span', { class: 'ph' }, 'No photo'),
      h('span', { class: 'a-prow-text' },
        h('h3', {}, p.name),
        h('p', {}, [p.category, p.purity && `Purity ${p.purity}`, p.moq && `Min. ${p.moq}`].filter(Boolean).join(', ')),
        (() => { const c = agriCompleteness(p); return h('p', { class: `a-missing${c.complete ? ' is-done' : ''}` }, c.complete ? 'Complete' : `Missing: ${c.missing.join(', ')}`); })())),
    h('div', { class: 'a-prow-actions' },
      iconBtn(`Move ${p.name} up`, 'M12 19V5M6 11l6-6 6 6', () => move(i, -1), i === 0),
      iconBtn(`Move ${p.name} down`, 'M12 5v14M6 13l6 6 6-6', () => move(i, 1), i === items.length - 1)))));
  if (focusId) {
    const row = list.querySelector(`[data-id="${CSS.escape(focusId)}"]`);
    const btns = row?.querySelectorAll('.btn-icon');
    const target = btns && (focusWhich === 'up' ? btns[0] : focusWhich === 'down' ? btns[1] : null);
    (target && !target.disabled ? target : row?.querySelector('.a-prow-open'))?.focus();
  }
}

// The export facts an importer asks for that are still empty, sesame first (WO-23): a short
// list, filled in only from the team's own laboratory reports and papers.
const SHOWN = 4;
function exportFacts(box) {
  if (!box) return;
  const gaps = exportGaps(items);
  box.hidden = !gaps.length;
  if (!gaps.length) { box.replaceChildren(); return; }
  const more = gaps.length - SHOWN;
  box.replaceChildren(
    h('h3', {}, 'Export facts still missing'),
    h('p', { class: 'a-note' }, 'What importers ask before they write, sesame first. Fill them in from your laboratory reports and papers only: a figure on the page is what a buyer holds you to.'),
    h('ol', {}, gaps.slice(0, SHOWN).map(({ product, missing }) => h('li', {},
      h('span', { class: 'grow' },
        h('strong', {}, product.name),
        h('span', {}, `Missing: ${missing.join(', ')}`)),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'aria-label': `Open ${product.name}`, onclick: () => edit(product) }, 'Open')))),
    more > 0 ? h('p', { class: 'a-note' }, `And ${more} more product${more === 1 ? '' : 's'}.`) : null);
}

async function move(i, dir) {
  const j = i + dir;
  if (j < 0 || j >= items.length) return;
  const before = items.slice();
  [items[i], items[j]] = [items[j], items[i]];
  const moved = items[j];
  renderList(moved.id, dir < 0 ? 'up' : 'down');
  try {
    await api('/api/products/order', { method: 'POST', body: { ids: items.map((p) => p.id) } });
    $('#productLive').textContent = `${moved.name} moved to position ${j + 1} of ${items.length}.`;
  } catch (e) {
    items = before; renderList();
    toast(e.message, 'error');
  }
}

/* ---------- editor ---------- */
function bind() {
  watch(form);
  const add = async () => { if (await mayLeave($('#productEditor'))) { startAdd(); field('name').focus(); } };
  $('#productNew').addEventListener('click', add);
  $('[data-add="product"]').addEventListener('click', add);
  $('#productCancel').addEventListener('click', async () => { if (await mayLeave($('#productEditor'))) close(); });
  $('[data-back="product"]').addEventListener('click', async () => { if (await mayLeave($('#productEditor'))) close(); });
  $('#productDelete').addEventListener('click', () => { const p = items.find((x) => x.id === editingId); if (p) remove(p); });
  for (const n of ['name', 'category']) field(n).addEventListener('input', preview);

  const file = $('#pImage'), drop = $('#pDrop');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('is-over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('is-over'); }));
  drop.addEventListener('drop', (e) => { if (e.dataTransfer.files[0]) upload(e.dataTransfer.files[0]); });
  file.addEventListener('change', () => { if (file.files[0]) upload(file.files[0]); });
  $('#pImageClear').addEventListener('click', () => { field('image').value = ''; field('image').dispatchEvent(new Event('change', { bubbles: true })); preview(); });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = field('name').value.trim(), description = field('description').value.trim();
    const errs = [[field('name'), $('#pNameErr'), !name && 'Give the product a name.'], [field('description'), $('#pDescErr'), !description && 'Add a short description for the product details.']];
    let first = null;
    for (const [input, err, msg] of errs) {
      err.hidden = !msg; err.textContent = msg || '';
      if (msg) { input.setAttribute('aria-invalid', 'true'); first ||= input; } else input.removeAttribute('aria-invalid');
    }
    if (first) return first.focus();
    const specs = field('specs').value.split('\n').map((x) => x.trim()).filter(Boolean);
    if (specs.length > 20) return toast('Keep the key points to 20 lines or fewer.', 'error');
    // the server refuses it too (two people adding at the same time)
    const plain = (x) => String(x || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!editingId && items.some((p) => plain(p.name) === plain(name))) {
      field('name').setAttribute('aria-invalid', 'true');
      $('#pNameErr').textContent = 'A product with this name already exists. Edit that one, or choose another name.';
      $('#pNameErr').hidden = false;
      return field('name').focus();
    }
    const product = {
      id: editingId || undefined, name, description,
      category: field('category').value.trim() || 'General',
      purity: field('purity').value.trim(), moq: field('moq').value.trim(),
      specs, image: field('image').value || null,
      spec: Object.fromEntries(SPEC_FIELDS.map((f) => [f.key, field(`spec.${f.key}`).value.trim()])),
      searchName: field('searchName').value.trim(),
    };
    const done = busy($('#productSave'));
    try {
      const r = await api('/api/products', { method: 'POST', body: { product } });
      const saved = r.product;
      const idx = items.findIndex((p) => p.id === saved.id);
      if (idx >= 0) items[idx] = saved; else items.push(saved);
      toast(idx >= 0 ? `${saved.name} saved.` : `${saved.name} added at the end of the stack.`);
      done();
      // the saved product stays open, as it now is on the website
      fill(saved);
      renderList(saved.id);
    } catch (x) {
      if (x.field === 'name') { const err = $('#pNameErr'); err.textContent = x.message; err.hidden = false; field('name').setAttribute('aria-invalid', 'true'); field('name').focus(); }
      if (x.field === 'searchName') { const err = $('#pSearchNameErr'); err.textContent = x.message; err.hidden = false; field('searchName').setAttribute('aria-invalid', 'true'); field('searchName').focus(); }
      toast(x.message, 'error'); done();
    }
  });
  close();
}

async function upload(fileObj) {
  if (!/^image\/(jpeg|png|webp)$/.test(fileObj.type)) return toast('Choose a JPG, PNG or WebP photo.', 'error');
  if (fileObj.size > 10 * 1024 * 1024) return toast('That photo is over 10 MB. Export a smaller copy.', 'error');
  const drop = $('#pDrop strong'), label = drop.textContent;
  drop.textContent = 'Uploading';
  try {
    const r = await uploadImage(fileObj, editingId || field('name').value || 'product');
    field('image').value = r.path;
    touch(form);
    preview();
    toast('Photo uploaded. Save the product to use it.');
  } catch (e) { toast(e.message, 'error'); }
  finally { drop.textContent = label; $('#pImage').value = ''; }
}

function preview() {
  const fig = $('#pPreview'), img = fig.querySelector('img'), path = field('image').value;
  img.hidden = !path; if (path) img.src = path; else img.removeAttribute('src');
  fig.querySelector('.ph').hidden = !!path;
  fig.querySelector('[data-preview-name]').textContent = field('name').value.trim() || 'Product name';
  fig.querySelector('[data-preview-cat]').textContent = field('category').value.trim() || 'Category';
  $('#pImageClear').hidden = !path;
}

/** Show the editor (or, with nothing open, its empty state), and on a phone the editor alone. */
function showEditor(open) {
  $('#productEmpty').hidden = open;
  form.hidden = !open;
  $('#productPanes').classList.toggle('is-detail', open);
}

function fill(p) {
  mode = 'edit';
  editingId = p.id;
  field('id').value = p.id;
  field('name').value = p.name || '';
  field('searchName').value = p.searchName || '';
  field('category').value = p.category || '';
  field('purity').value = p.purity || '';
  field('moq').value = p.moq || '';
  field('description').value = p.description || '';
  field('specs').value = (p.specs || []).join('\n');
  for (const f of SPEC_FIELDS) field(`spec.${f.key}`).value = p.spec?.[f.key] || '';
  field('image').value = p.image || '';
  $('#editorTitle').textContent = p.name;
  $('#productSave').textContent = 'Save changes';
  $('#productDangerZone').hidden = false;
  clearErrors(); preview();
  syncSpecCopy();
  showEditor(true);
  clean(form);
}

async function edit(p) {
  if (editingId === p.id && mode === 'edit') { field('name').focus(); return; }
  if (!(await mayLeave($('#productEditor')))) return;
  fill(p);
  renderList();
  $('#productEditor').scrollTop = 0;
  if (matchMedia('(max-width: 760px)').matches) scrollTo({ top: 0, behavior: scrollBehavior() });
  else $('#productEditor').scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
  field('name').focus({ preventScroll: true });
}

/* ---------- copy a specification from another product (UX-3) ---------- */
const copySel = $('#pSpecCopy');
/** The products whose specification can be copied into the one being edited. */
function syncSpecCopy() {
  if (!copySel) return;
  const sources = items.filter((p) => p.id !== editingId && SPEC_FIELDS.some((f) => p.spec?.[f.key]));
  copySel.replaceChildren(h('option', { value: '' }, 'Choose a product'), ...sources.map((p) => h('option', { value: p.id }, p.name)));
  $('#pSpecCopyRow').hidden = !sources.length;
}
copySel?.addEventListener('change', async () => {
  const src = items.find((p) => p.id === copySel.value);
  copySel.value = '';
  if (!src) return;
  const incoming = SPEC_FIELDS.filter((f) => src.spec?.[f.key]);
  const replaced = incoming.filter((f) => { const v = field(`spec.${f.key}`).value.trim(); return v && v !== src.spec[f.key]; });
  if (replaced.length) {
    const ok = await confirmDialog({ title: `Replace ${replaced.length} value${replaced.length === 1 ? '' : 's'}?`, body: `${replaced.map((f) => f.label).join(', ')} already ${replaced.length === 1 ? 'has a value' : 'have values'} here. ${src.name}'s will take ${replaced.length === 1 ? 'its' : 'their'} place. Nothing is saved until you save the product.`, confirm: 'Replace' });
    if (!ok) return;
  }
  for (const f of incoming) field(`spec.${f.key}`).value = src.spec[f.key];
  touch(form);
  toast(`${incoming.length} specification value${incoming.length === 1 ? '' : 's'} copied from ${src.name}. Change what differs, then save.`);
  field(`spec.${incoming[0]?.key || SPEC_FIELDS[0].key}`).focus();
});

function startAdd() {
  mode = 'add';
  editingId = null;
  form.reset();
  field('id').value = ''; field('image').value = '';
  $('#editorTitle').textContent = 'Add product';
  $('#productSave').textContent = 'Save product';
  $('#productDangerZone').hidden = true;
  clearErrors(); preview();
  syncSpecCopy();
  showEditor(true);
  clean(form);
  if (items.length) renderList();
}

/** Nothing open: the editor shows how to start. */
function close() {
  const was = editingId;
  mode = null;
  editingId = null;
  form.reset();
  field('id').value = ''; field('image').value = '';
  clearErrors(); preview();
  showEditor(false);
  clean(form);
  if (items.length) renderList(was || undefined);
}
function clearErrors() {
  for (const id of ['pNameErr', 'pDescErr', 'pSearchNameErr']) { $(`#${id}`).hidden = true; }
  field('name').removeAttribute('aria-invalid'); field('searchName').removeAttribute('aria-invalid'); field('description').removeAttribute('aria-invalid');
}

async function remove(p) {
  const ok = await confirmDialog({ title: `Delete ${p.name}?`, body: 'It is removed from the agriculture page straight away. This cannot be undone.' });
  if (!ok) return;
  try {
    await api(`/api/products/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
    items = items.filter((x) => x.id !== p.id);
    if (editingId === p.id) { clean(form); close(); } else renderList();
    toast(`${p.name} deleted.`);
  } catch (e) { toast(e.message, 'error'); }
}
