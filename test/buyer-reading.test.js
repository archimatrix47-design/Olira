// Staff tools read a buyer properly (work order WO-7): local phone numbers, a score of its own for
// each line, the minimum order, "Wants a sample", one buyer per phone number and email address, the
// "Bought before" line, and the buyer's own time. The rules live in lib/lead-rules.js and
// lib/buyer-words.js, the buyer matching in src/scripts/team/buyer-groups.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-buyer-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
for (const key of ['ADMIN_LOGIN_RATE_PER_MIN', 'GENERAL_RATE_PER_MIN', 'TEAM_REPLY_RATE_PER_MIN', 'INQUIRY_RATE_PER_MIN']) process.env[key] = '1000';

const { scoreOf, phoneOf, spacedPhone, marketOf, minimumOf, underMinimum, flagChips, detailsOf, scoreReasons } = await import('../lib/lead-rules.js');
const { massIn, piecesIn, numberIn, placeIn, whenIn, wantsSample } = await import('../lib/buyer-words.js');
const { timeThere, knownZones } = await import('../lib/buyer-time.js');
const { groupBuyers, historyOf, historyLine, helloText, phoneLinks, summarise } = await import('../src/scripts/team/buyer-groups.js');

/* ---------- 1. phone numbers ---------- */

test('each way a buyer writes a number gives the address that is dialled', () => {
  const pack = (phone) => phoneOf({ phone, line: 'pack' }), agri = (phone) => phoneOf({ phone, line: 'agri' });
  // [typed, international form, tel, WhatsApp digits], on a packaging enquiry
  for (const [typed, e164, call, whatsapp] of [
    ['0900 000 001', '+251900000001', '+251900000001', '251900000001'],
    ['0700000001', '+251700000001', '+251700000001', '251700000001'],
    ['251 900 000 001', '+251900000001', '+251900000001', '251900000001'],
    ['+251 900 000 001', '+251900000001', '+251900000001', '251900000001'],
    ['+251 (0)900 000 001', '+251900000001', '+251900000001', '251900000001'],
    ['00251900000001', '+251900000001', '+251900000001', '251900000001'],
    ['+971 50 000 0001', '+971500000001', '+971500000001', '971500000001'], // a foreign number is left as it is
    ['0110 000 001', '', '0110000001', ''],   // a landline: it can be called, WhatsApp has no such address
    ['09000', '', '09000', ''],               // too short to be read as anything
    ['0900 000 0012', '', '09000000012', ''], // eleven digits: not an Ethiopian mobile
  ]) assert.deepEqual([pack(typed).e164, pack(typed).call, pack(typed).whatsapp], [e164, call, whatsapp], typed);
  assert.equal(pack(''), null);
  assert.equal(pack('ask my office'), null, 'words are not a number');
  // only packaging buyers are local: on an export enquiry the same number may be anyone's
  assert.deepEqual([agri('0900 000 001').e164, agri('0900 000 001').whatsapp], ['', '']);
  assert.equal(agri('251900000001').whatsapp, '251900000001', 'typed in full without the plus, it opens as before');
  assert.equal(agri('0049 30 000001').e164, '+4930000001');
  assert.equal(spacedPhone('+251900000001'), '+251 900 000 001');
});

