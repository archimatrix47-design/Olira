// The "Map" tab of an enquiry (WO-39): the client, the steps, who does each, the documents and what is
// missing. Pressing a document opens it, pressing one that is missing adds it; pressing a step's name
// changes it. The rules are in lib/map-rules.js and checked again by the server (lib/request-map.js);
// the picture is drawn by map-board.js. Everything typed by strangers is written as text.
import { $, h, api, toast, confirmDialog, onePress, formatDate } from '../admin/api.js';
import { askDialog } from '../admin/ask-dialog.js';
import { session, notTold, lineOf, stageName, OPEN, loadName } from './session.js';
import { sourceOf, scoreOf, latestQuote, worthOf } from '../../../lib/lead-rules.js';
import { STATES, LIMITS, PAYS, headline, progressOf, isClosed, hasDoc, stateOf, stepOf, noteOn, moneyIn, nextSteps, missingDocs, missingNow, missingText, cleanMoney, mayPass, passRefusal } from '../../../lib/map-rules.js';
import { CURRENCIES, money as cash } from '../../../lib/quote-rules.js';
import { hasVat, payable } from '../../../lib/vat.js';
import { dayKey } from '../../../lib/format.js';
import { historyOf } from './buyer-groups.js';
import { downloadPdf } from './quote-send.js';
import { mapBoard, stepLine, docText } from './map-board.js';
import { whoField, readDays, readDocs, peopleFor } from './map-fields.js';

const MAY = [...OPEN, 'won'];
const CAME = { website: 'came through the website', call: 'came by phone', whatsapp: 'came by WhatsApp', telegram: 'came by Telegram', visit: 'came to the office', fair: 'met at a trade fair', referral: 'came by referral', mailbox: 'came by email', customer: 'an old customer', reorder: 'ordered before' };
const GENERIC = /^(Agricultural products|Packaging|Not specified|Other|Several products)?$/i;

/** What the client asked for, in a line: the product and the quantity, or the start of their message. */
export function askedFor(l) {
  const product = String(l.product || '').trim(), volume = String(l.quantity || scoreOf(l).details.volume || '').trim();
  const words = [GENERIC.test(product) ? '' : product, volume].filter(Boolean).join(', ');
  return words || String(l.message || '').trim().replace(/\s+/g, ' ').slice(0, 90) || product || 'Not said yet';
}
/** The first box: who the client is, since when, how they came, and what they asked for. */
export function clientBox(l, all, me) {
  const name = l.company || l.name || 'Unknown', since = historyOf(l, all, me)?.since;
  const came = CAME[sourceOf(l)], first = since ? `Client since ${dayKey(Date.parse(since)).slice(0, 4)}` : 'First request';
  return { name, lines: [l.company && l.name ? l.name : null, came ? `${first}, ${came}` : first, askedFor(l)].filter(Boolean) };
}
export const mapTitle = (l) => `${l.company || l.name || 'Unknown'}: ${askedFor(l)}`;
/** The words on the tab: "Map, 4 of 9". */
export const tabWords = (l) => { if (!l.map) return 'Map'; const p = progressOf(l.map); return `Map, ${p.done} of ${p.of}`; };

/**
 * What the tab shows. ctx: { all: the enquiries this account sees, onChange(rec): the server sent a new
 * version, fileBlob(l, f): reads a file of an enquiry, with the sign-in }.
 */
