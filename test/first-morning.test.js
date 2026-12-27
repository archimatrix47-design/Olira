// SX-9: the first morning. A password the administrator typed is known to two people, so the
// person chooses their own at the first sign in; a new colleague sees "Start here" with four steps
// that tick themselves off; Help in the menu opens the one-page guide, true to today's tools; the
// administrator gets a ready text to give after "Add person". Runs the real app on a temporary DATA_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { START_STEPS, startDone, showStart, NEW_FOR_DAYS } from '../src/scripts/team/start-here.js';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-first-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
process.env.ADMIN_LOGIN_RATE_PER_MIN = '1000';
process.env.GENERAL_RATE_PER_MIN = '1000';

const { app } = await import('../server.js');
let server, base;
const UA = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36';
test.before(async () => { await new Promise((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => { server?.close(); });
const call = async (method, p, token, body) => {
  const r = await fetch(base + p, { method, headers: { 'User-Agent': UA, Origin: base, ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n'); // one line ending, whatever the checkout

test('a first password set by the administrator is changed at the first sign in, and only then is the account their own', async () => {
  const a = (await call('POST', '/api/admin/login', null, { password: process.env.ADMIN_PASSWORD })).token;
  const first = 'first-password-from-admin';
  const made = await call('POST', '/api/admin/team', a, { member: { name: 'Liya Tadesse', email: 'liya@example.com', role: 'pack', password: first } });
  assert.equal(made.member.mustChange, true);
  const login = await call('POST', '/api/team/login', null, { email: 'liya@example.com', password: first });
  assert.equal(login.member.mustChange, true, 'the sign in page is told to ask');
  const me = await call('GET', '/api/team/me', login.token);
  assert.equal(me.user.mustChange, true);
  assert.ok(Date.parse(me.user.since), 'the workspace knows the account is new');
  // the same password again is no change
  const same = await call('POST', '/api/team/password', login.token, { current: first, next: first });
  assert.equal(same.status, 400);
  assert.match(same.error, /different from the one you have now/);
  const own = await call('POST', '/api/team/password', login.token, { current: first, next: 'a sentence only liya knows' });
  assert.equal(own.status, 200);
  assert.equal((await call('GET', '/api/team/me', own.token)).user.mustChange, false);
  assert.equal((await call('POST', '/api/team/login', null, { email: 'liya@example.com', password: 'a sentence only liya knows' })).member.mustChange, false);
  assert.equal((await call('GET', '/api/admin/team', a)).members.find((m) => m.email === 'liya@example.com').mustChange, false);
  // the administrator sets it again: their own password again at the next sign in
  const id = made.member.id;
  await call('POST', '/api/admin/team', a, { member: { id, name: 'Liya Tadesse', email: 'liya@example.com', role: 'pack', password: 'second-password-from-admin' } });
  assert.equal((await call('POST', '/api/team/login', null, { email: 'liya@example.com', password: 'second-password-from-admin' })).member.mustChange, true);
  // a save without a password (a new name) leaves it as it is
  await call('POST', '/api/admin/team', a, { member: { id, name: 'Liya T.', email: 'liya@example.com', role: 'pack' } });
  assert.equal((await call('GET', '/api/admin/team', a)).members.find((m) => m.id === id).mustChange, true);
});

test('on the server: until the own password is chosen, the token opens nothing but that step, for a team member and a manager alike', async () => {
  const a = (await call('POST', '/api/admin/login', null, { password: process.env.ADMIN_PASSWORD })).token;
  for (const [role, email, route] of [['agri', 'kebede@example.com', '/api/team/inquiries'], ['manager', 'meron@example.com', '/api/analytics']]) {
    const first = `first-password-for-${role}`;
    await call('POST', '/api/admin/team', a, { member: { name: `New ${role}`, email, role, password: first } });
    const login = await call('POST', '/api/team/login', null, { email, password: first });
    const held = await call('GET', route, login.token);
    assert.equal(held.status, 403, `${role}: ${route} waits for the own password`);
    assert.equal(held.code, 'choose_password');
    assert.match(held.error, /^Choose your own password first\./);
    for (const [method, p, body] of [['GET', '/api/team/work-week'], ['GET', '/api/team/news'], ['POST', '/api/team/new-enquiry', { name: 'A caller', line: role === 'manager' ? 'agri' : role }], ['POST', '/api/team/away', { on: false }]]) {
      assert.equal((await call(method, p, login.token, body)).code, 'choose_password', `${role}: ${method} ${p}`);
    }
    // what stays open: who am I, the own-password step, and signing out
    assert.equal((await call('GET', '/api/team/me', login.token)).status, 200);
    const own = await call('POST', '/api/team/password', login.token, { current: first, next: `${role} chose this one` });
    assert.equal(own.status, 200);
    assert.equal((await call('GET', route, own.token)).status, 200, `${role}: open once it is their own`);
    assert.equal((await call('POST', '/api/admin/logout', own.token)).status, 200);
  }
  // an account from before the mark (none in its record) is not touched
  const teamFile = path.join(tmp, 'team.json');
  await call('POST', '/api/admin/team', a, { member: { name: 'Older account', email: 'older@example.com', role: 'pack', password: 'older-account-pass' } });
  const t2 = JSON.parse(fs.readFileSync(teamFile, 'utf8')); delete t2.members.find((m) => m.email === 'older@example.com').mustChange; fs.writeFileSync(teamFile, JSON.stringify(t2));
  const older = await call('POST', '/api/team/login', null, { email: 'older@example.com', password: 'older-account-pass' });
  assert.equal((await call('GET', '/api/team/inquiries', older.token)).status, 200, 'made before this batch: works as before');
});

test('the workspace sends a person whose password is not chosen yet back to the step that asks for it', () => {
  const api = read('src/scripts/admin/api.js'), main = read('src/scripts/team/main.js'), signin = read('src/scripts/team/signin.js');
  assert.match(api, /if \(res\.status === 403 && data\?\.code === 'choose_password'\) \{\n\s*onExpired\('choose'\);/);
  assert.match(main, /toSignIn\(why === 'choose' \? 'choose' : 'expired'\)/);
  assert.match(main, /if \(me\.user\.mustChange\) \{ setToken\(null\); toSignIn\('choose'\); return; \}/);
  assert.match(signin, /q\.get\('m'\) === 'choose' \? CHOOSE/);
  assert.match(signin, /if \(me\.user\.mustChange\) \{ setToken\(null\); showForm\(CHOOSE\); return; \}/);
});

test('the sign in page asks for an own password before the workspace opens, and keeps no session until then', () => {
  const page = read('src/pages/team/index.astro'), js = read('src/scripts/team/signin.js');
  assert.match(page, /<h1>Choose your own password<\/h1>/);
  assert.match(page, /id="tNewPass" name="next" type="password" autocomplete="new-password"/);
  assert.match(js, /if \(data\.member\?\.mustChange\) \{ firstPassword\(data\.token, password, data\.member\.role\); return; \}\n?\s*useTokenKey\(TEAM_KEY\); setToken\(data\.token\);/);
  assert.match(js, /Authorization: `Bearer \$\{token\}` \}, body: JSON\.stringify\(\{ current: first, next \}\)/);
  assert.match(js, /if \(next === first\) return say\(/);
});

test('"Start here": four steps that tick themselves off, for a new team member only', () => {
  const me = 'tm_new', now = Date.parse('2026-12-26T10:00:00Z'), since = '2026-12-20T08:00:00Z';
  assert.deepEqual(START_STEPS.map(([k]) => k), ['accept', 'answer', 'call', 'followups']);
  const none = startDone([], me, false);
  assert.deepEqual(none, { accept: false, answer: false, call: false, followups: false });
  const leads = [
    { id: 'a', assignee: { id: me }, activity: [{ type: 'accepted', by: { id: me } }, { type: 'answered', by: { id: me } }] },
    { id: 'b', activity: [{ type: 'reply', by: { id: 'someone' } }, { type: 'noanswer', by: { id: me } }] },
  ];
  assert.deepEqual(startDone(leads, me, false), { accept: true, answer: false, call: true, followups: false }, '"The buyer answered" is not our answer; a colleague\'s reply is not ours');
  assert.equal(startDone([{ activity: [{ type: 'whatsapp', by: { id: me } }] }], me, false).answer, true);
  assert.equal(startDone([{ activity: [{ type: 'reply', by: { id: me } }] }], me, false).answer, true);
  assert.equal(startDone([], me, true).followups, true);
  // shown while new, something is left, and not hidden
  assert.equal(showStart({ since, done: none, hidden: false, now }), true);
  assert.equal(showStart({ since, done: none, hidden: true, now }), false, 'hidden by the person');
  assert.equal(showStart({ since, done: { accept: true, answer: true, call: true, followups: true }, hidden: false, now }), false, 'all done');
  assert.equal(showStart({ since: new Date(now - (NEW_FOR_DAYS + 1) * 86400000).toISOString(), done: none, hidden: false, now }), false, 'an old account never sees it');
  assert.equal(showStart({ since: null, done: none, hidden: false, now }), false);
  // the Inbox draws it for a team member, Follow-ups ticks the fourth step
  const inbox = read('src/scripts/team/inbox.js');
  assert.match(inbox, /if \(boss\(\) \|\| !me \|\| !showStart\(\{ since: session\.user\.since, done, hidden: st\.hidden \}\)\) \{ box\.hidden = true; return; \}/);
  assert.match(inbox, /function renderList\(\) \{\s+renderStart\(\);/);
  assert.match(read('src/scripts/team/lists.js'), /if \(session\.user\?\.id\) sawFollowups\(session\.user\.id\);/);
  assert.match(read('src/components/team/views/Inbox.astro'), /\{team && <section class="a-card t-start" id="startHere"/);
});

test('Help in the menu opens a guide true to today\'s tools: every button it names exists', () => {
  const ws = read('src/components/team/Workspace.astro'), admin = read('src/pages/admin.astro');
  assert.equal((ws.match(/\['account', 'My account'\], \['help', 'Help'\]/g) || []).length, 3, 'the teams, the manager and the accountant (WO-30)');
  assert.match(ws, /<Help manager=\{manager\} accountant=\{accountant\} \/>/);
  assert.match(admin, /\{ label: 'You', items: \[\['help', 'Help'\]\] \}/);
  assert.match(read('src/scripts/team/main.js'), /help: \(\) => \{\},/);
  assert.match(read('src/scripts/admin/main.js'), /help: \(\) => \{\},/);
  const team = read('src/components/team/views/Help.astro'), adminHelp = read('src/components/admin/views/Help.astro');
  // no longer true since SX-2, SX-1 and WO-14: never in the guide
  for (const [g, text] of [[team, team], [adminHelp, adminHelp]]) {
    assert.doesNotMatch(g, /The text is not kept|on paper|until "Add an enquiry" is there|\(Later|24 hours|—/);
    assert.ok(text.length > 1000);
  }
  assert.match(team, /Answer within one working day\./, 'the owner\'s words, 26 Dec 2026');
  const code = ['src/scripts/team/inbox.js', 'src/scripts/team/quote.js', 'src/scripts/team/compose.js', 'src/scripts/team/lists.js', 'src/scripts/team/outcome.js', 'src/scripts/team/buyers.js',
    'src/components/team/views/Inbox.astro', 'src/components/team/views/Account.astro', 'src/components/team/Workspace.astro', 'src/scripts/team/manager/people.js', 'src/scripts/team/manager/dashboard.js',
    'src/components/admin/views/StaffAccounts.astro', 'src/scripts/admin/team.js', 'src/components/admin/views/Company.astro', 'src/components/admin/views/Email.astro', 'src/components/admin/views/Logo.astro',
    'src/components/admin/views/Certifications.astro', 'src/pages/admin.astro', 'src/scripts/admin/setup.js',
    'src/scripts/team/map-tab.js', 'src/scripts/team/manager/orders-card.js', 'src/scripts/team/manager/patterns.js'].map(read).join('\n');
  const named = ['Accept this enquiry', 'Oldest first', 'Thank you, and a few details', 'Send email', 'Log contact', 'Phone call', 'Called, no answer', 'WhatsApp or Telegram',
    'Save and send', 'Save for later', 'Save the quote', 'I sent it another way', 'Add an enquiry', 'New order for this client', 'Last day away', 'Stand-in', 'Late', 'Due today', 'To accept',
    'Not handed out', 'knows this buyer', 'Team performance', 'Targets', 'Sending failed', 'Timeline', 'Away',
    'Needs attention', 'Create a strong password', 'Add person', 'Save changes', 'Add certification', 'Valid until', 'Main sales number', 'Office line', 'Try it on the website',
    'Send a test email', 'Use the original logo', 'Marketing tags', 'AI access', 'Requests in work', 'Steps of a request', 'Start the map', 'Send to a colleague', 'Won, not yet paid', 'Due this week', 'This is right'];
  for (const n of named) {
    assert.ok(team.includes(n) || adminHelp.includes(n), `the guide names "${n}"`);
    assert.ok(code.includes(n), `"${n}" is in the tools`);
  }
});

test('after Add person the administrator gets the text to give, with the password shown once', async () => {
  const { fakePage } = await import('./fake-page.js');
  fakePage({});
  const { welcomeText } = await import('../src/scripts/admin/team.js');
  const text = welcomeText({ name: 'Liya Tadesse', email: 'liya@example.com' }, 'abcde-fghij-kmnpq-rstuv', true, 'https://oliraagroindustry.com');
  assert.match(text, /^Hello Liya,/);
  assert.match(text, /Sign in at: https:\/\/oliraagroindustry\.com\/team\//);
  assert.match(text, /Email: liya@example\.com/);
  assert.match(text, /First password: abcde-fghij-kmnpq-rstuv/);
  assert.match(text, /you choose your own password/);
  assert.match(welcomeText({ name: 'Liya', email: 'liya@example.com' }, 'x', false, 'https://o.example'), /was set again[\s\S]*\nPassword: x/);
  const js = read('src/scripts/admin/team.js');
  assert.match(js, /if \(member\.password && r\.member\.active\) welcome\(r\.member, member\.password, idx < 0\);/);
  assert.match(js, /\$\('#teamWelcomeText'\)\.value = ''; \/\/ the password leaves the page/);
  assert.match(js, /closeWelcome\(\); \/\/ a password shown after a save is not shown again on the next visit/);
});
