// The two figures a manager acts on first (work order WO-3): were the buyers contacted,
// and what was won. One set of rules (lib/lead-rules.js) behind every screen and Ask the
// data, checked here on the rules and on the screens themselves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as rules from '../lib/lead-rules.js';
import { progress } from '../lib/targets-progress.js';
import { buildAiLog, snapshotOf } from '../lib/ai-log.js';
import { answer } from '../lib/ask-rules.js';
import { summarise, byValue } from '../src/scripts/team/buyer-groups.js';
import { fakePage } from './fake-page.js';

const { firstContactAt, contactHours, takenHours, contactFigure, contactNote, contactSpeed, personFigure, closedIn, quotedIn, firstSent, stageWaitsByLine } = rules;
const NOW = Date.now(), HOUR = 3600000, DAY = 24 * HOUR;
const ago = (days, hours = 0) => new Date(NOW - days * DAY + hours * HOUR).toISOString();
const HANA = { id: 'tm_hana', name: 'Hana T' }, DAWIT = { id: 'tm_dawit', name: 'Dawit B' }, BOSS = { id: 'tm_boss', name: 'The manager' };
let n = 0;
const lead = (o) => ({ id: `inq_${++n}`, name: `Buyer ${n}`, email: `buyer${n}@example.com`, company: '', phone: '', message: '', line: 'agri', product: 'Ethiopian Coffee', status: 'new', ...o });
const accepted = (who, days, hours) => ({ status: 'read', assignee: { ...who, at: ago(days, hours) }, history: [{ status: 'read', from: 'new', at: ago(days, hours), by: who }], activity: [{ type: 'accepted', at: ago(days, hours), by: who }] });
const aggregate = { series: [], views: 0, uniques: 0, inquiries: 0, pages: {}, referrers: {}, devices: {}, productClicks: {}, channels: {}, campaigns: {}, langs: {}, countries: {}, entries: {}, heat: {}, events: {}, funnel: {}, eng: {}, leaves: 0, engaged: 0, secs: 0, vitals: {} };
const logOf = (inquiries, days = 30) => buildAiLog({ now: NOW, days, cur: aggregate, prev: aggregate, inquiries });
const ask = (q, leads, days) => answer(q, { log: logOf(leads, days), leads, members: [], overdue: [] }).lines.join(' ');

test('only a reply, call, WhatsApp, email or meeting is contact: not accepting, handing over, closing or a saved quote', () => {
  for (const type of ['reply', 'call', 'whatsapp', 'email', 'meeting']) assert.equal(contactHours(lead({ createdAt: ago(3), activity: [{ type, at: ago(3, 5) }] })), 5, type);
  const none = {
    'accepted after 6 minutes': accepted(HANA, 3, 0.1),
    'handed over': { status: 'read', assignee: { ...HANA, at: ago(3, 1) }, activity: [{ type: 'assigned', at: ago(3, 1), by: BOSS }], history: [{ status: 'read', at: ago(3, 1), by: BOSS }] },
    archived: { status: 'archived', history: [{ status: 'archived', from: 'new', at: ago(3, 1), by: HANA }] },
    'marked Lost': { status: 'lost', history: [{ status: 'lost', from: 'new', at: ago(3, 1), by: HANA }] },
    'a quote saved': { status: 'quoted', quote: { at: ago(3, 1), currency: 'USD', total: 5 }, history: [{ status: 'quoted', at: ago(3, 1), by: HANA }], activity: [{ type: 'quote', at: ago(3, 1), by: HANA }] },
    'moved to Contacted with nothing logged': { status: 'contacted', history: [{ status: 'contacted', at: ago(3, 1), by: HANA }] },
    'a note or a file': { activity: [{ type: 'note', at: ago(3, 1), by: HANA }, { type: 'file', at: ago(3, 1), by: HANA }] },
  };
  for (const [what, o] of Object.entries(none)) {
    const l = lead({ createdAt: ago(3), ...o });
    assert.equal(firstContactAt(l), null, what);
    assert.deepEqual([contactFigure([l], NOW).inTime, contactFigure([l], NOW).of, contactFigure([l], NOW).notYet], [0, 1, 1], `${what}: counted, and as not contacted`);
  }
});

