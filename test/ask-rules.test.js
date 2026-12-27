// Ask the data without a model (lib/ask-rules.js): each question finds its subject,
// the period and line are read from the words, and the answers carry the right numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { answer, planOf, CAN_ANSWER } from '../lib/ask-rules.js';
import { periodIn, lineOfQuestion, productsIn, countryIn, duringText } from '../lib/ask-read.js';
import { periodFigures } from '../lib/period-figures.js';

const day = 86400000, now = Date.now();
const at = (d) => new Date(now - d * day).toISOString();
const LOG = {
  period: { days: 30, from: '2026-10-23', to: '2026-11-21' },
  traffic: {
    totals: { views: 400, visitors: 120, viewsPerVisitor: 3.3, averageSecondsOnPage: 70 },
    previous: { views: 300, visitors: 100 },
    channels: [{ name: 'search', count: 240, share: 0.6 }, { name: 'direct', count: 160, share: 0.4 }],
    previousChannels: [{ name: 'search', count: 150, share: 0.5 }],
    devices: { desktop: 100, mobile: 280, tablet: 20 },
    countries: [], referrers: [],
    pages: [{ path: '/packaging/', views: 200, engagedShare: 0.3 }, { path: '/', views: 150, engagedShare: 0.8 }],
  },
  funnel: { thisPeriod: { visitors: 120, reachedAgriculture: 30, reachedPackaging: 70, openedAgricultureProduct: 10, usedStudio: 20, sentAgricultureEnquiry: 2, sentPackagingEnquiry: 6 } },
  actions: { reveal_whatsapp: { count: 9 } },
  speed: { overall: { pageViews: 50, lcp: { p75AtMost: 1800, rating: 'good' } }, byDevice: { mobile: { pageViews: 30, lcp: { p75AtMost: 3200, rating: 'needs-improvement' } } }, byPage: {} },
  enquiries: { websiteBySource: [{ name: 'search', count: 3 }, { name: 'unknown', count: 5 }] }, // the rest is counted from the enquiries themselves (WO-18)
  catalogue: {
    packaging: { products: 18, withPhoto: 11, withPrice: 0, withMinimumOrder: 0, withLeadTime: 0, sizes: 54, sizesMeasured: 30, leastComplete: [{ name: 'Bakery boxes', score: 0, missing: ['photo', 'price'] }], interest: [{ name: 'Medical packets', opened: 24, enquiries: 0 }, { name: 'Twisted handle bags', opened: 10, enquiries: 9 }] },
    agriculture: { products: 7, withPhoto: 7, withMinimumOrder: 7, averageCompleteness: 78, leastComplete: [], interest: [] },
  },
  certificates: { total: 6, valid: 0, expired: 0, expiringWithin60Days: 0, withoutProofFile: 6 },
  health: { emailDelivery: { working: false }, failingChecks: [] },
};
const MEMBERS = [{ id: 'a', name: 'Hana Tesfaye', role: 'agri' }, { id: 'p', name: 'Dawit Bekele', role: 'pack' }];
const later = (d, h) => new Date(now - d * day + h * 3600000).toISOString();
const quoted = (d, total) => [{ number: `Q-${d}`, at: at(d), currency: 'USD', total, sent: { at: at(d) } }];
// eight in the last 30 days (two for agriculture), four in the 30 before; five a day old, two of them contacted in time
const LEADS = [
  { id: '1', line: 'pack', product: 'Pizza boxes', status: 'new', createdAt: at(10), assignee: { id: 'p' } },
  { id: '2', line: 'pack', product: 'Pizza boxes', phone: '+254712345678', status: 'quoted', createdAt: at(20), assignee: { id: 'p', at: later(20, 2) }, activity: [{ type: 'reply', at: later(20, 2) }], quotes: quoted(15, 3000), history: [{ status: 'quoted', at: at(15) }] },
  { id: '3', line: 'agri', product: 'Cleaned Natural Sesame Seeds', status: 'read', createdAt: at(3), assignee: { id: 'a' } },
  { id: '4', line: 'pack', product: 'Packaging', status: 'new', createdAt: at(1.2) },
  { id: '5', line: 'pack', product: 'Packaging', email: 'again@returning.example', status: 'won', createdAt: at(8), activity: [{ type: 'reply', at: later(8, 3) }, { type: 'accepted', at: later(8, 3) }], quotes: quoted(6, 4000), history: [{ status: 'won', at: at(2) }], outcome: { status: 'won', amount: { currency: 'USD', total: 9000 } } },
  { id: '6', line: 'agri', product: 'Ethiopian Coffee', status: 'new', createdAt: at(0.3) },
  { id: '7', line: 'pack', product: 'Packaging', status: 'new', createdAt: at(0.2) },
  { id: '8', line: 'pack', product: 'Packaging', status: 'new', createdAt: at(0.1) },
  { id: '9', line: 'agri', product: 'Ethiopian Coffee', status: 'lost', createdAt: at(40), activity: [{ type: 'call', at: later(40, 1) }], quotes: quoted(10, 5000), history: [{ status: 'lost', at: at(4) }], outcome: { status: 'lost', reason: 'price' } },
  { id: '10', line: 'pack', product: 'Pizza boxes', status: 'lost', createdAt: at(45), activity: [{ type: 'call', at: later(45, 1) }], history: [{ status: 'lost', at: at(5) }], outcome: { status: 'lost', reason: 'price' } },
  { id: '11', line: 'pack', product: 'Packaging', email: 'again@returning.example', status: 'archived', createdAt: at(50), history: [{ status: 'archived', at: at(40) }] },
  { id: '12', line: 'pack', product: 'Packaging', status: 'archived', createdAt: at(55), history: [{ status: 'archived', at: at(41) }] },
];
const PRODUCTS = [['Cleaned Natural Sesame Seeds', 'agri'], ['Mechanically Hulled Seeds', 'agri'], ['Hulled & Roasted Sesame', 'agri'], ['Pulses & Legumes', 'agri'], ['Ethiopian Coffee', 'agri'], ['Flat handle bags', 'pack'], ['Wide flat handle bags', 'pack'], ['V-bottom paper bags', 'pack'], ['Aluminium foil bags', 'pack'], ['Pizza boxes', 'pack'], ['Pillow boxes', 'pack'], ['Medical packets', 'pack']].map(([name, line], k) => ({ id: `x${k}`, name, line }));
const DATA = { log: LOG, leads: LEADS, members: MEMBERS, products: PRODUCTS, now, overdue: [{ lead: LEADS[0] }, { lead: LEADS[1] }] };
const ask = (q, more) => answer(q, { ...DATA, ...more });
const text = (a) => a.lines.join(' ');

