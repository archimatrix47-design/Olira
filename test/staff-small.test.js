// The small findings of the staff review (SX-11 to SX-16, SX-12 was done with WO-9) and one date
// style across the staff tools. Each test names its finding; what only a browser shows (a row on
// one line, a message above the Save bar) is also looked at in the batch's pictures.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n'); // one line ending, whatever the checkout

test('SX-11: the jump row stays one line that can be pushed sideways; one message at a time, above the Save bar', () => {
  const css = read('src/styles/team.css');
  const jump = css.match(/^\.t-jump \{[^}]*\}/m)?.[0] || '';
  assert.match(jump, /flex-wrap: nowrap;/);
  assert.match(jump, /overflow-x: auto;/);
  assert.match(css, /\.t-jump > \.btn \{ flex: none; white-space: nowrap; min-height: 44px; \}/);
  const api = read('src/scripts/admin/api.js');
  assert.match(api, /for \(const old of \[\.\.\.box\.children\]\) old\.remove\(\);\n\s*box\.style\.bottom = aboveSaveBar\(\);\n\s*box\.append\(t\);/);
  assert.doesNotMatch(api, /innerWidth < 600 \? 1 : 3/, 'never three at once');
  assert.match(api, /\.a-savebar, \.t-ww-save/);
});

// SX-13 -------------------------------------------------------------------------------------
import { mailProblem } from '../lib/mail-words.js';
import { describeEvent } from '../lib/admin-tools.js';
import { fakePage } from './fake-page.js';

/** The words a person reads: everything outside the folded "Details". */
const outsideDetails = (el) => (el.tagName === 'DETAILS' ? '' : (el.kids || []).map((k) => (typeof k === 'object' && k ? outsideDetails(k) : String(k ?? ''))).join(' ')).replace(/\s+/g, ' ');
const insideDetails = (el) => (el.tagName === 'DETAILS' ? el.textContent : (el.kids || []).map((k) => (typeof k === 'object' && k ? insideDetails(k) : '')).join(' '));
const REFUSED = 'connect ECONNREFUSED 127.0.0.1:1';

test('SX-13: a mail server\'s answer becomes plain words with one next step', () => {
  const cases = [[REFUSED, /could not reach the mail server/], ['Invalid login: 535 Incorrect authentication data', /did not accept the mail account name or its password/], ['self signed certificate in certificate chain', /secure connection/], ['550 5.1.1 User unknown', /refused the address/], ['421 Try again later', /busy/], ['something nobody expected', /did not take the email/], [undefined, /did not take the email/]];
  for (const [said, re] of cases) {
    const p = mailProblem(said);
    assert.match(p.text, re, String(said));
    assert.ok(p.step && /\.$/.test(p.step), 'one next step');
    assert.doesNotMatch(`${p.text} ${p.step}`, /ECONNREFUSED|127\.0\.0\.1|535|550|cPanel/, 'no technical words in front');
  }
});

test('SX-13: Activity names the person and keeps the technical words behind Details', () => {
  const gone = describeEvent({ t: '2026-12-26T09:00:00Z', event: 'team_member_deleted', member: 'tm_02385abc', name: 'Hana T' });
  assert.equal(gone.text, 'Hana T\'s staff account was removed');
  assert.equal(gone.detail, 'Account tm_02385abc');
  const older = describeEvent({ t: '2026-12-26T09:00:00Z', event: 'team_member_deleted', member: 'tm_02385abc' });
  assert.equal(older.text, 'A staff account was removed', 'a line from before names were kept shows no code');
  const failed = describeEvent({ t: '2026-12-26T09:00:00Z', event: 'email_test_sent', ok: false, to: 'sales@example.com', error: REFUSED });
  assert.equal(failed.kind, 'problem');
  assert.match(failed.text, /^Test email failed\. The website could not reach the mail server\.$/);
  assert.equal(failed.detail, `The mail server answered: ${REFUSED}`);
  const sent = describeEvent({ t: '2026-12-26T09:00:00Z', event: 'email_test_sent', ok: true, to: 'sales@example.com' });
  assert.equal(sent.detail, undefined, 'nothing to fold away when it worked');
  assert.match(read('src/scripts/admin/activity.js'), /it\.detail \? h\('details', \{ class: 'a-details' \}, h\('summary', \{\}, 'Details'\), h\('p', \{\}, it\.detail\)\) : null/);
});

