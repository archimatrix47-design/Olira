// Inbox: the team's enquiries on the left, the selected one on the right with
// everything needed to work it: accept, stage, buyer details, the client's files
// and studio design, reply by email, quote, log a call, and the timeline.
// For a manager it is the CRM for both lines: filter by line and owner, hand an
// enquiry to someone on its team, delete it, and download the list.
// Enquiry text comes from strangers, so it is only ever written as text.
import { $, $$, h, api, getToken, toast, confirmDialog, formatDate, timeAgo } from '../admin/api.js';
import { bundleTable, bundleCount, bundleText } from './bundle-view.js';
import { WAYS, SOURCE_LABEL, sourceOf, fromWebsite, finder, productsAsked } from '../../../lib/lead-rules.js';
import { cameText } from '../../../lib/came-from.js';
import { openAddEnquiry } from './add-enquiry.js';
import { nextOf } from './lists.js';
import { waitingForUs } from '../../../lib/follow-rules.js';
import { askDialog } from '../admin/ask-dialog.js';
import { STAGES, scoreOf, BAND_LABEL, BAND_KEY, scoreLabel, scoreReasons, pointsOf, spacedPhone, flagChips, oldestWaiting, contactFigure, personFigure, contactHours, takenHours, closedIn, inPeriod, ageHours, termChips, addressSeemsWrong, sentOf, sentQuote, unsentQuote, closedUnanswered, firstContactAt } from '../../../lib/lead-rules.js';
import { hours, int, pct, dayKey, staffDate } from '../../../lib/format.js';
import { referenceOf } from '../../../lib/enquiry.js';
import { timeThere } from '../../../lib/buyer-time.js';
import { historyOf, historyLine, NAME_ONLY, phoneLinks } from './buyer-groups.js';
import { session, notTold, leads, putLead, dropLead, OPEN, CLOSED, isMine, toAccept as waiting, stageName, followupCount, followupsOf, lineOf, LINE_LABEL, LINE_NAME, teamOf, awayOf, awayDay, loadName } from './session.js';
import { composer } from './compose.js';
import { confirmSelect } from '../admin/stage-control.js';
import { closing, outcomePanel, outcomeWords } from './outcome.js';
import { monthOf } from '../../../lib/targets-progress.js';
import { scrollBehavior, captureFocus, restoreFocus } from '../admin/motion.js';
import { quoteBuilder, printQuote, defaults } from './quote.js';
import { aiBox, aiWords, forgetDrafts, undoButton } from './ai-box.js';
import { quoteBar, HOW as SENT_WORDS, NOT_SENT } from './quote-send.js';
import { arrowKeys, backButton } from '../admin/tools.js';
import { draftOf, hasDraft, keepDraft, dropDraft } from './drafts.js';
import { foundElsewhere } from './find.js';
import { mapTab, tabWords } from './map-tab.js';
import { START_STEPS, startDone, showStart, startState, hideStart } from './start-here.js';

let all = [];
let bound = false;
let selectedId = null;
let tab = 'enquiry'; // of the open enquiry: 'enquiry' or 'map' (WO-39)
let unanswered = false; // only those closed this month without any answer (a link from the manager's dashboard)
let elsewhere = []; // the same search in the other tabs: [[tab, how many], ...] (SX-6)
const TAB_NAME = { unassigned: () => (boss() ? 'Not handed out' : 'To accept'), mine: () => 'Mine', open: () => 'All open', closed: () => 'Closed' };
// the enquiry's own line decides its templates, files and wording (a manager sees both)
const isPack = (l) => lineOf(l) === 'pack';
const boss = () => session.oversees;

export async function refreshCounts() {
  try { all = await leads(); setCounts(); } catch (e) {}
}
function setCounts() {
  const toAccept = all.filter(waiting).length;
  const badge = $('[data-count="inbox"]');
  badge.hidden = !toAccept; badge.textContent = toAccept > 99 ? '99+' : String(toAccept || ''); badge.setAttribute('aria-label', `${toAccept} ${boss() ? 'not handed out' : 'to accept'}`);
  const due = followupCount(all);
  const fb = $('[data-count="followups"]');
  fb.hidden = !due; fb.textContent = String(due || ''); fb.setAttribute('aria-label', `${due} follow-ups due`);
}

/** How many filters differ from the defaults, shown on the phone's Filter button. */
export function countFilters({ sort = 'newest', product = '', line = 'all', owner = '' } = {}) {
  return (sort !== 'newest') + !!product + (line !== 'all') + !!owner;
}
function filtersOn() {
  const n = countFilters({ sort: $('#inboxSort').value, product: $('#inboxProduct').value, line: $('#inboxLine')?.value || 'all', owner: $('#inboxOwner')?.value || '' });
  const b = $('#inboxFilterOn');
  b.textContent = String(n); b.hidden = !n;
  $('#inboxFilterBtn').setAttribute('aria-label', n ? `Filter, ${n} on` : 'Filter');
}

export async function show({ params }) {
  if (!bound) {
    bound = true;
    $$('input[name="inboxFilter"]').forEach((r) => r.addEventListener('change', () => { unanswered = false; renderList(); writeUrl(); }));
    $('#inboxSort').addEventListener('change', () => { renderList(); writeUrl(); });
    $('#inboxProduct').addEventListener('change', () => { renderList(); writeUrl(); });
    let t; $('#inboxSearch').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { renderList(); writeUrl(); }, 200); });
    $('#inboxRefresh').addEventListener('click', () => load(true));
    // a client who called, wrote or came in (WO-14): the new enquiry opens once it is added
    $('#inboxAdd').addEventListener('click', () => openAddEnquiry({ onAdded: (rec) => { replace(rec); location.hash = `#inbox?lead=${encodeURIComponent(rec.id)}`; } }));
    // phones: the filters open and close behind one button
    $('#inboxFilterBtn').addEventListener('click', () => {
      const box = $('#inboxFilters'), open = !box.classList.contains('is-open');
      box.classList.toggle('is-open', open);
      $('#inboxFilterBtn').setAttribute('aria-expanded', String(open));
    });
    $('#inboxFilters').addEventListener('change', filtersOn);
    if (boss()) {
      ['#inboxLine', '#inboxOwner'].forEach((sel) => $(sel).addEventListener('change', () => { renderList(); writeUrl(); }));
      $('#inboxCsv').addEventListener('click', csv);
      fillOwners();
    }
    // up and down move through the enquiries, as in Mail
    arrowKeys($('#inboxList'), '.t-row', (id) => select(id, { push: false }));
    // the buyer's own clock keeps running while the enquiry is open
    setInterval(() => $$('[data-time-in]').forEach((el) => { el.textContent = theirTime(el.dataset.timeIn); }), 20000);
    // what is being written is kept on this device as it is typed (SX-2)
    const detail = $('#leadDetail');
    let typing;
    const keepNow = () => { clearTimeout(typing); if (detail.dataset.lead && hasForms(detail) && keepDraft(detail.dataset.lead, domDrafts(detail))) renderList(); };
    for (const ev of ['input', 'change']) detail.addEventListener(ev, (e) => { if (e.target.closest('[data-compose], [data-quote], [data-log]')) { clearTimeout(typing); typing = setTimeout(keepNow, 400); } });
    addEventListener('pagehide', keepNow);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') keepNow(); });
    // the quiet bar "1 new enquiry" was pressed (WO-12): the list changes now, not by itself
    addEventListener('team:news-show', (e) => { if (e.detail?.view === 'inbox') load(true, { quiet: true }); });
    // coming back to the tab after a while picks up new enquiries without a click
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && !$('[data-view="inbox"]').hidden && Date.now() - loadedAt > 60000) load(true, { quiet: true });
    });
  }
  // the view is in the URL, so it can be bookmarked, shared and survives a reload
  const f = params.get('filter'), s = params.get('sort'), q = params.get('q');
  if (f && $(`input[name="inboxFilter"][value="${CSS.escape(f)}"]`)) $(`input[name="inboxFilter"][value="${CSS.escape(f)}"]`).checked = true;
  if (s && $(`#inboxSort option[value="${CSS.escape(s)}"]`)) $('#inboxSort').value = s;
  if (q != null) $('#inboxSearch').value = q;
  unanswered = f === 'closed' && params.get('answer') === 'none';
  pendingProduct = params.get('product') || '';
  if (boss()) {
    const ln = params.get('line'), owner = params.get('owner');
    $('#inboxLine').value = ln === 'agri' || ln === 'pack' ? ln : 'all';
    $('#inboxOwner').value = owner && $(`#inboxOwner option[value="${CSS.escape(owner)}"]`) ? owner : '';
  }
  const want = params.get('lead');
  tab = want && params.get('tab') === 'map' ? 'map' : 'enquiry';
  await load();
  filtersOn();
  if (want && all.some((l) => l.id === want)) {
    const l = all.find((x) => x.id === want);
    // a bare link (from a notification email) switches to a filter that lists the enquiry;
    // a URL that already names a filter or search is restored exactly as it was left
    if (!f && q == null && !filtered().some((x) => x.id === want)) {
      // a manager may hold one too (WO-13), and has no "Mine" list: it is under "All open"
      const own = isMine(l) && $('input[name="inboxFilter"][value="mine"]');
      const filter = waiting(l) ? 'unassigned' : OPEN.includes(l.status) ? (own ? 'mine' : 'open') : 'closed';
      $(`input[name="inboxFilter"][value="${filter}"]`).checked = true;
      $('#inboxSearch').value = '';
      $('#inboxProduct').value = '';
      if (boss()) { $('#inboxLine').value = 'all'; $('#inboxOwner').value = ''; }
    }
    renderList();
    select(want, { focus: true });
  } else if (!selectedId && !f && !boss()) {
    const mine = all.filter((l) => isMine(l) && OPEN.includes(l.status)).length;
    const toAccept = all.filter(waiting).length;
    if (!toAccept && mine) { $('input[name="inboxFilter"][value="mine"]').checked = true; renderList(); }
  }
  // a wide screen opens the oldest enquiry still waiting for someone, not an empty pane;
  // not when the link named an enquiry (from a notification email) that is no longer there
  if (!selectedId && !want && matchMedia('(min-width: 761px)').matches) {
    const first = oldestWaiting(filtered(), waiting);
    if (first) select(first, { push: false });
  }
}

