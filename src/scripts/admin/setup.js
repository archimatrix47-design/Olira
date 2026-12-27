// Overview for the administrator: what the website needs to run well, and the
// accounts that work it. Enquiries, traffic and the catalogues belong to the
// manager and the marketing teams, so this page only points at them.
import { $, h, api, toast, timeAgo, formatDate } from './api.js';
import * as store from './store.js';
import { statusIcon } from './widgets.js';
import { int, staffDate } from '../../../lib/format.js';
import { certAlerts, certHealth } from './cert-alerts.js';
import { inStudio } from '../../../lib/catalogue-facts.js';
import { mailProblem } from '../../../lib/mail-words.js';

const view = () => $('[data-view="overview"]');

export async function show() {
  view().setAttribute('aria-busy', 'true');
  try {
    const [setup, prods, bags, site] = await Promise.all([store.setup(), store.products().catch(() => null), store.packaging().catch(() => null), api('/api/admin/health').catch(() => null)]);
    renderAttention(setup, site);
    renderSite(site);
    renderHealth(setup, prods, bags, site);
    renderAccounts(setup.team);
  } catch (e) {
    if (e.status !== 401) toast(e.message, 'error');
  } finally {
    $('#ovAttention > .v-skeleton')?.remove(); // shows the cards below even when the overview could not load
    view().removeAttribute('aria-busy');
  }
}

const members = (team) => (team?.members || []).filter((m) => m.active !== false);

function renderAttention(setup, site) {
  const items = [];
  // detail: the technical words, behind "Details" for the helper (SX-13)
  const add = (level, title, text, href, action, detail) => items.push({ level, title, text, href, action, detail });
  const st = setup.status;
  // null means the settings could not be read, which is not the same as "not set up"
  if (setup.email && !setup.email.smtpHost) add('high', 'Email delivery is not set up', 'Enquiries are saved, but no one is notified, buyers get no confirmation and the teams cannot send replies from their workspaces.', '#email', 'Set up');
  if (st?.undelivered30) add('high', `${st.undelivered30} ${st.undelivered30 === 1 ? 'enquiry notification' : 'enquiry notifications'} did not go out in 30 days`, 'The enquiries are safe in the workspaces. Check the mail account so the next ones arrive.', '#email', 'Check email');
  if (site?.checks?.failing?.length) add('high', 'The server reports a problem', `${site.checks.failing.map((k) => CHECK_NAME[k] || k).join(', ')}. See Site health below, and ask the hosting company if it stays.`, null, null);
  if (site?.email && site.email.ok === false) { const p = mailProblem(site.email.error); add('high', 'The last test email failed', `${p.text} ${p.step}`, '#email', 'Check email', site.email.error ? `The mail server answered: ${site.email.error}` : ''); }
  if (site?.backup?.late) add('high', site.backup.at ? 'No backup for more than 48 hours' : 'No backup has been made yet', `${site.backup.at ? `The last one is from ${backupTime(site.backup.at)}. ` : ''}The enquiries, the photos and the settings should be copied every night. Ask your technical helper to check the nightly backup.`, null, null, BACKUP_JOB);
  if (st?.formFails30) add('high', `Visitors saw a sending error ${st.formFails30} ${st.formFails30 === 1 ? 'time' : 'times'} in 30 days`, 'The form offered them WhatsApp, email or a call instead. Check the email settings.', '#email', 'Check email');
  const people = members(setup.team);
  if (setup.team && !people.some((m) => m.role === 'manager')) add('medium', 'No manager account', 'Nobody oversees the enquiries of both lines or hands them out. Add a person with the Manager role.', '#team', 'Add a manager');
  for (const [role, name] of [['agri', 'agriculture'], ['pack', 'packaging']]) {
    if (setup.team && !people.some((m) => m.role === role)) add('medium', `No one on the ${name} team`, `${name[0].toUpperCase()}${name.slice(1)} enquiries wait for a manager to answer them, and the ${name} catalogue has no one to keep it up to date.`, '#team', 'Add someone');
  }
  if (!setup.contacts?.phones?.length) add('medium', 'No phone number saved', 'The call and WhatsApp buttons on the website need at least one.', '#company', 'Add a number');
  for (const c of certAlerts(setup.certs, { unlisted: setup.unlisted })) add(c.level, c.title, c.text, '#certifications', c.level === 'high' ? 'Renew' : 'Upload');
  if (!items.length) add('ok', 'Nothing needs attention', 'Email delivery works and every role has someone on it.', null, null);
  $('#ovAttention').replaceChildren(...items.map((i) => h('li', { class: `is-${i.level}` },
    h('div', {}, h('strong', {}, i.title), h('span', {}, i.text), i.detail ? h('details', { class: 'a-details' }, h('summary', {}, 'Details'), h('p', {}, i.detail)) : null),
    i.href ? h('a', { class: `btn btn-sm ${i.level === 'high' ? 'btn-primary' : 'btn-secondary'}`, href: i.href }, i.action) : null)));
}