export function mapTab(l, ctx) {
  const may = MAY.includes(l.status), btn = (text, onclick, cls = 'btn-secondary') => h('button', { class: `btn ${cls}`, type: 'button', onclick }, text);
  const title = h('h2', { id: 'mapTitle' }, mapTitle(l));
  if (!l.map) {
    return [h('section', { class: 'rm', 'aria-labelledby': 'mapTitle', 'data-focus-scope': `map-${l.id}` }, title,
      h('div', { class: 'a-empty' }, h('strong', {}, 'No map yet'),
        may ? `It shows the steps of this request, who does each, the documents and what is missing. ${l.status === 'won' ? 'This order was won before the maps began: you can start its map now.' : 'It starts by itself when the order is won; you can start it now.'}` : `This request is ${stageName(l.status)}: a map starts on an open request or a won order.`,
        may ? h('div', { class: 'a-actions rm-start' }, btn('Start the map', onePress(() => send(l, ctx, '', {}, 'The map started.')), 'btn-primary')) : null))];
  }
  const p = progressOf(l.map), missing = may ? missingText(missingNow(l.map)) : '', bar = h('span', {}), share = p.of ? p.done / p.of : 1;
  bar.style.setProperty('--done', String(share));
  const acts = { doc: (s, d) => openDoc(l, s, d, ctx) };
  if (may) Object.assign(acts, { step: (s) => stepSheet(l, s, ctx), add: (s, d) => addDocument(l, s, d, ctx), done: onePress((s) => markDone(l, s, ctx)) });
  const board = mapBoard(l, clientBox(l, ctx.all, session.user?.id), { acts, week: session.week });
  return [h('section', { class: 'rm', 'aria-labelledby': 'mapTitle' },
    h('header', { class: 'rm-head', 'data-focus-scope': `map-${l.id}` },
      h('div', { class: 'rm-title' }, title, h('p', { class: 'rm-line' }, headline(l.map), missing ? h('strong', { class: 'rm-missing' }, ` ${missing}.`) : null), h('div', { class: 'rm-bar', 'aria-hidden': 'true' }, bar)),
      h('div', { class: 'a-actions rm-actions' },
        may ? btn('Add a step', () => addStep(l, ctx)) : null,
        btn('Print', () => printMap(l, ctx.all)),
        may ? btn('Send to a colleague', () => sendOn(l, null, ctx), 'btn-primary') : null)),
    may ? null : h('p', { class: 'a-warn' }, `This request is ${stageName(l.status)}: its map stays as it was.`),
    board)];
}

/* ---------- the server ---------- */
/** Post to the map and show what came back. null: it was refused, and said so. */
async function send(l, ctx, path, body, ok, action) {
  try {
    const r = await api(`/api/team/inquiries/${encodeURIComponent(l.id)}/map${path}`, { method: 'POST', body });
    ctx.onChange(r.inquiry);
    if (ok) toast(r.unchanged ? 'Nothing changed.' : `${ok}${notTold(r.told)}`, notTold(r.told) ? 'error' : 'ok', action && !r.unchanged ? { action } : {});
    return r.inquiry;
  } catch (e) {
    if (e.status !== 401) toast(e.message, 'error');
    if (e.data?.inquiry) ctx.onChange(e.data.inquiry); // someone else was faster: their version, now
    return null;
  }
}
const undo = (l, ctx) => send(l, ctx, '/undo', {}, 'Taken back.');
/** Set a state; asks once when the step in front is not done yet. */
async function setState(l, s, body, ctx) {
  const post = (more = {}) => api(`/api/team/inquiries/${encodeURIComponent(l.id)}/map/steps/${encodeURIComponent(s.id)}`, { method: 'POST', body: { was: s.state, ...body, ...more } });
  try {
    let r;
    try { r = await post(); } catch (e) {
      if (e.data?.code !== 'before') throw e;
      if (!(await confirmDialog({ title: `Mark ${s.name} done?`, body: e.message, confirm: 'Mark it done' }))) return null;
      r = await post({ anyway: true });
    }
    ctx.onChange(r.inquiry);
    toast(r.unchanged ? 'Nothing changed.' : body.state === 'done' ? `${s.name} is done.` : `${s.name}: ${STATES[body.state].toLowerCase()}.`, 'ok', r.unchanged ? {} : { action: ['Undo', () => undo(l, ctx)] });
    return r.inquiry;
  } catch (e) {
    if (e.status !== 401) toast(e.message, 'error');
    if (e.data?.inquiry) ctx.onChange(e.data.inquiry);
    return null;
  }
}
// a payment asks for the amount first; every other step is done in one press
const markDone = (l, s, ctx) => (s.pay ? stepSheet(l, s, ctx, 'done') : setState(l, s, { state: 'done' }, ctx));

/* ---------- a step ---------- */
const field = (label, input, hint) => h('label', { class: 'a-field' }, h('span', {}, label), input, hint ? h('span', { class: 'a-note' }, hint) : null);
const closest = (e) => e.currentTarget.closest('dialog');
const daysInput = (v) => h('input', { class: 'input', name: 'days', inputmode: 'numeric', autocomplete: 'off', maxlength: '3', value: v === null || v === undefined ? '' : String(v) });