test('the share is over every enquiry a day old or more, so one that nobody touched lowers it', () => {
  const call = (days, after) => lead({ createdAt: ago(days), ...accepted(HANA, days, 0.1), activity: [{ type: 'accepted', at: ago(days, 0.1), by: HANA }, { type: 'call', at: ago(days, after), by: HANA }] });
  const list = [call(5, 2), call(4, 30), lead({ createdAt: ago(3) }), lead({ createdAt: ago(2), ...accepted(HANA, 2, 1) }), lead({ createdAt: ago(0, -3) })];
  const f = contactFigure(list, NOW);
  assert.deepEqual({ inTime: f.inTime, of: f.of, share: f.share, notYet: f.notYet }, { inTime: 1, of: 4, share: 0.25, notYet: 2 }, 'the one from 3 hours ago is not judged yet');
  assert.equal(contactFigure(list.slice(0, 1), NOW).share, 1);
  assert.equal(contactFigure([...list.slice(0, 1), lead({ createdAt: ago(9) })], NOW).share, 0.5, 'an untouched enquiry halves it');
  assert.match(contactNote(f), /^1 of 4\. 2 not contacted yet\. Taken after 6 min \(median\)\.$/);
  assert.equal(contactFigure([lead({ createdAt: ago(0, -3) })], NOW).share, null);
  const rows = Object.fromEntries(contactSpeed(list, NOW).map((r) => [r.label, r.value]));
  assert.equal(rows['1 to 4 hours'], 1); assert.equal(rows['1 to 3 days'], 1);
  assert.equal(rows['Not contacted yet'], f.notYet, 'the same words, the same number');
  assert.equal(rows['Under a day old, not contacted yet'], 1);
  assert.equal(Object.values(rows).reduce((a, b) => a + b, 0), list.length, 'every enquiry is in one row');
});

test('"taken after" runs from arrival to accepted; closing an enquiry is not taking it', () => {
  assert.equal(takenHours(lead({ createdAt: ago(3), ...accepted(HANA, 3, 2) })), 2);
  assert.equal(takenHours(lead({ createdAt: ago(3), activity: [{ type: 'assigned', at: ago(3, 4), by: BOSS, text: 'Hana T' }] })), 4, 'handed out by the manager');
  assert.equal(takenHours(lead({ createdAt: ago(3), status: 'archived', history: [{ status: 'archived', from: 'new', at: ago(3, 1), by: HANA }] })), null);
  assert.equal(takenHours(lead({ createdAt: ago(3) })), null);
});

test('for one person the 24 hours start when that person got the enquiry', () => {
  // waited five days for the manager to hand it out, then Hana called within the hour
  const late = lead({ createdAt: ago(8), status: 'contacted', assignee: { ...HANA, at: ago(3) }, activity: [{ type: 'assigned', at: ago(3), by: BOSS }, { type: 'call', at: ago(3, 1), by: HANA }] });
  // Hana answered it, let it go, and Dawit has had it for two days without a word
  const passed = lead({ createdAt: ago(6), status: 'contacted', assignee: { ...DAWIT, at: ago(2) }, activity: [{ type: 'call', at: ago(6, 1), by: HANA }, { type: 'accepted', at: ago(2), by: DAWIT }] });
  // logging a call is how Dawit took this one: the call is written a moment before the hand-over
  const byCall = lead({ createdAt: ago(4), status: 'contacted', assignee: { ...DAWIT, at: ago(4, 2) }, activity: [{ type: 'call', at: new Date(NOW - 4 * DAY + 2 * HOUR - 5).toISOString(), by: DAWIT }, { type: 'accepted', at: ago(4, 2), by: DAWIT }] });
  const list = [late, passed, byCall];
  assert.equal(contactFigure([late], NOW).inTime, 0, 'the buyer waited five days');
  assert.deepEqual([personFigure(list, HANA.id, NOW).inTime, personFigure(list, HANA.id, NOW).of], [1, 1], 'but Hana did not');
  const d = personFigure(list, DAWIT.id, NOW);
  assert.deepEqual([d.inTime, d.of, d.notYet], [1, 2, 1]);
});

test('an old-style record counts: no line, no timeline, stage moves without a name', () => {
  const old = { id: 'inq_old', createdAt: ago(20), name: 'Old Buyer', email: 'old@example.com', product: 'Kraft paper bags', status: 'won', note: 'called them', history: [{ status: 'contacted', from: 'new', at: ago(20, 5) }, { status: 'won', from: 'contacted', at: ago(10) }] };
  assert.equal(contactHours(old), 5, 'before the timeline, the move to Contacted was how a contact was written down');
  assert.equal(takenHours(old), 5);
  assert.equal(closedIn([old], 'won', 30, 0, NOW).length, 1);
  assert.equal(closedIn([old], 'won', 7, 0, NOW).length, 0);
  assert.equal(firstSent(old), null);
  assert.deepEqual(summarise({ key: 'k', leads: [old] }).lines, ['pack'], 'its line is read from the product, as everywhere');
  // the barest record there is: nothing may break, and nothing may be made up
  const bare = { id: 'inq_bare', createdAt: ago(40), product: 'Sesame', status: 'contacted' };
  for (const fn of [contactHours, takenHours, firstSent]) assert.equal(fn(bare), null, fn.name);
  const e = logOf([old, bare], 90).enquiries;
  assert.deepEqual(e.byLine, { agriculture: 1, packaging: 1 });
  assert.deepEqual([e.won, e.contactedWithin24Hours.count, e.contactedWithin24Hours.of], [1, 1, 2]);
});