test('a local number gives the market, and the buyer sees who writes and why', () => {
  assert.deepEqual(marketOf({ phone: '0900000001', line: 'pack', email: 'x@gmail.com' }), { cc: 'ET', name: 'Ethiopia', from: 'phone number' });
  assert.equal(marketOf({ phone: '0900000001', line: 'agri', email: 'x@gmail.com' }), null, 'not guessed on an export enquiry');
  assert.equal(marketOf({ phone: '+971 50 000 0001', line: 'pack' }).from, 'phone code');
  const l = { name: 'Sara Example', phone: '0900 000 001', line: 'pack', product: 'Pizza boxes' };
  const links = phoneLinks(l);
  assert.equal(links.tel, 'tel:+251900000001');
  assert.ok(links.chat.startsWith('https://wa.me/251900000001?text='), links.chat);
  assert.equal(decodeURIComponent(links.chat.split('text=')[1]), 'Hello Sara, this is Olira Packaging about your request for Pizza boxes.');
  assert.equal(phoneLinks({ ...l, phone: '0110 000 001' }).chat, '', 'no WhatsApp button that opens a wrong address');
  assert.equal(helloText({ ...l, product: 'Packaging', bundle: [{ name: 'Pizza boxes' }, { name: 'Burger boxes' }] }), 'Hello Sara, this is Olira Packaging about your request for Pizza boxes and Burger boxes.');
  assert.equal(helloText({ ...l, product: 'Packaging', bundle: ['A', 'B', 'C', 'D'].map((name) => ({ name })) }), 'Hello Sara, this is Olira Packaging about your request for A, B, C and more.');
  assert.equal(helloText({ line: 'agri', product: 'Agricultural products' }), 'Hello, this is Olira Agro Industry about your request.');
});

/* ---------- 2 and 3. the scores ---------- */

const bundle = [['Pizza boxes', 'Medium', 3000], ['Twisted handle bags', 'Medium', 10000], ['Burger boxes', 'Large', 2000]].map(([name, size, qty]) => ({ productId: name, name, size, qty }));
const cafe = { line: 'pack', product: 'Packaging', name: 'Sara', company: 'Sample Cafe', phone: '0900 000 001', email: 'sample.cafe@gmail.com', message: '', bundle };
const importer = { line: 'agri', product: 'Premium Spices', volumeMt: 200, port: 'Jebel Ali', incoterm: 'CIF', window: 'March 2027', email: 'buyer@sample-importer.ae', phone: '+971 50 000 0001', company: 'Sample Importer', minimum: 5, message: '' };

test('a cafe with a packing list scores 80 with a company, 75 without, 90 with a delivery place', () => {
  assert.equal(scoreOf(cafe).score, 80);
  assert.equal(scoreOf({ ...cafe, company: '' }).score, 75);
  assert.equal(scoreOf({ ...cafe, message: 'Delivery in Addis Ababa, end of January.' }).score, 90);
  assert.equal(scoreOf(cafe).band, 'strong');
  assert.ok(!scoreReasons(scoreOf(cafe)).some((r) => /email/i.test(r)), 'a Gmail address costs nothing');
});

test('packaging: every rule is worth its points', () => {
  const full = { ...cafe, message: 'Delivery in Adama by 12 March.', files: [{ source: 'client' }] };
  const worth = (change) => 100 - scoreOf({ ...full, ...change }).score;
  assert.equal(scoreOf(full).score, 100);
  assert.equal(worth({ bundle: undefined, product: 'Packaging', message: 'Delivery in Adama. 5000 boxes, 20 x 20 x 5 cm' }), 20, 'product named');
  assert.equal(worth({ bundle: undefined, product: 'Pizza boxes', message: 'Delivery in Adama, 20 x 20 x 5 cm' }), 25, 'quantity');
  assert.equal(worth({ bundle: bundle.map((b) => ({ ...b, size: '' })) }), 15, 'size or design');
  assert.equal(worth({ phone: '' }), 15, 'phone');
  assert.equal(worth({ phone: '0900' }), 15, 'a phone that cannot be reached');
  assert.equal(worth({ phone: '0110 000 001' }), 0, 'a landline can be called');
  assert.equal(worth({ files: [{ source: 'team' }] }), 10, 'artwork (our own file is not the buyer\'s)');
  assert.equal(worth({ message: 'Thank you' }), 10, 'delivery');
  assert.equal(worth({ company: ' ' }), 5, 'company');
  assert.equal(worth({ files: [], design: { template: 'x' } }), 0, 'a studio design counts as artwork');
  // a quantity typed on the form counts, and the old way of writing it into the message too
  assert.ok(scoreReasons(scoreOf({ line: 'pack', product: 'Pizza boxes', message: 'Quantity: 20000' })).includes('+25 Quantity given (20000)'));
});

