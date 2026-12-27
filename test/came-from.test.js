// What brought a visitor, and the enquiries it brought (work order WO-17): a source counts once
// per visit, an enquiry of the same day carries it, a team sees its own line only, and nothing
// is stored with the visitor.
import './first-password.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerAnalytics } from '../lib/analytics.js';
import { arrival, noteOf, cameText, enquirySources, campaignRows, campaignKey } from '../lib/came-from.js';
import { dayKey } from '../lib/format.js';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r/g, '');
const TELEGRAM = { source: 'telegram', medium: 'post', campaign: 'paper-bags-jan' };

/** The visitor counts on their own. */
function counts(days = {}) {
  const routes = {}, file = { days };
  const app = { post: (p, ...h) => { routes[`POST ${p}`] = h.at(-1); }, get: (p, ...h) => { routes[`GET ${p}`] = h.at(-1); } };
  const pass = () => (req, res, next) => next?.();
  const saved = [];
  const box = registerAnalytics(app, { dataDir: 'nowhere', distPath: 'nowhere', readJsonFile: () => file, writeJsonFile: (p, v) => { saved.push(JSON.stringify(v)); return true; }, tokenSecret: 'x'.repeat(32), makeRateLimiter: pass, roleAuth: pass, catalogue: () => [], agriProducts: () => [], logError: () => {}, leads: { all: async () => [] } });
  const request = (who, body, headers = {}) => ({ headers: { 'user-agent': `Mozilla/5.0 (Windows NT 10.0) Chrome/140 visitor-${who}`, host: 'oliraagroindustry.com', ...headers }, body, query: {}, ip: '127.0.0.1', socket: {} });
  const seen = (who, body, headers) => routes['POST /api/track'](request(who, body, headers), { status() { return this; }, end() {}, headersSent: false });
  return { days, saved, seen, came: (who, headers) => box.cameFrom(request(who, {}, headers)), day: () => days[dayKey()], total: () => box.aggregateAnalytics(7, 0) };
}
const GOOGLE = 'https://www.google.com/', OWN = 'https://oliraagroindustry.com/agriculture/';

test('one visitor from Google who reads four pages: 1 search, 0 direct', () => {
  const c = counts();
  c.seen('a', { path: '/agriculture/', referrer: GOOGLE });
  for (const p of ['/agriculture/premium-spices/', '/agriculture/ethiopian-coffee/', '/packaging/']) c.seen('a', { path: p, referrer: OWN });
  assert.deepEqual(c.day().channels, { search: 1 });
  assert.deepEqual(c.day().referrers, { 'google.com': 1 });
  assert.equal(c.day().views, 4, 'the pages themselves all count');
  // the same page loaded again keeps its referrer, and a page opened from a bookmark later is the same visitor
  c.seen('a', { path: '/agriculture/', referrer: GOOGLE }); c.seen('a', { path: '/' });
  assert.deepEqual(c.day().channels, { search: 1 });
  c.seen('b', { path: '/', referrer: '' }); c.seen('b', { path: '/packaging/', referrer: '' });
  assert.deepEqual(c.day().channels, { search: 1, direct: 1 }, 'somebody else, who typed it in');
  assert.equal(c.day().byVisit, true);
});

test('a tagged link counts once, under its campaign and the line it led to', () => {
  const c = counts();
  c.seen('a', { path: '/packaging/', utm: TELEGRAM }); c.seen('a', { path: '/packaging/', utm: TELEGRAM });
  c.seen('a', { path: '/packaging/pizza-boxes/', referrer: 'https://oliraagroindustry.com/packaging/' });
  c.seen('b', { path: '/packaging/', referrer: 'https://t.me/', utm: TELEGRAM });
  c.seen('c', { path: '/', utm: { source: 'print', medium: 'qr', campaign: 'card' } });
  assert.deepEqual(c.day().campaigns, { 'telegram / post / paper-bags-jan': 2, 'print / qr / card': 1 });
  assert.deepEqual(c.day().campaignLines, { agri: {}, pack: { 'telegram / post / paper-bags-jan': 2 } });
  assert.deepEqual(c.day().channels, { campaign: 3 });
  // somebody trying links all day does not fill the figures
  for (let i = 0; i < 30; i++) c.seen('d', { path: '/', utm: { source: `made-up-${i}` } });
  assert.equal(c.day().channels.campaign, 11);
});