// Designable in the studio: a photo with print corners, or a measured box shown in 3D
// (catalogue-facts.js, the same rule as the packaging page).

// for the technical helper: where the nightly backup is set up (CPANEL_DEPLOY.md, Cron jobs)
const BACKUP_JOB = 'cPanel, Cron Jobs: the job at 03:15 that runs scripts/backup-data.sh. Its log is olira-backups/backup.log.';

function renderHealth(setup, prods, bags, site) {
  const list = prods || [];
  const withPhoto = list.filter((p) => p.image).length;
  const shown = bags || [];
  const withPackPhoto = shown.filter((p) => p.image).length, designable = shown.filter(inStudio).length;
  const team = (name) => `The ${name} team looks after this in its workspace`;
  // [status, title, text, link to fix it here, or null when it is someone else's work]
  const rows = [
    setup.email === null
      ? ['optional', 'Email delivery', 'Could not check just now. Open Email delivery to see the settings', '#email']
      // set up is not working: a tick only while the last test email did not fail (SX-13)
      : site?.email?.ok === false && setup.email.smtpHost ? ['todo', 'Email delivery', `Set up, but the last test email failed. ${mailProblem(site.email.error).text}`, '#email']
        : [setup.email.smtpHost ? 'ok' : 'todo', 'Email delivery', setup.email.smtpHost ? `Enquiries go to ${setup.email.recipientEmail}, with copies to the teams` : 'Not set up, so nobody is notified', '#email'],
    [setup.contacts?.phones?.length ? 'ok' : 'todo', 'Phone numbers', setup.contacts?.phones?.length ? `${setup.contacts.phones.length} phone ${setup.contacts.phones.length === 1 ? 'number' : 'numbers'} for the call and WhatsApp buttons` : 'No phone number saved', '#company'],
    [...certHealth(setup.certs), '#certifications'],
    [setup.branding?.logo ? 'ok' : 'optional', 'Logo', setup.branding?.logo ? 'Your uploaded logo is in use' : 'The original logo is in use. Upload a sharper one any time', '#logo'],
    [setup.integrations?.analytics?.measurementId ? 'ok' : 'optional', 'Google Analytics', setup.integrations?.analytics?.measurementId ? 'Connected' : 'Optional. The manager\'s built-in traffic numbers work without it', '#marketing'],
    [list.length && withPhoto === list.length ? 'ok' : 'todo', 'Agriculture product photos', `${withPhoto} of ${list.length} products have a photo. ${team('agriculture')}`, null],
    bags === null
      ? ['optional', 'Packaging catalogue', `Could not check just now. ${team('packaging')}`, null]
      : [shown.length && withPackPhoto === shown.length ? 'ok' : 'todo', 'Packaging catalogue photos', !shown.length ? `No packaging products on the website. ${team('packaging')}` : `${withPackPhoto} of ${shown.length} products have a photo; ${designable} can be designed in the mockup studio. ${team('packaging')}`, null],
    [setup.social?.whatsapp || setup.social?.telegram ? 'ok' : 'optional', 'Contact links', setup.social?.whatsapp || setup.social?.telegram ? `${[setup.social.whatsapp ? 'WhatsApp' : '', setup.social.telegram ? 'Telegram' : ''].filter(Boolean).join(' and ')} set. The marketing teams look after these` : 'WhatsApp uses the main phone. The marketing teams can add Telegram and social pages', null],
  ];
  $('#ovHealth').replaceChildren(...rows.filter(Boolean).map(([kind, title, text, href]) => h('li', {}, statusIcon(kind),
    h('div', {}, h('strong', {}, title, h('span', { class: 'sr-only' }, kind === 'ok' ? ', done' : kind === 'todo' ? ', needs doing' : ', optional')), h('span', {}, text, href && kind !== 'ok' ? ' ' : null, href && kind !== 'ok' ? h('a', { href }, kind === 'todo' ? 'Fix' : 'Set up') : null)))));
}