test('SX-13: the Overview and Email delivery show no green state while the last test email failed, and no technical words in front', async () => {
  const health = { email: { ok: false, at: new Date().toISOString(), to: 'sales@example.com', error: REFUSED }, backup: { at: null, enquiries: null, late: true }, checks: { failing: [] }, startedAt: new Date().toISOString(), node: 'v22', dataBytes: 1, uploadsBytes: 1 };
  const page = fakePage({
    '/api/admin/health': health,
    '/api/email-config': { smtpHost: 'mail.example.com', smtpPort: '465', smtpUser: 'sales@example.com', recipientEmail: 'sales@example.com', source: 'file', fileReady: true },
    '/api/admin/site-status': { enquiries30: 0, undelivered30: 0, formFails30: 0 },
    '/api/admin/team': { members: [] }, '/api/certifications': [], '/api/contact-details': { phones: [] },
    '/api/integrations': {}, '/api/branding': {}, '/api/social-links': {}, '/api/products': [], '/api/packaging-products': [],
    '/api/admin/reminders': { on: true, lastRun: null },
  });
  const setup = await import('../src/scripts/admin/setup.js');
  await setup.show();
  const attention = document.querySelector('#ovAttention');
  assert.match(outsideDetails(attention), /The last test email failed The website could not reach the mail server\. Check the mail server name and port/);
  assert.match(outsideDetails(attention), /Ask your technical helper to check the nightly backup/);
  assert.doesNotMatch(outsideDetails(attention), /ECONNREFUSED|cPanel|Cron/);
  assert.match(insideDetails(attention), /The mail server answered: connect ECONNREFUSED 127\.0\.0\.1:1/);
  assert.match(insideDetails(attention), /cPanel, Cron Jobs: the job at 03:15/);
  const healthRow = page.text('#ovHealth');
  assert.match(healthRow, /Email delivery ?, needs doing Set up, but the last test email failed\. The website could not reach the mail server\./);
  assert.doesNotMatch(page.text('#ovSite'), /deploy|cPanel|Cron/);
  document.querySelector('#emailForm').elements = Object.fromEntries(['smtpHost', 'smtpPort', 'smtpUser', 'smtpPassword', 'recipientEmail', 'fromName'].map((n) => [n, { value: '' }]));
  const email = await import('../src/scripts/admin/email.js');
  await email.showEmail();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(page.text('#emailState'), 'Last test email failed');
  assert.match(document.querySelector('#emailState').className, /\boff\b/);
  assert.match(page.text('#remindRun'), /until your technical helper switches it on/);
  const src = read('src/scripts/admin/email.js');
  assert.match(src, /const p = mailProblem\(e\.message\); out\.replaceChildren\(h\('span', \{\}, `It did not send\. \$\{p\.text\} \$\{p\.step\}`\), details\(e\.message\)\);/);
  assert.doesNotMatch(read('src/components/admin/views/Company.astro'), /next deploy/);
});

test('SX-15: Insights opens with "Your numbers" and the month\'s target; the visits follow', () => {
  const view = read('src/components/team/views/Insights.astro');
  const at = (id) => view.indexOf(`id="${id}"`);
  for (const id of ['insMine', 'insTargets', 'insKpis', 'insTrend']) assert.ok(at(id) > 0, id);
  assert.ok(at('insMine') < at('insTargets'), 'your numbers first');
  assert.ok(at('insTargets') < at('insKpis'), 'then the target, before the visits');
  assert.ok(at('insKpis') < at('insTrend'));
});

test('SX-16: on a phone the Edit and Remove buttons of a staff account sit below the name, and a long email breaks in its own column', () => {
  const css = read('src/styles/admin.css');
  assert.match(css, /@media \(max-width: 640px\) \{ \.a-team-rows li > \.a-row-actions \{ flex-basis: 100%; margin-left: 54px; \} \}/);
  assert.match(css, /\.a-team-rows \.grow > span \{ overflow-wrap: anywhere; \}/);
  assert.match(css, /\.a-team-rows li \{ align-items: flex-start; flex-wrap: wrap; \}/, 'the row may wrap');
});

// One date style across the staff tools (main session, batch 7) -------------------------------
import { staffDate, staffTime, shortDate, longDate } from '../lib/format.js';
import { dueText } from '../lib/follow-rules.js';

test('one date style across the staff tools: day before month, Sep not Sept, the 24-hour clock, Addis Ababa time', async () => {
  const arrived = '2026-07-25T09:16:00Z', late = '2026-09-04T14:30:00Z'; // 12:16 and 17:30 in Addis Ababa
  assert.equal(staffDate(arrived, { time: true }), '25 Jul 2026, 12:16');
  assert.equal(staffTime(late), '17:30');
  assert.equal(staffDate(late, { weekday: true, year: false }), 'Fri 4 Sep');
  assert.equal(shortDate('2026-09-04'), '4 Sep');
  assert.equal(longDate('2026-09-04'), 'Fri 4 Sep 2026');
  assert.equal(staffDate('not a date'), '');
  assert.equal(dueText({ due: Date.parse(late), group: 'late' }, Date.parse('2026-09-07T06:00:00Z')), 'Late since Fri 4 Sep, 17:30');
  // the browser's language never changes it: no locale-dependent formatter is left in the staff tools
  const files = ['src/scripts/admin/api.js', 'src/scripts/admin/activity.js', 'src/scripts/admin/setup.js', 'src/scripts/admin/cert-alerts.js', 'src/scripts/admin/certifications.js', 'src/scripts/admin/widgets.js', 'src/scripts/team/inbox.js', 'src/scripts/team/quote.js', 'src/scripts/team/package-3d.js', 'lib/follow-rules.js', 'lib/format.js'];
  for (const f of files) assert.doesNotMatch(read(f), /toLocale(Date|Time)?String\((undefined)?\)|toLocale(Date|Time)String\(undefined|DateTimeFormat\(undefined|month: 'short'/, f);
  // Follow-ups: "Arrived" goes through the same style once a month has passed
  fakePage({});
  const { formatDate, timeAgo } = await import('../src/scripts/admin/api.js');
  assert.equal(formatDate(arrived), '25 Jul 2026, 12:16');
  assert.equal(timeAgo('2026-01-05T06:00:00Z'), '5 Jan 2026, 09:00');
});