let loadedAt = 0;
async function load(force, { quiet } = {}) {
  const view = $('[data-view="inbox"]');
  view.setAttribute('aria-busy', 'true');
  // a skeleton only if the wait is long enough to notice, and never over data already shown
  const skel = setTimeout(() => { if (!all.length) skeleton(); }, 400);
  try {
    all = await leads(force);
    loadedAt = Date.now();
    const focus = captureFocus();
    setCounts(); renderKpis(); fillProducts(); renderList();
    if (selectedId) renderDetail();
    restoreFocus(focus);
    if (force && !quiet) toast('Inbox refreshed.');
  } catch (e) { if (e.status !== 401) toast(e.message, 'error'); }
  finally { clearTimeout(skel); view.removeAttribute('aria-busy'); }
}
function skeleton() {
  $('#inboxKpis').replaceChildren(...Array.from({ length: 4 }, () => h('li', { class: 't-stat t-skel', 'aria-hidden': 'true' })));
  $('#inboxList').replaceChildren(...Array.from({ length: 5 }, () => h('li', { class: 't-skel-row', 'aria-hidden': 'true' }, h('span', { class: 't-skel' }), h('span', { class: 't-skel' }), h('span', { class: 't-skel' }))));
  $('#inboxSummary').textContent = 'Loading enquiries.';
}

function writeUrl() {
  const p = new URLSearchParams();
  const f = $('input[name="inboxFilter"]:checked').value, s = $('#inboxSort').value, q = $('#inboxSearch').value.trim();
  if (f !== 'unassigned') p.set('filter', f);
  if (unanswered) p.set('answer', 'none');
  if (s !== 'newest') p.set('sort', s);
  if (q) p.set('q', q);
  if ($('#inboxProduct').value) p.set('product', $('#inboxProduct').value);
  if (boss() && $('#inboxLine').value !== 'all') p.set('line', $('#inboxLine').value);
  if (boss() && $('#inboxOwner').value) p.set('owner', $('#inboxOwner').value);
  if (selectedId) p.set('lead', selectedId);
  if (selectedId && tab === 'map') p.set('tab', 'map');
  const qs = p.toString();
  history.replaceState(null, '', `#inbox${qs ? `?${qs}` : ''}`);
}

/* ---------- numbers ---------- */
function renderKpis() {
  const mineOpen = all.filter((l) => isMine(l) && OPEN.includes(l.status));
  const toAccept = all.filter(waiting);
  const quotes = all.filter((l) => l.status === 'quoted' && (!l.quote || sentQuote(l)) && (boss() || isMine(l))); // out with the buyer, not only saved
  const recent = inPeriod(all, 30);
  const contact = boss() ? contactFigure(recent) : personFigure(recent, session.user?.id);
  const won = closedIn(boss() ? all : all.filter(isMine), 'won', 30).length;
  const oldest = toAccept.length ? Math.max(...toAccept.map(ageHours)) : null;
  const due = followupCount(all);
  // [value, label, note, overdue]; overdue is said in words, not only in colour
  const stat = (value, label, note, overdue, href) => {
    const body = [h('strong', {}, value), h('span', {}, label), note ? h('em', {}, overdue ? `Overdue, ${note}` : note) : null];
    return h('li', { class: `t-stat${overdue ? ' is-warn' : ''}` }, href ? h('a', { class: 't-stat-link', href }, ...body) : body);
  };
  // on a phone the counters fold into this one line, so the enquiries come first
  // past the time the working week gives to accept (WO-11), not a fixed 4 hours
  const late = followupsOf(all).some((d) => d.kind === 'accept');
  $('#inboxGist').textContent = toAccept.length
    ? `${int(toAccept.length)} ${boss() ? 'not handed out' : 'to accept'}, oldest ${hours(oldest)}${late ? ' (overdue)' : ''}`
    : boss() ? 'Every open enquiry has someone on it' : 'Nothing waiting to be accepted';
  $('#inboxGist').classList.toggle('is-warn', late);
  $('#inboxKpis').replaceChildren(
    stat(int(toAccept.length), boss() ? 'not handed out' : 'to accept', oldest != null ? `oldest ${hours(oldest)}` : null, late),
    stat(int(boss() ? all.filter((l) => OPEN.includes(l.status)).length : mineOpen.length), boss() ? 'open' : 'mine, open', null, false),
    stat(int(quotes.length), 'quotes out', null, false),
    stat(int(due), due === 1 ? 'follow-up due' : 'follow-ups due', null, due > 0, '#followups'),
    h('li', { class: 't-stat t-stat-quiet' }, h('span', {}, boss() ? 'Buyers contacted within 24 hours' : 'My buyers contacted within 24 hours'), contact.share == null ? h('em', {}, 'not enough data yet') : h('strong', {}, pct(contact.share * 100, 0)), contact.share == null ? null : h('em', {}, `${int(contact.inTime)} of ${int(contact.of)}`), won ? h('em', {}, `${won} won in 30 days`) : null),
  );
}

/* ---------- list ---------- */
// the products buyers named, for the product filter (the line's fallbacks are left out)
const GENERIC = /^(Agricultural products|Packaging|Not specified|Other|Several products)?$/i;
let pendingProduct = '';
function fillProducts() {
  const sel = $('#inboxProduct');
  const want = pendingProduct || sel.value;
  pendingProduct = '';
  const names = [...new Set(all.map((l) => String(l.product || '').trim()).filter((n) => !GENERIC.test(n)))].sort((a, b) => a.localeCompare(b));
  if (want && !names.includes(want)) names.unshift(want);
  sel.replaceChildren(h('option', { value: '' }, 'Every product'), ...names.map((n) => h('option', { value: n }, n)));
  sel.value = want;
  sel.closest('label, .t-filter')?.toggleAttribute('hidden', names.length < 2 && !want);
}

function filtered() {
  const f = $('input[name="inboxFilter"]:checked').value, sort = $('#inboxSort').value;
  const q = $('#inboxSearch').value.trim().toLowerCase();
  const only = unanswered && f === 'closed' ? new Set(closedUnanswered(all, monthOf().start)) : null;
  const test = {
    unassigned: waiting,
    mine: (l) => isMine(l) && OPEN.includes(l.status),
    open: (l) => OPEN.includes(l.status),
    closed: (l) => CLOSED.includes(l.status) && (!only || only.has(l)),
    all: () => true,
  };
  // the line and owner narrow the list first, so the counts on the filters match what shows
  const ln = boss() ? $('#inboxLine').value : 'all', owner = boss() ? $('#inboxOwner').value : '';
  const product = $('#inboxProduct').value;
  const scoped = all.filter((l) => (ln === 'all' || lineOf(l) === ln) && (!owner || (owner === 'none' ? !l.assignee : l.assignee?.id === owner)) && (!product || String(l.product || '').trim() === product));
  for (const [k, fn] of Object.entries(test)) { const b = $(`[data-filter-count="${k}"]`); if (b) b.textContent = String(scoped.filter(fn).length); }
  // a whole reference, read out by a buyer, finds its enquiry wherever it is
  const named = /^[ap]-\d{8}-\S{4}$/.test(q) && all.filter((l) => referenceOf(l).toLowerCase() === q);
  // a number is found however it was typed; the packing list's products are searched too (SX-6)
  const find = finder(q), hit = (l) => find([l.name, l.company, l.email, l.product, l.message, l.assignee?.name, referenceOf(l), ...productsAsked(l)], [l.phone]);
  let list = named && named.length ? named : scoped.filter(test[f] || test.open).filter(hit);
  // and in the other tabs, so a client in Closed is found from To accept: "1 in All open, 1 in Closed"
  const tabs = $$('input[name="inboxFilter"]').map((i) => i.value).filter((k) => TAB_NAME[k]).map((k) => [k, scoped.filter(test[k])]);
  elsewhere = q && !(named && named.length) ? foundElsewhere(tabs, f, list, hit) : [];
  if (sort === 'oldest') list.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  else if (sort === 'score') list.sort((a, b) => scoreOf(b).score - scoreOf(a).score);
  else list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return list;
}

