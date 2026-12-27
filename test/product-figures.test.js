// Product and visitor figures count the right things (work order WO-4): products asked for
// come from the stored enquiries, each line has its own journey, a product's own page counts
// as opening it, staff are not visitors, and a day is a day in Addis Ababa.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { registerAnalytics } from '../lib/analytics.js';
import { productsAsked, productDemand, packDemand } from '../lib/lead-rules.js';
import { productPages } from '../lib/product-paths.js';
import { buildAiLog } from '../lib/ai-log.js';
import { answer } from '../lib/ask-rules.js';
import { dayKey, dayStart, longDate } from '../lib/format.js';
import { fakePage } from './fake-page.js';

const DAY = 86400000;
const PACK = [{ id: 'pk_pizza', name: 'Pizza boxes' }, { id: 'pk_flat', name: 'Flat handle bags' }, { id: 'pk_med', name: 'Medical packets' }, { id: 'pk_foil', name: 'Aluminium foil bags' }, { id: 'pk_old', name: 'Hidden bags', site: false }];
const AGRI = [{ id: 'premium-spices', name: 'Premium Spices' }, { id: 'ethiopian-coffee', name: 'Ethiopian Coffee' }];
const line = (productId, name, o = {}) => ({ productId, name, qty: 1000, ...o });

/** The visitor counts box on its own, with the days and enquiries given. */
function counts({ days = {}, inquiries = [], readable = true } = {}) {
  const routes = {}, file = { days };
  const app = { post: (p, ...h) => { routes[`POST ${p}`] = h.at(-1); }, get: (p, ...h) => { routes[`GET ${p}`] = h.at(-1); } };
  const pass = () => (req, res, next) => next?.();
  const box = registerAnalytics(app, {
    dataDir: 'nowhere', distPath: 'nowhere', readJsonFile: () => file, writeJsonFile: () => true, tokenSecret: 'x'.repeat(32), makeRateLimiter: pass, roleAuth: pass,
    catalogue: () => PACK, agriProducts: () => AGRI, logError: () => {}, leads: { all: async () => { if (!readable) throw new Error('the store is away'); return inquiries; } },
  });
  const request = (o) => ({ headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/140', host: 'localhost', ...o.headers }, body: o.body || {}, query: o.query || {}, user: o.user, ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' }, connection: { remoteAddress: '127.0.0.1' }, get() { return ''; } });
  const call = async (key, o) => { let out; const res = { set() { return res; }, status() { return res; }, end() {}, json: (v) => { out = v; }, headersSent: false }; await routes[key](request(o), res); return out; };
  return {
    box, days: file.days,
    seen: (body, ua) => call('POST /api/track', { body, headers: ua ? { 'user-agent': `Mozilla/5.0 (Windows NT 10.0) Chrome/140 visitor-${ua}` } : {} }),
    enquiry: (product, l, headers = {}) => box.recordInquiry(product, request({ headers }), l),
    traffic: (n = 30) => call('GET /api/analytics', { query: { days: String(n) }, user: { role: 'manager' } }),
    insights: (role, n = 30) => call('GET /api/team/insights', { query: { days: String(n) }, user: { role } }),
  };
}

