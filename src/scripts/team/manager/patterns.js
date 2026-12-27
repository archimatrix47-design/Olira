// Manager: "Steps of a request" (WO-39): the pattern a new map is copied from, one for packaging and
// one for exports. Steps are added, named, moved up and down with buttons or by dragging the number,
// and given a person, days, documents and what they wait for; beside them the map as it will look. The
// rules are in lib/map-rules.js, checked again by the server (lib/request-map.js).
import { $, $$, h, api, toast, confirmDialog, onePress, formatDate } from '../../admin/api.js';
import { watch, touch, clean, isDirty, mayLeave } from '../../admin/tools.js';
import { LIMITS, TICKS, PAYS, cleanSteps, mapFrom } from '../../../../lib/map-rules.js';
import { session } from '../session.js';
import { mapBoard } from '../map-board.js';
import { whoField, readDays, readDocs, peopleFor } from '../map-fields.js';

let all = null, line = 'pack', steps = [], rows = [], bound = false, made = 0, timer;
const EXAMPLE = { name: 'The client', lines: ['What they asked for'] };
const blank = () => ({ id: `new-${++made}`, name: '', who: { kind: 'holder' }, days: null, docs: [], after: 'above' });

export async function show({ params } = {}) {
  if (!bound) bind();
  const want = params?.get('line');
  if (isDirty($('#ptForm'))) return; // back on this screen with unsaved work: it is still here
  if (want === 'agri' || want === 'pack') line = want;
  await load();
}
function bind() {
  bound = true;
  const form = watch($('#ptForm'));
  form.addEventListener('submit', (e) => { e.preventDefault(); save(); });
  form.addEventListener('input', () => { $('#ptWarn').replaceChildren(); clearTimeout(timer); timer = setTimeout(live, 150); });
  form.addEventListener('change', live);
  // Enter in a name makes the next step, as in a list; the button saves
  form.addEventListener('keydown', (e) => { if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return; e.preventDefault(); if (e.target.name === 'name') add(rows.findIndex((r) => r.name === e.target) + 1); });
  $('#ptAdd').addEventListener('click', () => add(rows.length));
  $('#ptEmpty').addEventListener('click', async () => {
    if (rows.length > 1 && !(await confirmDialog({ title: 'Start with an empty list?', body: 'The steps below go off this screen. Nothing changes until you press "Save the steps".', confirm: 'Empty the list' }))) return;
    steps = [blank()]; changed(); rows[0].name.focus();
  });
  for (const r of $$('input[name="patternLine"]')) r.addEventListener('change', async () => {
    if (!(await mayLeave($('#ptForm')))) { $(`input[name="patternLine"][value="${line}"]`).checked = true; return; }
    line = r.value; history.replaceState(null, '', `#patterns?line=${line}`); fill();
  });
}
async function load() {
  const view = $('[data-view="patterns"]');
  view.setAttribute('aria-busy', 'true');
  try { all = (await api('/api/team/request-patterns')).patterns; fill(); } catch (e) { if (e.status !== 401) toast(e.message, 'error'); }
  finally { view.removeAttribute('aria-busy'); }
}
/** The saved pattern of this line on the screen. */
function fill() {
  $(`input[name="patternLine"][value="${line}"]`).checked = true;
  steps = structuredClone(all[line].steps);
  $('#ptWarn').replaceChildren();
  render(); clean($('#ptForm')); said();
}
/** "First version, to be checked by the team", until a manager presses "This is right". */
function said() {
  const p = all[line];
  $('#ptSaid').replaceChildren(...[
    p.checked ? h('p', {}, h('strong', {}, 'Checked'), ` by ${p.checked.by.name}, ${formatDate(p.checked.at)}.`) : h('p', {}, h('strong', {}, 'First version, to be checked by the team.'), ' Go through the steps with the people who do them, change what is not right and save. Then press "This is right".'),
    p.saved ? h('p', { class: 'a-note' }, `Last changed by ${p.saved.by.name}, ${formatDate(p.saved.at)}.`) : null,
    p.checked ? null : h('button', { class: 'btn btn-secondary', type: 'button', onclick: right }, 'This is right')].filter(Boolean));
}
const right = onePress(async () => {
  if (isDirty($('#ptForm'))) return toast('Save the steps first: what you changed is not saved yet.', 'error');
  try { all = (await api(`/api/team/request-patterns/${line}/right`, { method: 'POST', body: { rev: all[line].rev } })).patterns; said(); toast('Marked as checked.'); }
  catch (e) { refused(e); }
});