function renderList() {
  renderStart();
  const list = filtered(), ul = $('#inboxList');
  const f = $('input[name="inboxFilter"]:checked').value;
  if (boss()) renderBulk(list);
  $('#inboxOnly').hidden = !unanswered;
  $('#inboxSummary').textContent = `${list.length} shown of ${all.length} ${boss() ? '' : `${LINE_NAME[session.line]} `}${all.length === 1 ? 'enquiry' : 'enquiries'}.${elsewhere.length ? ` Also found: ${elsewhere.map(([k, n]) => `${n} in ${TAB_NAME[k]()}`).join(', ')}.` : ''}`;
  // "1 in All open, 1 in Closed": a button for each tab the search found more in
  const also = elsewhere.length ? h('li', { class: 't-list-also' }, h('span', {}, list.length ? 'Also found:' : `Nothing here for "${$('#inboxSearch').value.trim()}". Found:`),
    ...elsewhere.map(([k, n]) => h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: () => { const r = $(`input[name="inboxFilter"][value="${k}"]`); r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); $('#inboxList .t-row')?.focus(); } }, `${n} in ${TAB_NAME[k]()}`))) : null;
  if (!list.length && also) { ul.replaceChildren(also); return; }
  if (!list.length) {
    const msg = { unassigned: boss() ? ['Nothing to hand out', 'Every open enquiry has someone on it.'] : ['Nothing to accept', 'New enquiries from the website appear here.'], mine: ['Nothing open for you', 'Accept an enquiry in To accept to make it yours.'], open: ['No open enquiries', 'Everything has been won, lost or archived.'], closed: ['Nothing closed yet', 'Enquiries marked Won, Lost or Archived appear here.'], all: ['No enquiries', 'Try another line, owner or search.'] }[f];
    ul.replaceChildren(h('li', { class: 't-list-empty' }, h('strong', {}, msg[0]), msg[1]));
    return;
  }
  ul.replaceChildren(...list.map((l) => {
    const sc = scoreOf(l);
    const spoken = [
      [l.name || 'Unknown', l.company].filter(Boolean).join(', '),
      stageName(l.status),
      `Lead score ${sc.score}, ${BAND_LABEL[sc.band].toLowerCase()}`,
      termChips(l).join(', ') || null,
      flagChips(l, sc.details).join(', ') || null,
      notSent(l) ? 'Quote saved, not sent' : null,
      hasDraft(l.id) ? 'Draft kept' : null,
      boss() ? LINE_LABEL[lineOf(l)] : null,
      l.assignee ? (isMine(l) ? 'Accepted by you' : `Held by ${l.assignee.name}`) : boss() && OPEN.includes(l.status) ? 'Not handed out' : null,
      l.files?.length ? `${l.files.length} file${l.files.length === 1 ? '' : 's'}` : null,
      fromWebsite(l) ? cameChip(l) : SOURCE_LABEL[sourceOf(l)],
      `Received ${timeAgo(l.createdAt)}`,
    ].filter(Boolean).join('. ');
    const btn = h('button', { type: 'button', class: 't-row', 'data-id': l.id, 'aria-label': spoken, 'aria-current': l.id === selectedId ? 'true' : null, onclick: (e) => { tab = 'enquiry'; select(l.id, { focus: true, scroll: true, event: e }); } },
      h('span', { class: 't-row-top' },
        h('strong', {}, l.name || 'Unknown'),
        h('time', { datetime: l.createdAt, title: formatDate(l.createdAt) }, timeAgo(l.createdAt))),
      h('span', { class: 't-row-sub' },
        // for a manager the line leads the second line, as it can also filter by it
        boss() ? h('b', { class: `t-line-${lineOf(l)}` }, LINE_LABEL[lineOf(l)]) : null,
        `${boss() ? ', ' : ''}${[l.company, l.product && !/^(Agricultural products|Packaging)$/i.test(l.product) ? l.product : null].filter(Boolean).join(', ') || l.email || ''}`),
      h('span', { class: 't-row-meta' },
        h('span', { class: `a-tag stage-${l.status}` }, stageName(l.status)),
        h('span', { class: `a-score ${sc.band}`, title: `${BAND_LABEL[sc.band]}. ${scoreReasons(sc).join(', ')}` }, scoreLabel(sc), h('span', { class: 'sr-only' }, ` out of 100, ${BAND_LABEL[sc.band]}`)),
        ...termChips(l).slice(0, 2).map((c) => h('span', { class: 't-chip' }, c)),
        ...flagChips(l, sc.details).map((c) => h('span', { class: 't-chip t-flag' }, c)),
        notSent(l) ? h('span', { class: 't-chip t-flag' }, 'Quote saved, not sent') : null,
        hasDraft(l.id) ? h('span', { class: 't-chip t-draft' }, 'Draft') : null,
        fromWebsite(l) ? (cameChip(l) ? h('span', { class: 't-chip t-came' }, cameChip(l)) : null) : h('span', { class: 't-chip' }, SOURCE_LABEL[sourceOf(l)]),
        waitingForUs(l) ? h('span', { class: 't-chip t-flag' }, 'Waiting for us') : null,
        l.assignee ? h('span', { class: 't-owner' }, isMine(l) ? 'You' : l.assignee.name) : null,
        l.files?.length ? h('span', { class: 't-files' }, `${l.files.length} file${l.files.length === 1 ? '' : 's'}`) : null,
        l.design ? h('span', { class: 't-files' }, 'Studio design') : null,
        bundleCount(l) ? h('span', { class: 't-files' }, `Packing list, ${bundleCount(l)}`) : null));
    // the manager ticks several and hands them out at once (WO-13)
    const pick = boss() ? h('label', { class: 't-pick' }, OPEN.includes(l.status) ? h('input', { type: 'checkbox', checked: picked.has(l.id) || null, 'aria-label': `Tick ${l.name || 'this enquiry'} to hand out`, onchange: (e) => { if (e.target.checked) picked.add(l.id); else picked.delete(l.id); renderBulk(filtered()); } }) : null) : null;
    return h('li', { class: [waiting(l) ? 'is-new' : '', boss() ? 't-pickable' : ''].filter(Boolean).join(' '), 'data-focus-scope': `row-${l.id}` }, pick, btn);
  }), ...(also ? [also] : []));
}

/** "Start here" for a new colleague (SX-9): four steps that tick themselves off. */
function renderStart() {
  const box = $('#startHere');
  if (!box) return;
  const me = session.user?.id, st = startState(me);
  const done = startDone(all, me, st.followups);
  if (boss() || !me || !showStart({ since: session.user.since, done, hidden: st.hidden })) { box.hidden = true; return; }
  const n = START_STEPS.filter(([k]) => done[k]).length;
  box.replaceChildren(
    h('div', { class: 't-start-head' }, h('h2', { id: 'startHereTitle' }, 'Start here'), h('span', {}, `${n} of ${START_STEPS.length} done`)),
    h('ol', { class: 't-start-steps' }, ...START_STEPS.map(([k, title, text]) => h('li', { class: done[k] ? 'is-done' : null },
      h('span', { class: 't-start-tick', 'aria-hidden': 'true' }, done[k] ? '\u2713' : ''),
      h('span', {}, h('strong', {}, title), h('span', { class: 'sr-only' }, done[k] ? ', done.' : ', not done yet.'), ` ${text}`)))),
    h('p', { class: 't-start-foot' }, 'Everything else is under Help in the menu. ',
      h('a', { href: '#help' }, 'Open Help'),
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => { hideStart(me); box.hidden = true; $('#inboxSearch')?.focus(); } }, 'Hide this list')));
  box.hidden = false;
}

const panes = () => $('[data-view="inbox"] .t-inbox');
function select(id, { focus, scroll, event, push = true } = {}) {
  selectedId = id;
  renderList();
  renderDetail();
  writeUrl();
  // on a phone the enquiry takes the screen, with a way back to the list
  if (push) panes().classList.add('is-detail');
  const d = $('#leadDetail');
  if (scroll && push && matchMedia('(max-width: 760px)').matches) scrollTo({ top: 0, behavior: scrollBehavior(event) });
  if (focus) { const hd = $('h2', d); if (hd) { hd.tabIndex = -1; hd.focus({ preventScroll: true }); } }
}
function back() {
  panes().classList.remove('is-detail');
  const row = $(`#inboxList .t-row[data-id="${CSS.escape(selectedId || '')}"]`);
  if (row) { row.focus({ preventScroll: true }); row.scrollIntoView({ block: 'center' }); }
}