/** What was agreed and what came in already, to type the amount against: "The order: ETB 85,000. Received so far: ETB 20,000." */
export function moneyHint(l) {
  const q = worthOf(l), got = moneyIn(l.map), last = latestQuote(l), vat = hasVat(last) && last.currency === q?.currency;
  // what is agreed is written down before VAT, and what comes in is paid with it (WO-30)
  const order = vat && last.total === q.total ? `${cash(q.currency, payable(last))} with VAT` : `${cash(q?.currency, q?.total)}${vat ? ' before VAT' : ''}`;
  return [q && Number(q.total) > 0 ? `The order: ${order}.` : '', got.length ? `Received so far: ${got.map((m) => cash(m.currency, m.amount)).join(', ')}.` : ''].filter(Boolean).join(' ');
}

async function stepSheet(l, s, ctx, wanted = '') {
  const map = l.map, no = map.steps.indexOf(s) + 1, shown = stateOf(map, s), state = h('select', { class: 'input', name: 'state' }, Object.entries(STATES).map(([v, t]) => h('option', { value: v, selected: v === (wanted || shown) || null }, t)));
  const reason = h('input', { class: 'input', name: 'reason', maxlength: String(LIMITS.reason), autocomplete: 'off', value: s.reason || '' }), why = field('Why it is not needed', reason);
  const q = latestQuote(l);
  const amount = h('input', { class: 'input', name: 'amount', inputmode: 'decimal', autocomplete: 'off', value: s.money ? String(s.money.amount) : '' });
  const currency = h('select', { class: 'input', name: 'currency' }, CURRENCIES.map((c) => h('option', { value: c, selected: c === (s.money?.currency || q?.currency || (lineOf(l) === 'pack' ? 'ETB' : 'USD')) || null }, c)));
  const on = h('input', { class: 'input', name: 'on', type: 'date', max: dayKey(), value: s.money?.on || dayKey() });
  const paid = s.pay ? h('fieldset', { class: 'a-fieldset rm-money-fields' }, h('legend', { class: 'a-label' }, PAYS[s.pay]), h('div', { class: 'a-money' }, field('Amount', amount), field('Currency', currency)), field('The day it came in', on), h('p', { class: 'a-note' }, moneyHint(l) || 'Type what was received.')) : null;
  const who = whoField(lineOf(l), s.who), days = daysInput(s.days);
  const pass = mayPass(l, s, session.user); // the server has the same rule
  who.select.disabled = !pass;
  const work = h('div', { class: 'rm-work' }, field('Who does it', who.select, pass || isClosed(s) ? undefined : passRefusal(l, s)), who.word, field('Ready within, working days', days, 'Empty: no day, so it is never late.'));
  const show = () => { why.hidden = state.value !== 'skip'; if (paid) paid.hidden = state.value !== 'done'; work.hidden = ['done', 'skip'].includes(state.value); };
  state.addEventListener('change', show); show();
  // a button in the sheet closes it and goes on to its own question
  const then = (fn) => (e) => { closest(e).close(); fn(); };
  const docs = s.docs.map((d) => h('li', {},
    h('span', { class: 'grow' }, h('strong', {}, d.name), h('span', { class: 'a-note' }, hasDoc(d) ? `${docText(l, d)}${d.by ? `, ${d.by.name}, ${formatDate(d.at)}` : ''}` : isClosed(s) ? 'Not there' : 'Missing')),
    hasDoc(d) ? h('button', { type: 'button', class: 'btn btn-secondary btn-sm', 'aria-label': `Open ${d.name}`, onclick: then(() => openDoc(l, s, d, ctx)) }, 'Open') : null,
    hasDoc(d) ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': `Take ${d.name} off this step`, onclick: then(() => takeOff(l, s, d, ctx)) }, 'Take off')
      : h('button', { type: 'button', class: 'btn btn-secondary btn-sm', 'aria-label': `Add ${d.name}`, onclick: then(() => addDocument(l, s, d, ctx)) }, 'Add')));
  const note = noteOn(l, s), mineToUndo = map.last?.by === session.user?.id && map.last.rev === map.rev && map.last.step === s.id;
  const answer = await askDialog({
    title: `${no}. ${s.name}`, body: stepLine(l, s, { week: session.week }), confirm: 'Save',
    fields: [
      note ? h('p', { class: 'a-warn' }, note) : null,
      field('State', state), why, paid, work,
      h('div', { class: 'rm-sheet-docs' }, h('h3', {}, 'Documents'), docs.length ? h('ul', { class: 'rm-doc-rows' }, docs) : h('p', { class: 'a-note' }, 'This step asks for none.'),
        s.docs.length < LIMITS.docs ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: then(() => addDocument(l, s, null, ctx)) }, 'Add another document') : null),
      h('div', { class: 'rm-sheet-more' },
        !isClosed(s) && pass ? h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: then(() => sendOn(l, s, ctx)) }, 'Send this step to a colleague') : null,
        mineToUndo ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: then(() => undo(l, ctx)) }, 'Undo my last change') : null),
    ].filter(Boolean),
    read: () => {
      const to = state.value;
      if (to === 'skip' && !reason.value.trim()) { reason.focus(); throw new Error('Say why it is not needed.'); }
      // the same rules as the server, said here, so that what was typed is not lost
      const miss = to === 'done' ? missingDocs(s) : [], money = s.pay && to === 'done' ? { amount: plain(amount.value), currency: currency.value, on: on.value } : null;
      if (miss.length) throw new Error(`${miss.map((d) => d.name).join(' and ')} ${miss.length === 1 ? 'is' : 'are'} missing. Press "Add" beside it first; a note is enough where there is no file.`);
      const m = money && cleanMoney(money);
      if (m?.error) { ({ amount, currency, on })[m.field]?.focus(); throw new Error(m.error); }
      const w = who.read();
      if (w.kind === 'role' && !w.name) { who.word.focus(); throw new Error('Write who does it in a word, for example Press or Driver.'); }
      return { to, reason: reason.value, money, who: w, days: readDays(days) };
    },
  });
  if (!answer) return;
  const stateBody = { state: answer.to, ...(answer.to === 'skip' && { reason: answer.reason }), ...(answer.money && { money: answer.money }) };
  const paidMore = answer.money && s.money && (Number(answer.money.amount) !== s.money.amount || answer.money.currency !== s.money.currency || answer.money.on !== s.money.on);
  const moved = answer.to !== shown || paidMore || (answer.to === 'skip' && answer.reason.trim() !== (s.reason || ''));
  const same = answer.days === s.days && answer.who.kind === s.who.kind && (answer.who.id || '') === (s.who.id || '') && (answer.who.kind !== 'role' || answer.who.name === s.who.name);
  const change = ['done', 'skip'].includes(answer.to) || same ? null : { who: answer.who, days: answer.days };
  if (!moved && !change) return;
  const rec = moved ? await setState(l, s, stateBody, ctx) : l;
  if (rec && change) await send(rec, ctx, `/steps/${encodeURIComponent(s.id)}`, change, `${s.name} changed.`);
}
/** "85,000.50" as a number is written for a computer. */
const plain = (v) => String(v).replace(/[\s,]/g, '');