test('an older packaging enquiry without a stored line is not counted under agriculture', () => {
  const now = new Date(2026, 9, 16, 12).getTime(), at = new Date(2026, 9, 5, 10).toISOString();
  const list = [{ id: 'a', createdAt: at, product: 'Packaging', status: 'won', quotes: [{ at, currency: 'ETB', total: 900 }], quote: { at, currency: 'ETB', total: 900 }, activity: [{ type: 'reply', at }], history: [{ status: 'won', at }] }];
  const pack = progress(list, {}, 'pack', now), agri = progress(list, {}, 'agri', now);
  assert.deepEqual([pack.enquiries.done, pack.quotes.done, pack.wonValue.done], [1, 1, 900]);
  assert.deepEqual([agri.enquiries.done, agri.quotes.done, agri.wonValue.won], [0, 0, 0]);
});

test('a quote sent three times is one enquiry quoted, at its latest value', () => {
  const version = (h, total) => ({ at: ago(2, h), currency: 'USD', total, by: HANA, sent: { at: ago(2, h), by: HANA, how: 'email' } });
  const versions = [version(0, 100), version(1, 200), version(2, 300)];
  const l = lead({ createdAt: ago(4), status: 'quoted', quotes: versions, quote: versions[2], activity: versions.map((q) => ({ type: 'quote', saved: true, at: q.at, by: HANA })) });
  assert.equal(quotedIn([l], 30, 0, NOW).length, 1);
  assert.deepEqual(logOf([l]).enquiries.quotes, { sent: 1, valueByCurrency: { USD: 300 } });
  const month = new Date(NOW); month.setDate(15); month.setHours(12, 0, 0, 0);
  const q = (h) => ({ type: 'quote', at: new Date(month.getTime() + h * HOUR).toISOString(), by: HANA });
  assert.equal(progress([{ ...l, quotes: undefined, quote: undefined, activity: [q(0), q(1), q(2), { ...q(2), type: 'reply' }] }], { quotes: 4 }, 'agri', month.getTime() + DAY).quotes.done, 1);
  assert.match(ask('How many quotes did we send?', [l]), /^1 enquiry quoted in the last 30 days, worth USD 300\./);
  // corrected again next month: it stays in the month of its first quote
  const later = { ...l, quotes: [{ ...version(0, 100), at: ago(40), sent: { at: ago(40), by: HANA, how: 'email' } }, version(0, 120)] };
  assert.equal(quotedIn([later], 30, 0, NOW).length, 0);
  assert.equal(quotedIn([later], 30, 30, NOW).length, 1);
});

test('"highest value" ranks within a line\'s own currency: birr never outranks dollars', () => {
  const b = (name, quoted, last = 1) => ({ name, quoted, last });
  const list = [b('birr', { ETB: 300000 }), b('dollars', { USD: 90000 }), b('euros', { EUR: 95000 }), b('both', { USD: 10000, ETB: 999999 }), b('none', {}, 9), b('none, older', {}, 2)];
  const order = (line) => [...list].sort(byValue(line)).map((x) => x.name);
  assert.deepEqual(order('agri'), ['euros', 'dollars', 'both', 'birr', 'none', 'none, older']);
  assert.deepEqual(order('all'), order('agri'), 'both lines in view: dollars and euros first');
  assert.deepEqual(order('pack'), ['both', 'birr', 'euros', 'dollars', 'none', 'none, older']);
});

test('where enquiries wait has a row for each line in every open stage', () => {
  const rows = stageWaitsByLine([lead({ createdAt: ago(80), status: 'contacted' }), lead({ createdAt: ago(2), status: 'contacted', line: 'pack' }), lead({ createdAt: ago(4), status: 'contacted', line: 'pack' })], NOW);
  assert.deepEqual(rows.map((r) => `${r.id} ${r.line} ${r.count}`), ['new agri 0', 'new pack 0', 'read agri 0', 'read pack 0', 'contacted agri 1', 'contacted pack 2', 'quoted agri 0', 'quoted pack 0']);
  assert.equal(Math.round(rows[4].medianDays), 80); assert.equal(Math.round(rows[5].medianDays), 3, 'not one average of 4 days for both');
});

