// White-hat round 5 (27 Dec 2026): each finding, tried again. SEC-22 made-up pages and products push the
// real ones out of the day's figures; SEC-23 other spellings and other fields that name a certificate;
// SEC-24 a second "Move" that tells nobody while the screen says it does; SEC-25 one internet connection
// with many addresses; SEC-26 two builds of the pages at the same moment.
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fakeSmtp } from './fake-smtp.js';
import { addressOf, builtPage } from '../lib/site-basics.js';
import { makeRateLimiter } from '../lib/web-guards.js';
import { certsNamed, namesOf, withoutLapsed, lapsedIn, asksIn } from '../lib/cert-claims.js';
import { certAlerts } from '../src/scripts/admin/cert-alerts.js';

const smtp = await fakeSmtp();
for (const key of ['NODE_ENV', 'PORT', 'SMTP_FROM_NAME', 'CORS_ORIGINS', 'SITE_URL', 'SITE_ENV', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'TEAM_REPLY_RATE_PER_MIN']) process.env[key] = '';
process.env.NODE_ENV = 'test';
Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_USER: 'robot@example.com', SMTP_PASSWORD: 'pretend', RECIPIENT_EMAIL: 'inbox@example.com' });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-wh5-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
process.env.ADMIN_LOGIN_RATE_PER_MIN = '1000';
process.env.GENERAL_RATE_PER_MIN = '1000';
let n = 0;
const enquiry = () => ({ id: `inq_${++n}_${String(n).padStart(6, '0')}`, createdAt: new Date(Date.now() - 86400000).toISOString(), status: 'read', name: `Buyer ${n}`, email: `buyer${n}@example.com`, product: 'Kraft bags', message: 'Hello', line: 'pack' });
const BACK = enquiry(), FAILS = enquiry();
fs.writeFileSync(path.join(tmp, 'inquiries.json'), JSON.stringify([BACK, FAILS]));
fs.writeFileSync(path.join(tmp, 'products.json'), JSON.stringify([
  { id: 'sesame', name: 'Sesame', category: 'Sesame', description: 'Seeds. Certified organic.', specs: ['Certified organic', 'Creamy color'] },
  { id: 'dash', name: 'Pulses', category: 'ISO 22000 pulses', description: 'Beans.', specs: ['ISO\u201199999 certified', 'ISO 22000 and 99999'] },
  { id: 'coffee', name: 'Coffee', category: 'Coffee', description: 'Beans. Halal certified.', specs: ['Highland'] }]));
fs.writeFileSync(path.join(tmp, 'certifications.json'), JSON.stringify([{ id: 'export', name: 'Export Licensed' }]));