/* ---------- its documents ---------- */
/** Open a document: a picture and a note on the screen, a quote as its PDF, any other file as a download. */
async function openDoc(l, s, d, ctx) {
  if (d.quote) { const q = [l.quote, ...(l.quotes || [])].find((x) => x?.number === d.quote); return q ? downloadPdf(l, q) : toast('That quote is no longer on this request.', 'error'); }
  if (!d.file) return look(d.name, h('p', { class: 'rm-note-text' }, d.note), `${d.by?.name || ''}, ${formatDate(d.at)}`);
  const f = (l.files || []).find((x) => x.id === d.file);
  if (!f) return toast('That file is no longer on this request.', 'error');
  try {
    const url = URL.createObjectURL(await ctx.fileBlob(l, f));
    const save = h('a', { class: 'btn btn-secondary', href: url, download: f.name }, 'Download');
    // only a picture is drawn here: any other file could hold a page of its own (lib/workspace.js serves them as downloads)
    if (/^image\/(png|jpeg|webp|svg\+xml)$/.test(f.type)) await look(f.name, h('img', { class: 'rm-picture', src: url, alt: `${d.name}, for ${s.name}` }), `${f.by?.name ? `Added by ${f.by.name}` : 'From the client'}, ${formatDate(f.at || d.at)}`, save);
    else { document.body.append(save); save.click(); save.remove(); toast(`${f.name} downloaded.`); }
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  } catch (e) { if (e.status !== 401) toast(e.message, 'error'); }
}
/** Something to look at, with one button that closes it. */
function look(title, what, more, extra = null) {
  const close = h('button', { class: 'btn btn-primary', type: 'button', onclick: (e) => closest(e).close() }, 'Close');
  const dlg = h('dialog', { class: 'a-dialog rm-look', 'aria-label': title }, h('div', { class: 'rm-look-in' }, h('h2', {}, title), what, h('p', { class: 'a-note' }, more), h('div', { class: 'a-actions' }, extra, close)));
  document.body.append(dlg);
  return new Promise((resolve) => { dlg.addEventListener('close', () => { dlg.remove(); resolve(); }); dlg.showModal(); close.focus(); });
}
async function takeOff(l, s, d, ctx) {
  const open = s.state === 'done' && !d.extra;
  const ok = await confirmDialog({ title: `Take ${d.name} off this step?`, body: `${d.file ? 'The file stays on the enquiry. ' : ''}${open ? `${s.name} is open again, because this document is missing then.` : 'You can add it again.'}`, confirm: 'Take it off' });
  if (ok) await send(l, ctx, `/steps/${encodeURIComponent(s.id)}/docs`, { doc: d.id, clear: true }, `${d.name} taken off.`);
}
/** Add a document: a file from this device, one that is on the request already, or a note where there is none. d null: one the step did not ask for. */
async function addDocument(l, s, d, ctx) {
  const name = h('input', { class: 'input', name: 'name', maxlength: String(LIMITS.name), autocomplete: 'off', placeholder: 'For example Export permit' });
  const file = h('input', { class: 'input rm-file', name: 'file', type: 'file', accept: '.pdf,.ai,.eps,.svg,.png,.jpg,.jpeg,.webp' });
  const there = h('select', { class: 'input', name: 'there' }, h('option', { value: '' }, 'Choose one'), (l.files || []).map((f) => h('option', { value: f.id }, `${f.name}, ${f.source === 'client' ? 'from the client' : f.by?.name || 'the team'}`)));
  const note = h('input', { class: 'input', name: 'note', maxlength: String(LIMITS.note), autocomplete: 'off', placeholder: 'For example Yes by WhatsApp' });
  const answer = await askDialog({
    title: d ? `Add ${d.name}` : `A document for ${s.name}`, body: 'A file, or a note in words where there is no file.', confirm: 'Add it',
    fields: [d ? null : field('What it is', name), field('A file from this device', file, 'A photo or a PDF, up to 15 MB.'), l.files?.length ? field('Or a file already on this request', there) : null, field('Or a note', note)].filter(Boolean),
    read: () => {
      if (!d && !name.value.trim()) { name.focus(); throw new Error('Write what it is.'); }
      const picked = file.files?.[0], n = [picked, there.value, note.value.trim()].filter(Boolean).length;
      if (!n) throw new Error('Choose a file, or write a note.');
      if (n > 1) throw new Error('Use one of them: a file from this device, a file already here, or a note.');
      if (picked && picked.size > 15 * 1024 * 1024) throw new Error('Files can be up to 15 MB.');
      return { picked, there: there.value, note: note.value };
    },
  });
  if (!answer) return;
  let id = answer.there, rec = l;
  if (answer.picked) {
    const fd = new FormData(); fd.append('file', answer.picked); fd.append('kind', 'document');
    toast('Adding the file.');
    try { const r = await api(`/api/team/inquiries/${encodeURIComponent(l.id)}/files`, { method: 'POST', form: fd }); if (!r.inquiry) { ctx.onGone(l.id); return toast(r.warning, 'error'); } id = r.file; rec = r.inquiry; }
    catch (e) { if (e.status !== 401) toast(e.message, 'error'); return; }
  }
  const what = d?.name || name.value.trim();
  const done = await send(rec, ctx, `/steps/${encodeURIComponent(s.id)}/docs`, { ...(d ? { doc: d.id } : { name: what }), ...(id ? { file: id } : { note: answer.note }) }, `${what} added.`);
  if (!done && answer.picked) ctx.onChange(rec); // the file did arrive: it is under Files
}

