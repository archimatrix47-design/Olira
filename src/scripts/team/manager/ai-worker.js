// Manager: "AI worker" (WO-37): what waits for a yes, the level of each task, what it did today with
// Undo, and how often it was right. The admin sets how far it can go; a level above that is struck
// through, with the reason. The rules are in lib/ai-tasks.js, and the server holds to them.
import { $, $$, h, api, toast, onePress, confirmDialog, timeAgo } from '../../admin/api.js';
import { captureFocus, restoreFocus } from '../../admin/motion.js';
import { LEVELS, LEVEL_NAME, LEVEL_SAYS, LINE_NAME, NEVER, nextLevel } from '../../../../lib/ai-tasks.js';
import { leads, putLead } from '../session.js';
import { canPress, carryOut, draftText, draftWhy, openWith, pressLabel, putAside, takeBack, toClient } from '../ai-box.js';

let data = null, bound = false, open = null;
const line = () => $$('input[name="awLine"]').find((r) => r.checked)?.value || 'pack';

export async function show() {
  if (!bound) {
    bound = true;
    $$('input[name="awLine"]').forEach((r) => r.addEventListener('change', drawTasks));
    $('#awPause').addEventListener('click', pause);
    $('#awNever').replaceChildren(...NEVER.map((x) => h('li', {}, x)));
    $('#awLevels').replaceChildren(...LEVELS.flatMap((l) => [h('dt', {}, LEVEL_NAME[l]), h('dd', {}, LEVEL_SAYS[l])]));
  }
  await load();
}
async function load() {
  try { data = await api('/api/team/manager/ai-worker'); render(); }
  catch (e) { if (e.status !== 401) toast(e.message, 'error'); }
}
/** After a step on an enquiry: the lists of the other pages know it too. */
const after = (rec) => { if (rec) putLead(rec); load(); };

const things = (n) => (n === 1 ? '1 thing waits' : `${n || 'Nothing'} ${n ? 'things wait' : 'waits'}`);
function stateWords() {
  const n = data.waiting.length, safe = 'Nothing went to a client today without a person.';
  if (data.state === 'stopped') return `${data.stoppedAt ? 'Stopped by the website admin.' : 'Not started. The website admin starts it and says what it may see.'}${n ? ` ${things(n)} for your yes.` : ''}`;
  if (data.state === 'none') return 'No AI is connected. The website admin connects one, or takes it away.';
  if (data.state === 'paused') return `Paused: it gets no new work. ${things(n)} for your yes${n ? ', and stays here' : ''}.`;
  return `Working. ${things(n)} for your yes. ${safe}`;
}
function render() {
  const focus = captureFocus();
  $('#awState').textContent = stateWords();
  const p = $('#awPause');
  p.hidden = !['working', 'paused'].includes(data.state);
  p.textContent = data.state === 'paused' ? 'Go on' : 'Pause';
  drawWaiting(); drawSummaries(); drawToday(); drawTasks();
  restoreFocus(focus);
}

/* ---------- waiting ---------- */
const TITLE = { sort: (c) => `Note what ${c} wants`, 'first-answer': (c) => `Send a first answer to ${c}`, quote: (c) => `Prepare a quote for ${c}`, 'follow-up': (c) => `Set a next step for ${c}` };
const about = (l) => [LINE_NAME[l.line], l.product, `asked ${timeAgo(l.arrived)}`].filter(Boolean).join(', ');
function drawWaiting() {
  const list = data.waiting;
  // the first one is open, as in a letter tray; the others open with "Look"
  if (!list.some((d) => d.id === open)) open = list[0]?.id || null;
  $('#awWaiting').replaceChildren(...(list.length ? list.map((d) => {
    const on = d.id === open, btn = (text, onclick, cls = 'btn-secondary') => h('button', { class: `btn ${cls} btn-sm`, type: 'button', onclick }, text), name = TITLE[d.task](d.lead.client), body = `aw-${d.id}`;
    return h('li', { class: 't-aw-item' },
      h('div', { class: 't-aw-row' },
        h('div', { class: 'grow' }, h('strong', {}, name), h('span', {}, about(d.lead))),
        toClient(d) ? h('span', { class: 'a-tag t-to-client' }, 'To the client') : null,
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'aria-expanded': String(on), 'aria-controls': body, 'aria-label': `${on ? 'Close' : 'Look at'}: ${name}`, onclick: () => { open = on ? '' : d.id; drawWaiting(); $(`[aria-controls="${body}"]`)?.focus({ preventScroll: true }); } }, on ? 'Close' : 'Look')),
      h('div', { class: 't-aw-body', id: body, hidden: !on || null }, ...(on ? [draftText(d), draftWhy(d),
        h('div', { class: 'a-actions' },
          canPress(d) ? btn(pressLabel(d), onePress(() => carryOut(d.lead.id, d, after)), 'btn-primary') : null,
          btn(canPress(d) ? 'Change it' : 'Open it in the enquiry', () => openWith(d.lead.id, d.id), canPress(d) ? 'btn-secondary' : 'btn-primary'),
          btn('No', () => putAside(d.lead.id, d, after), 'btn-ghost'))] : [])));
  }) : [h('li', { class: 'a-note' }, 'Nothing waits.')]));
  const s = $('#awSuggested');
  s.hidden = !data.suggested;
  s.textContent = data.suggested === 1 ? '1 suggestion lies in its enquiry, for whoever works it.' : `${data.suggested} suggestions lie in their enquiries, for whoever works them.`;
}

