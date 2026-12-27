// Shared admin helpers: authenticated API calls, toasts, confirm dialog.
// Everything visitor- or admin-supplied is written with textContent, never as
// HTML, because enquiries contain text typed by strangers.
import { staffDate } from '../../../lib/format.js';

export const $ = (sel, r = document) => r.querySelector(sel);
export const $$ = (sel, r = document) => [...r.querySelectorAll(sel)];
export function h(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) n.append(c);
  return n;
}

// Same storage key as the previous admin, so existing sessions carry over.
// The team workspaces keep their own session under another key (useTokenKey).
let TOKEN = 'adminToken';
export const useTokenKey = (key) => { TOKEN = key; };
export const getToken = () => { try { return localStorage.getItem(TOKEN); } catch (e) { return null; } };
export const setToken = (t) => { try { t ? localStorage.setItem(TOKEN, t) : localStorage.removeItem(TOKEN); localStorage.removeItem('adminLoggedIn'); } catch (e) {} };
export const readStoredToken = (key) => { try { return localStorage.getItem(key); } catch (e) { return null; } };

let onExpired = () => {};
export const whenSessionExpires = (fn) => { onExpired = fn; };

export class ApiError extends Error { constructor(msg, status, field, data) { super(msg); this.status = status; if (field) this.field = field; if (data) this.data = data; } } // data: what the server sent with its refusal

export async function api(path, { method = 'GET', body, form } = {}) {
  const headers = {};
  const t = getToken();
  if (t) headers.Authorization = `Bearer ${t}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  let res;
  try { res = await fetch(path, { method, headers, body: payload }); }
  catch (e) { throw new ApiError('Could not reach the server. Check the connection and try again.', 0); }
  // a staff sign-in in use is renewed by the server (SX-2): keep the new token
  const renewed = res.headers?.get?.('X-Session-Token');
  if (renewed && t && getToken() === t) setToken(renewed);
  let data = null;
  try { data = await res.json(); } catch (e) {}
  if (res.status === 401 && !path.startsWith('/api/admin/login')) {
    onExpired();
    throw new ApiError('Your session has ended. Sign in again.', 401);
  }
  // the first sign-in's password is not chosen yet (SX-9): back to the step that asks for it
  if (res.status === 403 && data?.code === 'choose_password') {
    onExpired('choose');
    throw new ApiError(data.error, 403);
  }
  if (!res.ok) throw new ApiError(data?.error || `Something went wrong (${res.status}).`, res.status, typeof data?.field === 'string' ? data.field : null, data); // field: which one to correct
  return data;
}

/** A short message. action: [label, fn], one button in it (such as "Undo"); the message then stays longer. */
export function toast(message, type = 'ok', { action } = {}) {
  const box = $('#toasts');
  const close = h('button', { type: 'button', 'aria-label': 'Dismiss' }, 'Close');
  const act = action ? h('button', { type: 'button', class: 'a-toast-act' }, action[0]) : null;
  const t = h('div', { class: `a-toast${type === 'error' ? ' is-error' : ''}` }, h('span', {}, message), act, close);
  const remove = () => t.remove();
  close.addEventListener('click', remove);
  if (act) act.addEventListener('click', () => { remove(); action[1](); }, { once: true });
  // one message at a time, so they never pile up over the page (SX-11)
  for (const old of [...box.children]) old.remove();
  box.style.bottom = aboveSaveBar();
  box.append(t);
  setTimeout(remove, type === 'error' ? 9000 : action ? 10000 : 4500);
}

/**
 * Where the message sits: above a Save bar stuck to the bottom of the screen, so it never covers
 * the button that saves (SX-11); '' for the usual place.
 */
function aboveSaveBar() {
  const bar = [...document.querySelectorAll('.a-savebar, .t-ww-save')].find((b) => b.offsetParent && !b.closest('[hidden]'));
  const r = bar?.getBoundingClientRect?.();
  return r && r.top < innerHeight && r.bottom > innerHeight - 4 ? `${Math.round(innerHeight - r.top + 8)}px` : '';
}

/** A function that ignores a second press while the first is still on its way (SX-12). */
export function onePress(fn) {
  let going = false;
  return async (...args) => {
    if (going) return undefined;
    going = true;
    try { return await fn(...args); } finally { going = false; }
  };
}

export function confirmDialog({ title, body, confirm = 'Delete', cancel = 'Cancel' }) {
  const dlg = $('#confirmDialog');
  $('#confirmTitle').textContent = title;
  $('#confirmBody').textContent = body;
  $('#confirmOk').textContent = confirm;
  dlg.querySelector('button[value="cancel"]').textContent = cancel; // the safe choice, first and focused
  dlg.returnValue = '';
  return new Promise((resolve) => {
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true });
    dlg.showModal();
    dlg.querySelector('button[value="cancel"]').focus();
  });
}

/** Disable a button while an action runs; returns a function that restores it. */
export function busy(btn, label = 'Saving') {
  if (!btn) return () => {};
  const text = btn.textContent;
  btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.textContent = label;
  return () => { btn.disabled = false; btn.removeAttribute('aria-busy'); btn.textContent = text; };
}

/** Run a save with a busy button and a toast either way. */
export async function save(btn, fn, okMessage) {
  const done = busy(btn);
  try {
    const r = await fn();
    if (okMessage) toast(okMessage);
    btn?.form?.dispatchEvent(new Event('saved')); // the form is clean again (tools.js)
    return r;
  }
  catch (e) { toast(e.message, 'error'); return undefined; }
  finally { done(); }
}

export async function uploadImage(file, productId) {
  const fd = new FormData();
  fd.append('image', file);
  fd.append('productId', productId || 'product');
  return api('/api/upload/product-image', { method: 'POST', form: fd });
}

// "25 Jul 2026, 12:16": the staff tools' one date style, whatever the browser's language (lib/format.js)
export const formatDate = (iso) => staffDate(iso, { time: true });
export function timeAgo(iso) {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (!Number.isFinite(s)) return '';
  if (s < 60) return 'just now';
  const units = [[60, 'minute'], [3600, 'hour'], [86400, 'day'], [604800, 'week']];
  let [div, name] = units[0];
  for (const u of units) if (s >= u[0]) [div, name] = u;
  if (s >= 2592000) return formatDate(iso);
  const n = Math.floor(s / div);
  return `${n} ${name}${n === 1 ? '' : 's'} ago`;
}
export const nf = new Intl.NumberFormat();