/* ---------- the rows ---------- */
/** What stands in the fields now, as steps. */
const collect = () => rows.map((r) => r.read());
function render() {
  rows = steps.map(row);
  $('#ptSteps').replaceChildren(...rows.map((r) => r.li));
  $('#ptAdd').disabled = steps.length >= LIMITS.steps;
  live();
}
/** The list itself changed (a step added, moved, taken out): draw it again, and the form is not saved. */
function changed(words) { render(); touch($('#ptForm')); if (words) $('#ptSay').textContent = words; }
const nameOf = (s) => s.name.trim() || 'the new step';

function row(s, i) {
  const field = (label, ...input) => h('label', { class: 'a-field' }, h('span', {}, label), ...input);
  const name = h('input', { class: 'input', name: 'name', maxlength: String(LIMITS.name), autocomplete: 'off', value: s.name, 'aria-label': `Name of step ${i + 1}`, placeholder: 'What has to be done' });
  const who = whoField(line, s.who, { label: `Who does step ${i + 1}` });
  const days = h('input', { class: 'input', name: 'days', inputmode: 'numeric', autocomplete: 'off', maxlength: '3', value: s.days === null ? '' : String(s.days) });
  const docs = h('textarea', { class: 'input', name: 'docs', rows: String(Math.max(1, s.docs.length)) }, s.docs.join('\n'));
  docs.value = s.docs.join('\n');
  docs.addEventListener('input', () => { docs.rows = Math.max(1, docs.value.split('\n').length); });
  // what comes before: the step above, nothing, or steps of one's own choice
  const mode = s.after === 'above' ? 'above' : s.after.length ? 'choose' : 'start';
  const after = h('select', { class: 'input', name: 'after' }, [['above', i ? 'The step above' : 'It is the first'], ...(i ? [['start', 'Nothing, from the start']] : []), ['choose', 'Steps I choose']].map(([v, t]) => h('option', { value: v, selected: v === mode || null }, t)));
  const others = steps.map((x, k) => [x, k]).filter(([x]) => x !== s);
  const ticks = h('div', { class: 'rm-pt-after', role: 'group', 'aria-label': `What step ${i + 1} waits for`, hidden: mode !== 'choose' }, others.map(([x, k]) => h('label', { class: 'a-check' }, h('input', { type: 'checkbox', name: `after-${x.id}`, value: x.id, checked: (Array.isArray(s.after) && s.after.includes(x.id)) || null }), `${k + 1} ${nameOf(x)}`)));
  after.addEventListener('change', () => { ticks.hidden = after.value !== 'choose'; });
  const choice = (key, none, list) => h('select', { class: 'input', name: key }, h('option', { value: '' }, none), Object.entries(list).map(([v, t]) => h('option', { value: v, selected: s[key] === v || null }, t)));
  const tick = choice('tick', 'A person only', Object.fromEntries(Object.entries(TICKS).map(([k, t]) => [k, `Website, when ${t}`]))), pay = choice('pay', 'No', PAYS);
  const btn = (text, label, onclick, off, cls = 'btn-ghost') => h('button', { class: `btn ${cls} btn-sm`, type: 'button', 'aria-label': label, disabled: off || null, onclick }, text);
  const grip = h('span', { class: 'rm-pt-no', draggable: 'true', title: 'Drag to move this step' }, String(i + 1));
  const li = h('li', { class: 'a-card rm-pt-step', 'data-focus-scope': `pattern-${s.id}` },
    h('div', { class: 'rm-pt-top' }, grip, name),
    h('div', { class: 'rm-pt-fields' }, h('div', { class: 'rm-pt-who' }, field('Who does it', who.select), who.word), field('Working days', days), field('Comes after', after), field('Documents, one a line', docs)),
    ticks,
    h('div', { class: 'rm-pt-foot' },
      h('details', { class: 'rm-pt-more', open: !!(s.tick || s.pay) || null }, h('summary', {}, 'More: who ticks it, payments'), h('div', { class: 'rm-pt-fields' }, field('Who ticks it', tick), field('Is it a payment', pay))),
      btn('Up', `Move step ${i + 1}, ${nameOf(s)}, up`, () => move(i, i - 1, 'Up'), !i), btn('Down', `Move step ${i + 1}, ${nameOf(s)}, down`, () => move(i, i + 1, 'Down'), i === steps.length - 1),
      btn('Remove', `Remove step ${i + 1}, ${nameOf(s)}`, () => remove(i), steps.length === 1, 'btn-danger-quiet')));
  // dragging by the number; the buttons do the same for the keyboard and a phone
  grip.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', String(i)); e.dataTransfer.effectAllowed = 'move'; li.classList.add('is-dragged'); });
  grip.addEventListener('dragend', () => { li.classList.remove('is-dragged'); $$('.is-over', $('#ptSteps')).forEach((x) => x.classList.remove('is-over')); });
  li.addEventListener('dragover', (e) => { if (!$('.is-dragged', $('#ptSteps'))) return; e.preventDefault(); li.classList.add('is-over'); });
  li.addEventListener('dragleave', () => li.classList.remove('is-over'));
  li.addEventListener('drop', (e) => { e.preventDefault(); const from = Number(e.dataTransfer.getData('text/plain')); if (Number.isInteger(from) && from !== i && steps[from]) move(from, i); });
  const read = () => ({
    id: s.id, name: name.value, who: who.read(), days: readDays(days), docs: readDocs(docs),
    after: after.value === 'above' ? 'above' : after.value === 'start' ? [] : $$('input', ticks).filter((x) => x.checked).map((x) => x.value),
    ...(tick.value && { tick: tick.value }), ...(pay.value && { pay: pay.value }),
  });
  return { li, name, read };
}
function add(at) {
  if (steps.length >= LIMITS.steps) return toast(`A map can have up to ${LIMITS.steps} steps.`, 'error');
  steps = collect(); steps.splice(at, 0, blank());
  changed(`A new step ${at + 1} of ${steps.length}.`);
  rows[at].name.focus(); rows[at].li.scrollIntoView({ block: 'nearest' });
}
function move(from, to, button) {
  steps = collect();
  const [s] = steps.splice(from, 1);
  steps.splice(to, 0, s);
  changed(`${nameOf(s)} is step ${to + 1} of ${steps.length} now.`);
  // the keyboard stays on the button that moved it, or on the other one at the end of the list
  const own = $$('.rm-pt-foot button', rows[to].li), wanted = own.find((b) => b.textContent === button && !b.disabled) || own.find((b) => !b.disabled);
  if (button) wanted?.focus();
}
/** The steps without one of them: what waited for it alone waits for the step above again. */
export const without = (list, i) => list.filter((_, k) => k !== i).map((s) => {
  if (!Array.isArray(s.after) || !s.after.includes(list[i].id)) return s;
  const after = s.after.filter((x) => x !== list[i].id);
  return { ...s, after: after.length ? after : 'above' };
});
function remove(i) {
  steps = collect();
  const gone = steps[i];
  steps = without(steps, i);
  changed(`${nameOf(gone)} is taken out. ${steps.length} steps.`);
  rows[Math.min(i, rows.length - 1)].name.focus();
}

