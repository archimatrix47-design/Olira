// The single sign in for the staff workspaces: the two marketing teams, the
// managers and the accountant. The server returns the account's role, set by the administrator,
// and that decides which workspace opens. Nobody has to know which link to pick.
import '../common.js'; // theme toggle and the live logo
import '../admin/motion.js'; // keyboard or pointer, for motion decisions
import { $, api, useTokenKey, setToken, readStoredToken } from '../admin/api.js';

const PAGE = { agri: '/team/agriculture/', pack: '/team/packaging/', manager: '/team/manager/', accountant: '/team/accountant/' };
const TEAM_KEY = 'teamToken';

const form = $('#teamLoginForm'), busy = $('#signinBusy'), err = $('#tLoginError');
const q = new URLSearchParams(location.search);

/** Where a workspace sent us back from, honoured only when the role may open it. */
function destination(role) {
  const next = q.get('next');
  const safe = next && next.startsWith('/team/') && !next.startsWith('//');
  if (safe && PAGE[role] && next.startsWith(PAGE[role])) return next;
  return PAGE[role] || '/team/';
}

function showForm(message) {
  busy.hidden = true; form.hidden = false;
  err.hidden = !message; err.textContent = message || '';
  ($('#tEmail').value ? $('#tPass') : $('#tEmail')).focus();
}
/** A calm line above the fields: signing out is not an error. */
function showNote(text) {
  const note = $('#signinNote');
  note.hidden = !text; note.textContent = text || '';
}

const CHOOSE = 'Choose your own password first: sign in with the password the administrator gave you, and this page asks you for a new one.';
const startMessage = q.get('m') === 'expired' ? 'Your session has ended. Sign in again to continue.' : q.get('m') === 'choose' ? CHOOSE : '';
if (q.get('m') === 'signedout') showNote('You are signed out.');

/* ---------- already signed in? then this page is a pass through ---------- */
async function resume() {
  if (readStoredToken(TEAM_KEY)) {
    useTokenKey(TEAM_KEY);
    try {
      const me = await api('/api/team/me');
      if (me.user.mustChange) { setToken(null); showForm(CHOOSE); return; } // SX-9: the own password first
      if (PAGE[me.user.role]) { location.replace(destination(me.user.role)); return; }
      setToken(null);
    } catch (e) {
      setToken(null); // the token is stale, fall through to the form
    }
  }
  showForm(startMessage);
}
useTokenKey(TEAM_KEY);
resume();


/* ---------- sign in ---------- */
$('#tTogglePass').addEventListener('click', (e) => {
  const input = $('#tPass'), showIt = input.type === 'password';
  input.type = showIt ? 'text' : 'password';
  e.currentTarget.textContent = showIt ? 'Hide' : 'Show';
  e.currentTarget.setAttribute('aria-pressed', String(showIt));
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('#tEmail').value.trim(), password = $('#tPass').value;
  const btn = form.querySelector('button[type=submit]');
  if (!email || !password) {
    err.textContent = 'Enter your work email and password.'; err.hidden = false;
    (email ? $('#tPass') : $('#tEmail')).focus();
    return;
  }
  btn.disabled = true; btn.textContent = 'Signing in';
  try {
    const res = await fetch('/api/team/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.token) {
      // still on the password the administrator typed: choose their own first. The session is kept
      // only in this page until then, so leaving it means signing in, and being asked, again (SX-9)
      if (data.member?.mustChange) { firstPassword(data.token, password, data.member.role); return; }
      useTokenKey(TEAM_KEY); setToken(data.token);
      // straight into the workspace the administrator put this account on
      location.replace(destination(data.member?.role));
      return;
    }
    err.textContent = data.error || (res.status === 429 ? 'Too many attempts. Wait a few minutes and try again.' : 'That email and password do not match.');
    err.hidden = false; $('#tPass').select();
  } catch (x) {
    err.textContent = 'Could not reach the server. Check the connection and try again.'; err.hidden = false;
  } finally { btn.disabled = false; btn.textContent = 'Sign in'; }
});

/* ---------- the first sign in: an own password (SX-9) ---------- */
function firstPassword(token, first, role) {
  form.hidden = true;
  const box = $('#teamFirstPass'), input = $('#tNewPass'), error = $('#tNewPassError');
  box.hidden = false;
  input.focus();
  const say = (text) => { error.textContent = text; error.hidden = !text; if (text) input.focus(); };
  $('#tToggleNew').addEventListener('click', (e) => {
    const showIt = input.type === 'password';
    input.type = showIt ? 'text' : 'password';
    e.currentTarget.textContent = showIt ? 'Hide' : 'Show';
    e.currentTarget.setAttribute('aria-pressed', String(showIt));
  });
  box.addEventListener('submit', async (e) => {
    e.preventDefault();
    const next = input.value;
    if (next.length < 12) return say('At least 12 characters, please. A short sentence works well.');
    if (next === first) return say('That is the password the administrator gave you. Choose a new one.');
    const btn = box.querySelector('button[type=submit]');
    btn.disabled = true; btn.textContent = 'Saving';
    try {
      const res = await fetch('/api/team/password', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ current: first, next }) });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.token) {
        useTokenKey(TEAM_KEY); setToken(data.token);
        location.replace(destination(role));
        return;
      }
      say(data.error || 'The password could not be saved. Try again.');
    } catch (x) {
      say('Could not reach the server. Check the connection and try again.');
    } finally { btn.disabled = false; btn.textContent = 'Save and open my workspace'; }
  });
}