test('an enquiry asks for every product in its packing list and its design, each once', () => {
  const list = { product: 'Packaging', line: 'pack', bundle: [line('pk_med', 'Medical packets'), line('pk_foil', 'Aluminium foil bags', { size: 'S' }), line('pk_foil', 'Aluminium foil bags', { size: 'L' }), line('pk_flat', 'Flat handle bags')] };
  assert.deepEqual(productsAsked(list, PACK).sort(), ['Aluminium foil bags', 'Flat handle bags', 'Medical packets'], 'two sizes are one product, and "Packaging" is not one');
  assert.deepEqual(productsAsked({ product: 'Pizza boxes', design: { template: 'pk_pizza', templateName: 'Pizza box' } }, PACK), ['Pizza boxes'], 'named and designed: once');
  assert.deepEqual(productsAsked({ product: 'Packaging', design: { template: 'pk_pizza', templateName: 'Pizza cartons' } }, PACK), ['Pizza boxes'], 'a product renamed since counts under its name today');
  assert.deepEqual(productsAsked({ product: 'Packaging', bundle: [line('pk_gone', 'Cement bags')] }, PACK), ['Cement bags'], 'a product no longer sold keeps the name it had');
  // old records: no list, a design kept as text, no product at all
  assert.deepEqual(productsAsked({ product: 'Packaging' }), ['Packaging']);
  assert.deepEqual(productsAsked({ product: 'Premium Spices', design: '{"text1":"x"}' }), ['Premium Spices']);
  assert.deepEqual(productsAsked({}), ['Not specified']);
  assert.deepEqual(productDemand([list, { product: 'Medical packets' }], PACK), { 'Medical packets': 2, 'Aluminium foil bags': 1, 'Flat handle bags': 1 });
});

test('three products in one list: 1 more for each, and none is "rarely asked about" because of it', async () => {
  const at = new Date(Date.now() - DAY).toISOString();
  const inquiries = [{ id: 'a', createdAt: at, line: 'pack', product: 'Packaging', bundle: [line('pk_med', 'Medical packets'), line('pk_foil', 'Aluminium foil bags', { size: 'S' }), line('pk_foil', 'Aluminium foil bags', { size: 'L' }), line('pk_flat', 'Flat handle bags')] }, { id: 'old', createdAt: at, product: 'Premium Spices', status: 'new' }];
  const products = { 'Medical packets': 12, 'Aluminium foil bags': 12, 'Flat handle bags': 12, 'Pizza boxes': 12 };
  const c = counts({ inquiries, days: { [dayKey()]: { views: 40, products: { ...products } } } });
  const own = await c.insights('pack');
  assert.deepEqual(own.products.map((p) => [p.name, p.enquiries]).sort(), [['Aluminium foil bags', 1], ['Flat handle bags', 1], ['Medical packets', 1], ['Pizza boxes', 0]]);
  assert.equal((await c.insights('agri')).products.find((p) => p.name === 'Premium Spices').enquiries, 1, 'an old record without a line or a list still counts');
  const all = await c.traffic();
  assert.deepEqual(all.products.map((p) => [p.name, p.inquiries]).filter(([, n]) => n).sort(), [['Aluminium foil bags', 1], ['Flat handle bags', 1], ['Medical packets', 1], ['Premium Spices', 1]]);
  // what the packaging team and the manager read
  const page = await screens({ a: all, own, leads: inquiries });
  const row = (name) => page.rows('#insProducts').find((r) => r[0].startsWith(name));
  assert.equal(row('Medical packets')[0], 'Medical packets', 'no flag');
  assert.match(row('Pizza boxes')[0], /Opened often, rarely asked about/, 'the flag still works for a product nobody asks for');
  assert.match(page.text('#ovAttention'), /Pizza boxes gets attention but no enquiries/);
  assert.match(page.text('#enMarkets'), /Medical packets 1/, 'and the Report');
  assert.doesNotMatch(page.text('#enMarkets'), /Packaging/);
  // Ask the data reads the same counts
  const log = buildAiLog({ days: 30, cur: c.box.aggregateAnalytics(30, 0), prev: c.box.aggregateAnalytics(30, 30), inquiries, packaging: PACK, agri: AGRI });
  assert.deepEqual(log.catalogue.packaging.interest.find((p) => p.name === 'Aluminium foil bags'), { name: 'Aluminium foil bags', opened: 12, enquiries: 1 });
  assert.deepEqual(log.enquiries.products.map((p) => p.name), ['Aluminium foil bags', 'Flat handle bags', 'Medical packets', 'Premium Spices']);
});