test('every example question the page offers finds its own subject, not the help list', () => {
  for (const [, example] of CAN_ANSWER) assert.notEqual(ask(example).topic, 'help', example);
});

test('questions go to the subject they ask about', () => {
  const cases = {
    'How many visitors did we have this month?': 'visitors',
    'How many people came to the site?': 'visitors',
    'Where do our visitors come from?': 'sources',
    'Which pages do visitors leave quickly?': 'pages',
    'How quickly are enquiries answered?': 'response',
    'Is the website fast enough on phones?': 'speed',
    'Which products do visitors look at but rarely ask about?': 'interest',
    'What should the teams fill in first in the catalogues?': 'gaps',
    'Who has the most overdue enquiries?': 'team',
    'How is Hana doing?': 'team',
    'Where are enquiries stuck?': 'waiting',
    'Are enquiries down?': 'enquiries',
    'Which certificates are missing a document?': 'certificates',
    'How many visitors reach the packaging page and send an enquiry?': 'journey',
    'what is the weather like': 'help',
  };
  for (const [q, topic] of Object.entries(cases)) assert.equal(ask(q).topic, topic, q);
});

test('the period and the business line are read from the words', () => {
  // calendar periods since WO-18: "this week" was the last 7 days, and today, yesterday and last month were not read at all
  const clock = Date.parse('2026-12-24T15:00:00+03:00'), days = (q) => { const p = periodIn(q, clock); return p?.span ? `${p.span.from} ${p.span.to}` : p; };
  for (const [q, want] of Object.entries({
    'enquiries today': '2026-12-24 2026-12-24', 'enquiries yesterday': '2026-12-23 2026-12-23', 'enquiries this week': '2026-12-21 2026-12-27', 'the last week': '2026-12-14 2026-12-20',
    'last month?': '2026-11-01 2026-11-30', 'wins this quarter': '2026-10-01 2026-12-31', 'How much did we win this year?': '2026-01-01 2026-12-31', 'in November': '2026-11-01 2026-11-30', 'in December': '2026-12-01 2026-12-31', 'last December': '2025-12-01 2025-12-31',
    'since October': '2026-10-01 2026-12-24', 'on 14 December': '2026-12-14 2026-12-14', 'on 31 December': '2025-12-31 2025-12-31', 'in Q3': '2026-07-01 2026-09-30', 'in 2025': '2025-01-01 2025-12-31', 'three weeks ago': '2026-11-30 2026-12-06', 'on Monday': '2026-12-21 2026-12-21', 'the last 3 days': '2026-12-22 2026-12-24',
  })) assert.equal(days(q), want, q);
  assert.deepEqual([7, 30, 90, 365].map((n) => { const { span } = periodIn(`the last ${n} days`, clock); return [span.rolling, span.days]; }), [7, 30, 90, 365].map((n) => [true, n]), 'as on the other screens');
  assert.equal(periodIn('visitors over the last 12 months', clock).span.days, 365);
  assert.equal(periodIn('how many visitors'), null);
  assert.equal(periodIn('What may we do about buyers contacted within 2 days'), null, 'a word that is also a month, and a speed, are no period');
  // one it cannot count is named, never swallowed
  assert.deepEqual([periodIn('next month', clock), periodIn('in 2027', clock)].map((p) => p.future), [true, true]);
  assert.equal(periodIn('the coffee harvest', clock).unread, 'harvest'); assert.equal(periodIn('the last 500 days', clock).long, true);
  assert.equal(duringText(periodIn('today', clock).span, clock), 'today so far (24 Dec 2026)');
  assert.equal(duringText(periodIn('this week', clock).span, clock), 'this week so far (21 to 24 Dec 2026)');
  assert.equal(lineOfQuestion('how many packaging enquiries'), 'packaging');
  assert.equal(lineOfQuestion('sesame enquiries from Kenya'), 'agriculture');
  assert.equal(lineOfQuestion('all enquiries'), null);
});