/* ---------- detail ---------- */
async function update(lead, body, ok) {
  try {
    const r = await api(`/api/team/inquiries/${encodeURIComponent(lead.id)}`, { method: 'POST', body });
    replace(r.inquiry);
    if (ok) toast(`${ok}${notTold(r.told)}`, notTold(r.told) ? 'error' : undefined);
    return r.inquiry;
  } catch (e) {
    if (e.status === 409) { toast(e.message, 'error'); load(true); } else toast(e.message, 'error');
    return null;
  }
}
/* ---------- moving work (WO-13) ---------- */
const picked = new Set();
/** "12 ticked. Hand 12 to [Abebe: 8 open, 2 late] [Hand 12]" above the manager's list. */
function renderBulk(list) {
  const bar = $('#inboxBulk');
  if (!bar) return;
  for (const id of [...picked]) if (!all.some((l) => l.id === id && OPEN.includes(l.status))) picked.delete(id);
  const shown = list.filter((l) => OPEN.includes(l.status));
  bar.hidden = !shown.length && !picked.size;
  if (!picked.size) {
    bar.replaceChildren(h('span', { class: 'a-note' }, 'Tick enquiries to hand several out at once.'),
      h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => { shown.forEach((l) => picked.add(l.id)); renderList(); } }, `Tick all ${shown.length} shown`));
    return;
  }
  const n = picked.size;
  const sel = h('select', { class: 'input', id: 'inboxBulkTo' }, h('option', { value: '' }, 'Choose who'),
    ...['agri', 'pack'].filter((line) => teamOf(line).length).map((line) => h('optgroup', { label: LINE_LABEL[line] }, teamOf(line).map((m) => h('option', { value: m.id }, loadName(m, all))))),
    h('option', { value: 'none' }, 'Back to nobody (To accept)'));
  bar.replaceChildren(h('strong', {}, `${n} ticked`),
    h('label', { class: 't-bulk-to', for: 'inboxBulkTo' }, `Hand ${n} to`), sel,
    h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: (e) => handOut(sel.value, e.currentTarget) }, `Hand ${n}`),
    h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => { picked.clear(); renderList(); } }, 'Clear'));
}
const SKIP_WORDS = { line: (k) => `${k} ${k === 1 ? 'is' : 'are'} on the other line and stayed`, closed: (k) => `${k} closed`, same: (k) => `${k} already with them`, gone: (k) => `${k} no longer there` };
async function handOut(to, button) {
  if (!to) { toast('Choose who takes them.', 'error'); return $('#inboxBulkTo')?.focus(); }
  if (button) button.disabled = true;
  try {
    const r = await api('/api/team/hand-out', { method: 'POST', body: { ids: [...picked], to } });
    for (const rec of r.inquiries) { putLead(rec); const i = all.findIndex((x) => x.id === rec.id); if (i >= 0) all[i] = rec; }
    picked.clear();
    const why = Object.entries(r.skipped.reduce((m, s) => ({ ...m, [s.why]: (m[s.why] || 0) + 1 }), {})).map(([k, c]) => SKIP_WORDS[k]?.(c) || `${c} skipped`);
    const name = to === 'none' ? 'To accept' : session.members.find((m) => m.id === to)?.name || 'them';
    setCounts(); renderKpis(); renderList(); if (selectedId) renderDetail();
    toast(`${r.done} handed to ${name}.${why.length ? ` ${why.join(', ')}.` : ''}${notTold(r.told)}`, r.done && !notTold(r.told) ? 'ok' : 'error');
  } catch (e) { toast(e.message, 'error'); if (button) button.disabled = false; }
}
/** The stand-in takes over while the holder is away. */
async function takeOver(l) {
  try { const r = await api(`/api/team/inquiries/${encodeURIComponent(l.id)}/take-over`, { method: 'POST', body: {} }); replace(r.inquiry); toast(`It is yours now, while ${l.assignee.name} is away.`); }
  catch (e) { toast(e.message, 'error'); if (e.status === 409) load(true); }
}
// whether the email about it went out, as the server says (SEC-24)
const MOVE_TOLD = {
  sent: () => ', and they were told by email.',
  often: () => '. They had three emails about it in the last hour, so no new one went out.',
  limit: () => '. No email went out: your moves have written to colleagues very often in the last hour. Tell them yourself.',
  none: (team) => `. The email to them did not go out: tell the ${team} team yourself.`,
};
/** "Move to packaging": the other team's To accept, with everything on it. */
async function moveLine(l, to) {
  const ok = await confirmDialog({ title: `Move to ${LINE_NAME[to]}?`, body: `${l.map ? `Its map is put aside, because the ${LINE_NAME[to]} steps are different: they start, and what was done stays in the timeline. ` : ''}It lands in the ${LINE_NAME[to]} team's To accept with its files, notes, reference and arrival time, and that team is told by email.${boss() ? '' : ' It leaves your inbox.'}`, confirm: `Move to ${LINE_NAME[to]}` });
  if (!ok) return;
  try {
    const r = await api(`/api/team/inquiries/${encodeURIComponent(l.id)}/move`, { method: 'POST', body: { to, ...(l.map && { map: 'aside' }) } });
    if (r.inquiry) replace(r.inquiry);
    else gone(l.id);
    toast(`Moved to ${LINE_NAME[to]}. It is in the ${LINE_NAME[to]} team's To accept${MOVE_TOLD[r.told]?.(LINE_NAME[to]) || '.'}`, r.told === 'none' ? 'error' : undefined);
  } catch (e) { toast(e.message, 'error'); if (e.data?.inquiry) replace(e.data.inquiry); } // a map that started in the meantime: asked again, with it
}

/** "Undo" after a change of stage (SX-12): back exactly as it was, if nothing else happened since. */
export async function undo(rec, was) {
  try { const r = await api(`/api/team/inquiries/${encodeURIComponent(rec.id)}/undo`, { method: 'POST', body: {} }); replace(r.inquiry); toast(`Back to ${stageName(was)}.`); }
  catch (e) { toast(e.message, 'error'); }
}
/** It went to the other team: out of this list, and closed when it was open. */
export function gone(id) {
  all = all.filter((x) => x.id !== id); dropLead(id);
  if (selectedId === id) selectedId = null;
  setCounts(); renderKpis(); renderList(); renderDetail(); writeUrl();
}
export function replace(rec) {
  putLead(rec); forgetDrafts(rec.id);
  const i = all.findIndex((x) => x.id === rec.id);
  if (i >= 0) all[i] = rec; else all.unshift(rec);
  const focus = captureFocus();
  setCounts(); renderKpis(); renderList();
  if (selectedId === rec.id) renderDetail();
  restoreFocus(focus);
}