test('agriculture: every rule is worth its points', () => {
  const worth = (change) => 100 - scoreOf({ ...importer, ...change }).score;
  assert.equal(scoreOf(importer).score, 100);
  assert.equal(worth({ volumeMt: undefined }), 25, 'volume');
  assert.equal(worth({ port: '', phone: '', email: 'buyer@sample.com' }), 25, 'port or market 15, and the phone 10');
  assert.equal(worth({ port: '' }), 0, 'the market from the phone code will do');
  assert.equal(worth({ email: 'someone@gmail.com' }), 15, 'business email');
  assert.equal(worth({ window: '' }), 10, 'shipment window');
  assert.equal(worth({ window: '', message: 'We need it in March.' }), 0, 'or written in the message');
  assert.equal(worth({ phone: '050 000 0001' }), 10, 'phone with country code');
  assert.equal(worth({ company: '' }), 10, 'company');
  assert.equal(worth({ product: 'Agricultural products' }), 10, 'product');
  assert.equal(worth({ incoterm: '' }), 5, 'Incoterm');
});

test('a volume under the minimum gives nothing and never more than fair', () => {
  const tiny = { ...importer, volumeMt: 0.01 }; // 10 kg, every other detail perfect
  const sc = scoreOf(tiny);
  assert.equal(sc.band, 'fair');
  assert.equal(sc.score, 69);
  assert.deepEqual(flagChips(tiny), ['Under minimum']);
  assert.ok(scoreReasons(sc).includes('0 Volume under the minimum (0.01 MT, minimum 5 MT)'), scoreReasons(sc).join(' | '));
  assert.equal(sc.checks.reduce((n, c) => n + (c.ok ? c.pts : 0), 0), sc.score, 'the reasons add up to the score');
  assert.equal(scoreOf({ ...importer, volumeMt: 5 }).score, 100, 'exactly the minimum is enough');
  assert.deepEqual(flagChips({ ...importer, volumeMt: 5 }), []);
  assert.deepEqual(flagChips({ ...tiny, minimum: null }), [], 'no minimum in the catalogue: nothing is claimed');
  // a student with a university address and a question about one kilogram is not a strong lead
  const student = { line: 'agri', product: 'Cleaned Natural Sesame Seeds', email: 's@sample-university.edu.et', phone: '+251 900 000 001', company: 'Sample University', minimum: 10, message: 'I am a student. For a project I would like to know the price of 1 kg bags of sesame and how exports work in general.' };
  assert.notEqual(scoreOf(student).band, 'strong');
  assert.equal(detailsOf(student).volume, null, '"1 kg bags" is how it is packed');
  assert.deepEqual(flagChips({ ...student, message: 'I need 1 kg of sesame.' }), ['Under minimum']);
  // packaging: pieces against the product's minimum; a packing list was held to it when it was sent
  assert.deepEqual(flagChips({ line: 'pack', product: 'Pizza boxes', minimum: 1000, message: 'I need 200 pizza boxes' }), ['Under minimum']);
  assert.equal(underMinimum({ ...cafe, minimum: 5000, message: 'We start with 200 boxes a week.' }), false);
});

