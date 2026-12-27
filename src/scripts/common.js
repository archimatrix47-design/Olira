// Shared by every public page: theme toggle, sticky nav, one-time section fade,
// Burayu contours, live admin data (contacts, logo, social links) and the
// enquiry forms.
import { reveal } from './reach.js';
import { withText } from './whatsapp-text.js';
import { codeKeeper } from './send-code.js';
import { SOCIAL_PAGES } from '../../lib/social.js';
export const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const $ = (sel, r = document) => r.querySelector(sel);
export const $$ = (sel, r = document) => [...r.querySelectorAll(sel)];
export const h = (tag, attrs = {}, text) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); if (text != null) n.textContent = text; return n; };
export const getJSON = (url) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);

/** First-party analytics event (the admin dashboard's product interest). */
export function track(body) {
  const { event, ...data } = body;
  try { window.oliraTrack?.(event, data); } catch (e) {}
}
// contact actions the admin overview reports (no personal data is sent)
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a');
  if (!a) return;
  if (a.matches('[data-contact="telegram"]')) track({ event: 'telegram' });
  else if ((a.getAttribute('href') || '').startsWith('mailto:')) track({ event: 'email' });
});

/* ---------- a product's photo carries over to its own page ----------
   A link marked data-vt-photo ("Full details" in a details window, a "More from
   the range" card) names its photo product-photo just before the page changes,
   and the product page's photo has that name (sheet.css), so the browser moves
   one into the other (cross-document view transitions; elsewhere, a plain page
   change). Only one element on a page may hold the name at a time. */
const VT_PHOTO = 'product-photo';
export function photoSource(a) {
  if (a.dataset.vtPhoto === 'detail') return a.closest('.flow-detail')?.querySelector('.detail-media') || null;
  return a.querySelector('.pd-card-img');
}
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[data-vt-photo]');
  const src = a && photoSource(a);
  if (!src) return;
  for (const m of document.querySelectorAll('.pd-media')) m.style.viewTransitionName = 'none';
  src.style.viewTransitionName = VT_PHOTO;
});
// back to this page from the cache: the names go back to how the page was built
addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  for (const el of document.querySelectorAll('.pd-media, .detail-media, .pd-card-img')) el.style.viewTransitionName = '';
});

/* ---------- theme ---------- */
// two switches, one state: the header's (desktop) and the phone menu's
const root = document.documentElement;
const themeBtns = $$('#themeBtn, [data-theme-btn]');
const isDark = () => root.getAttribute('data-theme') === 'dark' || (!root.getAttribute('data-theme') && matchMedia('(prefers-color-scheme: dark)').matches);
const pressed = () => themeBtns.forEach((b) => b.setAttribute('aria-pressed', String(isDark())));
pressed();
themeBtns.forEach((b) => b.addEventListener('click', () => {
  const next = isDark() ? 'light' : 'dark';
  root.setAttribute('data-theme', next);
  pressed();
  try { localStorage.setItem('olira-theme', next); } catch (e) {}
}));

const nav = $('.nav');
if (nav) addEventListener('scroll', () => nav.classList.toggle('is-stuck', scrollY > 24), { passive: true });

const targets = $$('[data-fade]');
if (targets.length) {
  targets.forEach((n) => n.classList.add('fade'));
  const io = new IntersectionObserver((ents) => ents.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); } }), { threshold: 0.1 });
  targets.forEach((n) => io.observe(n));
}

/* ---------- contours: real Burayu topography (SRTM) ---------- */
const svgs = $$('svg[data-contours]');
if (svgs.length) {
  getJSON(svgs[0].dataset.contours).then((c) => {
    if (!c) return;
    for (const svg of svgs) {
      svg.setAttribute('viewBox', `0 0 ${c.size} ${c.size}`);
      if (!svg.hasAttribute('preserveAspectRatio')) svg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
      for (const lvl of c.levels) {
        const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p.setAttribute('d', lvl.d); svg.append(p);
      }
    }
  });
}