const bytes = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** The two sides of an enquiry: the enquiry itself, and its map (WO-39). */
function tabBar(l) {
  const pick = (value, words) => h('label', {}, h('input', { type: 'radio', name: 'leadTab', value, checked: tab === value || null, onchange: () => { tab = value; renderDetail(); renderList(); writeUrl(); $(`#leadDetail input[name="leadTab"][value="${value}"]`)?.focus({ preventScroll: true }); } }), h('span', {}, words));
  return h('div', { class: 'a-seg t-lead-tabs', role: 'radiogroup', 'aria-label': 'Show', 'data-focus-scope': `tabs-${l.id}` }, pick('enquiry', 'Enquiry'), pick('map', tabWords(l)));
}
function renderDetail() {
  const box = $('#leadDetail');
  const l = all.find((x) => x.id === selectedId);
  // the map takes the width of the screen: the list and its filters step aside (request-map.css)
  $('[data-view="inbox"]').classList.toggle('is-map', !!l && tab === 'map');
  if (!l) { leaveDraft(box); panes().classList.remove('is-detail'); box.replaceChildren(h('div', { class: 'a-empty' }, h('strong', {}, 'Choose an enquiry'), 'Its details, files and reply tools open here. Arrow keys move through the list.')); return; }
  if (tab === 'map') { leaveDraft(box); box.replaceChildren(backButton('Inbox', back), tabBar(l), ...mapTab(l, { all, onChange: replace, onGone: gone, fileBlob })); return; }
  // keep what someone is typing when the enquiry re-renders after an action
  const keep = captureDrafts(box, l.id);
  const sc = scoreOf(l), d = sc.details, flags = flagChips(l, d);
  const key = scoreKey(l, sc);
  const who = l.name || 'this buyer';
  const mine = isMine(l);
  const past = historyOf(l, all, session.user?.id);

  // WO-13: nobody holds it but the buyer was spoken to; the holder is away; the stand-in may take over
  const open = OPEN.includes(l.status), spoken = firstContactAt(l) !== null;
  const away = l.assignee && awayOf(l.assignee.id), standIn = !!away && !mine && away.standIn === session.user?.id;
  const btn = (text, onclick, cls = 'btn btn-ghost btn-sm') => h('button', { class: cls, type: 'button', onclick }, text);
  const other = lineOf(l) === 'pack' ? 'agri' : 'pack';
  const ownerBar = h('div', { class: 't-owner-bar', 'data-focus-scope': `owner-${l.id}` },
    !l.assignee && open && !boss()
      ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => update(l, { assign: 'me' }, `You accepted the enquiry from ${who}.`) }, 'Accept this enquiry')
      : h('p', { class: 'a-note' }, l.assignee ? (mine ? (boss() ? 'You hold this enquiry.' : 'You accepted this enquiry.') : `Held by ${l.assignee.name}${away ? `, away until ${awayDay(away.until)}` : ''}.`) : !open ? 'Closed.' : spoken ? 'Nobody has it.' : 'Not handed out yet.'),
    !l.assignee && open && spoken && !boss() ? h('p', { class: 'a-note' }, 'Nobody has it. The buyer was spoken to before: read the timeline first.') : null,
    standIn && open ? btn(`Take over from ${l.assignee.name}`, () => takeOver(l), 'btn btn-primary btn-sm') : null,
    boss() && open && !mine ? btn('I will take this one', () => update(l, { assign: 'me' }, 'You hold this enquiry now.')) : null,
    mine || (boss() && l.assignee) ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: async () => {
      const ok = await confirmDialog({ title: 'Release this enquiry?', body: spoken ? `It goes back to To accept so someone else on the ${LINE_NAME[lineOf(l)]} team can take it. It keeps its stage, and the card says "Nobody has it".` : `It goes back to New and To accept, as nobody has spoken to the buyer yet, so someone else on the ${LINE_NAME[lineOf(l)]} team can take it.`, confirm: 'Release' });
      if (ok) update(l, { assign: 'none' }, 'Released. It is back in To accept.');
    } }, 'Release') : null,
    (mine || boss()) && open ? btn(`Move to ${LINE_NAME[other]}`, () => moveLine(l, other)) : null,
    boss() ? assignSelect(l, past?.people) : null,
    (() => {
      const stage = confirmSelect({ options: STAGES.map((s) => [s.id, s.label]), value: l.status, label: `Stage for ${who}`, onConfirm: async (v) => { const body = await closing(l, v); const rec = body && await update(l, body); if (rec) toast(`Moved to ${stageName(v)}.`, 'ok', { action: ['Undo', () => undo(rec, l.status)] }); return rec; } });
      return h('div', { class: 't-stage' }, h('label', { class: 'a-stage' }, 'Stage', stage.select), stage.button);
    })());

  const facts = h('dl', { class: 't-facts' },
    fact('Reference', referenceOf(l)),
    fact('Email', l.email ? h('a', { href: `mailto:${l.email}` }, l.email) : 'Not given'),
    fact('Phone', l.phone ? phoneFact(l, d.market) : 'Not given'),
    fact('Asked about', l.product || 'Not specified'),
    d.market ? fact('Market', `${d.market.name}, from the ${d.market.from}`) : null,
    d.port ? fact(isPack(l) ? 'Delivery' : 'Destination port', d.port) : null,
    d.volume ? fact(isPack(l) ? 'Quantity' : 'Volume', d.volume) : null,
    d.incoterm ? fact('Incoterm', d.incoterm === 'Other' ? 'Another term (see the message)' : d.incoterm) : null,
    d.window ? fact('Shipment window', d.window) : null,
    l.sample === true ? fact('Sample', 'Would like a sample first (tick box on the form)') : null,
    fromWebsite(l) ? (l.came ? fact('What brought them', cameText(l) || 'Direct: typed in, a bookmark, or an app that hides the link') : null) : fact('How they reached us', SOURCE_LABEL[sourceOf(l)]),
    fact(l.addedBy ? 'Contacted us' : 'Received', `${formatDate(l.createdAt)}, ${timeAgo(l.createdAt)}`));

  const parts = [
    backButton('Inbox', back),
    tabBar(l),
    h('header', { class: 't-detail-head', 'data-focus-scope': `head-${l.id}` },
      h('div', {},
        h('h2', {}, l.name || 'Unknown'),
        h('p', {}, [l.company, l.email].filter(Boolean).join(', ')),
        termChips(l).length || flags.length ? h('p', { class: 't-chips', 'aria-label': 'What the buyer asked for' }, ...[l.product && !GENERIC.test(l.product) ? l.product : null, ...termChips(l)].filter(Boolean).map((c) => h('span', { class: 't-chip' }, c)), ...flags.map((c) => h('span', { class: 't-chip t-flag' }, c))) : null),
      h('div', { class: 'a-lead-meta' },
        boss() ? h('span', { class: `a-tag ${lineOf(l)}` }, LINE_LABEL[lineOf(l)]) : null,
        h('span', { class: `a-tag stage-${l.status}` }, stageName(l.status)),
        fromWebsite(l) ? (cameChip(l) ? h('span', { class: 'a-tag t-source t-came' }, cameChip(l)) : null) : h('span', { class: 'a-tag t-source' }, SOURCE_LABEL[sourceOf(l)]),
        waitingForUs(l) ? h('span', { class: 'a-tag warn' }, 'Waiting for us') : null,
        notSent(l) ? h('span', { class: 'a-tag warn' }, 'Quote saved, not sent') : null,
        key.button, key.pop,
        l.emailed === false ? h('span', { class: 'a-tag warn', title: 'The notification email failed. The enquiry is safe here.' }, 'Notification not delivered') : null)),
    ...(addressSeemsWrong(l) ? [h('p', { class: 't-mail-note' }, l.phone ? 'The buyer\'s address seems wrong, call them.' : 'The buyer\'s address seems wrong, and they left no phone number.')] : []),
    ...(past?.nameOnly ? [h('p', { class: 't-mail-note' }, NAME_ONLY)] : []),
    ...(past ? [h('p', { class: 'a-note t-past' }, past.talking ? h('strong', {}, `${past.talking.name} is already talking to this buyer. `) : null, past.earlier ? `${historyLine(past, session.user?.id)} ` : null, h('a', { href: `#buyers?b=${encodeURIComponent(past.key)}`, 'aria-label': past.earlier ? 'See all enquiries from this buyer' : 'See the earlier enquiries with this company name' }, past.earlier ? 'See all' : 'See the earlier enquiries'))] : []),
    ownerBar,
    nextStepLine(l),
    (() => { const n = nextOf(l); return n ? h('p', { class: 't-follow-next' }, h('strong', {}, 'Follow-up: '), n) : null; })(),
    jumpBar(l),
    ...(['won', 'lost'].includes(l.status) ? [section(stageName(l.status), outcomePanel(l, { onChange: replace }))] : []),
    section('Buyer', facts, h('div', { class: 'a-actions' }, h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => editDetails(l) }, 'Edit details')),
      h('details', { class: 't-why' }, h('summary', {}, `Why the lead scores ${sc.score}`),
        h('ul', { class: 'a-why' }, sc.checks.map((c) => h('li', { class: c.ok ? '' : 'miss' }, h('span', { class: 'pts' }, pointsOf(c)), c.label))))),
    section('Message', h('p', { class: 'a-lead-msg' }, String(l.message || '').trim() || 'No message.')),
  ];
  if (bundleCount(l)) parts.push(section('Packing list', bundleTable(l)));
  if (l.design) parts.push(section('Design from the studio', designSummary(l)));
  if (isPack(l) || l.files?.length) parts.push(section('Files', filesPanel(l)));
  if (keep.restored) parts.push(h('div', { class: 't-draft-note', role: 'status', 'data-focus-scope': `draft-${l.id}` },
    h('p', {}, `What you were writing here is back, kept on this device since ${formatDate(keep.restored)}: ${['reply', 'quote', 'log'].filter((k) => keep[k]).map((k) => ({ reply: 'the email', quote: 'the quote', log: 'the note' }[k])).join(', ')}.`),
    h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: async () => {
      if (!(await confirmDialog({ title: 'Clear what you were writing?', body: 'The email, quote and note written here and not sent are cleared on this device.', confirm: 'Clear it' }))) return;
      dropDraft(l.id); delete box.dataset.lead; renderList(); renderDetail();
    } }, 'Clear it')));
  const made = prepared?.id === l.id ? prepared.quote : null; // a quote the AI worker prepared, on its way into the form
  prepared = null;
  parts.push(
    aiBox(l, { onChange: (rec) => (rec ? replace(rec) : gone(l.id)), use: (d) => useDraft(l, d) }),
    section('Reply by email', composer(l, { onSent: (rec) => (rec ? replace(rec) : gone(l.id)), draft: keep.reply })),
    section('Quote', quoteBar(l, { onChange: replace, onSend: () => openReply(l), onPrint: () => printQuote(l, l.quote), onVat: CLOSED.includes(l.status) ? null : openVat }), quoteBuilder(l, { onSaved: replace, onSend: openReply, draft: made || keep.quote, typed: made ? true : keep.quoteTyped })),
    section('Log a call, message or note', logForm(l, keep.log)),
    section('Timeline', timeline(l)),
  );
  if (boss()) parts.push(h('div', { class: 't-section a-danger-zone', 'data-focus-scope': `foot-${l.id}` },
    h('button', { class: 'btn btn-danger-quiet btn-sm', type: 'button', onclick: () => remove(l) }, 'Delete enquiry'),
    h('span', { class: 'a-note' }, 'Removes it and its files for good. Mark it Lost or Archived to keep it.')));
  box.replaceChildren(...parts.filter(Boolean)); // replaceChildren writes "null" for a part that is not there
}

/** What was promised, and by when: the enquiry's next step (WO-14, WO-11). */
function nextStepLine(l) {
  const s = l.nextStep;
  if (!OPEN.includes(l.status)) return null;
  const btn = (text, onclick) => h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick }, text);
  if (!s?.on) return h('div', { class: 't-next-step is-empty' }, btn('Set a next step', () => setNextStep(l)));
  const day = staffDate(`${s.on}T09:00:00Z`, { weekday: true, year: false }); // "Tue 4 Aug", the one date style
  return h('div', { class: 't-next-step' }, h('p', {}, h('strong', {}, 'Next step: '), `${s.text || 'Get back to the client'}, by ${day}${s.by?.name ? ` (${s.by.id === session.user?.id ? 'you' : s.by.name})` : ''}.`),
    h('div', { class: 'a-actions' }, btn('Done', () => stepPost(l, { done: true }, 'Done. It is off Follow-ups.')), btn('Change', () => setNextStep(l))));
}
/* ---------- a draft of the AI worker, into the form it belongs to (WO-37) ---------- */
let prepared = null;
const toForm = (el) => el?.closest('section').scrollIntoView({ block: 'start', behavior: scrollBehavior() });
async function useDraft(l, d) {
  const box = $('#leadDetail');
  if (d.task === 'documents') { tab = 'map'; renderDetail(); renderList(); writeUrl(); return $('#leadDetail input[name="leadTab"]:checked')?.focus(); }
  if (d.task === 'follow-up') return setNextStep(l, d);
  if (d.task === 'first-answer') { const form = box.querySelector('[data-compose]'); toForm(form); return form?.__ai(d); }
  if (d.task === 'sort') { const form = box.querySelector('[data-log]'); toForm(form); return form?.__ai(d); }
  const open = box.querySelector('[data-quote]');
  if (open?.dataset.typed === '1' && !(await confirmDialog({ title: 'Replace your quote?', body: 'The draft replaces what you have filled in so far.', confirm: 'Replace' }))) return;
  prepared = { id: l.id, quote: { ...defaults(l), currency: d.quote.currency, items: d.quote.items, vat: '', ai: d.id } };
  renderDetail();
  const form = box.querySelector('[data-quote]');
  toForm(form); form?.querySelector('[name=qty]')?.focus({ preventScroll: true });
}
async function setNextStep(l, from = null) {
  const text = h('input', { class: 'input', name: 'text', maxlength: '200', autocomplete: 'off', value: from?.text || l.nextStep?.text || '', placeholder: 'Send the price, call back, send a sample' });
  const on = h('input', { class: 'input', name: 'on', type: 'date', min: dayKey(), value: from?.on || l.nextStep?.on || dayKey() });
  const body = await askDialog({ title: 'Next step', body: 'It shows in Follow-ups on its day; until then the usual reminders wait.', fields: [h('label', { class: 'a-field' }, h('span', {}, 'What'), text), h('label', { class: 'a-field' }, h('span', {}, 'By'), on)], confirm: 'Save the next step',
    read: () => { if (!text.value.trim()) throw new Error('Write the next step in a line.'); if (!on.value) throw new Error('Choose the day.'); return { text: text.value, on: on.value }; } });
  if (body) stepPost(l, from ? { ...body, draft: from.id } : body, 'Next step saved.');
}
async function stepPost(l, body, ok) {
  try { const r = await api(`/api/team/inquiries/${encodeURIComponent(l.id)}/next-step`, { method: 'POST', body }); replace(r.inquiry); toast(ok); }
  catch (e) { toast(e.message, 'error'); }
}