test('the minimum comes from the teams\' catalogues', () => {
  const agri = [{ name: 'Premium Spices', moq: '5 MT' }, { name: 'Pulses & Legumes', moq: '20 MT' }, { name: 'Coffee', moq: 'Ask us' }];
  const pack = [{ id: 'pizza', name: 'Pizza boxes', minOrder: 1000, sizes: [{ id: 's' }, { id: 'l', minOrder: 3000 }] }, { id: 'cup', name: 'Cups', sizes: [{ id: 's' }] }];
  assert.equal(minimumOf({ line: 'agri', product: 'Pulses & Legumes' }, { agri, pack }), 20);
  assert.equal(minimumOf({ line: 'agri', product: 'Agricultural products' }, { agri, pack }), 5, 'no product named: the smallest of all');
  assert.equal(minimumOf({ line: 'agri', product: 'Coffee' }, { agri, pack }), null, 'words are not an amount');
  assert.equal(minimumOf({ line: 'agri', product: 'Something else' }, { agri, pack }), null);
  assert.equal(minimumOf({ line: 'pack', product: 'Pizza boxes' }, { agri, pack }), 1000);
  assert.equal(minimumOf({ line: 'pack', product: 'Packaging', design: { template: 'pizza', size: 'l' } }, { agri, pack }), 3000);
  assert.equal(minimumOf({ line: 'pack', product: 'Cups' }, { agri, pack }), null);
});

/* ---------- reading the message, and 4. the sample chip ---------- */

test('amounts, places and dates are read from a message, and not imagined', () => {
  assert.deepEqual([numberIn('1,200'), numberIn('1.200'), numberIn('1,5'), numberIn('2.5'), numberIn('1,234.5')], [1200, 1200, 1.5, 2.5, 1234.5]);
  const mass = (t) => massIn(t)?.mt ?? null;
  assert.equal(mass('We need 100 MT of sesame, packed in 25 kg bags'), 100);
  assert.equal(mass('500 kg of cumin'), 0.5);
  assert.equal(mass('20 quintals of lentils'), 2);
  assert.equal(mass('Price for 25 kg and 50 kg bags?'), null, 'packing sizes');
  assert.equal(mass('Please send a 1 kg sample first, then 20 tonnes'), 20);
  assert.equal(mass('A sample of 2 kg please'), null);
  assert.equal(mass('We met in 2025'), null);
  const pieces = (t) => piecesIn(t)?.n ?? null;
  assert.equal(pieces('5,000 printed bags and 200 boxes'), 5000);
  assert.equal(pieces('10k paper bags'), 10000);
  assert.equal(pieces('1 kg bags'), null);
  assert.equal(pieces('3 colours'), null);
  assert.equal(placeIn('Please deliver to Hawassa, near the lake.'), 'Hawassa');
  assert.equal(placeIn('We are a bakery in addis ababa'), 'addis ababa');
  assert.equal(placeIn('Please send your price list'), '');
  assert.equal(whenIn('Delivery in Addis Ababa, end of January.'), 'end of January');
  assert.equal(whenIn('needed within 3 weeks'), 'within 3 weeks');
  assert.equal(whenIn('You may call me any day.'), '', '"may" is also a verb');
  // a stranger's message cannot make the staff screen hang
  for (const c of ['1', '1,', '1 ', 'a ', 'a', 'deliver ', 'deliver to ', '1 kg ', 'sample ', 'in ', '1.1cm ', `1${' '.repeat(999)}`, `in${' '.repeat(998)}`]) {
    const text = c.repeat(Math.floor(20000 / c.length)), t0 = performance.now();
    scoreOf({ line: 'pack', message: text }); scoreOf({ line: 'agri', message: text });
    assert.ok(performance.now() - t0 < 500, `${JSON.stringify(c.slice(0, 20))} took ${Math.round(performance.now() - t0)} ms`);
  }
});

test('"Wants a sample" only when the message asks for one', () => {
  for (const t of ['Could you send a sample first?', 'We would like samples of both sizes', 'Sample needed before we order']) assert.equal(wantsSample(t), true, t);
  for (const t of ['No sample needed', 'We do not need a sample', 'Your sample arrived, we like it', 'For example a bag', '']) assert.equal(wantsSample(t), false, t);
  assert.deepEqual(flagChips({ line: 'pack', message: 'Please send a sample.' }), ['Wants a sample']);
});

