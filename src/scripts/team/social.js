// Both marketing workspaces: the contact links (WhatsApp, Telegram and the social
// pages) in the website's floating contact button and footer. Both teams edit
// the same links; the last save wins. Each link leads only to its own platform, and
// the managers hear of a change (lib/social-links.js, white-hat SEC-43).
//   GET/POST /api/team/social-links
import { $, api, toast, busy } from '../admin/api.js';
import { linkProblem } from '../../../lib/social.js';

const say = (msg) => { const s = $('#tSocialLive'); s.textContent = ''; setTimeout(() => { s.textContent = msg; }, 50); };
let bound = false, saved = {};

export async function show() {
  const form = $('#tSocialForm');
  if (!bound) { bound = true; form.addEventListener('submit', save); }
  try {
    const d = await api('/api/team/social-links');
    saved = d || {};
    for (const el of form.querySelectorAll('input')) { el.value = saved[el.name] || ''; clearError(el); }
  } catch (e) { if (e.status !== 401) toast(e.message, 'error'); }
}

function clearError(el) { el.removeAttribute('aria-invalid'); const err = $(`#${el.id}-err`); if (err) { err.hidden = true; err.textContent = ''; } }

function setError(el, text) {
  const err = $(`#${el.id}-err`);
  err.textContent = text; err.hidden = false;
  el.setAttribute('aria-invalid', 'true');
}

async function save(e) {
  e.preventDefault();
  const form = e.currentTarget, body = {};
  let first = null;
  for (const el of form.querySelectorAll('input')) {
    const v = el.value.trim();
    clearError(el);
    const problem = v === (saved[el.name] || '') ? '' : linkProblem(el.name, v);
    if (problem) { setError(el, problem); first ||= el; }
    body[el.name] = v;
  }
  if (first) return first.focus();
  const done = busy($('#tSocialSave'));
  try {
    const r = await api('/api/team/social-links', { method: 'POST', body });
    saved = r.data || {};
    for (const el of form.querySelectorAll('input')) el.value = saved[el.name] || '';
    form.dispatchEvent(new Event('saved')); // nothing unsaved now (tools.js)
    toast('Contact links saved. The website shows them now.');
    say('Contact links saved.');
  } catch (x) {
    const el = x.field ? form.elements.namedItem(x.field) : null;
    if (el) { setError(el, x.message); el.focus(); } else toast(x.message, 'error');
  }
  finally { done(); }
}