/* ---------- one more step, and to a colleague ---------- */
async function addStep(l, ctx) {
  const steps = l.map.steps, lastDone = [...steps].reverse().find(isClosed);
  const name = h('input', { class: 'input', name: 'name', maxlength: String(LIMITS.name), autocomplete: 'off' });
  const after = h('select', { class: 'input', name: 'after' }, h('option', { value: '' }, 'At the start'), steps.map((s, i) => h('option', { value: s.id, selected: s.id === lastDone?.id || null }, `${i + 1} ${s.name}`)));
  const who = whoField(lineOf(l), null), days = daysInput(null), docs = h('textarea', { class: 'input', name: 'docs', rows: '3' });
  const body = await askDialog({
    title: 'Add a step', body: 'On this request only: the pattern stays as it is.', confirm: 'Add the step',
    fields: [field('What has to be done', name), field('After', after), field('Who does it', who.select), who.word, field('Ready within, working days', days, 'Empty: no day, so it is never late.'), field('Documents it needs, one a line', docs)],
    read: () => {
      if (!name.value.trim()) { name.focus(); throw new Error('Give the step a name.'); }
      return { name: name.value, after: after.value || null, who: who.read(), days: readDays(days), docs: readDocs(docs) };
    },
  });
  if (body) await send(l, ctx, '/steps', body, `${body.name.trim()} added.`);
}
async function sendOn(l, s, ctx) {
  const open = l.map.steps.filter((x) => !isClosed(x) && mayPass(l, x, session.user)), whole = session.oversees, line = lineOf(l);
  if (!open.length && !whole) return toast('There is no step of yours to send on. Whoever holds the request, or the manager, can.', 'error');
  const people = peopleFor(line), first = s || (whole ? null : nextSteps(l.map).find((x) => open.includes(x)) || open[0]);
  const what = h('select', { class: 'input', name: 'step' }, whole ? h('option', { value: '' }, 'The whole request') : null, open.map((x) => h('option', { value: x.id, selected: x === first || null }, `Step ${l.map.steps.indexOf(x) + 1}, ${x.name}`)));
  const to = h('select', { class: 'input', name: 'to' }, h('option', { value: '' }, 'Choose who'), people.map((m) => h('option', { value: m.id }, `${loadName(m, ctx.all)}${m.role === 'manager' ? ' (manager)' : ''}`)));
  const days = daysInput(first?.days), row = field('Ready within, working days', days, 'Counted from the day it is their turn.');
  const show = () => { const x = stepOf(l.map, what.value); row.hidden = !x; if (x) days.value = x.days === null ? '' : String(x.days); };
  what.addEventListener('change', show); show();
  const body = await askDialog({
    title: 'Send to a colleague', body: 'They get one email, and it is in their Follow-ups on its day.', confirm: 'Send', fields: [field('What', what), field('To', to), row],
    read: () => {
      if (!to.value) { to.focus(); throw new Error('Choose who gets it.'); }
      if (what.value && readDays(days) === null) { days.focus(); throw new Error('Say in how many working days it should be ready.'); }
      return { to: to.value, ...(what.value && { step: what.value, days: readDays(days) }) };
    },
  });
  if (body) await send(l, ctx, '/send', body, `Sent to ${people.find((m) => m.id === body.to)?.name || 'them'}.`);
}