/* ---------- 5 and 6. one buyer, and what we know about them ---------- */

const at = (d) => `2026-${d}T10:00:00.000Z`;
test('one buyer by phone number and email address as well as company', () => {
  const twice = [{ id: 'a', email: 'Sample.Cafe@gmail.com', company: 'Sample Cafe', createdAt: at('09-01') }, { id: 'b', email: 'sample.cafe@gmail.com ', company: '', createdAt: at('09-02') }];
  assert.equal(groupBuyers(twice).length, 1, 'the same Gmail address with and without a company');
  const phones = [{ id: 'a', email: 'one@gmail.com', phone: '0912 345 678', line: 'pack', createdAt: at('09-01') }, { id: 'b', email: 'two@gmail.com', phone: '+251 912 345 678', line: 'agri', createdAt: at('09-02') }];
  assert.equal(groupBuyers(phones).length, 1, 'one number in two forms');
  const g = groupBuyers([...twice, { id: 'c', email: 'other@gmail.com', company: 'Sample Cafe PLC', phone: '0912345678', line: 'pack', createdAt: at('09-03') }, ...phones.map((l) => ({ ...l, id: `${l.id}2` }))]);
  assert.equal(g.length, 1, 'joined through a shared number');
  assert.equal(g[0].key, 'co:sample cafe', 'a company names the buyer');
  assert.ok(g[0].keys.includes('em:sample.cafe@gmail.com') && g[0].keys.includes('ph:251912345678'), 'and the buyer answers to the others');
  // numbers people make up join nobody
  const fake = ['0900000000', '0900000000', '123', '123'].map((phone, i) => ({ id: String(i), email: `p${i}@gmail.com`, phone, line: 'pack', createdAt: at('09-01') }));
  assert.equal(groupBuyers(fake).length, 4);
  assert.equal(groupBuyers([{ id: 'x', createdAt: at('09-01') }, { id: 'y', createdAt: at('09-01') }]).length, 2, 'two enquiries without anything are two buyers');
});

test('the history line says what this buyer did before, and who is talking to them', () => {
  const hana = { id: 'h', name: 'Hana' }, dawit = { id: 'd', name: 'Dawit' };
  const now = { ...cafe, id: 'now', status: 'new', createdAt: at('12-01') };
  const won = { ...cafe, id: 'won', status: 'won', assignee: hana, createdAt: at('06-01'), quote: { currency: 'ETB', total: 260000, at: at('06-02') } };
  const x = historyOf(now, [now, won], 'd');
  assert.equal(historyLine(x, 'd'), 'Bought before: 1 won, last quote ETB 260,000, served by Hana.');
  assert.equal(historyLine(x, 'h'), 'Bought before: 1 won, last quote ETB 260,000, served by you.');
  assert.equal(x.talking, null, 'a closed enquiry is nobody\'s conversation');
  assert.deepEqual(x.people, ['h']);
  const open = { ...cafe, id: 'open', status: 'quoted', assignee: dawit, createdAt: at('11-01') };
  assert.equal(historyOf(now, [now, won, open], 'h').talking.name, 'Dawit');
  assert.equal(historyOf(now, [now, won, open], 'd').talking, null, 'not about yourself');
  assert.equal(historyOf({ ...now, assignee: dawit }, [now, open], 'boss').talking, null, 'nor about the one who holds this enquiry');
  assert.deepEqual(historyOf(now, [now, won, open], 'x').people, ['d', 'h'], 'whoever is talking now comes first when handing out');
  assert.equal(historyLine(historyOf(now, [now, { ...open, assignee: null }], 'x'), 'x'), 'Wrote before: 1 enquiry.');
  assert.equal(historyOf(now, [now, { ...won, email: 'else@gmail.com', company: 'Else', phone: '' }], 'x'), null, 'a new buyer has no line');
});

