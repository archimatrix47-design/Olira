// Admin screen: the mail account the site sends from, and a test message.
import { $, h, api, save, toast, formatDate } from './api.js';
import { bindOnce, invalid } from './form-help.js';
import { mailProblem } from '../../../lib/mail-words.js';

/** The mail server's own words, folded away for the technical helper (SX-13). */
const details = (said) => h('details', { class: 'a-details' }, h('summary', {}, 'Details'), h('p', {}, `The mail server answered: ${said}`));

export async function showEmail() {
  const form = $('#emailForm');
  bindOnce('email', () => form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = (n) => form.elements[n].value.trim();
    for (const [n, msg] of [['smtpHost', 'Enter the SMTP server, for example smtp.gmail.com.'], ['smtpPort', 'Enter the port, usually 587.'], ['smtpUser', 'Enter the sending account email.'], ['recipientEmail', 'Enter where enquiries should be sent.']]) {
      if (!v(n)) return invalid(form.elements[n], msg);
    }
    if (!/^\d{2,5}$/.test(v('smtpPort'))) return invalid(form.elements.smtpPort, 'The port is a number, usually 587 or 465.');
    const body = { smtpHost: v('smtpHost'), smtpPort: v('smtpPort'), smtpUser: v('smtpUser'), smtpPassword: form.elements.smtpPassword.value, recipientEmail: v('recipientEmail'), fromName: v('fromName') };
    const r = await save(form.querySelector('button[type=submit]'), async () => {
      const out = await api('/api/email-config', { method: 'POST', body });
      form.elements.smtpPassword.value = '';
      loadEmail();
      loadReminders();
      return out;
    });
    // on a server whose own settings hold the account, saving here does not change how the website sends: say so
    if (r) toast(r.source === 'environment' ? 'Saved as a copy. The website still sends with the mail account set on the server.' : 'Email settings saved.');
  }));
  bindOnce('emailTest', () => $('#emailTest').addEventListener('click', testEmail));
  bindOnce('remindOn', () => $('#remindOn').addEventListener('change', async (e) => {
    const on = e.target.checked;
    try { await api('/api/admin/reminders', { method: 'POST', body: { on } }); toast(on ? 'Reminder emails are on.' : 'Reminder emails are off for everyone.'); }
    catch (x) { e.target.checked = !on; toast(x.message, 'error'); }
  }));
  loadEmail();
  loadReminders();
}

/* WO-12: the one switch for all reminder emails, and when the cron job last ran */
async function loadReminders() {
  const box = $('#remindOn'), out = $('#remindRun');
  try {
    const r = await api('/api/admin/reminders');
    box.checked = r.on;
    out.textContent = r.lastRun ? `The reminder job last ran ${formatDate(r.lastRun)}.` : 'The reminder job has not run yet: until your technical helper switches it on, only the hand-over email goes out.';
    // what went wrong in the last run, in plain words, with the step that fixes it
    const warn = $('#remindProblem');
    const lines = [];
    if (r.problem === 'no_mail_account') lines.push('No reminder went out: the reminder job cannot see a mail account. To fix it, type the mail account\'s password in the form above and press Save. The job reads it from what is saved here.');
    if (r.failures?.length) lines.push(`The last run could not send ${r.failures.length === 1 ? 'one email' : `${r.failures.length} emails`}, to ${[...new Set(r.failures.flatMap((f) => f.to))].join(', ')}. Each is tried again every quarter of an hour. Check that the address is right in Staff accounts.`);
    warn.hidden = !lines.length;
    warn.replaceChildren(...lines.map((t) => h('p', {}, t)), ...(r.failures?.length ? [h('details', {}, h('summary', {}, 'Details for the helper'), h('p', {}, r.failures.map((f) => `${f.to.join(', ')}: ${f.error}`).join(' | ')))] : []));
  } catch { box.disabled = true; }
}

/* the saved settings, tried for real: the mail server's answer is shown as it is */
async function testEmail() {
  const btn = $('#emailTest'), out = $('#emailTestResult');
  btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.textContent = 'Sending';
  out.hidden = false; out.className = 'a-test-result'; out.textContent = 'Sending a test email with the saved settings.';
  try {
    const r = await api('/api/admin/email-test', { method: 'POST', body: {} });
    out.className = 'a-test-result is-ok';
    out.textContent = `Sent to ${r.to}. Check that inbox: if it arrived, enquiries will too. If it is not there in a few minutes, look in spam.`;
  } catch (e) {
    out.className = 'a-test-result is-error';
    // plain words and one next step; the server's own words behind Details (SX-13)
    if (e.status === 400) out.textContent = e.message;
    else { const p = mailProblem(e.message); out.replaceChildren(h('span', {}, `It did not send. ${p.text} ${p.step}`), details(e.message)); }
  } finally {
    btn.disabled = false; btn.removeAttribute('aria-busy'); btn.textContent = 'Send a test email';
    loadEmail(); // the state at the top follows the last test
  }
}
async function loadEmail() {
  const form = $('#emailForm'), state = $('#emailState');
  try {
    const [c, last] = await Promise.all([api('/api/email-config'), api('/api/admin/health').then((s) => s?.email).catch(() => null)]);
    for (const n of ['smtpHost', 'smtpPort', 'smtpUser', 'recipientEmail', 'fromName']) form.elements[n].value = c?.[n] ?? '';
    const ok = c?.smtpHost && c?.smtpUser && c?.recipientEmail;
    // set up is not the same as working: no green state while the last test email failed (SX-13)
    const failed = ok && last?.ok === false;
    state.className = `a-status ${ok && !failed ? 'on' : 'off'}`;
    state.textContent = failed ? 'Last test email failed' : ok ? `Sending to ${c.recipientEmail}` : 'Not set up';
    // the server's own settings win over this form (WO-12 follow-up)
    const src = $('#emailSource');
    src.hidden = c?.source !== 'environment';
    src.textContent = c?.source === 'environment' ? `The website sends with the mail account set on the server (cPanel, Setup Node.js App), shown below. That setting wins: saving here does not change how the website sends. Saving keeps a copy, which the reminder emails use when they cannot see the server's setting.${c.fileReady ? '' : ' The copy has no password yet: type the mail account\'s password and press Save.'}` : '';
  } catch (e) {
    state.className = 'a-status off';
    state.textContent = 'Not set up';
  }
}