/* ---------- on paper ---------- */
const PAPER = { w: 1040, h: 700 }; // A4 across, inside its margins
/** The map on one page: as many columns as leave it the largest, then as small as it must be. */
function fitPage(sheet, page) {
  const at = (cols, z) => { page.style.setProperty('--rm-cols', String(cols)); page.style.setProperty('width', `${cols * 208}px`); page.style.setProperty('zoom', String(z)); const r = sheet.getBoundingClientRect(); return Math.min(PAPER.w / (r.width || 1), PAPER.h / (r.height || 1)); };
  let cols = 5, z = 0;
  for (const c of [5, 6, 7, 8]) { const fits = Math.min(1, at(c, 1)); if (fits > z + 0.02) { cols = c; z = fits; } }
  // smaller words wrap in other places, so what fits is measured at its real size
  for (let i = 0; i < 6; i++) { const room = at(cols, z); if (room >= 1) break; z *= room * 0.995; }
}
/** The map on one page, black on white: the lines that are done are thick, the others thin and dashed. */
export function printMap(l, all) {
  const sheet = $('#printSheet'), board = mapBoard(l, clientBox(l, all, session.user?.id), { week: session.week });
  const page = h('div', { class: 'rm-print' }, h('h1', {}, mapTitle(l)), h('p', {}, headline(l.map), h('strong', {}, missingNow(l.map).length ? ` ${missingText(missingNow(l.map))}.` : '')), board, h('p', { class: 'rm-print-foot' }, `Printed ${formatDate(new Date().toISOString())}${session.user?.name ? ` by ${session.user.name}` : ''}. Thick lines: done.`));
  sheet.replaceChildren(page);
  // the lines are drawn from where the boxes stand, so the page stands out of sight for a moment
  sheet.classList.add('is-measured');
  fitPage(sheet, page);
  board.__draw();
  sheet.classList.remove('is-measured');
  const title = document.title;
  document.title = `Map ${l.company || l.name || ''}`.trim();
  window.print();
  document.title = title;
}


