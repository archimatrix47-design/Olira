// Follow-ups (what is waiting on the team) and Quotes (every saved quote).
import { $, h, toast, formatDate, timeAgo } from '../admin/api.js';
import { hours } from '../../../lib/format.js';
import { session, leads, putLead, OPEN, followupsOf, savedQuotes, reordersDue, isMine, stageName, lineOf, LINE_LABEL } from './session.js';
import { printQuote } from './quote.js';
import { sentAnotherWay, stateOf } from './quote-send.js';
import { againButton } from './outcome.js';
import { sentOf, unsentQuote, unsentOf } from '../../../lib/lead-rules.js';
import { expiryNote, money as cash, longDate } from '../../../lib/quote-rules.js';

// the same 400ms rule as the inbox: a skeleton only when the wait is noticeable
function whileLoading(box, rows) {
  box.setAttribute('aria-busy', 'true');
  const t = setTimeout(() => box.replaceChildren(...Array.from({ length: rows }, () => h('div', { class: 't-skel-row', 'aria-hidden': 'true' }, h('span', { class: 't-skel' }), h('span', { class: 't-skel' })))), 400);
  return () => { clearTimeout(t); box.removeAttribute('aria-busy'); };
}
const leadLink = (l, text = 'Open') => h('a', { class: 'btn btn-secondary btn-sm', href: `#inbox?lead=${encodeURIComponent(l.id)}` }, text);

export async function showFollowups() {
  const box = $('#followupList'), sum = $('#followupSum');
  const done = whileLoading(box, 4);
  try {
    const all = await leads(true);
    done();
    // a quote saved a minute ago is listed too, and due a day after it was saved
    const due = [...savedQuotes(all).map((l) => ({ lead: l, kind: 'saved', saved: unsentQuote(l).at })).sort((a, b) => Date.parse(a.saved) - Date.parse(b.saved)), ...followupsOf(all).filter((d) => d.kind !== 'saved'), ...reordersDue(all)];
    if (!due.length) {
      sum.replaceChildren();
      box.replaceChildren(h('div', { class: 'a-card a-empty' }, h('strong', {}, session.oversees ? 'Nothing is waiting' : 'Nothing is waiting on you'), 'New enquiries, quiet buyers and quotes that need a nudge will appear here.'));
      return;
    }
    const groups = [
      ['saved', 'Quotes saved, not sent', 'saved, not sent', 'The buyer does not have them yet. Send each one, or say how you sent it.'],
      ['accept', 'Waiting to be accepted', 'to accept', 'Over 4 hours old and nobody has taken them.'],
      ['contact', 'Accepted, not contacted yet', 'to contact', 'Accepted more than a day ago with no reply, call or message logged.'],
      ['quote', 'Quotes to follow up', 'quotes to chase', 'Quoted more than 5 days ago with nothing since.'],
      ['quiet', 'Gone quiet', 'gone quiet', 'Contacted, then nothing for a week.'],
      ['reorder', 'Likely to order again', 'likely to order again', 'They bought before and may need the same about now. To move the day, or to take it away, change the weeks on the enquiry.'],
    ].map(([kind, title, short, note]) => ({ kind, title, short, note, items: due.filter((d) => d.kind === kind) })).filter((g) => g.items.length);
    // one line that says what is waiting, before the lists
    sum.replaceChildren(...groups.map((g) => h('span', {}, h('strong', {}, String(g.items.length)), ` ${g.short}`)));
    const SHOWN = 6; // the longest waits first; the rest a click away
    box.replaceChildren(...groups.map(({ kind, title, note, items }) => {
      const ul = h('ul', { class: 'a-rows' }, items.map(({ lead: l, due: at, saved }, i) => h('li', { hidden: i >= SHOWN || null },
        h('a', { class: 'a-row-link', href: `#inbox?lead=${encodeURIComponent(l.id)}` },
          h('div', { class: 'grow' },
            h('strong', {}, `${l.name || 'Unknown'}${l.company ? `, ${l.company}` : ''}`),
            h('span', {}, `${session.oversees ? `${LINE_LABEL[lineOf(l)]}, ` : ''}${stageName(l.status)}${l.assignee ? `, ${isMine(l) ? 'yours' : l.assignee.name}` : session.oversees ? ', not handed out' : ''}. Arrived ${timeAgo(l.createdAt)}.`)),
          h('span', { class: `t-follow-when${kind === 'reorder' || (saved && Date.now() - Date.parse(saved) < 86400000) ? ' is-soon' : ''}` }, kind === 'reorder' ? `Around ${longDate(l.outcome.reorder.on)}` : saved ? `Saved ${timeAgo(saved)}` : `Due ${hours((Date.now() - at) / 3600000)} ago`)),
        kind === 'reorder' ? againButton(l) : null)));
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
      return h('section', { class: 'a-card t-follow-group', 'aria-labelledby': `fu-${kind}` },
        h('header', {}, h('h2', { id: `fu-${kind}` }, title, h('b', {}, String(items.length))), h('p', {}, note)),
        ul, more);
    }));
  } catch (e) { done(); if (e.status !== 401) toast(e.message, 'error'); }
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
    const money = (q) => cash(q.currency, q.total);
    // how long it still holds is only news on the current quote of an open enquiry
    const note = (l, q, current) => (current && OPEN.includes(l.status) ? expiryNote(q.validUntil) : '');
    box.replaceChildren(h('table', { class: 'a-table t-quotes' },
      h('caption', { class: 'sr-only' }, 'Quotes'),
      h('thead', {}, h('tr', {}, ['Quote', 'Buyer', ...(session.oversees ? ['Line'] : []), 'Total', 'Saved', 'Valid until', 'Enquiry stage', ''].map((t) => h('th', { scope: 'col', class: t === 'Total' ? 'num' : '' }, t)))),
      h('tbody', {}, shown.map(({ l, q, current }) => h('tr', {},
        h('th', { scope: 'row', class: 't-quote-no' }, q.number, current ? null : h('span', { class: 'flag info' }, 'Earlier version')),
        h('td', {}, h('span', { class: 't-cut', title: `${l.name || 'Unknown'}${l.company ? `, ${l.company}` : ''}` }, `${l.name || 'Unknown'}${l.company ? `, ${l.company}` : ''}`)),
        session.oversees ? h('td', {}, LINE_LABEL[lineOf(l)]) : null,
        h('td', { class: 'num' }, money(q)),
        h('td', {}, h('time', { datetime: q.at, title: formatDate(q.at) }, `${timeAgo(q.at)}${q.by ? `, ${q.by.name}` : ''}`),
          // an earlier version that was never sent needs no word
          current || sentOf(l, q) ? h('span', { class: sentOf(l, q) ? 't-sent' : 'a-tag warn t-sent' }, stateOf(l, q)) : null),
        h('td', { class: 't-valid' }, longDate(q.validUntil) || 'No date', (() => { const n = note(l, q, current); return n ? h('span', { class: `a-tag${n === 'Expired' ? ' warn' : ''} t-expiry` }, n) : null; })()),
        h('td', {}, stageName(l.status)),
        h('td', {}, h('div', { class: 't-quote-actions' }, leadLink(l),
          h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'aria-label': `Print quote ${q.number}`, onclick: () => printQuote(l, q) }, 'Print'),
          waiting({ l, current }) ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'aria-label': `I sent it another way: quote ${q.number}`, onclick: () => settleHere(l, q) }, 'I sent it another way') : null))))),
    ));
  } catch (e) { done(); if (e.status !== 401) toast(e.message, 'error'); }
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
