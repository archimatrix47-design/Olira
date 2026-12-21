// Agriculture page: the range in the shared product grid (product-grid.js), the
// details window's purity and minimum order, the "Ask about this product" link,
// a fresh render if the admin has changed the products since the build, and the
// home page's product lines (?p=sesame) pointed out when the visitor arrives.
import { $, h, prefill, getJSON, track, formHooks } from './common.js';
import { mountGrid } from './product-grid.js';
import { askedCert, certRequest } from './cert-ask.js';
import { EU_COFFEE, askedEu, isCoffee } from './eu-coffee.js';
import { purityOf } from '../../lib/agri-spec.js';

const toItem = (p) => ({ ...p, sub: p.category, cat: p.category });
let RAW = JSON.parse($('#productsData').textContent || '[]');
const PAGES = JSON.parse($('#productPages')?.textContent || '{}'); // products added after the build have no page yet

const grid = mountGrid($('.pgrid-wrap[data-grid="agri"]'), {
  products: RAW.map(toItem),
  onDetail: (p) => {
    const dl = $('#detSpec'); dl.replaceChildren();
    for (const [k, v] of [['Purity', purityOf(p)], ['Min. order', p.moq]]) if (v) dl.append(h('dt', {}, k), h('dd', {}, v));
    dl.hidden = !dl.children.length;
    $('#detSpecs').replaceChildren(...(p.specs || []).map((s) => h('li', {}, s)));
    const page = $('#detPage');
    if (page) { page.hidden = !PAGES[p.id]; if (PAGES[p.id]) page.href = PAGES[p.id]; }
  },
  onOpen: (p) => track({ event: 'product', product: p.name }),
});

getJSON('/api/products').then((live) => {
  if (!Array.isArray(live) || !live.length) return;
  if (JSON.stringify(live) === JSON.stringify(RAW)) return; // unchanged since the build
  RAW = live;
  grid.set(live.map(toItem));
});

// A product line: a tile on the home page (?p=sesame|pulses|spices|coffee, or a
// product id) or along the bottom of this page's first screen. Its cards in the
// range are pointed out. From the home page that waits until the green panel has
// finished growing into this page (PanelTrip.astro), then glides down to them.
const line = (want) => (d) => d.id === want || d.cat === want;
const settled = () => new Promise((go) => {
  const { revealed, trip } = document.documentElement.dataset;
  if (!('onpagereveal' in window) || (revealed && !trip)) return go();
  document.addEventListener('agri:arrived', go, { once: true });
  setTimeout(go, 1500);
});
{
  const want = (new URLSearchParams(location.search).get('p') || '').toLowerCase();
  if (want) settled().then(() => {
    if (location.hash !== '#range') $('#range')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    grid.pick(line(want));
  });
}
for (const a of document.querySelectorAll('.ag-hero [data-p]')) a.addEventListener('click', () => grid.pick(line(a.dataset.p)));

// The enquiry form's product field: a product added since the build is added to
// it, so the buyer can still pick it.
function chooseProduct(name) {
  const form = $('#inquiry');
  if (!form) return;
  formHooks.again?.(); // a request was just sent: the form comes back for the next one
  form.dataset.product = name;
  const sel = form.querySelector('[data-product-select]');
  if (!sel) { prefill(`Interested in ${name}. Volume and shipment window: `); return; }
  if (![...sel.options].some((o) => o.value === name)) sel.insertBefore(h('option', { value: name }, name), sel.querySelector('option[value="Several products"]'));
  sel.value = name;
  sel.dispatchEvent(new Event('change'));
}

// coffee chosen in the form: the question for EU importers opens beside it (WO-24)
const euBox = $('#inquiry [data-eu-coffee]');
const productSel = $('#inquiry [data-product-select]');
if (euBox && productSel) {
  const showEu = () => { euBox.hidden = !RAW.some((x) => x.name === productSel.value && isCoffee(x)); };
  productSel.addEventListener('change', showEu);
  showEu();
}

// a product page's "Request a quote" lands here with ?ask=<product id>
{
  const ask = new URLSearchParams(location.search).get('ask');
  const p = ask && RAW.find((x) => x.id === ask);
  if (p) chooseProduct(p.name);
  // the coffee page's "Ask about coffee for the EU" adds &eu=1: the message starts with the question
  if (askedEu(location.search, RAW)) { prefill(EU_COFFEE.note); if (euBox) euBox.open = true; }
  // and "Copy on request" on a product page adds ?cert=<certificate name>: only a certificate listed here
  const cert = askedCert(location.search, [...document.querySelectorAll('.certs .cert > b')].map((b) => b.textContent.trim()));
  if (cert) prefill(certRequest(cert));
}

$('#detAsk').addEventListener('click', () => {
  const p = grid.current();
  grid.close();
  chooseProduct(p.name);
});

