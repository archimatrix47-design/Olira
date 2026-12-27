// Follow-ups (what is waiting on the team) and Quotes (every saved quote).
import { $, h, api, toast, formatDate, timeAgo } from '../admin/api.js';
import { hours } from '../../../lib/format.js';
import { session, leads, putLead, OPEN, followupPlan, isMine, stageName, lineOf, LINE_LABEL, memberName, awayDay } from './session.js';
import { dueOf, dueText, groupOf } from '../../../lib/follow-rules.js';
import { stepsDue } from '../../../lib/map-rules.js';
import { printQuote } from './quote.js';
import { sentAnotherWay, stateOf, renewQuote } from './quote-send.js';
import { againButton } from './outcome.js';
import { sentOf, unsentQuote, unsentOf } from '../../../lib/lead-rules.js';
import { expiryNote, money as cash, longDate } from '../../../lib/quote-rules.js';
import { payable } from '../../../lib/vat.js';
import { sawFollowups } from './start-here.js';

// the same 400ms rule as the inbox: a skeleton only when the wait is noticeable
function whileLoading(box, rows) {
  box.setAttribute('aria-busy', 'true');
  const t = setTimeout(() => box.replaceChildren(...Array.from({ length: rows }, () => h('div', { class: 't-skel-row', 'aria-hidden': 'true' }, h('span', { class: 't-skel' }), h('span', { class: 't-skel' })))), 400);
  return () => { clearTimeout(t); box.removeAttribute('aria-busy'); };
}
// a step of its map (WO-39) opens the map, everything else the enquiry
const openAt = (l, d) => `#inbox?lead=${encodeURIComponent(l.id)}${d?.kind === 'mapstep' ? '&tab=map' : ''}`;
const leadLink = (l, text = 'Open') => h('a', { class: 'btn btn-secondary btn-sm', href: `#inbox?lead=${encodeURIComponent(l.id)}` }, text);

export async function showFollowups() {
  if (session.user?.id) sawFollowups(session.user.id); // the fourth step of "Start here" (SX-9)
  const box = $('#followupList'), sum = $('#followupSum');
  const done = whileLoading(box, 4);
  try {
    const all = await leads(true);
    done();
    // three groups by the working week (WO-11): late, due today, the next three working days
    const due = followupPlan(all);
    const cover = covering(all); // WO-13: the work of a colleague who is away, for their stand-in
    if (!due.length) {
      sum.replaceChildren();
      box.replaceChildren(h('div', { class: 'a-card a-empty' }, h('strong', {}, session.oversees ? 'Nothing is waiting' : 'Nothing is waiting on you'), 'New enquiries, buyers who answered, promises and quotes that need a nudge appear here, on their day.'), ...cover);
      return;
    }
    const groups = [
      ['late', 'Late', 'late', 'Past the time the working week gives. Start here.'],
      ['today', 'Due today', 'due today', 'Due before the office closes today.'],
      ['soon', 'Next three days', 'in the next three days', 'Coming up in the next three working days.'],
    ].map(([group, title, short, note]) => ({ group, title, short, note, items: due.filter((d) => d.group === group) })).filter((g) => g.items.length);
    // one line that says what is waiting, before the lists
    sum.replaceChildren(...groups.map((g) => h('span', {}, h('strong', {}, String(g.items.length)), ` ${g.short}`)));
    const SHOWN = 8; // the most urgent first; the rest a click away
    box.replaceChildren(...groups.map(({ group, title, note, items }) => {
      const ul = h('ul', { class: 'a-rows' }, items.map((d, i) => { const l = d.lead; return h('li', { hidden: i >= SHOWN || null },
        h('a', { class: 'a-row-link', href: openAt(l, d) },
          h('div', { class: 'grow' },
            h('strong', {}, `${l.name || 'Unknown'}${l.company ? `, ${l.company}` : ''}`),
            h('span', { class: 't-follow-what' }, d.label),
            h('span', {}, `${session.oversees ? `${LINE_LABEL[lineOf(l)]}, ` : ''}${stageName(l.status)}${l.assignee ? `, ${isMine(l) ? 'yours' : l.assignee.name}` : session.oversees ? ', not handed out' : ''}. Arrived ${timeAgo(l.createdAt)}.`)),
          h('span', { class: `t-follow-when${group === 'late' ? '' : ' is-soon'}` }, d.kind === 'reorder' ? `Around ${longDate(l.outcome.reorder.on)}` : dueText(d))),
        d.kind === 'reorder' ? againButton(l) : d.kind === 'expired' && OPEN.includes(l.status) ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: async () => { const rec = await renewQuote(l); if (rec) { putLead(rec); showFollowups(); } } }, 'Renew for 7 days') : null); }));
      const more = items.length > SHOWN ? h('button', {
        class: 'btn btn-ghost btn-sm t-follow-more', type: 'button', 'aria-expanded': 'false',
        onclick: (e) => {
          const btn = e.currentTarget, open = btn.getAttribute('aria-expanded') === 'true';
          [...ul.children].forEach((li, i) => { if (i >= SHOWN) li.hidden = open; });
          btn.setAttribute('aria-expanded', String(!open));
          btn.textContent = open ? `Show all ${items.length}` : 'Show fewer';
          if (!open) ul.children[SHOWN]?.querySelector('a')?.focus();
        },
      }, `Show all ${items.length}`) : null;
      return h('section', { class: `a-card t-follow-group is-${group}`, 'aria-labelledby': `fu-${group}` },
        h('header', {}, h('h2', { id: `fu-${group}` }, title, h('b', {}, String(items.length))), h('p', {}, note)),
        ul, more);
    }), ...cover);
  } catch (e) { done(); if (e.status !== 401) toast(e.message, 'error'); }
}