/* ---------- the picture, and saving ---------- */
/** The map as a new request would get it; what is wrong is said in its place, in the server's words. */
function live() {
  const r = cleanSteps(collect().filter((s) => s.name.trim() || s.docs.length), { people: peopleFor(line), known: steps.map((s) => s.id), newId: () => `new-${++made}` });
  const box = $('#ptLive');
  if (r.error) { box.replaceChildren(h('p', { class: 'a-note' }, steps.some((s) => s.name) || rows.some((x) => x.name.value.trim()) ? r.error : 'Give the first step a name.')); return; }
  let n = 0;
  const rec = { status: 'won', files: [], assignee: null, map: mapFrom(r.steps, { line, newId: () => `doc-${++n}` }) };
  box.replaceChildren(mapBoard(rec, EXAMPLE, { week: session.week, holder: 'Whoever holds it' }), ...(r.steps.some((s) => s.pay === 'paid') ? [] : [h('p', { class: 'a-note' }, 'No step is the last payment, so these orders are not counted under "Won, not yet paid" on the dashboard. Under "More" of that step, choose "Paid in full".')]));
}
function refused(e) {
  if (e.status === 401) return;
  const warn = $('#ptWarn');
  warn.replaceChildren(e.message);
  if (e.data?.code === 'pattern_changed') warn.append(' ', h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => { clean($('#ptForm')); load(); } }, 'Load it again'));
  const bad = Number.isInteger(e.data?.step) && rows[e.data.step];
  if (bad) { bad.name.setAttribute('aria-invalid', 'true'); bad.name.addEventListener('input', () => bad.name.removeAttribute('aria-invalid'), { once: true }); bad.name.focus(); } else warn.scrollIntoView({ block: 'nearest' });
}
const save = onePress(async () => {
  try {
    all = (await api(`/api/team/request-patterns/${line}`, { method: 'POST', body: { steps: collect(), rev: all[line].rev } })).patterns;
    fill();
    toast('Saved. New maps start with these steps; the maps that are running stay as they are.');
  } catch (e) { refused(e); }
});
