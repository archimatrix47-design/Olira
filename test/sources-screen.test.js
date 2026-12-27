// The screens of WO-17: "Enquiries by source" and Campaigns on the manager's Traffic and a team's
// Insights, the note that says from which day the visits by source are right, and the same
// figures in Ask the data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerAnalytics } from '../lib/analytics.js';
import { buildAiLog } from '../lib/ai-log.js';
import { answer } from '../lib/ask-rules.js';
import { dayKey, longDate } from '../lib/format.js';
import { fakePage } from './fake-page.js';

const DAY = 86400000, ago = (n) => dayKey(new Date(Date.now() - n * DAY));
const TAG = { channel: 'campaign', source: 'telegram', medium: 'post', campaign: 'paper-bags-jan' };
const LEADS = [
  { id: 'a', line: 'pack', product: 'Pizza boxes', came: TAG }, { id: 'b', line: 'pack', product: 'Pizza boxes', came: { channel: 'search', source: 'google.com' } },
  { id: 'c', line: 'pack', product: 'Pizza boxes', source: 'call' }, { id: 'd', product: 'Premium Spices' }, // an old one: no line, no source
].map((l) => ({ createdAt: new Date(Date.now() - DAY / 4).toISOString(), status: 'new', name: 'B9', ...l }));
const today = { views: 40, byLine: true, byVisit: true, channels: { search: 4, campaign: 300 }, referrers: { 'google.com': 4 }, campaigns: { 'telegram / post / paper-bags-jan': 20, 'facebook / post / <b>new</b>': 280 }, campaignLines: { agri: { 'facebook / post / <b>new</b>': 280 }, pack: { 'telegram / post / paper-bags-jan': 20 } } };

async function screens(days, { leads = LEADS, readable = true } = {}) {
  const routes = {}, pass = () => (req, res, next) => next?.();
  const box = registerAnalytics({ post() {}, get: (p, ...f) => { routes[p] = f.at(-1); } }, { dataDir: 'nowhere', readJsonFile: () => ({ days }), writeJsonFile: () => true, tokenSecret: 'x'.repeat(32), makeRateLimiter: pass, roleAuth: pass, catalogue: () => [{ id: 'pk_pizza', name: 'Pizza boxes' }], agriProducts: () => [], logError() {}, leads: { all: async () => { if (!readable) throw new Error('away'); return leads; } } });
  const ask = async (p, role) => { let out; await routes[p]({ query: { days: '30' }, user: { role } }, { set() {}, json: (v) => { out = v; } }); return JSON.parse(JSON.stringify(out)); };
  const all = await ask('/api/analytics', 'manager'), own = await ask('/api/team/insights', 'pack');
  const page = fakePage({ '/api/analytics': all, '/api/team/insights': own, '/api/team/inquiries': { inquiries: leads }, '/api/team/targets': { targets: {} } });
  (await import('../src/scripts/admin/store.js')).invalidate('');
  const { session } = await import('../src/scripts/team/session.js');
  Object.assign(session, { user: { id: 'tm_1' }, oversees: true, line: 'manager', members: [] });
  page.at('#traffic?days=30'); await (await import('../src/scripts/team/manager/traffic.js')).show();
  page.at('#insights?days=30'); await (await import('../src/scripts/team/insights.js')).show();
  assert.equal(page.text('#toasts'), '', 'no screen reported an error');
  const log = buildAiLog({ days: 30, cur: box.aggregateAnalytics(30, 0), prev: box.aggregateAnalytics(30, 30), inquiries: leads, packaging: [], agri: [] });
  return { page, log, all, own };
}