/* ---------- live admin data ----------
   Pages are built with the data saved at build time; these calls apply anything
   the admin changed since, so no rebuild is needed. */
// Phone numbers never come through here: the public API leaves them out, and
// the call and WhatsApp icons fetch them on click (reach.js).
const salesEmail = () => ($('[data-contact="email"]')?.getAttribute('href') || 'mailto:info@oliraagroindustry.com').slice(7);
function telegramLabel(url) {
  const m = url.match(/(?:t|telegram)\.me\/([A-Za-z0-9_]{4,})/);
  return m ? `@${m[1]}` : 'Open Telegram';
}

function setLink(sel, href, text) {
  for (const a of $$(sel)) {
    a.href = href;
    const t = a.querySelector('span:last-child') || a;
    if (text != null) t.textContent = text;
  }
}
Promise.all([getJSON('/api/contact-details'), getJSON('/api/social-links')]).then(([d, social]) => {
  if (d) {
    const email = d.emails?.[0];
    if (email) setLink('[data-contact="email"]', `mailto:${email}`, email);
    if (email) $$('[data-contact-href="email"]').forEach((a) => { a.href = `mailto:${email}`; }); // icon-only links keep their icon
    if (d.address) {
      const a = d.address;
      for (const el of $$('[data-contact="address"] span:last-child')) {
        el.replaceChildren(a.line2 || '', h('br'), [a.line1, a.city].filter(Boolean).join(', '), ...(a.poBox ? [h('br'), a.poBox] : []));
      }
    }
    if (d.office) $$('[data-contact="office-short"]').forEach((n) => { n.textContent = [d.office.name, d.office.city].filter(Boolean).join(', '); });
  }
  if (social) {
    const tg = /^https:\/\/\S+$/.test(social.telegram || '') ? social.telegram : '';
    for (const a of $$('[data-contact="telegram"]')) {
      a.hidden = !tg;
      if (tg) { a.href = tg; a.setAttribute('aria-label', `Olira on Telegram ${telegramLabel(tg)}`); }
    }
    const links = SOCIAL_PAGES.filter((p) => /^https?:\/\//.test(social[p.key] || ''));
    for (const navEl of $$('[data-social]')) {
      navEl.replaceChildren(...links.map((p) => h('a', { href: social[p.key], target: '_blank', rel: 'noopener' }, p.label)));
      navEl.hidden = links.length === 0;
    }
    document.dispatchEvent(new CustomEvent('social:live', { detail: social })); // the floating contact button
  }
});

getJSON('/api/branding').then((b) => {
  if (b?.logo) $$('img[data-brand-logo]').forEach((img) => { img.src = b.logo; });
});

/* ---------- enquiry forms ----------
   Progressive: without JavaScript the form posts to a mailto: action and the
   browser's own required-field checks apply. With JavaScript it validates
   field by field, posts JSON to data-endpoint, announces the result in a live
   region, and if sending fails keeps the visitor's text and offers phone,
   WhatsApp and email with the message already filled in. */
export function prefill(msg) { formHooks.again?.(); const m = $('#message'); if (m) { m.value = msg; m.dispatchEvent(new Event('input')); } }
// Page scripts can add to a request: pack.js sets formHooks.design to send the studio design.
// formHooks.again() brings the form back after a request was sent.
export const formHooks = {};

/** "What you sent", in the buyer's own words: [label, value] lines for the panel after sending. */
export function sentLines(payload, { list = [], qty = '', files = 0, design = false, message = '' } = {}) {
  const product = payload.product === 'Other' ? 'Something else' : payload.product;
  const named = product && !/^(Packaging|Agricultural products)$/i.test(product);
  return [
    ...list.map((l) => [l.what, l.qty]),
    !list.length && named && ['Product', product],
    qty && ['Quantity', qty],
    payload.volumeMt && ['Volume', `${Number(payload.volumeMt).toLocaleString('en-US')} MT`],
    payload.port && ['Destination port', payload.port],
    payload.incoterm && ['Incoterm', payload.incoterm === 'Other' ? 'Another term' : payload.incoterm],
    payload.window && ['Shipment window', payload.window],
    payload.sample && ['Sample', 'A sample first'],
    design && ['Design', 'Sent with your request'],
    files && ['Files', `${files} file${files === 1 ? '' : 's'}`],
    message && ['Message', message],
  ].filter(Boolean);
}

/** The panel that takes the form's place. Everything in it is written as text. */
function sentPanel({ sentence, reply, lines, email, again }) {
  const box = h('div', { class: 'sheet form form-sent', 'data-sent': '' });
  const first = h('p', { class: 'form-status is-ok', tabindex: '-1' }, sentence);
  box.append(first);
  if (reply.reference) {
    const ref = h('p', { class: 'sent-ref' }, 'Your reference: ');
    ref.append(h('strong', {}, reply.reference));
    box.append(ref);
  }
  if (lines.length) {
    const dl = h('dl', { class: 'sent-lines' });
    for (const [k, v] of lines) { const row = h('div'); row.append(h('dt', {}, k), h('dd', {}, v)); dl.append(row); }
    box.append(h('h3', {}, 'What you sent'), dl);
  }
  if (reply.confirmed) box.append(h('p', { class: 'note' }, `We have also sent this to ${email}. If it does not arrive, look in your spam folder.`));
  const btn = h('button', { class: 'btn btn-lg', type: 'button' }, 'Send another request');
  btn.addEventListener('click', again);
  box.append(btn);
  return { box, first };
}

const FILE_EXT = /\.(pdf|ai|eps|svg|png|jpe?g|webp)$/i;
function checkFiles(input) {
  const files = [...(input?.files || [])];
  if (files.length > 3) return 'Attach up to 3 files. Send more after we reply.';
  const wrong = files.find((f) => !FILE_EXT.test(f.name));
  if (wrong) return `"${wrong.name}" is not a file type we accept. Use PDF, AI, EPS, SVG, PNG, JPG or WebP.`;
  const big = files.find((f) => f.size > 10 * 1024 * 1024);
  if (big) return `"${big.name}" is over 10 MB. Send a smaller export, or send it after we reply.`;
  return '';
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE = /^\+?[\d\s()-]{7,20}$/;

/** Volume in metric tons as the buyer typed it ("1,200", "2.5", "500 MT"): a plain
    number string, '' when empty, or null when it is not a usable number. */
export function readVolume(v) {
  const s = String(v || '').replace(/\s+/g, '').replace(/mt$/i, '');
  if (!s) return '';
  const t = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  return /^\d+(\.\d+)?$/.test(t) && Number(t) > 0 && Number(t) <= 100000 ? t : null;
}

/** Packaging: the packing list (shown in the form) or the ticked studio design already says what is wanted. */
const listOrDesign = (form) => {
  const list = form?.querySelector('[data-pl-summary]'), design = form?.querySelector('[data-send-design]');
  return !!((list && !list.hidden) || design?.checked);
};

function checkField(el) {
  const v = el.value.trim();
  if (el.name === 'website') return '';
  if (el.dataset.optionalWithList !== undefined && !v && listOrDesign(el.form)) return '';
  // agriculture: a chosen product says what the buyer wants, so the message is optional
  if (el.dataset.optionalWith) {
    const other = el.form?.elements[el.dataset.optionalWith]?.value || '';
    if (!v && !other) return el.dataset.msgRequired || 'This field is required.';
    if (!v && other === 'Other') return 'Tell us which product you need.';
    if (!v && other === 'Several products') return 'Tell us which products you need.'; // the server asks for this too (lib/enquiries.js)
    if (!v) return '';
  }
  if (el.name === 'volumeMt' && v && readVolume(v) === null) return 'Enter the volume as a number of metric tons, for example 500.';
  if (el.required && !v) return el.dataset.msgRequired || 'This field is required.';
  if (el.type === 'email' && v && !EMAIL.test(v)) return 'Enter an email address like name@company.com.';
  if (el.type === 'tel' && v && !PHONE.test(v)) return 'Enter a phone number with country code, for example +971 50 123 4567.';
  if (el.name === 'message' && v && v.length < 10) return 'Add a little more detail, at least 10 characters.';
  return '';
}
function showError(el, msg) {
  const err = document.getElementById(`${el.id}-error`);
  if (msg) { el.setAttribute('aria-invalid', 'true'); if (err) { err.textContent = msg; err.hidden = false; } }
  else { el.removeAttribute('aria-invalid'); if (err) { err.textContent = ''; err.hidden = true; } }
}

for (const form of $$('form[data-endpoint]')) {
  form.noValidate = true;
  const fields = $$('input:not([type=hidden]), select, textarea', form).filter((el) => el.name && el.name !== 'website');
  const status = $('.form-status', form), fail = $('.form-fail', form), btn = $('button[type=submit]', form);
  const btnText = btn.textContent, failTitle = $('strong', fail), failText = failTitle.textContent;
  const codes = codeKeeper(); // one press, one enquiry: pressing Send again after a lost answer sends the same code

  form.addEventListener('focusin', () => track({ event: 'form_start' }), { once: true });

  // after a request is in, a panel with its reference and lines takes the form's place;
  // "Send another request", or choosing another product on the page, brings the form back
  let panel = null;
  const again = () => {
    if (!panel) return;
    panel.remove(); panel = null;
    form.hidden = false;
    status.textContent = ''; status.classList.remove('is-ok');
  };
  formHooks.again = again;
  const showSent = (sentence, reply, lines, email) => {
    codes.done();
    status.classList.add('is-ok');
    status.textContent = sentence;
    form.reset(); delete form.dataset.product; syncConsent();
    const made = sentPanel({ sentence, reply, lines, email, again: () => { again(); fields[0]?.focus(); } });
    panel = made.box;
    form.after(panel);
    form.hidden = true;
    made.first.focus({ preventScroll: true });
    panel.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  };
  // the request did not get through: WhatsApp, email and a call, with the whole request written out
  const offerDirect = async (text, product, unsure = false) => {
    failTitle.textContent = unsure ? failTitle.dataset.unsure : failText;
    $('[data-fail="mail"]', fail).href = `mailto:${salesEmail()}?subject=${encodeURIComponent(product + ' enquiry')}&body=${encodeURIComponent(text)}`;
    // the numbers are fetched only now, after a failed send (see reach.js)
    const waLink = $('[data-fail="wa"]', fail), telLink = $('[data-fail="tel"]', fail);
    waLink.hidden = true; telLink.hidden = true;
    fail.hidden = false;
    try {
      const c = await reveal();
      if (c.whatsapp) { waLink.href = withText(c.whatsapp.href, text); waLink.hidden = false; }
      if (c.phones?.[0]) { telLink.href = c.phones[0].href; telLink.hidden = false; }
    } catch (x) { /* email stays available */ }
  };

  // packaging: the consent box appears once files or the studio design are being sent
  const fileInput = $('input[type=file][name=files]', form), designBox = $('[data-send-design]', form), consentRow = $('[data-consent]', form);
  const consent = consentRow && $('input[name=consent]', consentRow);
  const attaching = () => !!(fileInput?.files?.length || designBox?.checked);
  const syncConsent = () => { if (consentRow) consentRow.hidden = !attaching(); };
  fileInput?.addEventListener('change', () => { showError(fileInput, checkFiles(fileInput)); syncConsent(); });
  designBox?.addEventListener('change', syncConsent);
  // the message's "required" (and its star) follows the packing list and the studio design
  const message = $('textarea[data-optional-with-list]', form);
  const syncMessage = () => {
    if (!message) return;
    const optional = listOrDesign(form);
    message.required = !optional;
    const star = form.querySelector('label[for="message"] .req');
    if (star) star.hidden = optional;
    if (optional && !message.value.trim()) showError(message, '');
  };
  designBox?.addEventListener('change', syncMessage);
  document.addEventListener('packinglist:changed', syncMessage);
  syncMessage();
  consent?.addEventListener('change', () => { if (consent.checked) showError(consent, ''); });
  fields.forEach((el) => {
    el.addEventListener('blur', () => { if (el.value.trim()) showError(el, checkField(el)); });
    el.addEventListener('input', () => { if (el.getAttribute('aria-invalid')) showError(el, checkField(el)); });
  });
  // choosing a product can settle the message's error, and "Something else" asks for one
  const productSelect = $('[data-product-select]', form), messageBox = form.elements.message;
  productSelect?.addEventListener('change', () => { if (messageBox?.getAttribute('aria-invalid')) showError(messageBox, checkField(messageBox)); });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    status.textContent = ''; status.classList.remove('is-ok'); fail.hidden = true;
    let first = null;
    for (const el of fields) {
      if (el.type === 'file' || el.type === 'checkbox') continue;
      const msg = checkField(el); showError(el, msg); if (msg && !first) first = el;
    }
    if (fileInput) { const msg = checkFiles(fileInput); showError(fileInput, msg); if (msg && !first) first = fileInput; }
    if (consent && attaching() && !consent.checked) {
      showError(consent, 'Tick this box to send your files and design, or remove them.');
      if (!first) first = consent;
    }
    if (first) { status.textContent = 'Please check the highlighted fields.'; track({ event: 'form_invalid' }); first.focus(); return; }

    // packaging: the packing list goes with the request; a line under its minimum stops it here
    const bundle = formHooks.bundle?.() || null;
    if (bundle?.error) { status.textContent = bundle.error; track({ event: 'form_invalid' }); formHooks.bundleProblem?.(); return; }

    const data = Object.fromEntries(new FormData(form));
    if (data.website) { status.textContent = 'Thank you. Your request has been sent.'; form.reset(); return; }
    const extra = [data.qty && `Quantity: ${data.qty.trim()}`].filter(Boolean).join('\n');
    const payload = {
      name: data.name.trim(), email: data.email.trim(), company: (data.company || '').trim(), phone: (data.phone || '').trim(),
      // a product picked on the page is recorded, so the admin dashboard can attribute the lead
      product: (data.product || '').trim() || form.dataset.product || form.dataset.line,
      message: `${extra ? extra + '\n\n' : ''}${data.message.trim()}`, website: '',
      // which team: the page's own line, so products without "bag" in the name still reach packaging
      line: /packag/i.test(form.dataset.line || '') ? 'pack' : 'agri',
    };
    // agriculture: the buyer's terms as fields (lib/enquiry.js)
    if ('volumeMt' in data) {
      const vol = readVolume(data.volumeMt);
      if (vol) payload.volumeMt = vol;
      for (const k of ['port', 'incoterm', 'window']) if (String(data[k] || '').trim()) payload[k] = String(data[k]).trim();
      if (data.sample) payload.sample = true; // "I would like a sample first" (WO-23)
    }
    const termsText = [payload.volumeMt && `Volume: ${payload.volumeMt} MT`, payload.port && `Destination port: ${payload.port}`, payload.incoterm && `Incoterm: ${payload.incoterm}`, payload.window && `Shipment window: ${payload.window}`, payload.sample && 'I would like a sample first.'].filter(Boolean).join('\n');
    if (bundle?.items?.length) payload.bundle = bundle.items;
    // read before the form and the list are emptied: what the buyer sent, for the panel and for WhatsApp or email
    const list = bundle?.items?.length ? formHooks.listLines?.() || [] : [];
    const directText = `${payload.product} enquiry from ${payload.name}${payload.company ? ', ' + payload.company : ''}\n\n${[list.length && `Packing list:\n${formHooks.listText()}`, termsText, payload.message].filter(Boolean).join('\n\n')}`;

    btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.textContent = 'Sending';
    status.textContent = 'Sending your request.';
    // with files or a design the request goes as multipart, otherwise as JSON
    let body, headers = { 'Content-Type': 'application/json' };
    let extras = null;
    const withFiles = attaching() && consent?.checked;
    if (withFiles) { try { extras = await formHooks.design?.(); } catch (x) { extras = null; } }
    const attached = withFiles ? [...(fileInput?.files || []), extras?.logo, extras?.artwork].map((f) => f && [f.name, f.size, f.lastModified]) : [];
    payload.sendCode = codes.codeFor(JSON.stringify([payload, attached, extras?.design]));
    if (withFiles) {
      const fd = new FormData();
      for (const [k, v] of Object.entries(payload)) fd.append(k, typeof v === 'string' ? v : JSON.stringify(v));
      fd.append('consent', '1');
      for (const f of fileInput?.files || []) fd.append('files', f, f.name);
      if (extras) {
        fd.append('design', JSON.stringify(extras.design));
        if (extras.logo) fd.append('logo', extras.logo, extras.logo.name);
        if (extras.artwork) fd.append('artwork', extras.artwork, extras.artwork.name);
        if (extras.mockup) fd.append('mockup', extras.mockup, 'studio-mockup.png');
      }
      body = fd; headers = {};
    } else body = JSON.stringify(payload);
    if (window.oliraStaff) headers['X-Staff-Browser'] = '1'; // the enquiry counts, the visitor does not (SiteLayout.astro)
    let answered = false; // whether the server said anything at all
    const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), body instanceof FormData ? 60000 : 15000);
    try {
      const res = await fetch(form.dataset.endpoint, { method: 'POST', headers, body, signal: ctrl.signal });
      const reply = await res.json().catch(() => ({}));
      answered = reply.error || ![502, 503, 504].includes(res.status); // these, with no word from us: the web server in front got no answer either
      const sent = sentLines(payload, { list, qty: (data.qty || '').trim(), files: body instanceof FormData && res.ok ? fileInput?.files?.length || 0 : 0, design: !!extras, message: data.message.trim() });
      if (!res.ok && reply.saved) {
        // the enquiry is in, only the files were refused
        showSent(reply.error, reply, sent, payload.email);
        if (payload.bundle) formHooks.sent?.();
        return;
      }
      // the server refused the request and says why: that is not a sending fault, and nobody
      // should check the mail settings for it (its own count, form_refused)
      if (res.status >= 400 && res.status < 500 && reply.error) {
        track({ event: 'form_refused' });
        status.textContent = reply.error;
        if (reply.code) {
          // something the visitor can fix (a packing list line under its minimum, a product
          // no longer offered): everything stays as it is
          const bad = reply.field && form.elements[reply.field];
          if (bad && bad.id) { showError(bad, reply.error); bad.focus(); }
          formHooks.rejected?.(reply);
        } else await offerDirect(directText, payload.product);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      showSent(body instanceof FormData ? 'Thank you. Your request and files are in, and our packaging team will reply within one working day.' : 'Thank you. Your request is in and our team will reply within one working day.', reply, sent, payload.email);
      if (payload.bundle) formHooks.sent?.();
      try { window.gtag('event', 'form_submission', { form_name: 'inquiry', product: payload.product }); window.trackConversion({ product: payload.product }); } catch (err) {}
    } catch (err) {
      track({ event: 'form_fail' });
      await offerDirect(directText, payload.product, !answered);
      status.textContent = answered ? 'Sending failed. Your details are still in the form.'
        : 'We did not get an answer, so we cannot tell if your request arrived. Press Send again: it will not be sent twice.';
    } finally {
      clearTimeout(timer);
      btn.disabled = false; btn.removeAttribute('aria-busy'); btn.textContent = btnText;
    }
  });
}