test('the daily history keeps the time to accept, under its own name', () => {
  const line = snapshotOf(logOf([lead({ createdAt: ago(0, -5), ...accepted(HANA, 0, -3) })], 1));
  assert.equal(line.takenAfterHoursMedian, 2);
  assert.equal('firstResponseHoursMedian' in line, false, 'the old name meant something else (archiving counted)');
});

/* ---------- the screens ---------- */
// arrived 60 days ago and won yesterday, with no owner; and one Hana won; and one lost long ago
const wonLate = lead({ createdAt: ago(60), status: 'won', quote: { number: 'Q1', currency: 'USD', total: 92500, at: ago(50), by: BOSS }, quotes: [{ number: 'Q1', currency: 'USD', total: 92500, at: ago(50), by: BOSS }], history: [{ status: 'quoted', from: 'new', at: ago(50), by: BOSS }, { status: 'won', from: 'quoted', at: ago(1), by: BOSS }] });
const untouched = lead({ createdAt: ago(5), line: 'pack', product: 'Packaging' });
const onlyAccepted = lead({ createdAt: ago(4), ...accepted(HANA, 4, 0.1) });
const called = lead({ createdAt: ago(3), ...accepted(HANA, 3, 0.1), status: 'contacted', activity: [{ type: 'accepted', at: ago(3, 0.1), by: HANA }, { type: 'call', at: ago(3, 2), by: HANA }] });
// nobody holds it any more, and the conversation has gone quiet: a follow-up, but nobody has "taken" it
const releasedQuiet = lead({ createdAt: ago(45), status: 'contacted', activity: [{ type: 'call', at: ago(44), by: HANA }], history: [{ status: 'contacted', at: ago(44), by: HANA }] });
const everything = [wonLate, untouched, onlyAccepted, called, releasedQuiet];
const totals = { views: 10, uniques: 5, viewsPerVisitor: 2, engagedRate: 50, avgSeconds: 30 };
const analytics = { totals, previous: { ...totals }, series: [], previousSeries: [], channels: {}, heatmap: [], languages: [], pages: [], events: {}, funnel: {}, products: [{ name: 'Packaging', clicks: 0, inquiries: 12 }, { name: 'Ethiopian Coffee', clicks: 4, inquiries: 1 }] };
const insights = (line) => ({ line, views: 10, prevViews: 5, series: [], pages: [], products: [], site: { channels: [], countries: [] } });

async function screens(list, line = 'agri') {
  const page = fakePage({
    '/api/team/inquiries': { inquiries: list }, '/api/analytics': analytics, '/api/products': [], '/api/packaging-products': [], '/api/certifications': [], '/api/certifications/unlisted': [], '/api/team/targets': { targets: {} }, '/api/team/insights': insights(line),
  });
  const { session } = await import('../src/scripts/team/session.js');
  (await import('../src/scripts/admin/store.js')).invalidate(''); // nothing kept from the screens before
  const load = (f) => import(`../src/scripts/team/${f}.js`);
  page.set('input[name="reportLine"]:checked', 'all'); page.set('input[name="pipeLine"]:checked', 'all'); page.set('#pipeOwner', '');
  Object.assign(session, { user: BOSS, oversees: true, line: 'manager', members: [{ ...HANA, role: 'agri' }, { ...DAWIT, role: 'pack' }] });
  for (const view of ['report', 'people', 'pipeline', 'dashboard']) { page.at(`#${view}?days=30`); await (await load(`manager/${view}`)).show(); }
  Object.assign(session, { user: { ...HANA }, oversees: false, line });
  page.at('#insights?days=30'); await (await load('insights')).show();
  // (the shared scripts also ask for the logo and contact links, which no figure needs)
  assert.deepEqual(page.missing.filter((p) => !/contact-details|social-links|branding/.test(p)), [], 'every answer the screens asked for was there');
  assert.equal(page.text('#toasts'), '', 'no screen reported an error');
  return page;
}