test('Traffic and Insights: enquiries by source beside the visits, callers in the same list', async () => {
  const { page, all, own } = await screens({ [ago(0)]: structuredClone(today) });
  const manager = page.text('#trEnquiries'), team = page.text('#insEnquiries');
  for (const words of ['Website, campaign links 1', 'Website, search engines 1', 'Phone call 1', 'Covers enquiries sent on the day of the visit.']) { assert.ok(manager.includes(words), `${words}: ${manager}`); assert.ok(team.includes(words), `${words}: ${team}`); }
  assert.match(manager, /The website had 300 visits from there/, 'so a link with many visits and one enquiry is seen for what it is');
  assert.match(manager, /Website, source not known 1/); assert.match(manager, /Source not known: the buyer wrote on another day/);
  assert.doesNotMatch(team, /not known/, 'that one is the other line\'s');
  assert.equal(all.enquirySources.length, 4); assert.equal(own.enquirySources.length, 3);
  assert.deepEqual(page.rows('#trCampaigns').slice(1), [['<b>new</b>', 'facebook', 'post', '280', '0'], ['paper-bags-jan', 'telegram', 'post', '20', '1']], 'names as plain text');
  assert.deepEqual(page.rows('#insCampaigns').slice(1), [['paper-bags-jan', 'telegram', 'post', '20', '1']], 'a team\'s own campaigns only');
  assert.match(page.text('#trChannels'), /Visits by source/);
  assert.doesNotMatch(page.text('#trChannels') + page.text('#insSources'), /right from/, 'every day in the period is right');
  assert.match(page.text('#trChannels'), /on the previous period/, 'and compared');
});

test('older days counted every page: the screens say from which day the sources are right, and compare nothing with them', async () => {
  const old = { views: 60, byLine: true, channels: { direct: 50, search: 10 }, referrers: {}, campaigns: {} };
  const { page, log, all } = await screens({ [ago(3)]: old, [ago(2)]: { ...structuredClone(old) }, [ago(0)]: structuredClone(today) });
  assert.equal(all.sourcesFrom, ago(1)); assert.equal(all.sourcesComparable, false);
  const says = `Visits by source are right from ${longDate(ago(1))}. Before that, every page opened inside the website counted as Direct as well, so Direct is too high.`;
  assert.ok(page.text('#trChannels').includes(says)); assert.ok(page.text('#insSources').includes(says));
  assert.doesNotMatch(page.text('#trEnquiries'), /The website had/, 'no enquiries set against pages counted the old way');
  assert.doesNotMatch(page.text('#trChannels'), /on the previous period/, 'no arrows');
  // Ask the data says the same
  const said = answer('Where do our enquiries come from, which source?', { log }).lines.join(' ');
  assert.match(said, /visits came/); assert.ok(said.includes(`right from ${longDate(ago(1))}`));
  assert.match(said, /Website enquiries sent on the day of the visit came 1 from campaign links, 1 from search engines\./);
  assert.deepEqual(log.enquiries.websiteBySource, [{ name: 'campaign', count: 1 }, { name: 'search', count: 1 }, { name: 'unknown', count: 1 }]);
  assert.doesNotMatch(JSON.stringify(log.enquiries), /paper-bags|telegram|google/i, 'kinds of source, no names');
  // only an earlier period was counted the old way: right, but not to be compared
  const later = await screens({ [ago(40)]: old, [ago(0)]: structuredClone(today) });
  assert.deepEqual([later.all.sourcesFrom, later.all.sourcesComparable], [null, false]);
});

test('the enquiries cannot be read: said, and never shown as none', async () => {
  const { page } = await screens({ [ago(0)]: structuredClone(today) }, { readable: false });
  assert.match(page.text('#trEnquiries'), /cannot be read right now/);
  assert.equal(page.rows('#trCampaigns')[1][4], 'No data');
  const none = await screens({ [ago(0)]: { ...structuredClone(today), campaigns: {}, campaignLines: { agri: {}, pack: {} } } }, { leads: [] });
  assert.match(none.page.text('#trEnquiries'), /No enquiries in this period/);
  assert.match(none.page.text('#insCampaigns'), /No tagged links were used in this period/);
});
