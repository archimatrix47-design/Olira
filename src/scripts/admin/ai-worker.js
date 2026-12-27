// Admin, AI worker (lib/ai-worker.js, WO-37): the fence. What it may see, the highest level, the
// limits, its keys, and Stop: one press, no question, and its next request is refused. Numbers and
// settings only: this page never shows an enquiry or a draft.
import { $, h, api, toast, busy, onePress, confirmDialog, formatDate, timeAgo } from './api.js';

let bound = false, data = null;
const STATE = { stopped: ['Stopped', 'off'], none: ['On, nothing connected', 'off'], paused: ['Paused by the manager', 'off'], working: ['Working', 'on'] };
const post = (body) => api('/api/admin/ai-worker', { method: 'POST', body });

export async function show() {
  if (!bound) { bound = true; bind(); }
  await load();
}
async function load() {
  try { data = await api('/api/admin/ai-worker'); render(); } catch (e) { if (e.status !== 401) toast(e.message, 'error'); }
}

function render() {
  const [words, cls] = STATE[data.state], state = $('#awState');
  state.textContent = words; state.classList.toggle('on', cls === 'on'); state.classList.toggle('off', cls === 'off');
  $('#awStop').hidden = !data.running; $('#awStart').hidden = data.running;
  $('#awStart').textContent = data.stoppedAt ? 'Start again' : 'Start';
  $('#awSays').textContent = data.running ? 'Stop refuses its next request. What it has written stays readable in the enquiries, for people.' : data.stoppedAt ? `Stopped ${timeAgo(data.stoppedAt)}. Every request with its keys is refused.` : 'It was never started. Every request with its keys is refused, and no job is made.';
  $('#awSees').replaceChildren(...Object.entries(data.sees).map(([k, s]) => {
    const id = `aw-see-${k}`;
    return h('li', {}, h('div', { class: 'grow' }, h('label', { for: id }, h('strong', {}, s.name)), h('span', { id: `${id}-says` }, s.says, s.neededBy.length ? ` Without it: no "${s.neededBy.join('", no "')}".` : '')),
      h('label', { class: 'a-check' }, h('input', { class: 'a-switch', type: 'checkbox', role: 'switch', id, checked: data.see[k] || null, 'aria-describedby': `${id}-says`, onchange: (e) => see(k, e.currentTarget) })));
  }));
  $('#awMost').replaceChildren(...data.levels.map((l) => h('label', {}, h('input', { type: 'radio', name: 'awMost', value: l.id, checked: data.most === l.id || null, onchange: () => most(l) }), h('span', {}, l.name))));
  $('#awLimitFields').replaceChildren(...Object.entries(data.limitsOf).map(([k, l]) => h('div', { class: 'a-field' }, h('label', { for: `aw-limit-${k}` }, l.name), h('input', { class: 'input', id: `aw-limit-${k}`, name: k, inputmode: 'numeric', autocomplete: 'off', value: String(data.limits[k]), 'aria-describedby': `aw-limit-${k}-h` }), h('p', { class: 'hint', id: `aw-limit-${k}-h` }, `From ${l.least} to ${l.most}.`))));
  const used = (x) => `${x.jobs} ${x.jobs === 1 ? 'job' : 'jobs'} and ${x.answers} ${x.answers === 1 ? 'answer' : 'answers'}`;
  $('#awUsed').textContent = data.week.jobs || data.week.answers ? `Today: ${used(data.today)}. The last 7 days it worked: ${used(data.week)}.` : 'It has had no job yet.';
  $('#awKeys').replaceChildren(...(data.keys.length ? data.keys.map((k) => h('li', {}, h('div', { class: 'grow' }, h('strong', {}, k.name), h('span', {}, `${k.lastReadAt ? `Last here ${timeAgo(k.lastReadAt)}` : 'Not here yet'}, key ${k.hint}, made ${formatDate(k.createdAt)}`)),
    h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'aria-label': `Remove ${k.name}`, onclick: () => removeKey(k) }, 'Remove'))) : [h('li', { class: 'a-note' }, 'Nothing is connected.')]));
  const change = (c) => h('li', {}, h('div', { class: 'grow' }, h('strong', {}, c.what), h('span', {}, `${c.by}, ${formatDate(c.at)}`)));
  $('#awChanges').replaceChildren(...(data.changes.length ? data.changes.slice(0, 5).map(change) : [h('li', { class: 'a-note' }, 'Nothing was changed yet.')]));
  $('#awEarlier').hidden = data.changes.length <= 5;
  $('#awChangesOld').replaceChildren(...data.changes.slice(5).map(change));
  const WHAT = { given: 'Got a job', answer: 'Handed in an answer', skipped: 'Said it could not do it', refused: 'Handed in something that does not fit the form' };
  $('#awLog').replaceChildren(...(data.log.length ? data.log.map((l) => h('li', {}, h('div', { class: 'grow' }, h('strong', {}, `${WHAT[l.what] || l.what}: ${l.task}`), h('span', {}, `${l.key}, ${l.line}, ${formatDate(l.at)}${l.held ? `. Held back for ${l.held} ${l.held === 1 ? 'reason' : 'reasons'}` : ''}`)))) : [h('li', { class: 'a-note' }, 'Nothing yet.')]));
  $('#awNever').replaceChildren(...data.never.map((x) => h('li', {}, x)));
}
/** A setting, saved at once. The page is drawn again with what the server says holds. */
async function set(body, words, back) {
  try { data = await post(body); render(); toast(words); return true; } catch (e) { toast(e.message, 'error'); back?.(); return false; }
}
async function see(k, sw) {
  const on = sw.checked; sw.disabled = true;
  await set({ see: { [k]: on } }, `${data.sees[k].name}: ${on ? 'on' : 'off'}.`, () => { sw.checked = !on; sw.disabled = false; });
  $(`#aw-see-${k}`)?.focus({ preventScroll: true });
}
async function most(l) { await set({ most: l.id }, `The highest level is "${l.name}".`, render); $('#awMost input:checked')?.focus({ preventScroll: true }); }

