// "Anything new?" (WO-12): while an inbox or the dashboard is on screen, once a minute, a very small
// question to the server. New enquiries show as a quiet bar ("1 new enquiry"); the list never jumps
// by itself, it changes when the bar is pressed. The Inbox count follows at once, and the browser
// tab reads "(1) Inbox".
import { $, api } from '../admin/api.js';

const EVERY = 60000, VIEWS = ['inbox', 'dashboard'];
let since = null, timer = null, fresh = 0;
const title = document.title;
const shownView = () => document.querySelector('[data-view]:not([hidden])')?.dataset.view;

/** The list on screen is as new as this server moment (the inbox and the dashboard call it after loading). */
export function seen(at) {
  if (at) since = at;
  fresh = 0;
  paint();
}

function paint() {
  const bar = $('#newsBar');
  if (!bar) return;
  const on = fresh > 0 && VIEWS.includes(shownView());
  bar.hidden = !on;
  bar.textContent = on ? `${fresh} new ${fresh === 1 ? 'enquiry' : 'enquiries'}. Show ${fresh === 1 ? 'it' : 'them'}` : '';
  const name = $('[data-view]:not([hidden]) h1')?.textContent?.trim();
  document.title = on && name ? `(${fresh}) ${name}` : title;
}

async function ask() {
  if (document.visibilityState !== 'visible' || !since || !VIEWS.includes(shownView())) return;
  const r = await api(`/api/team/news?since=${encodeURIComponent(since)}`).catch(() => null);
  if (!r) return;
  fresh = r.fresh || 0;
  // the Inbox count follows the server at once
  const badge = $('[data-count="inbox"]');
  if (badge && Number.isFinite(r.toAccept)) { badge.hidden = !r.toAccept; badge.textContent = r.toAccept > 99 ? '99+' : String(r.toAccept || ''); }
  paint();
}

/** Start asking; pressing the bar sends "team:news-show", which the inbox and the dashboard answer by loading again. */
export function startNews() {
  if (timer) return;
  timer = setInterval(ask, EVERY);
  $('#newsBar')?.addEventListener('click', () => { fresh = 0; paint(); dispatchEvent(new CustomEvent('team:news-show', { detail: { view: shownView() } })); });
  addEventListener('hashchange', () => setTimeout(paint, 0));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') ask(); });
}