// the server's health checks, in words
const CHECK_NAME = {
  dataDirWritable: 'the data folder cannot be written to',
  uploadsDirWritable: 'the uploads folder cannot be written to',
  distPresent: 'the website build is missing',
  analyticsParseable: 'the visitor statistics file is damaged',
  enquiryStore: 'the enquiry database is not answering (new website enquiries wait on the server and move in when it is back)',
};
/** "20 Dec 2026, 03:15", Addis Ababa time: the staff tools' one date style (lib/format.js). */
const backupTime = (iso) => staffDate(iso, { time: true });
const bytes = (n) => (n == null ? 'Unknown' : n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function renderSite(site) {
  const box = $('#ovSite'), state = $('#ovSiteState');
  if (!site) { state.className = 'a-status'; state.textContent = 'Could not check'; box.replaceChildren(h('div', {}, h('dt', {}, 'Server'), h('dd', {}, 'Could not reach the health check just now'))); return; }
  const bad = site.checks?.failing || [];
  state.className = `a-status ${bad.length ? 'off' : 'on'}`;
  state.textContent = bad.length ? 'Needs attention' : 'Working';
  const lowDisk = site.disk && site.disk.free < 1073741824;
  const fact = (dt, dd, small) => h('div', {}, h('dt', {}, dt), h('dd', {}, dd, small ? h('small', {}, small) : null));
  box.replaceChildren(
    fact('Checks', bad.length ? `${bad.length} failing` : 'All passing', bad.length ? bad.map((k) => CHECK_NAME[k] || k).join(', ') : 'Data and uploads can be saved, the build is in place'),
    fact('Website built', site.built ? timeAgo(site.built) : 'Unknown', site.built ? formatDate(site.built) : 'Built each time the website is updated'),
    fact('Running since', timeAgo(site.startedAt), `Node.js ${site.node}`),
    fact('Data and uploads', `${bytes(site.dataBytes)} and ${bytes(site.uploadsBytes)}`, 'Enquiries, settings, files and photos'),
    fact('Free disk space', site.disk ? bytes(site.disk.free) : 'Unknown', lowDisk ? 'Low: ask the hosting company for more, or remove old files' : site.disk ? `of ${bytes(site.disk.total)}` : 'Not reported on this server'),
    fact('Last test email', site.email ? (site.email.ok ? 'Delivered to the mail server' : 'Failed') : 'Not sent yet', site.email ? `${timeAgo(site.email.at)}, to ${site.email.to}` : h('a', { href: '#email' }, 'Send one from Email delivery')),
    site.backup ? fact('Last backup', site.backup.at ? `${backupTime(site.backup.at)}${site.backup.enquiries == null ? '' : `, ${int(site.backup.enquiries)}\u00a0${site.backup.enquiries === 1 ? 'enquiry' : 'enquiries'}`}` : 'None yet', site.backup.late ? site.backup.at ? 'More than 48 hours ago: ask your technical helper to check the nightly backup' : 'Ask your technical helper to switch on the nightly backup' : null) : '',
    enquiriesFact(site.enquiries, fact),
  );
}

// where the enquiries are kept (lib/lead-store.js); counts only, the content is the teams'
function enquiriesFact(e, fact) {
  if (!e) return fact('Enquiries kept in', 'Unknown', 'Not reported');
  const onDb = e.store === 'mariadb';
  const out = h('div', { class: 'a-test-result', role: 'status', 'aria-live': 'polite', hidden: true });
  const note = !onDb
    ? `${int(e.count || 0)} of ${int(e.cap || 1000)} enquiries kept; when full, finished ones make room and new ones reach the inbox by email only`
    : e.ok
      ? `${int(e.count)} enquiries${e.pending ? `, ${int(e.pending)} waiting to move in` : ''}. All are kept.`
      : `Not answering${e.error ? ` (${e.error})` : ''}${e.pending ? `. ${int(e.pending)} new enquiries are waiting on the server` : ''}.`;
  const dd = h('dd', {}, onDb ? `MariaDB, ${e.database}` : 'A file on the server', h('small', {}, note));
  if (onDb) {
    const btn = h('button', { class: 'btn btn-secondary btn-sm', type: 'button' }, 'Check the database');
    btn.addEventListener('click', () => checkDatabase(btn, out));
    dd.append(btn);
  }
  dd.append(h('details', { class: 'a-db', open: !onDb }, h('summary', {}, onDb ? 'Change the database settings' : 'Keep every enquiry in the MariaDB database'), dbForm(out)), out);
  return h('div', { class: 'a-fact-wide' }, h('dt', {}, 'Enquiries kept in'), dd);
}

const showSteps = (out, r, title) => {
  out.className = `a-test-result ${r.ok ? 'is-ok' : 'is-error'}`;
  out.replaceChildren(
    h('strong', {}, title),
    h('ul', {}, ...r.steps.map((s) => h('li', {}, `${s.ok ? 'Passed' : 'Failed'}: ${s.step}${s.detail ? ` (${s.detail})` : ''}`))),
  );
};

async function checkDatabase(btn, out) {
  btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.textContent = 'Checking';
  out.hidden = false; out.className = 'a-test-result'; out.textContent = 'Running the website’s own steps in a scratch table. The enquiries are not touched.';
  try {
    const r = await api('/api/admin/database-check', { method: 'POST', body: {} });
    showSteps(out, r, r.ok ? 'The database works.' : 'The database check failed.');
  } catch (e) {
    out.className = 'a-test-result is-error';
    out.textContent = e.message;
  } finally {
    btn.disabled = false; btn.removeAttribute('aria-busy'); btn.textContent = 'Check the database';
  }
}

// the database settings: checked against the server before they are saved
function dbForm(out) {
  const field = (id, label, input, hint) => h('div', { class: 'a-field' }, h('label', { for: id }, label), input, hint ? h('p', { class: 'hint', id: `${id}Hint` }, hint) : null);
  const name = h('input', { class: 'input', id: 'dbName', name: 'database', required: true, autocomplete: 'off', spellcheck: 'false', placeholder: 'oliraagr_site' });
  const user = h('input', { class: 'input', id: 'dbUser', name: 'user', required: true, autocomplete: 'off', spellcheck: 'false', placeholder: 'oliraagr_site' });
  const pass = h('input', { class: 'input', id: 'dbPass', name: 'password', type: 'password', autocomplete: 'new-password', 'aria-describedby': 'dbPassHint' });
  const host = h('input', { class: 'input', id: 'dbHost', name: 'host', autocomplete: 'off', spellcheck: 'false', value: 'localhost' });
  const btn = h('button', { class: 'btn btn-primary btn-sm', type: 'submit' }, 'Save and check');
  const form = h('form', { class: 'a-db-form', novalidate: true },
    field('dbName', 'Database', name, null),
    field('dbUser', 'Database user', user, null),
    field('dbPass', 'Password', pass, 'The user’s password from cPanel, MySQL Databases. Leave blank to keep the saved one.'),
    field('dbHost', 'Server', host, null),
    h('p', { class: 'hint' }, 'Saved only if the website can sign in, make a scratch table, and save, change and delete an enquiry in it. Enquiries already on the server are copied in once.'),
    h('div', { class: 'a-actions' }, btn));
  api('/api/admin/database').then((r) => {
    if (!r?.settings) return;
    name.value = r.settings.database; user.value = r.settings.user; host.value = r.settings.host;
  }).catch(() => {});
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.textContent = 'Checking';
    out.hidden = false; out.className = 'a-test-result'; out.textContent = 'Signing in to the database and trying each step in a scratch table.';
    try {
      const r = await api('/api/admin/database', { method: 'POST', body: { database: name.value, user: user.value, password: pass.value, host: host.value } });
      showSteps(out, r, r.saved ? 'Saved. Enquiries are now kept in the database.' : 'Not saved: the check failed. The website keeps using the file.');
      if (r.saved) { pass.value = ''; toast('The enquiry database is connected'); setTimeout(() => show(), 1500); }
    } catch (e) {
      out.className = 'a-test-result is-error';
      out.textContent = e.message;
    } finally {
      btn.disabled = false; btn.removeAttribute('aria-busy'); btn.textContent = 'Save and check';
    }
  });
  return form;
}