/** "Covering for Abebe, away until 12 January": their open enquiries and the steps of maps that are theirs, most urgent first, an enquiry with "Take over" (WO-13). */
function covering(all) {
  if (session.oversees) return [];
  return session.away.filter((a) => a.standIn === session.user?.id).map((a) => {
    const name = memberName(a.member);
    const theirs = all.filter((l) => l.assignee?.id === a.member && OPEN.includes(l.status)).map((l) => ({ l, d: dueOf(l, { week: session.week }) }))
      .concat(all.flatMap((l) => stepsDue(l, session.week).filter((s) => s.owner === a.member).map((s) => ({ l, d: { kind: 'mapstep', ...s } }))))
      .sort((x, y) => (x.d?.due ?? Infinity) - (y.d?.due ?? Infinity));
    return h('section', { class: 'a-card t-follow-group t-cover', 'aria-labelledby': `fu-cover-${a.member}` },
      h('header', {}, h('h2', { id: `fu-cover-${a.member}` }, `Covering for ${name}`, h('b', {}, String(theirs.length))), h('p', {}, `${name} is away until ${awayDay(a.until)} and named you as stand-in. Take over what cannot wait; the rest stays theirs.`)),
      theirs.length ? h('ul', { class: 'a-rows' }, theirs.map(({ l, d }) => h('li', {},
        h('a', { class: 'a-row-link', href: openAt(l, d) },
          h('div', { class: 'grow' }, h('strong', {}, `${l.name || 'Unknown'}${l.company ? `, ${l.company}` : ''}`), d ? h('span', { class: 't-follow-what' }, d.label) : null, h('span', {}, `${stageName(l.status)}. Arrived ${timeAgo(l.createdAt)}.`)),
          d ? h('span', { class: `t-follow-when${groupOf(d.due, Date.now(), session.week) === 'late' ? '' : ' is-soon'}` }, dueText({ due: d.due, group: groupOf(d.due, Date.now(), session.week) })) : null),
        d?.kind === 'mapstep' ? null : h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: async (e) => {
          e.currentTarget.disabled = true;
          try { const r = await api(`/api/team/inquiries/${encodeURIComponent(l.id)}/take-over`, { method: 'POST', body: {} }); putLead(r.inquiry); toast(`It is yours now, while ${name} is away.`); showFollowups(); }
          catch (x) { toast(x.message, 'error'); e.currentTarget.disabled = false; }
        } }, 'Take over')))) : h('p', { class: 'a-note' }, `${name} holds nothing open.`));
  });
}

