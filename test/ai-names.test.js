// Names and contact details for the AI worker (lib/ai-names.js, WO-37): while the admin's switch is
// off they become codes, wherever they stand in what came from outside, and the website puts the real
// ones back on a person's screen only. All names here are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { allWithCodes, chatNamesIn, codeLeft, emailsIn, linksIn, longNumbersIn, withCodes, withNames } from '../lib/ai-names.js';

const rec = { name: 'Sara Bekele', company: 'Habesha Injera PLC', email: 'sara.b@habeshainjera.example', phone: '0911 000 107' };

test('the client\'s name, company, email and phone become codes, however they are written', () => {
  const now = withCodes('Hello, I am Sara Bekele from Habesha Injera PLC. Call +251 911 000 107, or write to sara.b@habeshainjera.example.', rec);
  assert.equal(now, 'Hello, I am [CLIENT NAME] from [CLIENT COMPANY]. Call [CLIENT PHONE], or write to [CLIENT EMAIL].');
  for (const t of ['SARA BEKELE', 'bekele, sara', 'Sára', 'sara_bekele_logo.pdf', 'SaraBekele.png', 'S\u200bara', 'Ｓａｒａ', 'Sara\'s order', 'www.habeshainjera.example', 'HABESHA-INJERA', '0911-000-107', '251911000107', '(+251) 911 000 107', 'SARA.B@habeshainjera.example'])
    for (const word of ['sara', 'bekele', 'habeshainjera', '911', '000107']) assert.equal(withCodes(t, rec).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().includes(word), false, `${t} became ${withCodes(t, rec)}`);
  // in Amharic "for" is written onto the name
  assert.equal(withCodes('ሳራ በቀለ ነኝ። ለሳራ ይደውሉ', { name: 'ሳራ በቀለ' }), '[CLIENT NAME] ነኝ። ለ[CLIENT NAME] ይደውሉ');
});

test('other people\'s addresses, numbers and links in the message go too', () => {
  assert.equal(withCodes('Ask my brother: other@example.org, 0922 333 444, t.me/brother or @brother_b', rec), 'Ask my brother: [OTHER EMAIL], [OTHER PHONE], [WEB ADDRESS] or [CHAT NAME]');
  assert.equal(withCodes('sara (at) somewhere (dot) com', rec), '[OTHER EMAIL]');
});

test('what the order is about stays readable: amounts, sizes, days', () => {
  for (const t of ['We need 10,000 bags and 1 000 000 sachets by 2027-01-12, size 25 x 11 x 32 cm, 80 gsm', '5000000 pieces, 1.500.000 labels, 12/01/2027', 'ETB 1,250.50 per 1,000', 'e.g. kraft, i.e. brown. The file is menu.pdf']) assert.equal(withCodes(t, rec), t);
  // a name that is also a plain word goes only with its capital letter
  assert.equal(withCodes('We will need it in May. Will', { name: 'Will Example' }), 'We will need it in May. [CLIENT NAME]');
  // words every company has say nothing about which one it is
  assert.equal(withCodes('Coffee bags for our restaurant', { company: 'Coffee House Restaurant' }), 'Coffee bags for our restaurant');
});

test('one call covers every field of a job, a list or an object of texts', () => {
  const all = allWithCodes({ message: 'I am Sara', files: ['sara logo.pdf'], timeline: [{ text: 'Sara called', n: 3 }] }, rec);
  assert.equal(/sara/i.test(JSON.stringify(all)), false);
  assert.equal(all.timeline[0].n, 3);
});

test('each switch on its own: names on, colleagues still as codes', () => {
  const members = [{ name: 'Hana Test' }];
  assert.equal(withCodes('Hana called Sara', rec, { see: { names: true }, members }), '[COLLEAGUE] called Sara');
  assert.equal(withCodes('Hana called Sara', rec, { see: { staff: true }, members }), 'Hana called [CLIENT NAME]');
  assert.equal(withCodes('Hana called Sara', rec, { see: { names: true, staff: true }, members }), 'Hana called Sara');
});

test('the real words come back on a person\'s screen, once and in one pass', () => {
  assert.equal(withNames('Dear [CLIENT NAME] of [client company],\n[YOUR NAME]', rec, { name: 'Hana' }), 'Dear Sara Bekele of Habesha Injera PLC,\nHana');
  // a client who calls themselves a code gets no second reading
  assert.equal(withNames('Dear [CLIENT NAME]', { name: '[YOUR NAME]' }, { name: 'Hana' }), 'Dear [YOUR NAME]');
  // nothing to put there: the code stays, and the check says so (lib/ai-answers.js)
  assert.equal(codeLeft(withNames('Call [CLIENT PHONE]', { name: 'Sara' }, null)), '[CLIENT PHONE]');
  assert.equal(codeLeft('[OTHER EMAIL]'), '[OTHER EMAIL]');
  assert.equal(codeLeft('25 [cm]'), '');
});

test('addresses, links and long numbers are found, plain sentences are not', () => {
  assert.deepEqual(linksIn('Order at evil.example/pay or HTTPS://X.example. mailto:a@b.example'), ['evil.example/pay', 'HTTPS://X.example', 'mailto:a@b.example']);
  assert.deepEqual(linksIn('We print in 4 colours, e.g. teal. The size is 3.5 cm. Ready in 10 days'), []);
  assert.deepEqual(emailsIn('x@y.example; meet at noon. a at evil dot example'), ['x@y.example', 'a at evil dot example']);
  assert.deepEqual(chatNamesIn('@olira_sales and x@y.example'), ['@olira_sales']);
  assert.deepEqual(longNumbersIn('Ref P-20261227-AB12, 14,000 to 140,000 bags, 911 234 567', { but: ['P-20261227-AB12'] }).map((m) => m.text), ['911 234 567']);
  assert.equal(longNumbersIn('251,911,234,567').length, 1, 'a phone number dressed as an amount');
});

test('a text without end does not keep the server busy', () => {
  const t = Date.now();
  for (const x of ['1 ', 'a.', '@', 'a at ', 'sara ', 'http://']) withCodes(x.repeat(60000), rec);
  assert.ok(Date.now() - t < 2000, `${Date.now() - t} ms`);
});