function renderAccounts(team) {
  const box = $('#ovAccounts');
  if (!team) { box.replaceChildren(h('div', {}, h('dt', {}, 'Accounts'), h('dd', {}, 'Could not load just now'))); return; }
  const people = members(team);
  const last = (role) => people.filter((m) => m.role === role && m.lastLoginAt).map((m) => m.lastLoginAt).sort().at(-1);
  const fact = (dt, n, role) => h('div', {}, h('dt', {}, dt), h('dd', {}, int(n), h('small', {}, last(role) ? `Last sign in ${timeAgo(last(role))}` : n ? 'Nobody has signed in yet' : 'None yet')));
  box.replaceChildren(
    fact('Managers', people.filter((m) => m.role === 'manager').length, 'manager'),
    fact('Agriculture team', people.filter((m) => m.role === 'agri').length, 'agri'),
    fact('Packaging team', people.filter((m) => m.role === 'pack').length, 'pack'),
    ...(people.some((m) => m.role === 'accountant') ? [fact('Accountant', people.filter((m) => m.role === 'accountant').length, 'accountant')] : []), // only a company that has one
    h('div', {}, h('dt', {}, 'Switched off'), h('dd', {}, int((team.members || []).length - people.length), h('small', {}, h('a', { href: '#team' }, 'Manage staff accounts')))),
  );
}