test('a company name alone, which anyone can type, proves nothing', () => {
  const hana = { id: 'h', name: 'Hana' };
  const won = { ...cafe, id: 'won', status: 'won', email: 'orders@sample-cafe.example', phone: '0912 345 678', assignee: hana, createdAt: at('06-01'), quote: { currency: 'ETB', total: 260000, at: at('06-02') } };
  const open = { ...won, id: 'open', status: 'contacted', createdAt: at('07-01'), quote: null };
  const stranger = { ...cafe, id: 'new', status: 'new', email: 'sample.cafe.orders@gmail.com', phone: '0987 654 321', company: 'SAMPLE CAFE PLC', createdAt: at('12-01') };
  const all = [won, open, stranger];
  const x = historyOf(stranger, all, 'boss');
  assert.deepEqual([x.nameOnly, x.earlier, x.won, x.quote, x.servedBy, x.talking, x.people], [true, 0, 0, null, null, null, []], 'nothing of the real buyer is said about them, and nobody "knows" them');
  // the email address, the business domain or the phone number proves it, each on its own
  for (const [proof, change] of Object.entries({ email: { email: 'Orders@sample-cafe.example' }, domain: { email: 'kitchen@sample-cafe.example' }, phone: { phone: '+251 912 345 678' } })) {
    const y = historyOf({ ...stranger, ...change }, [won, open, { ...stranger, ...change }], 'boss');
    assert.deepEqual([y.nameOnly, y.won, y.talking?.name], [false, 1, 'Hana'], proof);
  }
  // a shared free mail provider is no proof
  assert.equal(historyOf(stranger, [{ ...won, email: 'someone.else@gmail.com' }, stranger], 'boss').nameOnly, true);
  // writing twice does not make them known: their own first message is all that counts as earlier
  const again = { ...stranger, id: 'again', createdAt: at('12-02') }, z = historyOf(again, [...all, again], 'boss');
  assert.deepEqual([z.nameOnly, z.earlier, z.won, z.servedBy], [true, 1, 0, null]);
  // the real buyer keeps their history, without the warning, also after the stranger wrote
  const back = { ...won, id: 'back', status: 'new', assignee: null, quote: null, createdAt: at('12-03') }, real = historyOf(back, [...all, back], 'boss');
  assert.deepEqual([real.nameOnly, real.won], [false, 1]);
  const first = { ...open, id: 'first', createdAt: at('01-01') };
  assert.deepEqual([historyOf(first, [first, stranger], 'boss'), historyOf(stranger, [first, stranger], 'boss').nameOnly], [null, true], 'whoever wrote first is not the new one, also before anything was won');
  // once an order of their own was won, they are known
  assert.equal(historyOf(again, [...all.map((l) => (l.id === 'new' ? { ...l, status: 'won' } : l)), again], 'boss').nameOnly, false);
  // Buyers keeps one group, with the note on the new person only
  const groups = groupBuyers(all);
  assert.equal(groups.length, 1);
  assert.deepEqual(summarise(groups[0]).people.map((p) => [p.email, p.nameOnly]), [['sample.cafe.orders@gmail.com', true], ['orders@sample-cafe.example', false]]);
});

/* ---------- 7. their time ---------- */

test('the buyer\'s time, with a range where the country has several', () => {
  const noon = Date.parse('2026-12-20T12:00:00Z');
  assert.equal(timeThere('ET', noon), '15:00');
  assert.equal(timeThere('IN', noon), '17:30');
  assert.equal(timeThere('US', noon), '04:00 to 07:00');
  assert.equal(timeThere('XX', noon), '', 'an unknown country gives nothing, not a wrong time');
  const codes = fs.readFileSync(new URL('../lib/lead-rules.js', import.meta.url), 'utf8').match(/const DIAL = \{([\s\S]*?)\};/)[1].match(/'[A-Z]{2}'/g).map((c) => c.slice(1, 3));
  assert.ok(codes.length > 60);
  for (const cc of codes) { assert.ok(knownZones(cc).length, `${cc} has no time zone`); assert.match(timeThere(cc, noon), /^\d\d:\d\d( to \d\d:\d\d)?$/, cc); }
});

