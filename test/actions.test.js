// The list of actions (lib/actions, WO-37) and the running app say the same: every route that changes
// something is in the list, every entry has its route, and the server lets in exactly the roles the
// entry names. A new route therefore cannot arrive without somebody saying who may use it, how it is
// undone, and that it is not for the AI.
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL', 'SITE_ENV', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) process.env[key] = '';
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-actions-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
process.env.ADMIN_LOGIN_RATE_PER_MIN = '1000';
process.env.GENERAL_RATE_PER_MIN = '1000';
process.env.INQUIRY_RATE_PER_MIN = '1000';
process.env.TEAM_REPLY_RATE_PER_MIN = '1000';

const { app } = await import('../server.js');
const { ACTIONS, VISITOR_ROUTES, actionFor } = await import('../lib/actions/index.js');
const { TASKS, TASK_IDS } = await import('../lib/ai-tasks.js');

/** What of the app's changing routes the list does not say, and the other way round. */
function differences(routes, actions) {
  const changing = routes.filter((r) => !/^(GET|HEAD|_ALL|OPTIONS) /.test(r)), listed = actions.map((a) => a.route);
  return [
    ...changing.filter((r) => !listed.includes(r) && !VISITOR_ROUTES.includes(r)).map((r) => `${r} changes something and is not in lib/actions`),
    ...listed.filter((r) => !changing.includes(r)).map((r) => `lib/actions names ${r}, which no route answers`),
    ...listed.filter((r, i) => listed.indexOf(r) !== i).map((r) => `lib/actions names ${r} twice`),
  ];
}
const routesOf = () => app._router.stack.filter((l) => l.route).flatMap((l) => Object.keys(l.route.methods).map((m) => `${m.toUpperCase()} ${l.route.path}`));

test('every route that changes something is in the list, and every entry has its route', () => {
  const routes = routesOf();
  assert.deepEqual(differences(routes, ACTIONS), []);
  // and the comparison itself notices each kind of fault
  assert.match(differences([...routes, 'POST /api/team/new-thing'], ACTIONS).join('\n'), /new-thing changes something and is not/);
  assert.match(differences(routes.filter((r) => r !== 'DELETE /api/team/inquiries/:id'), ACTIONS).join('\n'), /DELETE \/api\/team\/inquiries\/:id, which no route answers/);
  assert.match(differences(routes, [...ACTIONS, ACTIONS[0]]).join('\n'), /twice/);
});

test('each entry says what it is, who may do it and how it is undone; few are for the AI', () => {
  const ids = ACTIONS.map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length, 'an id is used once');
  for (const a of ACTIONS) {
    assert.deepEqual(Object.keys(a), ['id', 'name', 'route', 'who', 'undo', 'ai'], a.id);
    assert.ok(a.name.length > 5 && a.undo.length > 5 && a.who.length, a.id);
    assert.ok(a.ai === false || TASK_IDS.includes(a.ai), `${a.id}: "${a.ai}" is a task`);
    assert.equal(/—/.test(a.name + a.undo), false, `${a.id}: no long dash`);
    // whatever deletes, or belongs to the admin alone, is never prepared by the AI
    if (/^DELETE /.test(a.route) || a.who.includes('admin') || a.who.includes('accountant')) assert.equal(a.ai, false, a.id);
  }
  assert.deepEqual(ACTIONS.filter((a) => a.ai).map((a) => [a.id, a.ai]), [['enquiry.write', 'sort'], ['enquiry.next-step', 'follow-up'], ['enquiry.quote', 'quote'], ['enquiry.reply', 'first-answer']]);
  // a task without an action only tells something, and so never goes past Suggest
  for (const id of TASK_IDS) assert.equal(!actionFor(id), TASKS[id].most === 'suggest', id);
});

/* ---------- the roles, tried on the server ---------- */
let server, base, admin;
const UA = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36';
const PASSWORD = 'member-password-123';
const call = async (method, p, token, body) => {
  const r = await fetch(base + p, { method, headers: { 'User-Agent': UA, ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let j = {}; try { j = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, text, ...j };
};
async function member(role) {
  const email = `${role}@example.com`;
  await call('POST', '/api/admin/team', admin, { member: { name: `A ${role}`, email, role, password: PASSWORD } });
  return (await call('POST', '/api/team/login', null, { email, password: PASSWORD })).token;
}
test.after(() => server?.close());

test('the server lets in the roles the entry names, and nobody else', async () => {
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/admin/login', null, { password: process.env.ADMIN_PASSWORD })).token;
  const token = { admin, agri: await member('agri'), pack: await member('pack'), manager: await member('manager') };
  for (const line of ['agri', 'pack', 'pack']) await call('POST', '/api/inquiry', null, { name: 'A Buyer', email: 'buyer@example.com', message: 'A price, please.', product: line === 'pack' ? 'Paper bags' : 'Sesame', line });
  const list = (await call('GET', '/api/team/inquiries', token.manager)).inquiries, packs = list.filter((l) => l.line === 'pack');
  const lead = { agri: list.find((l) => l.line === 'agri').id, pack: packs[0].id, manager: packs[1].id }; // the manager deletes theirs
  const at = (route, role) => route.replace('/inquiries/:id', `/inquiries/${lead[role] || lead.pack}`).replace('/request-patterns/:line', '/request-patterns/pack').replace('/bank/:currency', '/bank/USD').replace(/:\w+/g, 'x1');
  const wrong = [];
  const walk = async (role) => {
    // what this role may not do first, so nothing it may do changes the answer; its own password and session last
    for (const a of [...ACTIONS].filter((x) => !x.who.includes('anyone')).sort((x, y) => x.who.includes(role) - y.who.includes(role) || /^DELETE/.test(x.route) - /^DELETE/.test(y.route))) {
      const [method, p] = a.route.split(' '), r = await call(method, at(p, role), token[role], {});
      const refused = [401, 403].includes(r.status);
      if (refused === a.who.includes(role)) wrong.push(`${a.id}, ${role}: ${r.status} ${r.error || ''}`);
    }
  };
  // the manager types the tax and bank details in while there is no accountant
  await walk('manager');
  token.accountant = await member('accountant');
  for (const role of ['agri', 'pack', 'accountant', 'admin']) await walk(role);
  assert.deepEqual(wrong, []);
});