test('the manager\'s packaging products count the same enquiries, with their lists, units and designs', () => {
  const d = packDemand([
    { line: 'pack', product: 'Packaging', bundle: [line('pk_med', 'Medical packets'), line('pk_foil', 'Aluminium foil bags', { size: 'S' }), line('pk_foil', 'Aluminium foil bags', { size: 'L' }), line('pk_gone', 'Cement bags')] },
    { line: 'pack', product: 'Pizza boxes', design: { template: 'pk_pizza', templateName: 'Pizza boxes' } },
    { product: 'Pizza boxes' }, { product: 'Premium Spices', design: '{"text1":"x"}' }, {}, // old records
  ], PACK);
  assert.deepEqual(d.get('pk_med'), { enquiries: 1, lists: 1, units: 1000, designs: 0 });
  assert.deepEqual(d.get('pk_foil'), { enquiries: 1, lists: 1, units: 2000, designs: 0 }, 'two sizes in one list are one list');
  assert.deepEqual(d.get('pk_pizza'), { enquiries: 2, lists: 0, units: 0, designs: 1 });
  assert.deepEqual(d.get('pk_flat'), { enquiries: 0, lists: 0, units: 0, designs: 0 });
  const screen = fs.readFileSync(new URL('../src/scripts/team/manager/products.js', import.meta.url), 'utf8');
  assert.match(screen, /const demand = packDemand\(leads, bags\);/);
  assert.doesNotMatch(screen, /\.bundle|\.design\b/, 'the screen keeps no count of its own');
});

test('when the enquiries cannot be read the product figures say so, and nothing is flagged', async () => {
  const c = counts({ readable: false, days: { [dayKey()]: { products: { 'Pizza boxes': 12 } } } });
  assert.equal((await c.insights('pack')).products.find((p) => p.name === 'Pizza boxes').enquiries, null);
  const page = await screens({ a: await c.traffic(), own: await c.insights('pack'), leads: [] });
  assert.doesNotMatch(page.text('#insProducts'), /rarely asked about/);
  assert.doesNotMatch(page.text('#ovAttention'), /no enquiries/);
});

test('five visitors who open only packaging leave the agriculture journey at 0', async () => {
  const c = counts();
  for (let v = 1; v <= 5; v++) {
    await c.seen({ path: '/packaging/' }, v);
    await c.seen({ event: 'product', product: 'Pizza boxes', path: '/packaging/' }, v);
  }
  await c.seen({ event: 'product', product: 'Ethiopian Coffee', path: '/agriculture/' }, 6);
  const a = await c.traffic();
  assert.deepEqual({ visit: a.funnel.visit, agri: a.funnel.agri, product: a.funnel.product, pack: a.funnel.pack, productPack: a.funnel.productPack }, { visit: 6, agri: 1, product: 1, pack: 5, productPack: 5 });
  assert.equal(a.journeysFrom, null, 'every day of the period is right');
  const page = await screens({ a });
  assert.deepEqual(page.rows('#ovFunnelPack').slice(1, 4), [['Visitors', '6'], ['Saw packaging', '5'], ['Opened a product', '5']]);
  assert.doesNotMatch(page.text('#ovFunnelAgri'), /Right from/);
});