/* ---------- the morning summary ---------- */
function drawSummaries() {
  $('#awSummaryCard').hidden = !data.summaries.length;
  $('#awSummaries').replaceChildren(...data.summaries.map((s) => h('div', { class: 't-aw-summary' },
    h('h3', {}, LINE_NAME[s.line]), h('div', { class: 't-ai-text' }, h('ul', {}, s.lines.map((t) => h('li', {}, t)))),
    s.problems.length ? h('p', { class: 'a-note' }, `Read it with care. ${s.problems.join(' ')}`) : null,
    h('div', { class: 'a-actions' }, h('span', { class: 'a-note grow' }, `Written by the AI worker from the numbers on the Dashboard, ${timeAgo(s.at)}.`),
      h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'aria-label': `The ${LINE_NAME[s.line]} summary is not useful`, onclick: async () => { try { await api(`/api/team/manager/ai-worker/no/${encodeURIComponent(s.id)}`, { method: 'POST', body: {} }); toast('Put aside.'); } catch (e) { toast(e.message, 'error'); } load(); } }, 'Not useful')))));
}

/* ---------- today ---------- */
const DID = { sort: (c) => `Noted what ${c} wants`, 'first-answer': (c) => `Sent a first answer to ${c}`, quote: (c) => `Saved a quote for ${c}`, 'follow-up': (c) => `Set a next step for ${c}`, documents: (c) => `Named the missing documents of ${c}` };
function drawToday() {
  const clock = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Addis_Ababa' });
  const how = (t) => (t.state === 'refused' ? `Put aside by ${t.by?.name || 'a colleague'}` : t.as === 'itself' ? 'By itself' : `Approved by ${t.by?.name || 'a colleague'}, ${t.as === 'unchanged' ? 'as it was written' : 'corrected first'}`);
  $('#awToday').replaceChildren(...(data.today.length ? data.today.map((t) => h('li', {},
    h('div', { class: 'grow' }, h('strong', {}, t.state === 'refused' ? `Not used: ${t.what.replace(/^./, (c) => c.toLowerCase())}, ${t.lead.client}` : DID[t.task](t.lead.client)),
      h('span', {}, `${how(t)}, ${clock(t.at)}.${t.state === 'undone' ? ` Taken back by ${t.undoneBy?.name || 'a colleague'}.` : t.state === 'refused' || t.canUndo ? '' : ` ${t.undo}`}`)),
    t.canUndo ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'aria-label': `Undo: ${DID[t.task](t.lead.client)}`, onclick: onePress(() => takeBack(t.lead.id, t.id, after)) }, 'Undo')
      : h('a', { class: 'btn btn-secondary btn-sm', href: `#inbox?lead=${encodeURIComponent(t.lead.id)}`, 'aria-label': `Open the enquiry of ${t.lead.client}` }, 'Open'))) : [h('li', { class: 'a-note' }, 'Nothing yet today.')]));
}

/* ---------- the tasks ---------- */
const rank = (l) => LEVELS.indexOf(l);
function drawTasks() {
  const at = line();
  $('#awTasks').replaceChildren(...data.tasks[at].map((t) => {
    const seg = h('div', { class: 'a-seg t-aw-seg', role: 'radiogroup', 'aria-label': `${t.name}, ${LINE_NAME[at]}`, 'aria-describedby': `aw-why-${t.id}`, 'data-focus-scope': `aw-${t.id}` },
      LEVELS.map((l) => h('label', { class: rank(l) > rank(t.highest) ? 'is-shut' : null }, h('input', { type: 'radio', name: `aw-${t.id}`, value: l, checked: t.level === l || null, disabled: rank(l) > rank(t.highest) || null, onchange: (e) => choose(t, l, e.currentTarget) }), h('span', {}, LEVEL_NAME[l]))));
    const s = t.score, used = s.same + s.corrected + s.refused + s.itself + s.undone, up = nextLevel(t.level), more = up && rank(up) <= rank(t.highest);
    return h('li', { class: 't-aw-task' }, h('strong', {}, t.name), h('span', {}, t.does), seg,
      h('p', { class: 'a-note', id: `aw-why-${t.id}` }, t.why),
      used ? h('p', { class: 'a-note' }, [s.itself ? `${s.itself} by itself` : '', s.same ? `${s.same} used as written` : '', s.corrected ? `${s.corrected} corrected` : '', s.refused ? `${s.refused} not useful` : '', s.undone ? `${s.undone} taken back` : ''].filter(Boolean).join(', '), '.', more && s.row && !t.offer ? ` ${s.row} of ${data.offerAfter} in a row without a correction.` : '') : null,
      t.offer ? h('div', { class: 't-aw-offer' }, h('p', {}, `${data.offerAfter} in a row without a correction. You can let it go one level further.`), h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => choose(t, t.offer, null) }, `Move it to "${LEVEL_NAME[t.offer]}"`)) : null);
  }));
}
async function choose(t, level, input) {
  const back = () => { drawTasks(); $(`input[name="aw-${t.id}"]:checked`)?.focus({ preventScroll: true }); };
  if (level === 'self' && !(await confirmDialog({ title: 'Let it do this by itself?', body: `"${t.name}" then happens without a person. Each time stands under Today, with Undo.`, confirm: 'By itself' }))) return back();
  if (input) input.disabled = true;
  try {
    const r = await api('/api/team/manager/ai-worker', { method: 'POST', body: { task: t.id, line: line(), level } });
    data.tasks = r.tasks; back();
    toast(`${t.name}: ${LEVEL_NAME[level]}.`);
    leads(true).catch(() => {}); // whether the inbox asks for drafts from now on
    load();
  } catch (e) { toast(e.message, 'error'); await load(); back(); }
}
const pause = onePress(async () => {
  const on = data.state !== 'paused';
  try { await api('/api/team/manager/ai-worker', { method: 'POST', body: { pause: on } }); toast(on ? 'Paused. What waits stays.' : 'It goes on.'); }
  catch (e) { toast(e.message, 'error'); }
  await load();
});