test('answers carry the right numbers and say where to check them', () => {
  assert.match(text(ask('How many visitors did we have?')), /120 visitors \(up 20% on the previous period\)/);
  assert.match(text(ask('How many packaging enquiries?')), /^6 packaging enquiries in the last 30 days/);
  assert.match(text(ask('How quickly are enquiries answered?')), /^2 of 5 buyers who wrote in the last 30 days \(40%\) were contacted within 24 hours; down 10 pts on the previous period\. 3 enquiries from the period have no reply, call or message logged yet.*taken within 2\.5 h of arriving/);
  assert.match(text(ask('How much did we win?')), /1 enquiry won and 2 lost, a win rate of 33%, counted on the day they were closed\. Value won: USD 9,000\. 3 enquiries quoted, worth USD 12,000\./);
  assert.match(text(ask('Which products do visitors look at but rarely ask about?')), /Medical packets \(opened 24 times, 0 enquiries\)/);
  assert.match(text(ask('Is the website fast enough on phones?')), /On phones.*3\.2 s for three in four views \(needs improvement/);
  assert.match(text(ask('Who has the most overdue enquiries?')), /Dawit Bekele has the most overdue: 2 of 2 open enquiries/);
  assert.match(text(ask('How is Hana doing?')), /Hana Tesfaye holds 1 open enquiry, 0 overdue/);
  assert.match(text(ask('Which certificates are missing a document?')), /none with its dates filled in.*6 have no certificate document/);
  assert.equal(ask('Where do our visitors come from?').link.href, '#traffic');
  assert.ok(ask('Where are enquiries stuck?').bars.length === 4, 'one bar per open stage');
});

test('a product of the catalogue and a country are read from the words', () => {
  const named = (q) => productsIn(q, PRODUCTS).map((p) => p.name);
  assert.deepEqual(named('How many pizza box enquiries this quarter?'), ['Pizza boxes']);
  assert.deepEqual(named('wide flat handle bags'), ['Wide flat handle bags'], 'the longer name, not Flat handle bags too');
  assert.deepEqual(named('sesame from Kenya'), ['Cleaned Natural Sesame Seeds', 'Hulled & Roasted Sesame']);
  assert.deepEqual(named('any pulse?'), ['Pulses & Legumes']);
  assert.deepEqual(named('boxes'), ['Pizza boxes', 'Pillow boxes']);
  assert.deepEqual(named('paper bags'), ['Flat handle bags', 'Wide flat handle bags', 'V-bottom paper bags'], 'foil is not paper');
  assert.deepEqual(named('all packaging products'), []);
  assert.deepEqual([countryIn('enquiries from Kenya'), countryIn('from the United Arab Emirates'), countryIn('from the UK'), countryIn('tell us more')], ['KE', 'AE', 'GB', null]);
});

test('the five questions of the performance report get a right answer (WO-18)', () => {
  const today = periodFigures(LEADS, planOf('today', { now }).span, { now }).received;
  assert.match(text(ask('How many enquiries today?')), new RegExp(`^${today} enquir(y|ies) today so far \\(`));
  assert.match(text(ask('How much did we win this year?')), /^This year so far \(.*\): \d+ enquir(y|ies) won.* Value won: /);
  const pizza = ask('How many pizza box enquiries in the last 90 days?');
  assert.match(text(pizza), /^3 enquiries for Pizza boxes in the last 90 days, /);
  assert.equal(planOf('How many pizza box enquiries this quarter?', { products: PRODUCTS, now }).read.period.span.from.slice(5) in { '01-01': 1, '04-01': 1, '07-01': 1, '10-01': 1 }, true);
  assert.match(text(ask('How many repeat buyers do we have?')), /^1 buyer has written more than once, of 11 in all\. In the last 30 days: 1 repeat buyer,/);
  const month = new Date(now + 3 * 3600000).toISOString().slice(0, 7), targets = ask('How are we doing against our targets?', { targets: { targets: { agri: { enquiries: 1, quotes: null, wonValue: null, currency: 'USD', contacted: null }, pack: {} } } });
  assert.equal(planOf('targets', { now }).month, month);
  assert.match(text(targets), /so far: Agriculture: \d+ enquiries received of 1 \(.*quotes sent \(no target\), USD 0 won \(no target\).* Packaging: \d+ enquiries received \(no target\)/);
  assert.match(text(ask('How are we doing against our targets?')), /^No targets are set for \S+ \d{4}\. What happened so far:/);
});

test('what it recognises and cannot answer is said first (WO-18)', () => {
  assert.match(text(ask('How many repeat buyers for pizza boxes?')), /^I cannot split this by product\. For all of packaging: 1 buyer has written more than once about packaging/);
  assert.match(text(ask('How many visitors came from Kenya?')), /^I cannot split this by country\. For the whole website: /);
  assert.match(text(ask('Is the pizza box page slow?')), /^I cannot split this by product\. For the whole website: /);
  assert.match(text(ask('How many repeat buyers does Hana have in Kenya?')), /^I cannot split this by country or by person\. For both lines together: /);
  assert.match(text(ask('Where are enquiries stuck last month?')), /^I can only tell this as it is now, not for last month\. /);
  assert.match(text(ask('How many enquiries next month?')), /^Nothing can be counted for "next month" yet\. This is the last 30 days: 8 enquiries in the last 30 days/);
  assert.match(text(ask('enquiries this harvest')), /^I cannot tell which days "harvest" means\. This is the last 30 days: /);
  assert.match(text(ask('Did we reach the targets last week?')), /^Targets are set month by month, so this is \S+ \d{4}: /);
  // and nothing is said where it can answer
  for (const q of ['How many packaging enquiries?', 'How many enquiries from Kenya?', 'How much did Dawit win?', 'pizza boxes', 'What is overdue today?']) assert.doesNotMatch(text(ask(q)), /I cannot|I can only/, q);
  assert.match(text(ask('How many enquiries from Kenya?')), /^1 enquiry from Kenya in the last 30 days/);
  assert.match(text(ask('How many visitors looked at pizza boxes?')), /^Pizza boxes: opened 0 times in the last 30 days, and 2 enquiries named it\./);
});

test('each question starts from the period of the page again, and a week that is not over is compared with nothing', () => {
  assert.equal(planOf('How many enquiries this week?', { now, days: 90 }).span.days, 7);
  assert.deepEqual([planOf('How many enquiries?', { now, days: 90 }).span.days, planOf('How many enquiries?', { now, days: 90 }).span.rolling], [90, true]);
  assert.doesNotMatch(text(ask('How many enquiries this week?')), /previous period/);
  assert.match(text(ask('How many enquiries last week?')), /last week \(.*previous|last week \(/);
});

test('visitors before the counting began are not known, never 0', () => {
  const log = { ...LOG, trackedSince: new Date(now - 5 * day).toISOString().slice(0, 10), traffic: { ...LOG.traffic, totals: { views: 0, visitors: 0 } } };
  assert.match(text(answer('How many visitors in January 2024?', { ...DATA, log })), /^Not known: visitors are counted from /);
  assert.match(text(answer('How many visitors?', { ...DATA, log })), /so the days before it are missing here\.$/);
  assert.match(text(answer('How many enquiries per 100 visitors?', { ...DATA, log })), /not known/);
  assert.match(text(ask('How many enquiries per 100 visitors?')), /^In the last 30 days: 6\.7 website enquiries for every 100 visitors \(8 of 120\)\./);
});

test('a question it cannot read gets the list of questions it can answer', () => {
  const a = ask('tell me a joke');
  assert.equal(a.topic, 'help');
  assert.equal(a.ideas.length, CAN_ANSWER.length);
});

test('the Ask buttons start disabled and the script enables them once it handles them', async () => {
  const fs = await import('node:fs');
  const view = fs.readFileSync(new URL('../src/components/team/views/Ask.astro', import.meta.url), 'utf8');
  // pressed before the script is ready, a live submit button sends the form natively and reloads the page
  assert.match(view, /<button[^>]*id="askGo"[^>]*\sdisabled[\s>]/);
  assert.match(view, /<button[^>]*data-ask-idea[^>]*\sdisabled[\s>]/);
  const js = fs.readFileSync(new URL('../src/scripts/team/manager/ask.js', import.meta.url), 'utf8');
  const show = js.slice(js.indexOf('export async function show'));
  const bindAt = show.indexOf('bind();'), enableAt = show.indexOf("$('#askGo').disabled = false");
  assert.ok(bindAt > 0 && enableAt > bindAt, 'enabled after the submit handler is bound');
  assert.ok(enableAt < show.indexOf('await '), 'enabled without waiting for the model settings');
});

test('the page Ask the data does not wear the clothes of the small question dialog', () => {
  // .a-ask holds a dialog to 440 px and to the height of the window: on the page the answers scrolled in half its width
  const read = (f) => fs.readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
  assert.match(read('scripts/admin/ask-dialog.js'), /class: `a-dialog a-ask/);
  assert.doesNotMatch(read('components/team/views/Ask.astro'), /class="[^"]*\ba-ask(?=[ "])/);
  assert.match(read('styles/admin.css'), /\.a-ask-card \{ display: grid; gap: 16px; \}/);
});