/** "Edit details" (SX-5): a name or number taken on the phone, corrected; the timeline says what changed. */
async function editDetails(l) {
  const box = (label, name, value, attrs = {}) => h('label', { class: 'a-field' }, h('span', {}, label), h('input', { class: 'input', name, value: value || '', autocomplete: 'off', ...attrs }));
  const fields = [box('Name', 'name', l.name, { maxlength: '100' }), box('Company', 'company', l.company, { maxlength: '100' }), box('Phone', 'phone', l.phone, { type: 'tel', inputmode: 'tel', maxlength: '40' }), box('Email', 'email', l.email, { type: 'email', inputmode: 'email', maxlength: '200' }), box('Quantity', 'quantity', l.quantity || detailsOfQuantity(l), { maxlength: '60' })];
  const value = (n) => fields.map((f) => f.querySelector('input')).find((i) => i.name === n).value.trim();
  const next = await askDialog({ title: `Edit details: ${l.name || 'this client'}`, body: 'What you change is written in the timeline, with what it was.', fields, confirm: 'Save details',
    read: () => { if (!value('phone') && !value('email')) throw new Error('Keep a phone number or an email address: one is enough.'); return Object.fromEntries(['name', 'company', 'phone', 'email', 'quantity'].map((k) => [k, value(k)])); } });
  if (!next) return;
  if (next.quantity === (l.quantity || detailsOfQuantity(l))) delete next.quantity; // the quantity read from the message stays read from it
  try {
    const r = await api(`/api/team/inquiries/${encodeURIComponent(l.id)}/details`, { method: 'POST', body: next });
    replace(r.inquiry); toast(r.unchanged ? 'Nothing changed.' : 'Details saved. The timeline says what changed.');
  } catch (e) { toast(e.message, 'error'); }
}
const detailsOfQuantity = (l) => scoreOf(l).details.volume || '';

/** "Save and send": the reply opens with the quote in it, ready to be read through and sent. */
function openReply(rec) {
  replace(rec);
  const form = $('#leadDetail [data-compose]');
  if (selectedId !== rec.id || !form) return;
  form.__quote();
  form.closest('section').scrollIntoView({ block: 'start', behavior: scrollBehavior() });
}
/** "Choose about VAT" on a draft: the quote form opens at that question. */
function openVat() {
  const form = $('#leadDetail [data-quote]');
  if (!form) return;
  form.open = true;
  const first = [...form.querySelectorAll('[name=vat]')].find((i) => !i.disabled);
  first?.closest('fieldset').scrollIntoView({ block: 'center', behavior: scrollBehavior() });
  first?.focus({ preventScroll: true });
}
const notSent = (l) => OPEN.includes(l.status) && !!unsentQuote(l);

/** What is written in the open enquiry's forms, word for word. */
function domDrafts(box) {
  const val = (sel) => box.querySelector(sel)?.value;
  return {
    reply: box.querySelector('[data-compose]') ? { subject: val('[data-compose] [name=subject]'), body: val('[data-compose] [name=body]'), fromTemplate: box.querySelector('[data-compose] [name=body]').dataset.fromTemplate, quotePdf: box.querySelector('[data-compose] [name=quotePdf]')?.checked, ...(box.querySelector('[data-compose]').dataset.ai && { ai: box.querySelector('[data-compose]').dataset.ai }) } : null,
    quote: box.querySelector('[data-quote]')?.__draft?.() || null,
    quoteTyped: box.querySelector('[data-quote]')?.dataset.typed === '1',
    log: { type: val('[data-log] [name=type]'), text: val('[data-log] [name=text]'), ...(box.querySelector('[data-log]')?.dataset.ai && { ai: box.querySelector('[data-log]').dataset.ai }) },
  };
}
const hasForms = (box) => !!box.querySelector('[data-compose], [data-log]');
/** Leaving an enquiry: what was written in it is kept on this device (SX-2). */
function leaveDraft(box) {
  if (box.dataset.lead && hasForms(box)) keepDraft(box.dataset.lead, domDrafts(box));
  delete box.dataset.lead;
}
// the same enquiry drawn again keeps what is on screen; another one brings back what was kept for it
function captureDrafts(box, id) {
  if (box.dataset.lead !== id) {
    leaveDraft(box);
    box.dataset.lead = id;
    const kept = draftOf(id);
    return kept ? { ...kept, restored: kept.at } : {};
  }
  const now = domDrafts(box);
  if (keepDraft(id, now)) queueMicrotask(renderList); // sent or saved: what was kept goes, and so does "Draft"
  return now;
}

const fact = (k, v) => h('div', {}, h('dt', {}, k), h('dd', {}, v));
// "From: Telegram, paper-bags-jan" (WO-17): what brought the visitor to the website that day, when it says something
const cameChip = (l) => { const t = cameText(l); return t && `From: ${t}`; };

const theirTime = (cc) => `Their time now: ${timeThere(cc)}`;
// the number as the buyer typed it, the links as it is dialled, and what time it is there
function phoneFact(l, market) {
  const p = phoneLinks(l), clock = market && timeThere(market.cc);
  return h('span', { class: 't-phone' },
    h('span', { class: 't-inline' }, p ? h('a', { href: p.tel }, l.phone) : l.phone, p?.chat ? h('a', { class: 'btn btn-ghost btn-sm', href: p.chat, target: '_blank', rel: 'noopener' }, 'WhatsApp') : null),
    p?.local || clock ? h('span', { class: 'a-note' }, p?.local ? `Opens as ${spacedPhone(p.e164)}. ` : null, clock ? h('span', { 'data-time-in': market.cc }, theirTime(market.cc)) : null) : null);
}

// "Score 90" opens its key: what the buyer gave, what is missing, and what the bands mean
function scoreKey(l, sc) {
  const id = `scoreWhy-${l.id}`;
  const button = h('button', { type: 'button', class: `a-score ${sc.band} t-score-btn`, popovertarget: id, 'aria-label': `${scoreLabel(sc)} out of 100, ${BAND_LABEL[sc.band]}. Show why` }, scoreLabel(sc));
  const pop = h('div', { id, popover: 'auto', class: 't-score-pop', role: 'dialog', 'aria-label': `Why the lead scores ${sc.score}` },
    h('p', { class: 't-score-pop-head' }, `${scoreLabel(sc)}, ${BAND_LABEL[sc.band].toLowerCase()}`),
    h('ul', { class: 'a-why' }, sc.checks.map((c) => h('li', { class: c.ok ? '' : 'miss' }, h('span', { class: 'pts' }, pointsOf(c)), c.label))),
    h('p', { class: 't-score-pop-key' }, BAND_KEY));
  // opens under the button, kept on screen (the popover itself sits in the top layer)
  pop.addEventListener('toggle', (e) => {
    if (e.newState !== 'open') return;
    const r = button.getBoundingClientRect(), w = pop.offsetWidth, hh = pop.offsetHeight;
    pop.style.left = `${Math.max(8, Math.min(r.right - w, innerWidth - w - 8))}px`;
    pop.style.top = `${r.bottom + 6 + hh > innerHeight - 8 ? Math.max(8, r.top - hh - 6) : r.bottom + 6}px`;
  });
  return { button, pop };
}
const secId = (title) => `sec-${title.toLowerCase().replace(/[^a-z]+/g, '-')}`;
function jumpBar(l) {
  const targets = [
    ['Reply', 'Reply by email', '[data-compose] [name=body]'],
    ['Quote', 'Quote', '.t-quote > summary'],
    ...(isPack(l) || l.files?.length ? [['Files', 'Files', null]] : []),
    ['Log contact', 'Log a call, message or note', '[data-log] [name=text]'],
    ['Timeline', 'Timeline', null],
  ];
  return h('nav', { class: 't-jump', 'aria-label': 'Jump to', 'data-focus-scope': `jump-${l.id}` }, targets.map(([label, title, focusSel]) => h('button', {
    class: 'btn btn-ghost btn-sm', type: 'button',
    onclick: (event) => {
      const sec = document.getElementById(secId(title))?.closest('section');
      if (!sec) return;
      if (title === 'Quote') { const d = sec.querySelector('details'); if (d) d.open = true; }
      sec.scrollIntoView({ block: 'start', behavior: scrollBehavior(event) });
      const target = (focusSel && sec.querySelector(focusSel)) || sec.querySelector('h3');
      if (target) { if (target.tagName === 'H3') target.tabIndex = -1; target.focus({ preventScroll: true }); }
    },
  }, label)));
}
function section(title, ...children) {
  const id = secId(title);
  return h('section', { class: 't-section', 'aria-labelledby': id, 'data-focus-scope': `${id}-${selectedId}` }, h('h3', { id }, title), ...children);
}

function assignSelect(l, known = []) {
  // whoever already worked with this buyer comes first
  const rank = (m) => (known.includes(m.id) ? known.indexOf(m.id) : known.length);
  const members = [...teamOf(lineOf(l))].sort((a, b) => rank(a) - rank(b));
  if (!members.length) return h('p', { class: 'a-note' }, `No one is on the ${LINE_NAME[lineOf(l)]} team yet. Ask the site administrator to add someone.`);
  const hand = confirmSelect({
    // "Abebe: 8 open, 2 late, away until 12 January (knows this buyer)" (WO-13)
    options: [['', `Hand to someone in ${LINE_NAME[lineOf(l)]}`], ...members.map((m) => [m.id, `${loadName(m, all)}${known.includes(m.id) ? ' (knows this buyer)' : ''}`])],
    value: l.assignee?.id || '', label: 'Hand this enquiry to', verb: 'Hand',
    onConfirm: (v) => update(l, { assign: v }, `Handed to ${members.find((m) => m.id === v)?.name || 'them'}.`),
  });
  return h('div', { class: 't-stage' }, hand.select, hand.button);
}

