// Admin screen: company details (phones, emails, addresses).
// The two numbers every Call and WhatsApp button dials are two fields, checked by their digits and
// shown as visitors will see them; a save says what visitors now get, with "Try it on the website"
// and "Undo" (SX-4). The numbers come from the admin-only answer and are never in the page itself.
import { $, api, toast, save, confirmDialog } from './api.js';
import { fail } from './form-help.js';
import { companyPhone } from '../../../lib/company-phone.js';
import { isEmail } from '../../../lib/text.js';

const form = $('#companyForm');
let bound = false;
let more = []; // a third and further number saved before there were two fields: kept as they are
let loaded = null; // what was saved when the screen was drawn

const lines = (v) => v.split('\n').map((s) => s.trim()).filter(Boolean);
const PHONES = [['phoneMain', '#cPhoneMain', '#cPhoneMainSeen'], ['phoneOffice', '#cPhoneOffice', '#cPhoneOfficeSeen']];

/** Under each number: "Visitors see +251 911 234 567", or what is wrong with it. */
function preview() {
  for (const [, input, seen] of PHONES) {
    const v = $(input).value.trim(), out = $(seen), p = v ? companyPhone(v) : null;
    out.textContent = !p ? '' : p.problem || `Visitors see ${p.shown}`;
    out.classList.toggle('is-bad', !!p?.problem);
  }
}

function fill(d) {
  const phones = d.phones || [];
  $('#cPhoneMain').value = phones[0] || '';
  $('#cPhoneOffice').value = phones[1] || '';
  more = phones.slice(2);
  const note = $('#cPhonesMore');
  note.hidden = !more.length;
  note.textContent = more.length ? `${more.length === 1 ? 'One more number is' : `${more.length} more numbers are`} saved from before and kept as they are.` : '';
  form.elements.emails.value = (d.emails || []).join('\n');
  for (const el of form.querySelectorAll('[name*="."]')) {
    const [group, key] = el.name.split('.');
    el.value = d[group]?.[key] ?? '';
  }
  preview();
}

export async function show({ first }) {
  if (!bound) {
    bound = true;
    form.addEventListener('submit', submit);
    for (const [, input] of PHONES) $(input).addEventListener('input', preview);
    $('#companyUndo').addEventListener('click', undo);
  }
  if (!first && form.hasAttribute('data-dirty')) return; // keep unsaved typing when coming back
  try {
    loaded = await api('/api/contact-details');
    fill(loaded);
  } catch (e) { toast(e.message, 'error'); }
}

async function submit(e) {
  e.preventDefault();
  $('#companySaved').hidden = true;
  const [main, office] = PHONES.map(([, input]) => $(input).value.trim());
  if (!main) return fail($('#cPhoneMain'), 'Add the main sales number. Every Call and WhatsApp button on the website uses it.');
  for (const [, input] of PHONES) {
    const v = $(input).value.trim(), p = v && companyPhone(v);
    if (p?.problem) return fail($(input), p.problem);
  }
  const shown = (v) => (v ? companyPhone(v).shown : '');
  const emails = lines(form.elements.emails.value);
  const badEmail = emails.find((m) => !isEmail(m));
  if (!emails.length) return fail(form.elements.emails, 'Add at least one email address.');
  if (badEmail) return fail(form.elements.emails, `"${badEmail}" does not look like an email address.`);
  // the office line taken away: say what visitors lose before it happens
  if (!office && loaded?.phones?.[1]) {
    const ok = await confirmDialog({ title: 'Save without the office line?', body: 'The office line is empty, so visitors who press Call will see only the main sales number.', confirm: 'Save without it' });
    if (!ok) return $('#cPhoneOffice').focus();
  }
  // the office line keeps its place as the second number; a blank one is left out
  const phones = [shown(main), ...(office ? [shown(office)] : []), ...more];
  const body = { phones, emails, address: {}, office: { label: 'Head Office' }, factory: { label: 'Processing Factory' } };
  for (const el of form.querySelectorAll('[name*="."]')) {
    const [group, key] = el.name.split('.');
    const v = el.value.trim();
    if (!v) continue;
    if (key === 'lat' || key === 'lng') {
      const n = Number(v), lim = key === 'lat' ? 90 : 180;
      if (!Number.isFinite(n) || Math.abs(n) > lim) return fail(el, `${key === 'lat' ? 'Latitude' : 'Longitude'} must be a number between -${lim} and ${lim}, for example ${key === 'lat' ? '9.0366' : '38.6364'}.`);
      body[group][key] = n;
    } else body[group][key] = v;
  }
  let res;
  await save(form.querySelector('button[type=submit]'), async () => {
    try { res = await api('/api/contact-details', { method: 'POST', body }); } catch (x) {
      // the server checks the digits too; it names the number it refused (the message itself is shown once, by save)
      const phone = PHONES.find(([name]) => name === x.field), el = phone ? $(phone[1]) : x.field && form.elements[x.field];
      if (el) { el.setAttribute('aria-invalid', 'true'); el.addEventListener('input', () => el.removeAttribute('aria-invalid'), { once: true }); el.focus(); el.scrollIntoView({ block: 'center' }); }
      throw x;
    }
  }); // the line under the form says it was saved, with what visitors now see
  if (!res) return;
  loaded = res.data;
  fill(res.data); // the numbers as they were saved: "+251 911 234 567"
  form.dispatchEvent(new Event('saved')); // clean again, with the saved spelling
  saved(res.data, res.undo);
}

/** What a visitor gets when they press Call now, with "Try it on the website" and "Undo". */
function saved(d, canUndo) {
  const [main, office] = d.phones || [];
  $('#companySavedText').textContent = `Company details saved. The website shows them now. Visitors who press Call see ${main || 'no number'}${office ? `, and ${office} as the office line` : ', and no office line'}. The Call button is at the foot of every page.`;
  $('#companyUndo').hidden = !canUndo;
  $('#companySaved').hidden = false;
  $('#companySaved').scrollIntoView({ block: 'center' });
}

async function undo() {
  const btn = $('#companyUndo');
  btn.disabled = true;
  try {
    const res = await api('/api/contact-details/undo', { method: 'POST', body: {} });
    loaded = res.data;
    fill(res.data);
    form.dispatchEvent(new Event('saved')); // the form is clean again (tools.js)
    $('#companySaved').hidden = true;
    toast('Undone: the company details are as they were before that save.');
  } catch (x) { toast(x.message, 'error'); } finally { btn.disabled = false; }
}