/* ---------- the server's answers: never the other line ---------- */

test('a team is told nothing about the same buyer\'s enquiries in the other line', async (t) => {
  const { app } = await import('../server.js');
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, p, { token, body } = {}) => {
    const r = await fetch(base + p, { method, headers: { 'User-Agent': 'Mozilla/5.0 Chrome/120', 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
  const admin = (await call('POST', '/api/admin/login', { body: { password: process.env.ADMIN_PASSWORD } })).data.token;
  const join = async (name, role) => {
    const email = `${name.toLowerCase()}@example.com`, password = 'member-password-123';
    const m = (await call('POST', '/api/admin/team', { token: admin, body: { member: { name, email, role, password } } })).data.member;
    return { id: m.id, token: (await call('POST', '/api/team/login', { body: { email, password } })).data.token };
  };
  const agri = await join('Agrimember', 'agri'), pack = await join('Packmember', 'pack'), boss = await join('Bossmember', 'manager');
  // one person asks both lines for something, with the same address, company and phone
  const person = { name: 'Same Buyer', email: 'same.buyer@gmail.com', company: 'Both Lines Trading', phone: '+251 912 345 678' };
  await call('POST', '/api/inquiry', { body: { ...person, line: 'pack', product: 'Packaging', message: 'Paper bags for our SECRETPACK shop, Quantity: 20000' } });
  await call('POST', '/api/inquiry', { body: { ...person, line: 'agri', product: 'Premium Spices', message: 'Cumin for SECRETAGRI mill', volumeMt: 0.01 } });
  const both = (await call('GET', '/api/team/inquiries', { token: boss.token })).data.inquiries;
  const [inAgri, inPack] = ['agri', 'pack'].map((ln) => both.find((l) => l.line === ln));
  assert.ok(inAgri && inPack, 'the manager sees both');
  assert.equal((await call('POST', `/api/team/inquiries/${inPack.id}`, { token: pack.token, body: { assign: 'me' } })).status, 200);

  // the agriculture team: in the list and in every answer, only its own enquiry
  const list = await call('GET', '/api/team/inquiries', { token: agri.token });
  const taken = await call('POST', `/api/team/inquiries/${inAgri.id}`, { token: agri.token, body: { assign: 'me' } });
  const noted = await call('POST', `/api/team/inquiries/${inAgri.id}/activity`, { token: agri.token, body: { type: 'note', text: 'Called' } });
  assert.deepEqual([list.status, taken.status, noted.status], [200, 200, 200]);
  for (const r of [list, taken, noted]) assert.doesNotMatch(JSON.stringify(r.data), /SECRETPACK|Packmember|"line":"pack"/);
  assert.equal(historyOf(taken.data.inquiry, list.data.inquiries, agri.id), null, 'so its screen has no history line to show');
  assert.ok([403, 404].includes((await call('GET', '/api/team/inquiries?line=pack', { token: agri.token })).status) || !JSON.stringify((await call('GET', '/api/team/inquiries?line=pack', { token: agri.token })).data).includes('SECRETPACK'), 'asking for the other line does not help');
  // the other way round, and the manager, who sees both
  const other = await call('GET', '/api/team/inquiries', { token: pack.token });
  assert.doesNotMatch(JSON.stringify(other.data), /SECRETAGRI|Agrimember/);
  const after = (await call('GET', '/api/team/inquiries', { token: boss.token })).data.inquiries;
  assert.equal(historyOf(after.find((l) => l.line === 'agri'), after, boss.id).talking.name, 'Packmember');

  // the minimum goes with each enquiry to the screens, and is never stored
  assert.equal(list.data.inquiries[0].minimum, 5);
  assert.equal(noted.data.inquiry.minimum, 5, 'also in the answer to an action');
  assert.deepEqual(flagChips(noted.data.inquiry), ['Under minimum']);
  assert.ok(!JSON.parse(fs.readFileSync(path.join(tmp, 'inquiries.json'), 'utf8')).some((l) => 'minimum' in l));
});

/* ---------- the enquiry on the screen ---------- */

test('the enquiry shows the chips, the history line, the right links and their time', async () => {
  const { fakePage } = await import('./fake-page.js');
  const hana = { id: 'h', name: 'Hana' };
  const now = { ...cafe, id: 'now', status: 'new', createdAt: new Date().toISOString(), message: 'Could you send a sample?', history: [], activity: [] };
  const won = { ...now, id: 'won', status: 'won', message: '', assignee: hana, createdAt: at('06-01'), quote: { number: 'Q-1', currency: 'ETB', total: 260000, at: at('06-02'), items: [] } };
  const page = fakePage({ '/api/team/inquiries': { inquiries: [now, won] }, '/api/certifications': [], '/api/team/me': { user: { id: 'boss', name: 'Boss', role: 'manager' }, members: [] } });
  const realInterval = globalThis.setInterval;
  globalThis.setInterval = () => 0; // the clock that keeps running would keep this test running
  try {
    const { session } = await import('../src/scripts/team/session.js');
    session.user = { id: 'boss', name: 'Boss', role: 'manager' }; session.members = [{ id: 'a', name: 'Abel', role: 'pack' }, { id: 'h', name: 'Hana', role: 'pack' }];
    session.oversees = true;
    page.set('input[name="inboxFilter"]:checked', 'open'); page.set('#inboxSort', 'newest'); page.set('#inboxLine', 'all');
    const inbox = await import('../src/scripts/team/inbox.js');
    await inbox.show({ params: new URLSearchParams('lead=now&filter=open') });
    // someone else who types the same company name: the warning, and nothing of the buyer's history
    inbox.replace({ ...now, id: 'stranger', email: 'else@gmail.com', phone: '0987654321', createdAt: new Date().toISOString() });
    await inbox.show({ params: new URLSearchParams('lead=stranger&filter=open') });
    const seen = page.text('#leadDetail');
    assert.match(seen, /Same company name as an earlier buyer, but a new email address\. Check who it is before you send prices\. +See the earlier enquiries/);
    assert.doesNotMatch(seen, /Bought before|knows this buyer|already talking/);
    await (await import('../src/scripts/team/buyers.js')).show({ params: new URLSearchParams('b=co:sample cafe') });
    assert.match(page.text('#buyerDetail'), /People .*else@gmail\.com .*Same company name as an earlier buyer.* At a glance/);
    assert.equal(page.text('#buyerDetail').split('Same company name').length, 2, 'on the new person only');
    await inbox.show({ params: new URLSearchParams('lead=now&filter=open') });
  } finally { globalThis.setInterval = realInterval; }
  const text = page.text('#leadDetail');
  assert.match(text, /Wants a sample/);
  assert.match(text, /Bought before: 1 won, last quote ETB 260,000, served by Hana\. +See all/);
  assert.match(text, /0900 000 001/, 'the number as the buyer typed it');
  assert.match(text, /Opens as \+251 900 000 001\. +Their time now: \d\d:\d\d/);
  const links = [];
  const walk = (n) => { for (const k of n.children) { if (k.attrs.href) links.push(k.attrs.href); walk(k); } };
  walk(document.querySelector('#leadDetail'));
  assert.ok(links.some((x) => x.startsWith('https://wa.me/251900000001?text=Hello%20Sara')), links.join(' '));
  assert.ok(links.includes('tel:+251900000001'));
  assert.ok(links.includes('#buyers?b=co%3Asample%20cafe'));
  assert.ok(text.indexOf('Hana (knows this buyer)') < text.indexOf('Abel'), 'the earlier person is offered first');
});