/** The owner filter: everyone who can hold an enquiry, by team. */
function fillOwners() {
  const sel = $('#inboxOwner');
  const group = (line) => {
    const people = teamOf(line);
    return people.length ? h('optgroup', { label: LINE_LABEL[line] }, people.map((m) => h('option', { value: m.id }, m.name))) : null;
  };
  sel.replaceChildren(h('option', { value: '' }, 'Anyone'), h('option', { value: 'none' }, 'Nobody yet'), ...[group('agri'), group('pack')].filter(Boolean));
}

async function remove(l) {
  const ok = await confirmDialog({ title: 'Delete this enquiry?', body: `The enquiry from ${l.name || 'this visitor'} and its files are removed for good. Mark it Lost or Archived instead if you may need it later.` });
  if (!ok) return;
  try {
    await api(`/api/team/inquiries/${encodeURIComponent(l.id)}`, { method: 'DELETE' });
    // the next enquiry in the list takes its place, as in Mail
    const ids = $$('#inboxList .t-row').map((b) => b.dataset.id);
    const at = ids.indexOf(l.id);
    all = all.filter((x) => x.id !== l.id);
    dropLead(l.id);
    selectedId = ids[at + 1] || ids[at - 1] || null;
    setCounts(); renderKpis(); renderList(); renderDetail(); writeUrl();
    const next = selectedId && $(`#inboxList .t-row[data-id="${CSS.escape(selectedId)}"]`);
    (next || $('#inboxSearch')).focus({ preventScroll: true });
    toast('Enquiry deleted.');
  } catch (e) { toast(e.message, 'error'); }
}

/** The enquiries in view, as a spreadsheet. */
function csv() {
  const rows = filtered();
  if (!rows.length) return toast('There are no enquiries in this view to download.', 'error');
  const cols = [['createdAt', 'Date'], ['status', 'Stage'], ['line', 'Business line'], ['owner', 'Handled by'], ['product', 'Product'], ['score', 'Lead score'], ['market', 'Market'], ['port', 'Destination port'], ['volume', 'Volume'], ['incoterm', 'Incoterm'], ['window', 'Shipment window'], ['sample', 'Sample'], ['contacted', 'Buyer contacted after (hours)'], ['taken', 'Taken after (hours)'], ['quote', 'Latest quote'], ['quoteSent', 'Quote sent'], ['name', 'Name'], ['company', 'Company'], ['email', 'Email'], ['phone', 'Phone'], ['message', 'Message'], ['emailed', 'Notification emailed'], ['confirmed', 'Confirmation emailed'], ['ref', 'Reference'], ['bundle', 'Packing list']];
  // quote every cell, and neutralise a leading = + - @ so spreadsheets never run it as a formula
  const cell = (v) => { let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`; return `"${t.replace(/"/g, '""')}"`; };
  const value = (r, k) => {
    const sc = scoreOf(r);
    if (k === 'line') return LINE_LABEL[lineOf(r)];
    if (k === 'owner') return r.assignee?.name || '';
    if (k === 'status') return stageName(r.status);
    if (k === 'score') return sc.score;
    if (k === 'market') return sc.details.market?.name || '';
    if (k === 'port') return sc.details.port || '';
    if (k === 'volume') return sc.details.volume || '';
    if (k === 'incoterm') return sc.details.incoterm || '';
    if (k === 'window') return sc.details.window || '';
    if (k === 'sample') return r.sample === true ? 'Asked for on the form' : sc.details.sample ? 'Asked for in the message' : '';
    if (k === 'ref') return referenceOf(r);
    if (k === 'bundle') return bundleText(r);
    if (k === 'quote') return r.quote ? `${r.quote.number} ${r.quote.currency} ${r.quote.total}` : '';
    if (k === 'quoteSent') return r.quote ? (sentOf(r, r.quote) ? new Date(sentOf(r, r.quote).at).toISOString() : NOT_SENT) : '';
    if (k === 'contacted' || k === 'taken') { const x = k === 'taken' ? takenHours(r) : contactHours(r); return x == null ? '' : x.toFixed(1); }
    return r[k];
  };
  const text = [cols.map((c) => cell(c[1])).join(','), ...rows.map((r) => cols.map(([k]) => cell(value(r, k))).join(','))].join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF' + text], { type: 'text/csv;charset=utf-8' }));
  const a = h('a', { href: url, download: `olira-enquiries-${new Date().toISOString().slice(0, 10)}.csv` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast(`${rows.length} ${rows.length === 1 ? 'enquiry' : 'enquiries'} downloaded.`);
}

function designSummary(l) {
  const d = l.design;
  // a full artwork (printed in full colour across the print area), or a logo and text in one ink
  const chips = d.mode === 'artwork' ? [
    ['Product', d.templateName || d.template], ['Size', d.size], ['Design', 'Full artwork, full colour'],
    ['Artwork', d.hasArtwork ? 'Sent, see Files' : 'Not sent'], ['Fit', d.fit === 'contain' ? 'Whole page shown' : 'Fills the print area'],
  ] : [
    ['Product', d.templateName || d.template], ['Size', d.size], ['Ink', d.ink],
    d.text1 ? ['Main text', d.text1] : null, d.text2 ? ['Second line', d.text2] : null,
    ['Logo', d.hasLogo ? 'Sent, see Files' : 'Not sent'], d.oneInk ? ['Logo colour', 'In the ink colour'] : null,
  ].filter(Boolean);
  // designed on the 3D box: the picture sent is the box, and the board the client chose
  if (d.view === '3d') chips.push(['Preview', `3D package${d.board ? `, ${{ white: 'white board', foil: 'foil', kraft: 'brown kraft' }[d.board] || d.board}` : ''}`]);
  // made on a product page's 3D view: what is printed and where; the studio's ink and text do not apply
  if (d.source === 'page') {
    const what = { logo: `Logo on one face${d.face ? ` (${d.face})` : ''}`, wrap: 'One artwork over the whole package', faces: `Artwork on: ${(d.faces || []).join(', ') || 'chosen faces'}` }[d.print] || 'Not said';
    chips.splice(0, Math.max(0, chips.length - 1), ['Product', d.templateName || d.template], ['Size', d.size], ['Print', what], ['Files', d.hasLogo || d.hasArtwork ? 'In the picture; ask for the file if it is not attached' : 'None chosen']);
  }
  const wrap = h('div', { class: 't-design' }, h('div', { class: 'a-chips' }, chips.map(([k, v]) => h('span', { class: 'a-chip' }, h('b', {}, k), v))));
  // the studio's logo check on the file the client sent: tells the team to ask for better artwork
  const logoNote = d.logoCheck === 'boxed'
    ? `The logo file sits on a white box, which would print as a patch on kraft.${d.boxRemoved ? ' The client removed the box on the preview, but the file they sent still has it.' : ''} Ask for a transparent PNG or a vector file.`
    : d.logoCheck === 'light' ? `The logo is very pale and will hardly show on kraft.${d.oneInk ? ' The client chose to print it in the ink colour.' : ' Suggest printing it in the ink colour, or ask for a darker version.'}` : '';
  if (logoNote) wrap.append(h('p', { class: 't-logo-note' }, logoNote));
  // Mockups live in the packaging team's workspace
  if (isPack(l) && session.line === 'pack') wrap.append(h('a', { class: 'btn btn-secondary btn-sm', href: `#mockups?lead=${encodeURIComponent(l.id)}` }, 'Open in Mockups'));
  return wrap;
}

/* ---------- files ---------- */
const previewable = (f) => /^image\/(png|jpeg|webp|svg\+xml)$/.test(f.type);
async function fileBlob(l, f) {
  const res = await fetch(`/api/team/inquiries/${encodeURIComponent(l.id)}/files/${encodeURIComponent(f.id)}`, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (res.status === 401) throw Object.assign(new Error('Your session has ended. Sign in again.'), { status: 401 });
  if (!res.ok) throw new Error('The file could not be downloaded.');
  return res.blob();
}
export { fileBlob };

function filesPanel(l) {
  const files = l.files || [];
  const grid = h('ul', { class: 't-file-grid' });
  for (const f of files) {
    const thumb = h('span', { class: 't-thumb', 'aria-hidden': 'true' }, f.ext ? f.ext.toUpperCase() : 'FILE');
    if (previewable(f)) fileBlob(l, f).then((b) => { const url = URL.createObjectURL(b); const img = h('img', { src: url, alt: '' }); img.onload = () => setTimeout(() => URL.revokeObjectURL(url), 1000); thumb.replaceChildren(img); }).catch(() => {});
    const dl = h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'aria-label': `Download ${f.name}` }, 'Download');
    dl.addEventListener('click', async () => {
      try {
        const b = await fileBlob(l, f);
        const a = h('a', { href: URL.createObjectURL(b), download: f.name }); document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      } catch (e) { toast(e.message, 'error'); }
    });
    const canRemove = f.source !== 'client' || boss();
    grid.append(h('li', { class: 't-file' }, thumb,
      h('div', { class: 't-file-body' },
        h('strong', {}, f.name),
        h('span', {}, `${{ artwork: 'Artwork', logo: 'Logo', mockup: 'Mockup', quote: 'Quote', document: 'Document' }[f.kind] || 'File'}, ${bytes(f.size)}, ${f.source === 'client' ? 'from the client' : `added by ${f.by?.name || 'the team'}`}`)),
      h('div', { class: 't-file-actions' }, dl,
        canRemove ? h('button', { class: 'btn btn-danger-quiet btn-sm', type: 'button', 'aria-label': `Remove ${f.name}`, onclick: () => removeFile(l, f) }, 'Remove') : null)));
  }
  const input = h('input', { type: 'file', id: `addFile-${l.id}`, class: 'sr-only', accept: '.pdf,.ai,.eps,.svg,.png,.jpg,.jpeg,.webp' });
  input.addEventListener('change', async () => {
    const file = input.files[0]; input.value = '';
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) return toast('Files can be up to 15 MB.', 'error');
    const fd = new FormData(); fd.append('file', file); fd.append('kind', 'document');
    try { const r = await api(`/api/team/inquiries/${encodeURIComponent(l.id)}/files`, { method: 'POST', form: fd }); if (r.inquiry) replace(r.inquiry); else gone(l.id); toast(r.warning || `${file.name} added.`, r.warning ? 'error' : 'ok'); }
    catch (e) { toast(e.message, 'error'); }
  });
  const add = h('label', { class: 'btn btn-secondary btn-sm', for: `addFile-${l.id}` }, 'Add a file');
  const note = l.filesRejected?.length ? h('p', { class: 'a-warn' }, `The client also tried to send ${l.filesRejected.length} file${l.filesRejected.length === 1 ? '' : 's'} that could not be accepted: ${l.filesRejected.join(', ')}. Ask them to email it.`) : null;
  return h('div', { class: 't-files-panel' },
    files.length ? grid : h('p', { class: 'a-note' }, isPack(l) ? 'No files yet. The client can attach artwork to the quote form, and mockups saved in Mockups appear here.' : 'No files on this enquiry.'),
    note, h('div', { class: 'row', style: '--gap:8px' }, input, add));
}

