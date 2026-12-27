// My account: who is signed in, and changing the password.
import { $, h, api, setToken, toast, busy } from '../admin/api.js';
import { session, teamOf, awayOf, awayDay, memberName, loadAway } from './session.js';
import { dayKey } from '../../../lib/format.js';

let bound = false;
export function show() {
  const u = session.user;
  $('#accountProfile').replaceChildren(
    ...[['Name', u.name], ['Email', u.email || 'Not set'], ['Role', u.roleLabel]].map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v))));
  const works = !!$('#accountAwayForm'); // the accountant holds no enquiry: no stand-in and no morning email (WO-30)
  if (works) { showAway(); showMorning(); }
  const form = $('#accountPassForm');
  if (bound) return;
  bound = true;
  if (works) bindAway();
  if (works) $('#morningEmail').addEventListener('change', async (e) => {
    const on = e.target.checked;
    try { await api('/api/team/reminders', { method: 'POST', body: { morning: on } }); toast(on ? 'The morning email is on.' : 'The morning email is off.'); }
    catch (x) { e.target.checked = !on; toast(x.message, 'error'); }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const cur = $('#apCurrent'), next = $('#apNew'), again = $('#apNew2'), err = $('#apErr');
    const fail = (el, msg) => { err.textContent = msg; err.hidden = false; el.setAttribute('aria-invalid', 'true'); el.focus(); };
    [cur, next, again].forEach((el) => el.removeAttribute('aria-invalid')); err.hidden = true;
    if (!cur.value) return fail(cur, 'Enter your current password.');
    if (next.value.length < 12) return fail(next, 'The new password needs at least 12 characters.');
    if (next.value !== again.value) return fail(again, 'The two new passwords do not match.');
    const done = busy(form.querySelector('button[type=submit]'));
    try {
      const r = await api('/api/team/password', { method: 'POST', body: { current: cur.value, next: next.value } });
      setToken(r.token);
      form.reset();
      form.dispatchEvent(new Event('saved'));
      toast('Password changed. You stay signed in here; other devices are signed out.');
    } catch (x) { fail(cur, x.message); }
    finally { done(); }
  });
}

/* ---------- away, with a stand-in (WO-13) ---------- */
function showAway() {
  const form = $('#accountAwayForm'), u = session.user, a = awayOf(u.id);
  // the manager sets it for the teams on Team performance; a stand-in is someone on the same team
  const mates = teamOf(u.role).filter((m) => m.id !== u.id);
  $('#awayStandIn').replaceChildren(h('option', { value: '' }, mates.length ? 'Nobody: the manager hands my work out' : 'Nobody else is on the team'), ...mates.map((m) => h('option', { value: m.id }, m.name)));
  $('#awayUntil').min = dayKey();
  $('#awayUntil').value = a?.until || '';
  $('#awayStandIn').value = a?.standIn || '';
  $('#awayBack').hidden = !a;
  $('#awayNow').textContent = a ? `You are away until ${awayDay(a.until)}${a.standIn ? `, and ${memberName(a.standIn)} stands in` : ''}. Change it here, or press "I am back".` : 'Leave or a day off: say until when, and who looks after your enquiries meanwhile. They see your open work in Follow-ups and can take it over; the manager sees "away" beside your name.';
  form.dispatchEvent(new Event('saved'));
}
function bindAway() {
  const form = $('#accountAwayForm');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const until = $('#awayUntil');
    if (!until.value) { toast('Choose your last day away.', 'error'); return until.focus(); }
    const done = busy(form.querySelector('button[type=submit]'));
    try {
      await api('/api/team/away', { method: 'POST', body: { until: until.value, standIn: $('#awayStandIn').value || null } });
      await loadAway(); showAway();
      toast(`Saved: away until ${awayDay(until.value)}.`);
    } catch (x) { toast(x.message, 'error'); }
    finally { done(); }
  });
  $('#awayBack').addEventListener('click', async () => {
    try { await api('/api/team/away', { method: 'POST', body: { back: true } }); await loadAway(); showAway(); toast('Welcome back. Your enquiries are yours as before.'); }
    catch (x) { toast(x.message, 'error'); }
  });
}

/* ---------- the morning email (WO-12) ---------- */
async function showMorning() {
  const box = $('#morningEmail');
  try {
    const r = await api('/api/team/reminders');
    box.checked = r.morning;
    $('#morningNote').textContent = r.on ? 'You always get an email when the manager hands you an enquiry, and your team when an enquiry waits past the accept limit.' : 'The site administrator has switched reminder emails off for everyone for now. Your choice is kept for when they are on again.';
  } catch (e) { box.disabled = true; }
}