test('a deal that arrived 60 days ago and was won yesterday is 1 won on every screen and in Ask the data', async () => {
  const page = await screens(everything);
  assert.match(page.text('#enKpis'), /Win rate 100% 1 won, 0 lost this period/, 'Report');
  assert.match(page.text('#enPipeline'), /Won 1/, 'Report, the pipeline list');
  assert.match(page.text('#peopleKpis'), /Win rate 100% 1 won, 0 lost this period/, 'Team performance');
  assert.match(page.text('#peopleWon'), /No owner 1, USD 92,500/);
  const rows = page.rows('#peopleTable');
  const won = rows[0].indexOf('Won');
  assert.ok(rows.some((r) => r[0] === 'No owner'), 'what nobody holds has its own row');
  assert.equal(rows.slice(1).reduce((sum, r) => sum + Number(r[won]), 0), 1, 'and the column adds up to the Report\'s total');
  assert.match(page.text('#pipeSummary'), /Won \(30 days\): 1 , USD 92,500/, 'Pipeline');
  assert.match(page.text('#insKpis'), /Won 1 .*USD 92,500/, 'the team\'s Insights');
  assert.match(ask('How much did we win this month?', everything), /1 enquiry won and 0 lost, a win rate of 100%, counted on the day they were closed\. Value won: USD 92,500\./);
  assert.equal(logOf(everything).enquiries.previousWon, 0);
});

test('an accepted enquiry nobody contacted is never shown as answered, on any screen', async () => {
  const page = await screens(everything);
  // a day old or more: untouched, only accepted, called = 1 of 3
  const card = /Buyers contacted within 24 hours 33% .*1 of 3\. 2 not contacted yet\. Taken after 6 min \(median\)\./;
  for (const [where, sel] of [['Dashboard', '#ovKpis'], ['Report', '#enKpis'], ['Team performance', '#peopleKpis'], ['Insights', '#insKpis']]) {
    assert.match(page.text(sel), card, where);
    assert.doesNotMatch(page.text(sel), /first response|answered within/i, where);
  }
  assert.match(page.text('#enSpeed'), /Not contacted yet 2/);
  const rows = page.rows('#peopleTable'), hana = rows.find((r) => r[0].startsWith('Hana'));
  assert.equal(hana[rows[0].indexOf('Contacted within 24 h')], '50% 1 of 2', 'Hana called one of the two she accepted');
  assert.match(page.text('#insMine'), /Your buyers contacted within 24 hours 50% 1 of 2, from when you got each one/);
  // the card and the answer give the same change on the period before: 1 of 3 against 1 of 6 is 16.7 points, not the 16.6 of rounded shares
  const before = Array.from({ length: 6 }, (_, k) => lead({ createdAt: ago(40 + k), ...(k ? {} : { activity: [{ type: 'call', at: ago(40, 1), by: HANA }] }) }));
  const both = [untouched, onlyAccepted, called, ...before];
  assert.match((await screens(both)).text('#enKpis'), /Buyers contacted within 24 hours 33% .{0,4}16.7 pts/);
  assert.match(ask('How quickly are enquiries answered?', both), /up 16\.7 pts on the previous period/);
  assert.match(ask('How quickly are enquiries answered?', everything), /^1 of 3 buyers who wrote in the last 30 days \(33%\) was contacted within 24 hours.* 2 enquiries from the period have no reply, call or message logged yet/);
});

test('the dashboard names an opened product, one bar per line, and follow-ups nobody holds as not handed out', async () => {
  const page = await screens(everything);
  assert.match(page.text('#ovFacts'), /Most viewed product Ethiopian Coffee Opened 4 times/);
  assert.match(page.text('#ovWait'), /New, agriculture 0 .*New, packaging 1 /);
  assert.match(page.text('#ovWaitLead'), /in (agriculture|packaging)/);
  const attention = page.text('#ovAttention');
  assert.match(attention, /1 follow-up is overdue on enquiries not handed out/);
  assert.match(attention, /1 follow-up is overdue on enquiries someone has taken/);
  const none = await screens([untouched]);
  assert.doesNotMatch(none.text('#ovAttention'), /someone has taken/);
});

test('no screen keeps a rule of its own', () => {
  const read = (f) => readFileSync(new URL(`../src/scripts/team/${f}.js`, import.meta.url), 'utf8');
  for (const f of ['inbox', 'insights', 'targets', 'buyers', 'buyer-groups', 'session', 'manager/dashboard', 'manager/report', 'manager/people', 'manager/pipeline']) {
    assert.doesNotMatch(read(f), /const closedAt|const closedIn|firstResponseHours|const CONTACT_TYPES|packag\|bag/, `${f}.js uses lib/lead-rules.js`);
  }
  assert.match(read('inbox'), /boss\(\) \? contactFigure\(recent\) : personFigure\(recent, session\.user\?\.id\)/);
  assert.match(read('inbox'), /closedIn\(boss\(\) \? all : all\.filter\(isMine\), 'won', 30\)/);
});
