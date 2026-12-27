// "Requests in work" (WO-39): one line per request with a map, the late ones first, with a dot per
// step and the document that is missing. The manager sees both lines, a team its own. Pressing a line
// opens the map. What is late and what is next comes from lib/map-rules.js, as everywhere.
import { $, $$, h, toast } from '../admin/api.js';
import { session, leads, LINE_LABEL, memberName } from './session.js';
import { inWork, dueThisWeek, notYetPaid, wonWithoutMap, progressOf, stateOf, isReady, isClosed, nextText, keeperOf } from '../../../lib/map-rules.js';
import { dueText, groupOf } from '../../../lib/follow-rules.js';
import { askedFor } from './map-tab.js';
import { peopleFor } from './map-fields.js';

const SHOW = ['client', 'unpaid', 'week']; // waiting for the client; won, not yet paid; due this week
let bound = false, all = [];

export async function show({ params } = {}) {
  if (!bound) {
    bound = true;
    for (const el of [...$$('input[name="workLine"]'), $('#workWho'), $('#workShow')]) el.addEventListener('change', () => { render(); writeUrl(); });
    const people = [...new Map((session.oversees ? ['agri', 'pack'] : [session.line]).flatMap(peopleFor).map((m) => [m.id, m])).values()];
    $('#workWho').replaceChildren(h('option', { value: '' }, 'Anyone'), h('option', { value: 'none' }, 'Nobody'), ...people.map((m) => h('option', { value: m.id }, m.name)));
  }
  const line = params?.get('line'), who = params?.get('who');
  const radio = $(`input[name="workLine"][value="${line === 'agri' || line === 'pack' ? line : 'all'}"]`);
  if (radio) radio.checked = true;
  $('#workWho').value = who && $(`#workWho option[value="${CSS.escape(who)}"]`) ? who : '';
  $('#workShow').value = SHOW.includes(params?.get('show')) ? params.get('show') : '';
  const box = $('#workList');
  box.setAttribute('aria-busy', 'true');
  try { all = await leads(true); render(); } catch (e) { if (e.status !== 401) toast(e.message, 'error'); }
  finally { box.removeAttribute('aria-busy'); }
}

const chosen = () => ({ line: session.oversees ? $('input[name="workLine"]:checked').value : 'all', who: $('#workWho').value, show: $('#workShow').value });
function writeUrl() {
  const p = new URLSearchParams(), c = chosen();
  if (c.line !== 'all') p.set('line', c.line);
  if (c.who) p.set('who', c.who);
  if (c.show) p.set('show', c.show);
  history.replaceState(null, '', `#work${p.toString() ? `?${p}` : ''}`);
}

/**
 * The rows that fit what is chosen: a line, a person who does an open step or holds the request ('none':
 * nobody holds it), and those that wait for the client, are won and not yet paid, or are due this week
 * (the two lines of the manager's dashboard, which link here).
 */
export const workRows = (list, { line = 'all', who = '', show: only = '' } = {}, { now = Date.now(), week } = {}) => (only === 'week' ? dueThisWeek : inWork)(only === 'unpaid' ? notYetPaid(list) : list, { now, week })
  .filter((r) => (line === 'all' || r.line === line) && (!who || (who === 'none' ? !keeperOf(r.rec) : r.people.includes(who))) && (only !== 'client' || r.waiting));

/** One dot per step: full when done, a ring where it stands, small and open for what is later. */
export function dots(map) {
  return h('span', { class: 'rm-dots', 'aria-hidden': 'true' }, map.steps.map((s) => h('i', { class: s.state === 'done' ? 'is-done' : s.state === 'skip' ? 'is-skip' : isReady(map, s) || s.state !== 'todo' ? 'is-now' : '' })));
}

function row(r, now) {
  const { rec, next } = r, p = progressOf(rec.map), group = r.due === null ? '' : groupOf(r.due, now, session.week);
  const holder = keeperOf(rec), others = r.people.filter((id) => id !== holder?.id);
  const missing = r.missing.map((m) => m.doc);
  return h('li', { class: r.late ? 'is-late' : null }, h('a', { class: 'a-row-link rm-row', href: `#inbox?lead=${encodeURIComponent(rec.id)}&tab=map` },
    h('div', { class: 'grow' },
      h('strong', {}, rec.company || rec.name || 'Unknown'),
      h('span', {}, `${session.oversees ? `${LINE_LABEL[r.line]}, ` : ''}${askedFor(rec)}`)),
    h('div', { class: 'rm-row-map' }, dots(rec.map), h('span', {}, `${p.done} of ${p.of} done`)),
    h('div', { class: 'rm-row-next' },
      h('span', { class: 't-follow-what' }, nextText(rec.map, next[0]), next.length > 1 ? `, and ${next.length - 1} more` : ''),
      missing.length ? h('span', { class: 'rm-missing' }, `${missing.slice(0, 2).join(' and ')}${missing.length > 2 ? ` and ${missing.length - 2} more` : ''} ${missing.length === 1 ? 'is' : 'are'} missing`) : null,
      h('span', {}, [holder ? `Held by ${holder.id === session.user?.id ? 'you' : holder.name}` : 'Nobody holds it', others.length ? `with ${others.map((id) => (id === session.user?.id ? 'you' : memberName(id))).join(', ')}` : null].filter(Boolean).join(', '))),
    h('span', { class: `t-follow-when${r.late ? '' : ' is-soon'}` }, r.due === null ? '' : group === 'later' ? dueText({ due: r.due, group: 'soon' }, now) : dueText({ due: r.due, group }, now))));
}

function render(now = Date.now()) {
  const c = chosen(), rows = workRows(all, c, { now, week: session.week }), late = rows.filter((r) => r.late).length, waiting = rows.filter((r) => r.waiting).length;
  const without = wonWithoutMap(all).filter((l) => c.line === 'all' || l.line === c.line).length;
  $('#workSum').replaceChildren(...[
    h('span', {}, h('strong', {}, String(rows.length)), ' in work'),
    late ? h('span', {}, h('strong', {}, String(late)), ' late') : null,
    waiting ? h('span', {}, h('strong', {}, String(waiting)), ' waiting for the client') : null].filter(Boolean));
  const note = without ? h('p', { class: 'a-note' }, `${without} won ${without === 1 ? 'order has' : 'orders have'} no map, because ${without === 1 ? 'it was' : 'they were'} won before the maps began. Open one under `, h('a', { href: '#inbox?filter=closed' }, 'Closed'), ' and press "Start the map" on its Map side.') : null;
  const any = c.line !== 'all' || c.who || c.show;
  $('#workList').replaceChildren(...[rows.length
    ? h('div', { class: 'a-card rm-work-list' }, h('ul', { class: 'a-rows', 'aria-label': 'Requests in work, the late ones first' }, rows.map((r) => row(r, now))))
    : h('div', { class: 'a-card a-empty' }, h('strong', {}, any ? 'None that fit' : 'No request is in work'), any ? 'Try another line or person, or choose "All".' : 'A map starts by itself when an order is won. On an open request, open its Map side and press "Start the map".'),
  note].filter(Boolean));
}