test('days counted before: the agriculture journey says from which date it is right', async () => {
  const day = (n) => dayKey(Date.now() - n * DAY);
  // as stored before December 2026: a finished day keeps counts, yesterday still its visitors
  const c = counts({ days: {
    [day(9)]: { views: 5, uniq: 5, fn: { visit: 5, agri: 5, pack: 5, product: 5, studio: 2 }, pages: { '/packaging/': 5 } },
    [day(3)]: { views: 2, visitors: { abc: 1 | 2 | 8 }, pages: {} },
    [day(2)]: { views: 2, uniq: 2, fn: { visit: 2 }, pages: { '/': 2 } }, // nobody opened a product: nothing wrong with it
  } });
  await c.seen({ path: '/agriculture/' });
  const a = await c.traffic(30);
  assert.equal(a.journeysFrom, day(2));
  assert.equal((await c.traffic(1)).journeysFrom, null, 'a period without those days says nothing');
  const page = await screens({ a });
  assert.ok(page.text('#ovFunnelAgri').includes(`Right from ${longDate(day(2))}.`));
  assert.ok(page.text('#ovFunnelPack').includes(`Opened a product 0 Counted from ${longDate(day(2))} Used the mockup studio 2 40% of the step before`), 'a step not counted yet is no base for the next one');
  const log = buildAiLog({ days: 30, cur: c.box.aggregateAnalytics(30, 0), prev: c.box.aggregateAnalytics(30, 30), inquiries: [], packaging: PACK, agri: AGRI });
  assert.match(answer('How many visitors reach the agriculture page and send an enquiry?', { log, leads: [] }).lines.join(' '), /opened a product .*is right from/i);
  assert.equal(c.days[day(9)].fn.product, 5, 'the stored history is not touched');
});

test('a product page opened from a search is one open, and past days are filled from the page counts', async () => {
  const before = dayKey(Date.now() - 5 * DAY);
  const c = counts({ days: { [before]: { views: 9, uniq: 3, pages: { '/packaging/pizza-boxes/': 4, '/packaging/': 5, '/packaging/made-up/': 3 }, products: { 'Pizza boxes': 2 } } } });
  await c.seen({ path: '/agriculture/ethiopian-coffee/', referrer: 'https://www.google.com/' });
  let a = await c.traffic();
  const opens = (name) => a.products.find((p) => p.name === name)?.clicks;
  assert.equal(opens('Ethiopian Coffee'), 1);
  assert.equal(a.funnel.product, 1, 'and a step of the journey');
  assert.equal(opens('Pizza boxes'), 6, 'two details opened and four visits to its page, days ago');
  await c.seen({ path: '/agriculture/ethiopian-coffee/' });
  a = await c.traffic();
  assert.equal(opens('Ethiopian Coffee'), 2, 'once per page view');
  assert.deepEqual(a.products.map((p) => p.name).sort(), ['Ethiopian Coffee', 'Pizza boxes'], 'an address that is no product opens nothing');
  assert.equal((await c.insights('pack')).products.find((p) => p.name === 'Pizza boxes').daily.at(-6), 6);
  assert.deepEqual(productPages(PACK, AGRI).at('/packaging/flat-handle-bags'), { name: 'Flat handle bags', line: 'pack' });
  assert.equal(productPages(PACK, AGRI).at('/packaging/hidden-bags/'), null);
});

test('the pages are built at the addresses the counts look for', () => {
  const seo = fs.readFileSync(new URL('../src/lib/seo.ts', import.meta.url), 'utf8');
  assert.match(seo, /import \{ slugify, agriSlug, packSlug \} from '\.\.\/\.\.\/lib\/product-paths\.js'/);
  assert.doesNotMatch(seo, /const (slugify|agriSlug|packSlug)/, 'one rule, not two');
});

