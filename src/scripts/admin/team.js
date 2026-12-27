// Staff accounts: the marketing teams (agriculture, packaging), the
// managers and the accountant. Each signs in at /team/ with their own email and password, and the
// role decides which workspace opens.
import { $, h, api, toast, confirmDialog, busy, timeAgo } from './api.js';
import { mayLeave } from './tools.js';
import { isEmail } from '../../../lib/text.js';

let members = [];
let editingId = null;
let bound = false;
const form = () => $('#teamForm');
const TEAM = { agri: 'Agriculture team', pack: 'Packaging team', manager: 'Manager', accountant: 'Accountant' };
const ORDER = { manager: 0, agri: 1, pack: 2, accountant: 3 };

export async function show() {
  if (!bound) { bound = true; bind(); }
  closeWelcome(); // a password shown after a save is not shown again on the next visit
  try {
    const r = await api('/api/admin/team');
    members = r.members || [];
    renderList();
  } catch (e) { if (e.status !== 401) toast(e.message, 'error'); }
}

function renderList() {
  const ul = $('#teamList');
  const count = (role) => members.filter((m) => m.role === role && m.active).length;
  const n = (k) => `${count(k)} ${k === 'manager' ? (count(k) === 1 ? 'manager' : 'managers') : `in ${k === 'agri' ? 'agriculture' : 'packaging'}`}`;
  $('#teamSummary').textContent = members.length ? `Active: ${n('manager')}, ${n('agri')}, ${n('pack')}${count('accountant') ? `, ${count('accountant')} ${count('accountant') === 1 ? 'accountant' : 'accountants'}` : ''}.` : '';
  if (!members.length) {
    ul.replaceChildren(h('li', { class: 'a-empty', style: 'display:block' }, h('strong', {}, 'No staff accounts yet'), 'Add the marketing teams and a manager. Enquiries are worked in their workspaces, not here.'));
    return;
  }
  const sorted = members.slice().sort((a, b) => (ORDER[a.role] ?? 9) - (ORDER[b.role] ?? 9) || a.name.localeCompare(b.name));
  ul.replaceChildren(...sorted.map((m) => h('li', { class: editingId === m.id ? 'is-editing' : '' },
    h('span', { class: `a-avatar ${m.role}`, 'aria-hidden': 'true' }, initials(m.name)),
    h('div', { class: 'grow' },
      h('strong', {}, m.name, m.active ? null : h('span', { class: 'a-tag warn', style: 'margin-left:8px' }, 'Switched off')),
      h('span', {}, `${m.email}`),
      h('span', { class: 'a-row-meta' }, h('span', { class: `a-tag ${m.role}` }, TEAM[m.role]), m.lastLoginAt ? `Last signed in ${timeAgo(m.lastLoginAt)}` : 'Has not signed in yet', m.mustChange ? h('span', {}, 'Still on the first password') : null)),
    h('div', { class: 'a-row-actions' },
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'aria-label': `Edit ${m.name}`, onclick: () => edit(m) }, 'Edit'),
      h('button', { class: 'btn btn-danger-quiet btn-sm', type: 'button', 'aria-label': `Remove ${m.name}`, onclick: () => remove(m) }, 'Remove')))));
}
const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

function bind() {
  form().addEventListener('submit', submit);
  $('#teamCancel').addEventListener('click', reset);
  $('#teamGenerate').addEventListener('click', () => {
    const pw = generatePassword();
    const input = form().elements.password;
    input.type = 'text'; input.value = pw;
    $('#teamPwToggle').textContent = 'Hide'; $('#teamPwToggle').setAttribute('aria-pressed', 'true');
    input.focus(); input.select();
    toast('Password created. Copy it now and give it to the team member privately.');
  });
  $('#teamWelcomeCopy').addEventListener('click', copyWelcome);
  $('#teamWelcomeDone').addEventListener('click', () => { closeWelcome(); $('#tmName').focus(); });
  $('#teamPwToggle').addEventListener('click', (e) => {
    const input = form().elements.password, showIt = input.type === 'password';
    input.type = showIt ? 'text' : 'password';
    e.currentTarget.textContent = showIt ? 'Hide' : 'Show';
    e.currentTarget.setAttribute('aria-pressed', String(showIt));
  });
  reset();
}

// 20 characters from an alphabet without look-alikes, in groups of five
function generatePassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint32Array(20));
  const chars = [...bytes].map((b) => abc[b % abc.length]).join('');
  return chars.match(/.{5}/g).join('-');
}

function reset() {
  editingId = null;
  form().reset();
  $('#teamTitle').textContent = 'Add a person';
  $('#teamSave').textContent = 'Add person';
  $('#teamCancel').hidden = true;
  $('#teamPwHint').textContent = 'At least 12 characters. Create one and share it privately; they can change it after signing in.';
  form().elements.active.checked = true;
  form().dispatchEvent(new Event('saved')); // a fresh form has nothing unsaved (tools.js)
  renderList();
}

async function edit(m) {
  if (!(await mayLeave(form(), 'the changes to this account'))) return;
  closeWelcome();
  editingId = m.id;
  const f = form();
  f.elements.name.value = m.name;
  f.elements.email.value = m.email;
  f.elements.role.value = m.role;
  f.elements.active.checked = m.active;
  f.elements.password.value = '';
  $('#teamTitle').textContent = `Edit ${m.name}`;
  $('#teamSave').textContent = 'Save changes';
  $('#teamCancel').hidden = false;
  $('#teamPwHint').textContent = 'Leave blank to keep the current password. A new password, a new role or switching the account off signs them out everywhere.';
  f.dispatchEvent(new Event('saved'));
  renderList();
  f.elements.name.focus();
}