test('kept of a visitor: the first source of the day that says something', () => {
  const run = (...list) => noteOf(list.reduce((kept, a) => arrival(kept, a).kept, undefined));
  const direct = { channel: 'direct', source: 'direct' }, google = { channel: 'search', source: 'google.com' }, bing = { channel: 'search', source: 'bing.com' }, tagged = { channel: 'campaign', ...TELEGRAM, tagged: true };
  assert.deepEqual(run(direct), { channel: 'direct' });
  assert.deepEqual(run(google, bing, direct), { channel: 'search', source: 'google.com' });
  assert.deepEqual(run(direct, google), { channel: 'search', source: 'google.com' }, '"direct" says nothing');
  assert.deepEqual(run(google, tagged), { channel: 'campaign', ...TELEGRAM }, 'an enquiry after a tagged link carries that campaign');
  assert.deepEqual(run(tagged, { ...tagged, campaign: 'other' }), { channel: 'campaign', ...TELEGRAM });
  assert.equal(run({ ...google, inside: true }), null);
});

test('the source is kept for the day only, beside the code of that day, and never for staff or bots', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-12-27T20:50:00Z') }); // 23:50 in Addis Ababa
  const c = counts();
  c.seen('a', { path: '/packaging/', utm: TELEGRAM });
  assert.deepEqual(c.came('a'), { channel: 'campaign', ...TELEGRAM });
  assert.equal(c.came('b'), null, 'somebody else');
  assert.equal(c.came('a', { 'x-staff-browser': '1' }), null);
  assert.equal(c.came('a', { 'user-agent': 'Googlebot' }), null);
  const today = dayKey();
  assert.equal(Object.keys(c.days[today].came).length, 1);
  assert.match(Object.keys(c.days[today].came)[0], /^[\w-]{16}$/, 'the anonymous code, no address');
  t.mock.timers.tick(20 * 60000); // ten past midnight
  assert.notEqual(dayKey(), today);
  assert.equal(c.came('a'), null, 'not recognised the next day');
  assert.equal(c.days[today].came, undefined, 'and forgotten, without a visit to prompt it');
  assert.doesNotMatch(c.saved.at(-1), /"came":\{"/, 'on the disk too');
  assert.deepEqual(c.days[today].campaigns, { 'telegram / post / paper-bags-jan': 1 }, 'the total stays');
});

test('the words on an enquiry, and none where nothing is known', () => {
  const chip = (came, o = {}) => cameText({ came, ...o });
  assert.equal(chip({ channel: 'campaign', ...TELEGRAM }), 'Telegram, paper-bags-jan');
  assert.equal(chip({ channel: 'search', source: 'google.com.et' }), 'Google');
  assert.equal(chip({ channel: 'social', source: 'l.facebook.com' }), 'Facebook');
  assert.equal(chip({ channel: 'referral', source: 'directory.example' }), 'directory.example');
  assert.equal(chip({ channel: 'campaign', source: 'fair', medium: '', campaign: '' }), 'Trade fair');
  for (const none of [undefined, null, 'x', {}, { channel: 'direct' }]) assert.equal(chip(none), null);
  assert.equal(chip({ channel: 'search', source: 'google.com' }, { source: 'call' }), null, 'a caller did not come through the website');
  const inbox = read('src/scripts/team/inbox.js');
  assert.match(inbox, /const cameChip = \(l\) => \{ const t = cameText\(l\); return t && `From: \$\{t\}`; \};/);
  assert.match(inbox, /h\('span', \{ class: 't-chip t-came' \}, cameChip\(l\)\)/, 'as text, never as markup');
});

test('enquiries by source: the website\'s beside the ones staff added', () => {
  const came = (channel, o = {}) => ({ came: { channel, ...o } });
  const list = [came('search', { source: 'google.com' }), came('search', { source: 'bing.com' }), came('direct'), came('campaign', TELEGRAM), {}, { source: 'call' }, { source: 'call', came: { channel: 'search' } }, { source: 'reorder' }, came('made-up'), came('toString')];
  assert.deepEqual(enquirySources(list).map((r) => [r.label, r.count, r.channel]), [
    ['Website, source not known', 3, null], ['Phone call', 2, null], ['Website, search engines', 2, 'search'],
    ['New order from an earlier one', 1, null], ['Website, campaign links', 1, 'campaign'], ['Website, direct', 1, 'direct'],
  ]);
  assert.deepEqual(enquirySources([]), []);
  const visits = { 'telegram / post / paper-bags-jan': 20, 'facebook / post / new-year': 300, ...Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`x / y / z${i}`, 30 + i])) };
  const rows = campaignRows(visits, [came('campaign', TELEGRAM), came('campaign', TELEGRAM), came('campaign', { source: 'print', medium: 'qr', campaign: 'card' }), came('search', { source: 'google.com' })]);
  assert.deepEqual(rows[0], { name: 'facebook / post / new-year', count: 300, enquiries: 0 });
  assert.deepEqual(rows.filter((r) => r.enquiries), [{ name: 'telegram / post / paper-bags-jan', count: 20, enquiries: 2 }, { name: 'print / qr / card', count: null, enquiries: 1 }], 'one that brought an enquiry is never left out');
  assert.equal(rows.length, 14);
  assert.equal(campaignRows(visits, null)[0].enquiries, null, 'the enquiries could not be read');
  assert.equal(campaignKey({ source: 'fair' }), 'fair / (none) / (none)');
});