const { app } = await import('../server.js');
let server, base;
const PASSWORD = 'member-password-123', tok = {}, UA = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36';
const call = async (method, p, token, body, from = '10.5.1.1') => {
  const r = await fetch(base + p, { method, headers: { 'User-Agent': UA, 'X-Forwarded-For': from, ...(token && { Authorization: `Bearer ${tok[token] || token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) }, ...(body !== undefined && { body: JSON.stringify(body) }) });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch { /* not JSON */ }
  return { http: r.status, text, j };
};
test.before(async () => {
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  tok.admin = (await call('POST', '/api/admin/login', null, { password: process.env.ADMIN_PASSWORD })).j.token;
  for (const [k, role] of [['hana', 'pack'], ['abebe', 'agri'], ['meron', 'manager']]) {
    assert.equal((await call('POST', '/api/admin/team', 'admin', { member: { name: k, email: `${k}@example.com`, role, password: PASSWORD } })).http, 200);
    tok[k] = (await call('POST', '/api/team/login', null, { email: `${k}@example.com`, password: PASSWORD })).j.token;
    assert.ok(tok[k], `${k} signs in`);
  }
});
test.after(async () => { server?.close(); server?.closeAllConnections?.(); await smtp.close(); });

/* ---------- SEC-22 ---------- */
test('SEC-22: 300 made-up pages and 200 made-up products later, the real ones still count under their own names', async () => {
  const track = (body, i) => call('POST', '/api/track', null, body, `10.6.${Math.floor(i / 40)}.1`); // 60 a minute from one address
  for (let i = 0; i < 300; i++) await track({ path: `/packaging/Made-up-${i}/` }, i);
  for (let i = 0; i < 200; i++) await track({ event: 'product', product: `Made-up ${i}`, path: '/packaging/' }, 400 + i);
  for (let i = 0; i < 60; i++) await track({ event: 'leave', path: `/Nowhere-${i}/`, seconds: 20, scroll: 60 }, 700 + i);
  const me = 900;
  await track({ path: '/packaging/' }, me);
  await track({ path: '/agriculture/sesame/' }, me);
  await track({ event: 'product', product: 'Sesame', path: '/agriculture/' }, me);
  await track({ event: 'leave', path: '/packaging/', seconds: 40, scroll: 80 }, me);

  const agri = (await call('GET', '/api/team/insights?days=7', 'abebe')).j, pack = (await call('GET', '/api/team/insights?days=7', 'hana')).j;
  assert.equal(agri.products.find((p) => p.name === 'Sesame').opens, 2, 'its page, and its details');
  assert.equal(pack.pages.find((p) => p.path === '/packaging/').views, 1);
  const all = JSON.stringify([agri, pack, (await call('GET', '/api/analytics?days=7', 'meron')).j]);
  assert.doesNotMatch(all, /Made-up-|Nowhere/, 'an address the website does not have is nobody\'s page');
  assert.match(all, /"path":"other"|"name":"other"/, 'and is counted together');
});

test('SEC-22: which addresses are pages of the website', () => {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-dist-'));
  try {
    for (const d of ['', 'packaging', 'packaging/pizza-boxes']) { fs.mkdirSync(path.join(dist, d), { recursive: true }); fs.writeFileSync(path.join(dist, d, 'index.html'), 'x'); }
    assert.deepEqual(['/', '/packaging/', '/packaging', '/packaging/pizza-boxes/'].map((p) => builtPage(dist, p)), ['/', '/packaging/', '/packaging/', '/packaging/pizza-boxes/']);
    for (const p of ['/nothing/', '/../dist/', '/Packaging/', '//packaging/', '/packaging/index.html', '/packaging/%2e%2e/', '', null, {}, '/pack aging/']) assert.equal(builtPage(dist, p), null, String(p));
  } finally { fs.rmSync(dist, { recursive: true, force: true }); }
});

/* ---------- SEC-23 ---------- */
test('SEC-23: a certificate is known however it is written', () => {
  const said = (t) => certsNamed(t).join();
  for (const t of ['ISO\u201199999', 'ISO \u2013 99999', 'ISO\u221299999', 'ISO/TS 99999', 'ISO No. 99999', 'ISO certified 99999', 'I.S.O. 99999', 'ISO\u00a099999', 'I\u200bSO 99999', 'ISO (99999)', '\uff29\uff33\uff2f 99999']) assert.equal(said(t), 'ISO 99999', t);
  assert.equal(said('ISO 22000 and 99999'), 'ISO 22000,ISO 99999');
  assert.equal(said('ISO 22000:2018, 9001:2015 and 14001'), 'ISO 22000,ISO 9001,ISO 14001');
  assert.equal(said('ISO 9001/22000 certified'), 'ISO 9001,ISO 22000');
  assert.deepEqual([said('G.M.P. certified'), said('H.A.C.C.P. plan'), said('H. A. C. C. P.')], ['GMP', 'HACCP', 'HACCP']);
  assert.deepEqual([said('Certified organic'), said('Organically grown'), said('Export certified'), said('Export license'), said('ISO-certified factory')], ['Organic', 'Organic', 'Export licence', 'Export licence', 'ISO']);
  // words that only look like it
  for (const t of ['ISO 22000, 5000 kg a bag', 'ISO 22000, 1000 bags', 'ISO 22000 since 2018', 'ISO 22000:2018, 2024 crop']) assert.equal(said(t), 'ISO 22000', t);
  for (const t of ['Organic matter 0.5% max', 'non-organic', 'inorganic', 'Exported to the Middle East', '20 ft ISO container', 'isolated', 'Grade A. Lots of 5000']) assert.equal(said(t), '', t);
  const all = namesOf([{ name: 'ISO 22000:2018' }, { name: 'Organic Certified' }, { name: 'Export Licensed' }, { name: 'Halal certificate' }]);
  assert.deepEqual([...all].sort(), ['Export licence', 'Halal', 'ISO', 'ISO 22000', 'Organic']);
});

test('SEC-23: every field of a product follows the rule, and what is kept never names a missing one', () => {
  const listed = new Set(['ISO 22000', 'ISO']);
  const p = { id: 'x', name: 'Box', category: 'Organic boxes', description: 'Strong. ISO No. 99999 certified. G.M.P. certified plant. Ships weekly.', spec: { documents: 'ISO 22000, 99999, invoice' }, specs: ['ISO certified'],
    sizes: [{ id: 'a', label: 'Small, organic', holds: '1 kg, HACCP tested' }, { id: 'b', label: 'ISO 99999' }, { id: 'c', label: 'Large', holds: '5 kg' }] };
  const cut = withoutLapsed(p, listed);
  assert.deepEqual([cut.category, cut.description, cut.spec.documents, cut.specs], ['General', 'Strong. Ships weekly.', 'ISO 22000, invoice', ['ISO certified']]);
  assert.deepEqual(cut.sizes, [{ id: 'a', label: 'Small', holds: '1 kg' }, { id: 'b', label: 'Size 2' }, { id: 'c', label: 'Large', holds: '5 kg' }]);
  assert.deepEqual(lapsedIn(cut, listed), [], 'nothing left over');
  assert.deepEqual(lapsedIn(p, listed).sort(), ['GMP', 'HACCP', 'ISO 99999', 'Organic']);
  assert.equal(p.category, 'Organic boxes', 'the record itself is not changed');
  assert.deepEqual(asksIn({ name: 'Coffee', specs: ['Halal', 'Fair-trade lots', 'BRCGS'], description: 'የተረጋገጠ ቡና' }, new Set(['Halal'])), ['Fairtrade', 'BRC', 'words in Amharic']);
});

test('SEC-23: the website leaves the words out, and the team is told or asked', async () => {
  const seen = await call('GET', '/api/products'), of = (id) => seen.j.find((p) => p.id === id);
  assert.doesNotMatch(seen.text, /organic|99999|22000/i);
  assert.deepEqual([of('sesame').specs, of('sesame').description, of('dash').category], [['Creamy color'], 'Seeds.', 'General']);
  assert.match(of('coffee').description, /Halal certified/, 'nobody\'s certificate here: it stays');
  const told = (await call('GET', '/api/certifications/unlisted', 'abebe')).j, by = (id) => told.find((p) => p.id === id);
  assert.deepEqual([by('sesame').names, by('dash').names.sort(), by('coffee').names, by('coffee').ask], [['Organic'], ['ISO 22000', 'ISO 99999'], [], ['Halal']]);
  const alerts = certAlerts([], { unlisted: told });
  assert.deepEqual(alerts.map((a) => a.title), ['2 products name a certificate that is not on the website', '1 product may need a certificate']);
  assert.match(alerts[1].text, /^Coffee \(Halal\)\. The website shows these words\. Is there a certificate for them\?/);
  // with the certificate on the website the words come back by themselves
  fs.writeFileSync(path.join(tmp, 'certifications.json'), JSON.stringify([{ id: 'organic', name: 'Organic Certified' }]));
  assert.deepEqual((await call('GET', '/api/products')).j.find((p) => p.id === 'sesame').specs, ['Certified organic', 'Creamy color']);
});

/* ---------- SEC-24 ---------- */
const mailsTo = (who, list = smtp.mails) => list.filter((m) => m.to.includes(`${who}@example.com`) && /^Moved to/.test(m.subject)).length;
test('SEC-24: a request that was sent back and is moved again is news, and the answer says so', async () => {
  const move = async (id, to) => { const r = await call('POST', `/api/team/inquiries/${id}/move`, 'meron', { to, map: 'aside' }); assert.equal(r.http, 200, r.text); return r.j.told; };
  smtp.clear();
  assert.deepEqual([await move(BACK.id, 'agri'), await move(BACK.id, 'pack'), await move(BACK.id, 'agri')], ['sent', 'sent', 'sent']);
  assert.deepEqual([mailsTo('abebe'), mailsTo('hana')], [2, 1]);
  const more = [];
  for (let i = 0; i < 8; i++) more.push(await move(BACK.id, i % 2 ? 'agri' : 'pack'));
  assert.deepEqual([mailsTo('abebe'), mailsTo('hana'), more.at(-1)], [3, 3, 'often'], 'three an hour at most, and the screen knows');

  // one that did not leave does not count, and the person is told to say it themselves
  smtp.clear();
  process.env.SMTP_PORT = '1';
  assert.equal(await move(FAILS.id, 'agri'), 'none');
  process.env.SMTP_PORT = String(smtp.port);
  assert.equal(await move(FAILS.id, 'pack'), 'sent');
  assert.equal(await move(FAILS.id, 'agri'), 'sent');
  assert.equal(mailsTo('abebe'), 1);
  const screen = fs.readFileSync(new URL('../src/scripts/team/inbox.js', import.meta.url), 'utf8');
  assert.match(screen, /MOVE_TOLD\[r\.told\]/);
  assert.match(screen, /did not go out: tell the \$\{team\} team yourself/);
});

/* ---------- an id that is not in the list ---------- */
test('an export product is saved under an id of the list, or without one as a new product', async () => {
  const save = (product) => call('POST', '/api/products', 'abebe', { product: { description: 'Good.', ...product } });
  assert.equal((await save({ id: 'Se_same', name: 'Another sesame' })).http, 404, 'its page would be the one of "sesame"');
  const made = (await save({ name: 'Niger seed' })).j.product.id;
  assert.equal((await call('DELETE', `/api/products/${made}`, 'abebe')).http, 200);
  assert.equal((await save({ id: made, name: 'Niger seed' })).http, 404, 'a deleted one does not come back');
  assert.equal((await save({ id: 'sesame', name: 'Sesame', category: 'Sesame' })).http, 200);
});

/* ---------- SEC-25 ---------- */
test('SEC-25: one internet connection counts as one address, however many it uses', () => {
  assert.deepEqual(['2001:db8:1:2:aaaa::1', '2001:0db8:0001:0002:bbbb:cccc:dddd:eeee', '2001:DB8:1:2::'].map(addressOf), Array(3).fill('2001:db8:1:2::/64'));
  assert.notEqual(addressOf('2001:db8:1:3::1'), addressOf('2001:db8:1:2::1'));
  assert.deepEqual(['196.188.1.2', '::ffff:196.188.1.2', '::1', 'fe80::1%eth0', undefined].map(addressOf), ['196.188.1.2', '196.188.1.2', '0:0:0:0::/64', 'fe80:0:0:0::/64', 'unknown']);
  const limit = makeRateLimiter(3, 'test'), answers = [];
  for (let i = 0; i < 5; i++) limit({ ip: `2001:db8:1:2::${i + 1}` }, { status: (s) => ({ json: () => answers.push(s) }) }, () => answers.push('ok'));
  assert.deepEqual(answers, ['ok', 'ok', 'ok', 429, 429]);
});

/* ---------- SEC-26 ---------- */
const SH = process.platform === 'win32' ? ['C:/Program Files/Git/bin/sh.exe', 'C:/Program Files/Git/usr/bin/sh.exe'].find((p) => fs.existsSync(p)) : '/bin/sh';
test('SEC-26: a deploy and the nightly refresh share one lock, and pages without styles never go live', { skip: !SH && 'no sh here' }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-lock-')), lock = path.join(home, 'tmp/pages-build.lock');
  const sh = (script) => spawnSync(SH, ['-euc', `. "$1"; ${script}`, 'sh', path.resolve('scripts/pages-lock.sh'), home], { encoding: 'utf8', env: { ...process.env, PAGES_LOCK_STEP: '1' } });
  try {
    assert.equal(sh('pages_lock "$2" && [ -d "$2/tmp/pages-build.lock" ] && pages_unlock').status, 0);
    assert.equal(fs.existsSync(lock), false, 'given back');
    fs.mkdirSync(lock);
    const busy = sh('pages_lock "$2" 2 || { pages_unlock; exit 7; }');
    assert.deepEqual([busy.status, fs.existsSync(lock)], [7, true], 'somebody else\'s lock is never taken away');
    const waited = sh('(sleep 1; rmdir "$2/tmp/pages-build.lock") & pages_lock "$2" 20 && echo got && pages_unlock');
    assert.match(waited.stdout, /got/, 'a deploy waits for the refresh to end');
    fs.mkdirSync(lock);
    const old = new Date(Date.now() - 40 * 60000); fs.utimesSync(lock, old, old);
    assert.match(sh('pages_lock "$2" && pages_unlock').stdout, /cleared a lock left by a run that was cut off/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
  const read = (f) => fs.readFileSync(f, 'utf8');
  const deploy = read('scripts/deploy.sh');
  assert.ok(deploy.indexOf('pages_lock "$APP" 600') > 0 && deploy.indexOf('pages_lock "$APP" 600') < deploy.indexOf('/usr/bin/rsync'), 'before the code is copied: the copy clears the folder the other builds in');
  assert.match(read('scripts/nightly-build.sh'), /pages_lock "\$APP" \|\| fail/);
  for (const f of ['build-pages.sh', 'nightly-build.sh']) assert.match(read(`scripts/${f}`), /\[ -n "\$\(ls "\$NEXT\/_astro" 2>\/dev\/null\)" \] \|\| fail/, `${f} looks for the styles`);
});