function bind() {
  // one press, no question: whoever presses this is in a hurry
  $('#awStop').addEventListener('click', onePress(async () => { if (await set({ stop: true }, 'Stopped. Its keys open nothing now.')) $('#awStart').focus(); }));
  $('#awStart').addEventListener('click', onePress(async () => {
    const on = [...Object.keys(data.see).filter((k) => data.see[k]).map((k) => data.sees[k].name.replace(/^./, (c) => c.toLowerCase()))];
    if (!(await confirmDialog({ title: data.stoppedAt ? 'Start it again?' : 'Start the AI worker?', body: `Its keys work again. It may see: ${on.length ? on.join(', ') : 'nothing of an enquiry'}. The manager's levels are as they were.`, confirm: 'Start' }))) return;
    if (await set({ start: true }, 'Started.')) $('#awStop').focus();
  }));
  $('#awLimits').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget, limits = {};
    for (const k of Object.keys(data.limitsOf)) limits[k] = /^\d+$/.test(f.elements[k].value.trim()) ? Number(f.elements[k].value) : null;
    try { data = await post({ limits }); render(); toast('Limits saved.'); } catch (x) { toast(x.message, 'error'); (f.elements[x.field] || f.elements[0]).focus(); }
  });
  $('#awKeyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('#awKeyName'), name = input.value.trim();
    if (!name) { toast('Name the tool that will use the key.', 'error'); return input.focus(); }
    const done = busy(e.currentTarget.querySelector('button[type=submit]'), 'Making it');
    try {
      const r = await api('/api/admin/ai-access/keys', { method: 'POST', body: { name, purpose: 'worker' } });
      input.value = ''; await load();
      $('#awKeyValue').value = r.key; $('#awKeyShown').hidden = false; $('#awKeyValue').focus(); $('#awKeyValue').select();
    } catch (x) { toast(x.message, 'error'); }
    done();
  });
  $('#awKeyCopy').addEventListener('click', async () => {
    const v = $('#awKeyValue');
    try { await navigator.clipboard.writeText(v.value); toast('Key copied.'); } catch (e) { v.select(); toast('Select the key and copy it with Ctrl+C.', 'error'); }
  });
  // the key leaves the page as soon as it is no longer needed
  $('#awKeyDone').addEventListener('click', () => { $('#awKeyValue').value = ''; $('#awKeyShown').hidden = true; $('#awKeyName').focus(); });
}
async function removeKey(k) {
  if (!(await confirmDialog({ title: `Remove "${k.name}"?`, body: 'Its key stops working at once. To connect the tool again, make a new key.', confirm: 'Remove' }))) return;
  try { await api(`/api/admin/ai-access/keys/${encodeURIComponent(k.id)}`, { method: 'DELETE' }); toast(`${k.name} is removed. Its key opens nothing.`); await load(); $('#awKeyName').focus({ preventScroll: true }); } catch (e) { toast(e.message, 'error'); }
}