/* ---------- the server itself ---------- */

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) process.env[key] = '';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-came-'));
Object.assign(process.env, { NODE_ENV: 'test', DATA_DIR: tmp, UPLOADS_DIR: path.join(tmp, 'uploads'), EMAIL_CONFIG_PATH: path.join(tmp, 'email-config.json'), INTEGRATIONS_CONFIG_PATH: path.join(tmp, 'integrations-config.json'), JWT_SECRET: 'test_secret_that_is_at_least_32_chars_long', ADMIN_PASSWORD: 'test_admin_password_123', ADMIN_LOGIN_RATE_PER_MIN: '1000', GENERAL_RATE_PER_MIN: '1000' });
const { app } = await import('../server.js');
let server, base;
test.before(async () => { await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); }); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => { server?.close(); });
const send = (method, p, { token, body, ua = 'Mozilla/5.0 (Windows NT 10.0) Chrome/140 Test' } = {}) => fetch(base + p, { method, headers: { 'User-Agent': ua, ...(token && { Authorization: `Bearer ${token}` }), ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
async function member(role) {
  const { token } = await (await send('POST', '/api/admin/login', { body: { password: process.env.ADMIN_PASSWORD } })).json();
  await send('POST', '/api/admin/team', { token, body: { member: { name: `B9 ${role}`, email: `${role}.came@example.com`, role, password: 'member-password-12' } } });
  return (await (await send('POST', '/api/team/login', { body: { email: `${role}.came@example.com`, password: 'member-password-12' } })).json()).token;
}

test('an enquiry sent after a tagged link carries the campaign; its team sees it, the other team does not; no cookie', async () => {
  const buyer = 'Mozilla/5.0 (Linux; Android 13) Chrome/140 Mobile Buyer', long = 'x'.repeat(300);
  const hello = await send('POST', '/api/track', { ua: buyer, body: { path: '/packaging/', utm: { source: '<b>telegram</b>', medium: 'post', campaign: long } } });
  const sent = await send('POST', '/api/inquiry', { ua: buyer, body: { name: 'B9 Buyer', email: 'buyer@example.com', product: 'Pizza boxes', message: 'Two thousand boxes', came: { channel: 'search', source: 'forged.example' } } });
  assert.equal(sent.status, 200);
  for (const r of [hello, sent]) assert.equal(r.headers.get('set-cookie'), null);
  const [pack, agri, manager] = [await member('pack'), await member('agri'), await member('manager')];
  const lead = (await (await send('GET', '/api/team/inquiries', { token: pack })).json()).inquiries.find((l) => l.name === 'B9 Buyer');
  assert.deepEqual(lead.came, { channel: 'campaign', source: 'btelegramb', medium: 'post', campaign: 'x'.repeat(60) }, 'from the link, cleaned and capped, never from the form');
  assert.equal(lead.source, undefined, 'and not mistaken for a way staff entered');
  assert.equal((await (await send('GET', '/api/team/inquiries', { token: agri })).json()).inquiries.length, 0);
  assert.equal((await (await send('GET', '/api/team/inquiries', { token: manager })).json()).inquiries.length, 1);
  // the figures: a team gets its own line's, whatever it asks for; the manager both; the admin none
  const insights = async (token, q = '') => (await send('GET', `/api/team/insights?days=7${q}`, { token })).json();
  const own = await insights(pack), key = `btelegramb / post / ${'x'.repeat(60)}`;
  assert.deepEqual(own.campaigns, [{ name: key, count: 1, enquiries: 1 }]);
  assert.deepEqual(own.enquirySources.map((r) => [r.label, r.count]), [['Website, campaign links', 1]]);
  const theirs = await insights(agri, '&line=pack');
  assert.deepEqual([theirs.line, theirs.campaigns, theirs.enquirySources], ['agri', [], []]);
  const all = await (await send('GET', '/api/analytics?days=7', { token: manager })).json();
  assert.deepEqual([all.campaigns, all.enquirySources.length, all.sourcesFrom, all.sourcesComparable], [[{ name: key, count: 1, enquiries: 1 }], 1, null, true]);
  assert.doesNotMatch(JSON.stringify([own, all]), /"came"|B9 Buyer|buyer@example/, 'numbers only: no visitor code, no buyer');
  const { token: admin } = await (await send('POST', '/api/admin/login', { body: { password: process.env.ADMIN_PASSWORD } })).json();
  for (const p of ['/api/team/insights', '/api/analytics', '/api/team/inquiries']) assert.ok([401, 403].includes((await send('GET', p, { token: admin })).status), `the admin: ${p}`);
  // somebody who was not counted (a blocked counter): nothing is claimed
  await send('POST', '/api/inquiry', { ua: 'Mozilla/5.0 Firefox/130 Other', body: { name: 'B9 Other', email: 'other@example.com', product: 'Pizza boxes', message: 'Hello' } });
  const other = (await (await send('GET', '/api/team/inquiries', { token: pack })).json()).inquiries.find((l) => l.name === 'B9 Other');
  assert.ok(other && !('came' in other));
});

test('nothing about the visit is stored in the browser: the counter\'s script writes nothing, and no page keeps anything new', () => {
  const layout = read('src/layouts/SiteLayout.astro'), at = layout.indexOf('// First-party analytics');
  const counter = layout.slice(at, layout.indexOf('</script>', at));
  assert.ok(at > 0 && counter.includes("fetch('/api/track'"));
  assert.doesNotMatch(counter, /setItem|document\.cookie|indexedDB|caches\.|window\.name/);
  // everything the public pages keep in a browser, and why: the look, the packing list, the design being made, the name printed on the boxes, the panel's trip
  const KEEPS = ['src/components/site/PanelTrip.astro', 'src/scripts/common.js', 'src/scripts/live-print.js', 'src/scripts/pack.js', 'src/scripts/package-3d/handoff.js', 'src/scripts/packing-list.js', 'src/scripts/pd-pack.js'];
  const files = fs.readdirSync(new URL('../src/', import.meta.url), { recursive: true }).map((f) => `src/${String(f).replace(/\\/g, '/')}`)
    .filter((f) => /\.(js|ts|astro)$/.test(f) && !/^src\/(scripts|components|pages)\/(team|admin)/.test(f));
  assert.ok(files.length > 60);
  assert.deepEqual(files.filter((f) => /Storage\.setItem|document\.cookie|indexedDB/.test(read(f))).sort(), KEEPS);
});