async function submit(e) {
  e.preventDefault();
  const f = form();
  const member = {
    id: editingId || undefined,
    name: f.elements.name.value.trim(), email: f.elements.email.value.trim(), role: f.elements.role.value,
    active: f.elements.active.checked, password: f.elements.password.value,
  };
  const fail = (el, msg) => { toast(msg, 'error'); el.setAttribute('aria-invalid', 'true'); el.addEventListener('input', () => el.removeAttribute('aria-invalid'), { once: true }); el.focus(); };
  if (!member.name) return fail(f.elements.name, 'Give the person a name.');
  if (!isEmail(member.email)) return fail(f.elements.email, 'Enter their work email address. Buyers\' replies go to it.');
  if (!member.role) return fail(f.querySelector('input[name=role]'), 'Choose the Agriculture team, the Packaging team, Manager or Accountant.');
  if (!editingId && member.password.length < 12) return fail(f.elements.password, 'Set a first password of at least 12 characters.');
  if (editingId && member.password && member.password.length < 12) return fail(f.elements.password, 'The new password needs at least 12 characters.');
  // switching off or moving someone to another team: first how many open enquiries go back (WO-13, SX-10)
  const was = editingId && members.find((x) => x.id === editingId);
  const leaving = was && ((was.active && !member.active) ? 'off' : was.role !== member.role ? 'moved' : null);
  if (leaving) {
    const held = await heldCount(was.id);
    const ok = await confirmDialog({ title: leaving === 'off' ? `Switch off ${was.name}?` : member.role === 'accountant' ? `Make ${was.name} the accountant?` : `Move ${was.name} to the ${TEAM[member.role]}?`, body: `${backText(held)} ${leaving === 'off' ? 'They are signed out and cannot sign in until the account is switched on again.' : 'They are signed out and sign in again to the other workspace.'}`, confirm: leaving === 'off' ? 'Switch off' : 'Move' });
    if (!ok) return;
  }
  const done = busy($('#teamSave'));
  try {
    const r = await api('/api/admin/team', { method: 'POST', body: { member } });
    const idx = members.findIndex((m) => m.id === r.member.id);
    if (idx >= 0) members[idx] = r.member; else members.push(r.member);
    toast(idx >= 0 ? `${r.member.name} saved.${r.handedBack ? ` ${r.handedBack} open ${r.handedBack === 1 ? 'enquiry is' : 'enquiries are'} back in To accept; the team and the managers were told.` : ''}` : `${r.member.name} can now sign in at /team/.`);
    reset();
    if (member.password && r.member.active) welcome(r.member, member.password, idx < 0);
  } catch (x) { toast(x.message, 'error'); }
  finally { done(); }
}

async function remove(m) {
  const held = await heldCount(m.id);
  const ok = await confirmDialog({ title: `Remove ${m.name}?`, body: `${backText(held)} They are signed out and can no longer open the workspace. Closed enquiries keep their name. To pause an account instead, edit it and switch it off.`, confirm: 'Remove' });
  if (!ok) return;
  try {
    await api(`/api/admin/team/${encodeURIComponent(m.id)}`, { method: 'DELETE' });
    members = members.filter((x) => x.id !== m.id);
    if (editingId === m.id) reset(); else renderList();
    toast(`${m.name} removed.`);
  } catch (e) { toast(e.message, 'error'); }
}


/**
 * The text to give a new colleague, or someone whose password was set again (SX-9): where to sign
 * in, their email and the password, shown once. They choose their own at the first sign in.
 */
export function welcomeText({ name, email }, password, created, origin) {
  const first = String(name || '').trim().split(/\s+/)[0] || 'there';
  return [
    `Hello ${first},`, '',
    created ? 'Your account for the Olira staff workspace is ready.' : 'Your password for the Olira staff workspace was set again.', '',
    `Sign in at: ${origin}/team/`,
    `Email: ${email}`,
    `${created ? 'First password' : 'Password'}: ${password}`, '',
    'When you sign in, you choose your own password. After that only you know it.',
    ...(created ? ['The guide for your first hour is under Help in the menu.'] : []),
  ].join('\n');
}
function welcome(m, password, created) {
  $('#teamWelcomeTitle').textContent = created ? `Give this to ${m.name}` : `The new password for ${m.name}`;
  $('#teamWelcomeText').value = welcomeText(m, password, created, location.origin);
  $('#teamWelcome').hidden = false;
  $('#teamWelcomeCopy').focus();
}
function closeWelcome() {
  const box = $('#teamWelcome');
  if (!box) return;
  box.hidden = true;
  $('#teamWelcomeText').value = ''; // the password leaves the page
}
async function copyWelcome() {
  const text = $('#teamWelcomeText');
  try { await navigator.clipboard.writeText(text.value); toast('Copied. Paste it into a private message to them.'); }
  catch { text.focus(); text.select(); toast('Press Ctrl+C (or Copy on a phone) to copy the selected text.'); }
}

/** How many open enquiries this person holds and steps of requests they do: numbers only, the admin never sees enquiries (WO-13, SX-10, WO-39). */
const heldCount = (id) => api(`/api/admin/team/${encodeURIComponent(id)}/held`).catch(() => null);
export const backText = (h) => {
  if (h?.open == null) return 'Any open enquiries they hold go back to To accept, and the team and the managers are told.';
  const n = h.open, k = h.steps || 0;
  return [n === 0 ? 'They hold no open enquiries.' : `${n} open ${n === 1 ? 'enquiry goes' : 'enquiries go'} back to To accept, and the team and the managers are told.`,
    k ? `${k} ${k === 1 ? 'step' : 'steps'} of requests they were to do ${k === 1 ? 'falls' : 'fall'} to whoever holds the request, and they are told.` : null].filter(Boolean).join(' ');
};