/** The beacon of the public pages, run with what a browser holds. Returns what it sent. */
function beacon(stored) {
  const layout = fs.readFileSync(new URL('../src/layouts/SiteLayout.astro', import.meta.url), 'utf8');
  const script = [...layout.matchAll(/<script is:inline>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('/api/track'));
  const sent = [], on = {};
  const win = { scrollY: 0, innerHeight: 800 };
  const add = (name, fn) => { on[name] = fn; };
  vm.runInNewContext(script, {
    window: win, URLSearchParams, Date, Math, Object, JSON, String, location: { search: '', pathname: '/packaging/' }, navigator: { language: 'en' }, addEventListener: add,
    document: { referrer: '', visibilityState: 'visible', documentElement: { scrollHeight: 900 }, addEventListener: add },
    localStorage: { getItem: (k) => { if (stored === 'blocked') throw new Error('not allowed'); return stored[k] ?? null; } },
    fetch: async (url, o) => { sent.push(JSON.parse(o.body)); },
  });
  win.oliraTrack('reveal_phone'); win.oliraTrack('vitals', { lcp: 900 }); on.pagehide();
  return { sent, staff: win.oliraStaff };
}

test('a browser signed in to a staff or admin account adds nothing to Traffic', async () => {
  assert.deepEqual(beacon({}).sent.map((b) => b.event || 'view'), ['view', 'reveal_phone', 'vitals', 'leave'], 'a visitor is counted');
  assert.equal(beacon('blocked').sent.length, 4, 'and so is one whose browser keeps nothing');
  for (const key of ['teamToken', 'adminToken']) {
    const b = beacon({ [key]: 'a.b.c' });
    assert.deepEqual(b.sent, [], key); assert.equal(b.staff, true);
  }
  // the names are the ones the staff screens sign in with
  const read = (f) => fs.readFileSync(new URL(`../src/scripts/${f}`, import.meta.url), 'utf8');
  assert.match(read('team/main.js'), /const TEAM_KEY = 'teamToken'/);
  assert.match(read('admin/api.js'), /let TOKEN = 'adminToken'/);
  // an enquiry typed in by staff is an enquiry, not a visitor
  assert.match(read('common.js'), /if \(window\.oliraStaff\) headers\['X-Staff-Browser'\] = '1';/);
  const c = counts();
  c.enquiry('Pizza boxes', 'pack', { 'x-staff-browser': '1' });
  assert.equal((await c.traffic()).totals.uniques, 0);
  c.enquiry('Pizza boxes', 'pack');
  assert.equal((await c.traffic()).totals.uniques, 1);
});

test('the counting day runs from midnight to midnight in Addis Ababa', async (t) => {
  assert.equal(dayKey('2026-12-01T01:30:00+03:00'), '2026-12-01');
  assert.equal(dayKey('2026-11-30T23:59:59+03:00'), '2026-11-30');
  assert.equal(new Date(dayStart('2026-12-01')).toISOString(), '2026-11-30T21:00:00.000Z');
  assert.equal(dayKey('no date'), '', 'a record without a date breaks nothing');
  const early = Date.parse('2026-12-21T01:30:00+03:00'); // 22:30 the evening before, in UTC
  t.mock.timers.enable({ apis: ['Date'], now: early });
  const inquiries = [{ id: 'a', createdAt: new Date(early - 60000).toISOString(), line: 'pack', product: 'Pizza boxes', status: 'new' }];
  const c = counts({ inquiries });
  await c.seen({ path: '/' }); c.enquiry('Pizza boxes', 'pack');
  assert.deepEqual(Object.keys(c.days), ['2026-12-21']);
  const a = await c.traffic(7);
  assert.equal(a.series.at(-1).date, '2026-12-21'); assert.equal(a.series.at(-1).views, 1);
  const page = await screens({ a, leads: inquiries, days: 7 });
  const last = (sel) => page.rows(sel).at(-1);
  assert.deepEqual([last('#ovTrend')[0], last('#ovTrend').at(-1)], ['21 Dec', '1'], 'the dashboard chart, in the staff tools\' one date style (batch 7)');
  const { bucketsFor } = await import('../src/scripts/admin/widgets.js');
  const b = bucketsFor(7).at(-1);
  assert.deepEqual([b.key, b.start <= early && early < b.end], ['2026-12-21', true], 'and the Report chart');
  const log = buildAiLog({ now: early, days: 7, cur: c.box.aggregateAnalytics(7, 0), prev: c.box.aggregateAnalytics(7, 7), inquiries, packaging: PACK, agri: AGRI });
  assert.deepEqual(log.period, { days: 7, from: '2026-12-15', to: '2026-12-21' });
  assert.equal(log.traffic.daily.at(-1).enquiries, 1);
});

test('"Read to the end" is worked out over every page', async () => {
  const c = counts();
  // 12 busy pages read to the end, and 12 quiet ones left at the top
  for (let p = 0; p < 24; p++) {
    for (let v = 0; v < (p < 12 ? 2 : 1); v++) await c.seen({ path: `/page-${p}/` });
    await c.seen({ event: 'leave', path: `/page-${p}/`, seconds: 20, scroll: p < 12 ? 100 : 10 });
  }
  const a = await c.traffic();
  assert.equal(a.totals.deepRate, 50);
  assert.match((await screens({ a })).text('#trKpis'), /Read to the end 50%/);
  assert.equal((await counts().traffic()).totals.deepRate, null);
});

test('Traffic has a page speed card, phones and computers apart, each figure marked', async () => {
  const c = counts();
  await c.seen({ event: 'vitals', path: '/', lcp: 900, cls: 0, ttfb: 90, inp: 40 });
  for (let v = 0; v < 3; v++) await c.seen({ event: 'vitals', path: '/packaging/', lcp: 3800, cls: 0.9, ttfb: 150 }, 'Android Mobile');
  const a = await c.traffic();
  const page = await screens({ a });
  const rows = page.rows('#trSpeed');
  assert.deepEqual(rows[0], ['Measure', 'Phone', 'Computer']);
  assert.deepEqual(rows.slice(1).map((r) => r.slice(1)), [
    ['Within 4 s Needs work', 'Within 1 s Good'], ['Over 0.5 Poor', 'Within 0.01 Good'], ['Within 200 ms Good', 'Within 100 ms Good'], ['No data', 'Within 50 ms Good']]);
  assert.match(page.text('#trSpeed'), /3 phone page views and 1 computer page view\./);
  assert.match((await screens({ a: await counts().traffic() })).text('#trSpeed'), /No page view was measured/);
  assert.match(answer('Is the website fast enough?', { log: { period: { days: 30 }, speed: { overall: { pageViews: 1 }, byPage: {} } } }).link.label, /Page speed/);
});

/* ---------- the staff screens, run on these figures ---------- */
async function screens({ a, own = null, leads = [], days = 30 }) {
  const page = fakePage({
    '/api/team/inquiries': { inquiries: leads }, '/api/analytics': a, '/api/products': AGRI, '/api/packaging-products': PACK, '/api/certifications': [], '/api/team/targets': { targets: {} }, '/api/team/insights': own,
  });
  const { session } = await import('../src/scripts/team/session.js');
  (await import('../src/scripts/admin/store.js')).invalidate('');
  page.set('input[name="reportLine"]:checked', 'all');
  const boss = { id: 'tm_boss', name: 'The manager' };
  Object.assign(session, { user: boss, oversees: true, line: 'manager', members: [] });
  // (the Products screen also draws the catalogue: its counts are tested above, its look in the browser)
  for (const view of ['dashboard', 'traffic', 'report']) { page.at(`#${view}?days=${days}`); await (await import(`../src/scripts/team/manager/${view}.js`)).show(); }
  if (own) { page.at(`#insights?days=${days}`); await (await import('../src/scripts/team/insights.js')).show(); }
  assert.equal(page.text('#toasts'), '', 'no screen reported an error');
  return page;
}

test('the visitors chart keeps the name of its dots inside the card', async () => {
  fakePage();
  const { trendChart } = await import('../src/scripts/admin/charts.js');
  const flat = (e) => [e, ...e.children.flatMap(flat)];
  const svg = trendChart({ dates: ['2026-12-26', '2026-12-27'], current: [1, 2], previous: [0, 1], marks: [1, 0], label: 'x', markLabel: 'website enquiries', width: 660 });
  const name = flat(svg).find((e) => e.textContent === 'Website enquiries');
  const [, , , height] = svg.getAttribute('viewBox').split(' ').map(Number);
  assert.equal(name.getAttribute('text-anchor'), 'start', 'it runs to the right, under the dots, not out of the card on the left');
  assert.ok(Number(name.getAttribute('x')) >= 0 && Number(name.getAttribute('y')) < height - 4);
});