async function removeFile(l, f) {
  const ok = await confirmDialog({ title: `Remove ${f.name}?`, body: 'It is deleted from the enquiry. Emails already sent with it are not affected.', confirm: 'Remove' });
  if (!ok) return;
  try {
    const r = await api(`/api/team/inquiries/${encodeURIComponent(l.id)}/files/${encodeURIComponent(f.id)}`, { method: 'DELETE' });
    replace(r.inquiry); toast(`${f.name} removed.`);
  } catch (e) { toast(e.message, 'error'); }
}

/* ---------- log ---------- */
const LOG_TYPES = [['call', 'Phone call'], ['noanswer', 'Called, no answer'], ['answered', 'The buyer answered'], ['whatsapp', 'WhatsApp or Telegram'], ['email', 'Email from my own mailbox'], ['meeting', 'Meeting'], ['note', 'Private note']];
function logForm(l, keep = {}) {
  const type = h('select', { class: 'input', name: 'type', 'aria-label': 'What happened' }, LOG_TYPES.map(([v, t]) => h('option', { value: v, selected: keep?.type === v || null }, t)));
  const text = h('textarea', { class: 'input', name: 'text', maxlength: '2000', rows: '3', 'aria-label': 'What was said or agreed', placeholder: 'What was said or agreed, and the next step' });
  if (keep?.text) text.value = keep.text;
  const save = h('button', { class: 'btn btn-secondary', type: 'submit' }, 'Save to the timeline');
  const form = h('form', { class: 't-log', 'data-log': '', 'data-ai': keep?.ai || '', novalidate: true }, h('div', { class: 't-log-row' }, type), text, h('div', { class: 'a-actions' }, save,
    h('span', { class: 'a-note' }, 'A call, message or email moves a new enquiry to Contacted. "Called, no answer" does not: it comes back in Follow-ups the next working day.')));
  form.__ai = (d) => { type.value = 'note'; text.value = d.text; form.dataset.ai = d.id; text.focus({ preventScroll: true }); }; // a draft of the AI worker (WO-37)
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!text.value.trim() && !['noanswer', 'answered'].includes(type.value)) { toast(type.value === 'note' ? 'Write the note first.' : 'Add a line about what was discussed.', 'error'); return text.focus(); }
    save.disabled = true;
    try {
      const r = await api(`/api/team/inquiries/${encodeURIComponent(l.id)}/activity`, { method: 'POST', body: { type: type.value, text: text.value, ...(type.value === 'note' && form.dataset.ai && { draft: form.dataset.ai }) } });
      text.value = ''; form.dataset.ai = '';
      replace(r.inquiry);
      toast(type.value === 'noanswer' ? 'Saved. It comes back in Follow-ups the next working day.' : type.value === 'answered' ? 'Saved. It waits for our answer, at the top of Follow-ups.' : 'Saved to the timeline.');
    } catch (x) { toast(x.message, 'error'); if (/^draft_/.test(x.data?.code || '')) form.dataset.ai = ''; }
    finally { save.disabled = false; }
  });
  return form;
}

/* ---------- timeline ---------- */
function timeline(l) {
  const items = l.again ? [] : l.addedBy ? [{ at: l.addedAt || l.createdAt, title: `Added by ${l.addedBy.name}: ${WAYS[l.source] || 'not from the website'}` }] : [{ at: l.createdAt, title: 'Enquiry arrived from the website', text: null }];
  for (const x of l.history || []) items.push({ at: x.at, title: `Moved to ${stageName(x.status)}${x.by ? ` by ${x.by.name}` : ''}` });
  const label = { accepted: 'Accepted', released: 'Released', assigned: 'Handed to', reply: 'Email sent', call: 'Phone call', noanswer: 'Called, no answer', answered: 'The buyer answered', whatsapp: 'WhatsApp or Telegram', email: 'Email from own mailbox', meeting: 'Meeting', note: 'Note', 'ai-note': 'Note', quote: 'Quote saved', file: 'File added' };
  for (const a of l.activity || []) {
    const by = a.by ? ` by ${a.by.name}` : '', before = items.length;
    if (a.type === 'reply') items.push({ at: a.at, title: `Email sent${by}: ${a.subject}`, text: a.text, extra: a.attachments?.length ? `Attached: ${a.attachments.map((x) => x.name).join(', ')}` : null, kind: 'reply' });
    else if (a.type === 'assigned') items.push({ at: a.at, title: `Handed to ${a.text}${by}` });
    else if (a.type === 'released') items.push({ at: a.at, title: `Released${by}` });
    else if (a.type === 'moved') items.push({ at: a.at, title: `Moved from ${a.text || 'the other line'}${by}`, extra: 'Its arrival time, files and notes stayed as they were.' });
    else if (a.type === 'takeover') items.push({ at: a.at, title: `Taken over from ${a.text}${by}`, extra: `${a.text} was away.` });
    else if (a.type === 'handed-back') items.push({ at: a.at, title: 'Back to To accept', text: a.text });
    else if (a.type === 'quote') items.push({ at: a.at, title: `Quote ${a.number || ''} saved${by}`, text: a.text, kind: 'quote' });
    else if (a.type === 'quote-sent') items.push({ at: a.at, title: `Quote ${a.number || ''} sent ${SENT_WORDS[a.how] || 'another way'}${by}`, text: a.text, kind: 'contact' });
    else if (a.type === 'outcome') items.push({ at: a.at, ...outcomeWords(a, by), extra: a.held ? `${a.held} held this enquiry.` : null, kind: 'note' });
    else if (a.type === 'copied') items.push({ at: a.at, title: `Copied as the new enquiry ${a.text}${by}` });
    else if (a.type === 'again') items.push({ at: a.at, title: `Copied from the order ${a.text}${by}` });
    else if (a.type === 'file') items.push({ at: a.at, title: `File added${by}`, text: a.text });
    else if (a.type === 'first') items.push({ at: a.at, title: `${WAYS[a.how] || 'First contact'}, the first conversation${by}`, text: a.text, kind: 'contact' });
    else if (a.type === 'details') items.push({ at: a.at, title: `Details changed${by}`, text: a.text, kind: 'note' });
    else if (a.type === 'step') items.push({ at: a.at, title: `Next step${by}`, text: a.text, kind: 'note' });
    else if (a.type !== 'accepted') items.push({ at: a.at, title: `${label[a.type] || a.type}${by}`, text: a.text, kind: ['note', 'ai-note', 'noanswer', 'answered'].includes(a.type) ? 'note' : 'contact' });
    else items.push({ at: a.at, title: `Accepted${by}` });
    // it began as a draft of the AI worker: who approved it, whether it was corrected, and how to take it back
    if (a.ai && items.length > before) Object.assign(items.at(-1), { extra: [items.at(-1).extra, aiWords(a)].filter(Boolean).join('. '), undo: undoButton(l, a, replace) });
  }
  // the map keeps its own history (lib/map-rules.js), and so does one that was put aside
  for (const m of [...(l.maps || []), l.map]) for (const x of m?.log || []) items.push({ at: x.at, title: `Map, ${x.title}${x.by?.name ? ` by ${x.by.name}` : ''}`, text: x.text, kind: 'note' });
  if (l.note) items.push({ at: l.noteAt || l.createdAt, title: 'Earlier note', text: l.note, kind: 'note' });
  items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return h('ol', { class: 't-timeline' }, items.map((it) => h('li', { class: it.kind ? `is-${it.kind}` : '' },
    h('div', { class: 't-tl-head' }, h('strong', {}, it.title), h('time', { datetime: it.at, title: formatDate(it.at) }, timeAgo(it.at))),
    it.text ? (it.kind === 'reply' ? h('details', {}, h('summary', {}, 'Show the email'), h('p', { class: 't-tl-text' }, it.text)) : h('p', { class: 't-tl-text' }, it.text)) : null,
    it.extra ? h('p', { class: 'a-note' }, it.extra) : null, it.undo || null)));
}