export async function showQuotes({ params } = {}) {
  const box = $('#quoteTable');
  onlyUnsent = params?.get('show') === 'saved';
  const done = whileLoading(box, 5);
  try {
    const all = await leads(true);
    done();
    const rows = [];
    for (const l of all) for (const q of l.quotes || (l.quote ? [l.quote] : [])) rows.push({ l, q, current: l.quote?.number === q.number && l.quote?.at === q.at });
    rows.sort((a, b) => Date.parse(b.q.at) - Date.parse(a.q.at));
    // what is left to send or to settle, with one press to see only those
    const left = unsentOf(all).length;
    $('#quoteSum').replaceChildren(...(left || onlyUnsent ? [h('span', {}, h('strong', {}, String(left)), ' saved, not sent'), h('a', { class: 'btn btn-secondary btn-sm', href: onlyUnsent ? '#quotes' : '#quotes?show=saved' }, onlyUnsent ? 'Show every quote' : 'Show only these')] : []));
    const waiting = ({ l, current }) => current && OPEN.includes(l.status) && !!unsentQuote(l);
    const shown = onlyUnsent ? rows.filter(waiting) : rows;
    if (onlyUnsent && !shown.length) { box.replaceChildren(h('div', { class: 'a-empty' }, h('strong', {}, 'Every quote was sent'), 'Nothing is left to send or to settle.')); return; }
    if (!rows.length) { box.replaceChildren(h('div', { class: 'a-empty' }, h('strong', {}, 'No quotes yet'), 'Build a quote on an enquiry in the Inbox. It appears here once saved.')); return; }
    const money = (q) => cash(q.currency, payable(q)); // the total of its paper
    // how long it still holds is only news on the current quote of an open enquiry
    const note = (l, q, current) => (current && OPEN.includes(l.status) ? expiryNote(q.validUntil) : '');
    box.replaceChildren(h('table', { class: 'a-table t-quotes' },
      h('caption', { class: 'sr-only' }, 'Quotes'),
      h('thead', {}, h('tr', {}, ['Quote', 'Buyer', ...(session.oversees ? ['Line'] : []), 'Total', 'Saved', 'Valid until', 'Next', 'Enquiry stage', ''].map((t) => h('th', { scope: 'col', class: t === 'Total' ? 'num' : '' }, t)))),
      h('tbody', {}, shown.map(({ l, q, current }) => h('tr', {},
        h('th', { scope: 'row', class: 't-quote-no' }, q.number, current ? null : h('span', { class: 'flag info' }, 'Earlier version')),
        h('td', {}, h('span', { class: 't-cut', title: `${l.name || 'Unknown'}${l.company ? `, ${l.company}` : ''}` }, `${l.name || 'Unknown'}${l.company ? `, ${l.company}` : ''}`)),
        session.oversees ? h('td', {}, LINE_LABEL[lineOf(l)]) : null,
        h('td', { class: 'num' }, money(q)),
        h('td', {}, h('time', { datetime: q.at, title: formatDate(q.at) }, `${timeAgo(q.at)}${q.by ? `, ${q.by.name}` : ''}`),
          // an earlier version that was never sent needs no word
          current || sentOf(l, q) ? h('span', { class: sentOf(l, q) ? 't-sent' : 'a-tag warn t-sent' }, stateOf(l, q)) : null),
        h('td', { class: 't-valid' }, longDate(q.validUntil) || 'No date', (() => { const n = note(l, q, current); return n ? h('span', { class: `a-tag${n === 'Expired' ? ' warn' : ''} t-expiry` }, n) : null; })()),
        h('td', { class: 't-next' }, current ? nextOf(l) : ''),
        h('td', {}, stageName(l.status)),
        h('td', {}, h('div', { class: 't-quote-actions' }, leadLink(l),
          h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'aria-label': `Print quote ${q.number}`, onclick: () => printQuote(l, q) }, 'Print'),
          waiting({ l, current }) ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'aria-label': `I sent it another way: quote ${q.number}`, onclick: () => settleHere(l, q) }, 'I sent it another way') : null,
          // past its date: the same quote again, a week from today, as a new version (WO-11)
          note(l, q, current) === 'Expired' ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'aria-label': `Renew quote ${q.number} for 7 days`, onclick: async () => { const rec = await renewQuote(l); if (rec) { putLead(rec); showQuotes(); } } }, 'Renew for 7 days') : null))))),
    ));
  } catch (e) { done(); if (e.status !== 401) toast(e.message, 'error'); }
}

/** The enquiry's next follow-up and its day, as in Follow-ups (WO-11); '' when nothing is coming. */
export function nextOf(l, now = Date.now()) {
  const d = dueOf(l, { now, week: session.week });
  if (!d || d.hidden) return '';
  const group = groupOf(d.due, now, session.week);
  return h('span', { class: `t-due is-${group}` }, `${d.label}. ${dueText({ ...d, group }, now)}`);
}
let onlyUnsent = false;
/** Settle one quote in the list; the list stays where it is and the keyboard with it. */
async function settleHere(l, q) {
  const rec = await sentAnotherWay(l, q);
  if (!rec) return;
  putLead(rec);
  await showQuotes({ params: new URLSearchParams(onlyUnsent ? 'show=saved' : '') });
  const next = $('#quoteTable button[aria-label^="I sent"]') || $('#h-quotes');
  if (next) { if (next.id) next.tabIndex = -1; next.focus(); }
}

export { session };
