// A saved quote as a PDF (work order WO-9): the package it needs and the fonts it writes with, the
// paper itself, and who may ask for it. The drawing is in lib/quote-pdf.js, which letters it can
// write in lib/quote-text.js, the words on the paper in lib/quote-rules.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as fontkit from 'fontkit';
import express from 'express';
import { pdfLines, pdfText } from './pdf-words.js';
import { registerQuotePdf, drawQuote } from '../lib/quote-pdf.js';
import { lineWords, writable, unwritable, PDF_FONTS } from '../lib/quote-text.js';
import { quoteSheet, companyLines } from '../lib/quote-rules.js';
import { fileLeadStore } from '../lib/lead-store.js';

const root = new URL('..', import.meta.url);
const json = (f) => JSON.parse(fs.readFileSync(new URL(f, root), 'utf8'));
const FONTS = fs.readdirSync(new URL('lib/fonts/', root));

/* ---------- the package ---------- */

test('pdfkit and everything it brings is held at one exact version, also where the lock file is not read', () => {
  const pkg = json('package.json'), lock = json('package-lock.json').packages, EXACT = /^\d+\.\d+\.\d+$/;
  assert.match(pkg.dependencies.pdfkit, EXACT, 'an exact version, not a range');
  const held = pkg.overrides?.pdfkit || {};
  for (const [name, version] of Object.entries(held)) assert.match(version, EXACT, `${name}: ${version} is not one exact version`);
  // everything pdfkit brings, directly or through another package
  const brings = new Set(), walk = (name) => { for (const dep of Object.keys(lock[`node_modules/${name}`].dependencies || {})) if (!brings.has(dep)) { brings.add(dep); walk(dep); } };
  walk('pdfkit');
  assert.ok(brings.size >= 10, 'the lock file was read');
  assert.deepEqual(Object.keys(held).sort(), [...brings].sort(), 'each of them is held in "overrides", and nothing else');
  for (const [name, version] of [['pdfkit', pkg.dependencies.pdfkit], ...Object.entries(held)]) {
    const p = lock[`node_modules/${name}`];
    assert.equal(p.version, version, `${name} in the lock file`);
    assert.equal(p.license, 'MIT', `${name} may be used in a business`);
    assert.ok(!p.hasInstallScript, `${name} runs nothing when it is installed`);
    // the live server and the checks on GitHub run Node 20
    const least = /^>=\s*(\d+)(?:\.(\d+))?/.exec(p.engines?.node || '>=0');
    assert.ok(least && (Number(least[1]) < 20 || (Number(least[1]) === 20 && Number(least[2] || 0) <= 19)), `${name} runs on Node 20.19: ${p.engines?.node}`);
  }
});

test('only the font files that are needed, with their licence, and no font package but the pages\' own Inter', () => {
  const size = FONTS.filter((f) => f.endsWith('.woff')).reduce((n, f) => n + fs.statSync(new URL(`lib/fonts/${f}`, root)).size, 0);
  assert.ok(size > 400000 && size < 600000, `${size} bytes of fonts`);
  for (const [font, words] of [['inter', /Inter Project Authors/], ['noto-sans-ethiopic', /Noto Project Authors/], ['noto-sans-arabic', /Noto Project Authors/]]) {
    const licence = fs.readFileSync(new URL(`lib/fonts/LICENSE-${font}.txt`, root), 'utf8');
    assert.match(licence, words);
    assert.match(licence, /SIL OPEN FONT LICENSE/i);
    assert.ok(FONTS.some((f) => f.startsWith(font) && f.endsWith('.woff')));
  }
  const pkg = json('package.json');
  assert.deepEqual(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((n) => /font/i.test(n)), ['@fontsource-variable/inter'], 'the web pages\' typeface (WO-16, test/own-font.test.js); the quotation keeps its own files');
});

/* ---------- the letters ---------- */

const bare = (s) => String(s).replace(/\s/g, '');

test('every letter the rules promise is in the font files, in both weights', () => {
  const files = { latin: 'inter-latin', 'latin-ext': 'inter-latin-ext', cyrillic: 'inter-cyrillic', ethiopic: 'noto-sans-ethiopic-ethiopic', arabic: 'noto-sans-arabic-arabic' };
  assert.deepEqual(Object.keys(PDF_FONTS).sort(), Object.keys(files).sort());
  for (const [font, name] of Object.entries(files)) for (const weight of [400, 700]) {
    const f = fontkit.create(fs.readFileSync(new URL(`lib/fonts/${name}-${weight}-normal.woff`, root)));
    const missing = PDF_FONTS[font].flatMap(([a, b = a]) => Array.from({ length: b - a + 1 }, (_, i) => a + i)).filter((c) => !f.hasGlyphForCodePoint(c));
    assert.deepEqual(missing.map((c) => c.toString(16)), [], `${name} ${weight}`);
  }
});

test('names in the writings our buyers use can be written; what cannot is said, never guessed', () => {
  for (const name of ['Crème & Sons, Größe 30 x 30', 'İstanbul Gıda San. ve Tic. Ltd. Şti.', 'Żółć Świętokrzyskie Łódź', 'ООО «Ромашка» № 5, Київ', 'አዲስ አበባ ካፌ፣ ቦሌ', 'محمد عبد الله الأحمد', 'شركة القاهرة للتجارة ش.م.م.', 'مؤسسة الإخلاص (فرع جدة)', 'مخبز 12 أكتوبر', 'سوق ١٢٣ الكبير', 'پخش کالا چاپ', '']) assert.ok(writable(name), name);
  for (const name of ['李明', 'Αθήνα ΑΕ', 'Nguyễn \u0e01', 'บริษัท', 'עברית', 'जयपुर', '🍕 Pizza', 'شركة Al Noor', 'جدة2', 'Al Noor شركة']) assert.equal(writable(name), false, name);
  assert.equal(writable('Good\n李'), false, 'every line counts');
  // marks that nobody sees do not stand in the way, and cannot turn a line round
  assert.deepEqual(lineWords('Sa\u202Era\u200B \u2066Cafe\uFEFF').words.map((w) => w.text), ['Sara', 'Cafe']);
});

test('Arabic runs from right to left: words, full stops, brackets and numbers stand where they belong', async () => {
  const parts = (s) => lineWords(s).words.map((w) => w.pieces.map((p) => p.text));
  assert.equal(lineWords('محمد علي').rtl, true);
  assert.deepEqual(parts('(فرع جدة)'), [['فرع', ')'], ['(', 'جدة']], 'the opening bracket stands on the right and is turned round');
  assert.deepEqual(parts('ش.م.'), [['.', 'م', '.', 'ش']]);
  assert.deepEqual(parts('12 أكتوبر')[0], ['12']);
  assert.deepEqual(parts('١٢٣')[0], ['٣٢١'], 'handed to the font the other way round, because the font turns it');
  // and on the paper: the first word is the one on the right, its letters joined from the right
  const sheet = (to) => ({ number: 'Q', business: 'B', from: [], facts: [], to, rows: [], extra: null, total: '', terms: [], notes: '', foot: 'F' });
  const line = pdfLines(await drawQuote(sheet(['محمد مكرم', 'سوق ١٢٣']))).filter((l) => /[\u0600-\u06ff]/.test(l.text));
  assert.equal(bare(line[0].text), [...'محمدمكرم'].reverse().join(''), 'read from left to right the letters stand the other way round');
  assert.ok(line[1].text.startsWith('١٢٣'), `the number keeps its order and stands on the left: ${line[1].text}`);
});

/* ---------- the paper ---------- */

const COMPANY = { phones: ['+251 900 000 001'], emails: ['sales@example.com'], address: { line1: 'Example Street', line2: 'Example Building', poBox: 'P.O. Box 0', city: 'Addis Ababa', country: 'Ethiopia' } };
const buyer = (over = {}) => ({ id: 'inq_1_aaaa', createdAt: '2026-12-19T08:00:00Z', name: 'Sara Example', company: 'Sample Cafe', email: 'sara@example.com', phone: '+251 900 000 002', whatsapp: '+251900000003', line: 'pack', product: 'Pizza boxes', status: 'contacted', ...over });
const quote = (over = {}) => ({
  number: 'Q-20261219-AAAA', line: 'pack', currency: 'ETB', items: [{ item: 'Pizza boxes', detail: 'Medium, 30 x 30 x 4 cm', qty: 3000, unit: 'pieces', price: 12.34567 }, { item: 'Twisted handle bags', detail: '', qty: 500, unit: 'bags', price: 8 }],
  extra: 1500, extraLabel: 'Printing plates', total: 42537.01, validUntil: '2027-01-03', terms: { port: 'Addis Ababa', leadTime: '15 working days', payment: '50% with order' }, notes: 'Thank you.\nColours are matched to your logo.', at: '2026-12-19T09:00:00Z', by: { id: 'hana', name: 'Hana' }, ...over,
});

test('the PDF says what the printed sheet says, with the same total and no phone number', async () => {
  const l = buyer(), q = quote(), s = quoteSheet(l, q, companyLines(COMPANY), 'hana@example.com'), text = pdfText(await drawQuote(s));
  const said = [s.business, ...s.from, ...s.facts.flat(), ...s.to, ...s.rows.flatMap((r) => [r.item, r.detail, r.qty, r.price, r.amount]), s.extra.label, s.extra.amount, 'Total', s.total, ...s.terms.flat(), ...s.notes.split('\n'), s.foot].filter(Boolean);
  assert.ok(said.length > 35);
  for (const w of said) assert.ok(bare(text).includes(bare(w)), `"${w}" is on the paper`);
  assert.match(text, /Total ETB 42,537\.01/, 'the total stands beside "Total"');
  // and nothing else than that and the headings
  const rest = said.sort((a, b) => b.length - a.length).reduce((t, w) => t.replace(bare(w), ''), bare(text));
  for (const w of ['Quotation', 'Preparedfor', 'Product', 'Quantity', 'Unitprice', 'Amount']) assert.ok(rest.includes(w), w);
  assert.equal(rest.replace(/Quotation|Preparedfor|Product|Quantity|Unitprice|Amount/g, ''), '', 'no other words');
  assert.doesNotMatch(bare(text), /251|90000000/, 'no phone number, ours or the buyer\'s');
});

test('twenty lines and long notes run on to a next page, with nothing lost and nothing past the edge', async () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ item: `Product ${i + 1}`, detail: 'word '.repeat(47).trim(), qty: 1000 + i, unit: 'pieces', price: 2 }));
  const q = quote({ items, notes: Array.from({ length: 60 }, (_, i) => `note ${i + 1}`).join('\n'), total: 41880 }), lines = pdfLines(await drawQuote(quoteSheet(buyer(), q, companyLines(COMPANY))));
  const text = lines.map((l) => l.text).join('\n');
  assert.ok(lines.at(-1).page >= 2);
  for (let i = 1; i <= 20; i++) assert.match(text, new RegExp(`Product ${i} `));
  for (let i = 1; i <= 60; i++) assert.match(text, new RegExp(`note ${i}$`, 'm'));
  assert.equal(text.match(/Product Quantity Unit price Amount/g).length, new Set(lines.filter((l) => /^Product \d/.test(l.text)).map((l) => l.page)).size, 'the headings stand above the lines on each page');
  for (const l of lines) assert.ok(l.y > 40 && l.y < 800 && l.words.every((w) => w.x >= 45), `${l.page}: ${l.text}`);
});

test('very large amounts and words without a space stay inside their column', async () => {
  const q = quote({ items: [{ item: 'W'.repeat(160), detail: 'x'.repeat(240), qty: 999999999, unit: 'a'.repeat(20), price: 999999999 }], total: 1e18 });
  const lines = pdfLines(await drawQuote(quoteSheet(buyer({ name: 'Z'.repeat(100) }), q, companyLines(COMPANY)))), text = bare(lines.map((l) => l.text).join(''));
  assert.equal(text.match(/W/g).length, 160, 'every letter is there');
  assert.equal(text.match(/Z/g).length, 100);
  const row = lines.find((l) => /999,999,999/.test(l.text)), qty = row.words.find((w) => /999,999,999/.test(w.text)), item = row.words.find((w) => /^W+$/.test(w.text));
  assert.ok(item.x + item.text.length * item.size * 0.95 < qty.x, 'the product does not run into the quantity');
});

test('a part that cannot be written is named, and a name in Latin letters takes its place', () => {
  const l = buyer({ name: '李明', company: 'شركة Al Noor' });
  assert.deepEqual(unwritable(l, quote()), ["the buyer's name", 'the company name']);
  assert.deepEqual(unwritable(l, quote({ toName: 'Li Ming', toCompany: 'Al Noor' })), []);
  assert.deepEqual(unwritable(buyer(), quote({ items: [{ item: 'Boxes', detail: '纸盒', qty: 1, unit: 'pieces', price: 1 }], notes: 'ok\nΑθήνα', terms: { payment: '现金' } })), ['the details on line 1', '"Payment"', 'the notes']);
  assert.deepEqual(quoteSheet(l, quote({ toName: 'Li Ming', toCompany: 'Al Noor' })).to, ['Li Ming', 'Al Noor', 'sara@example.com']);
});

/* ---------- who may ask for it ---------- */

const readJsonFile = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJsonFile = (f, v) => { fs.writeFileSync(f, JSON.stringify(v)); return true; };
const servers = [];
test.after(() => { for (const s of servers) { s.closeAllConnections?.(); s.close(); } });

async function desk(recs, over = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-quote-pdf-')), noted = [], limits = [];
  const leads = fileLeadStore({ file: path.join(dir, 'inquiries.json'), readJsonFile, writeJsonFile });
  for (const r of recs) await leads.add(r);
  const app = express(), roles = { hana: 'pack', abebe: 'agri', meron: 'manager' };
  const box = registerQuotePdf(app, {
    uploadsDir: dir, publicDirs: [dir], leads, audit: (what, _req, more) => noted.push([what, more]), logError: (w, e) => noted.push([w, e.message]),
    makeRateLimiter: (max, name) => { limits.push([name, max]); return (_q, _s, next) => next(); },
    teamAuth: (req, res, next) => { const id = req.headers['x-who']; if (!roles[id]) return res.status(401).json({ error: 'Sign in again.' }); req.user = { id, role: roles[id], email: `${id}@example.com` }; next(); },
    companyAddress: () => COMPANY, readBranding: () => ({ logo: null }), ...over,
  });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  servers.push(server);
  const ask = async (who, id = 'inq_1_aaaa', number = 'Q-20261219-AAAA') => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/team/inquiries/${id}/quotes/${number}/pdf`, { headers: who ? { 'x-who': who } : {} }); return { status: r.status, headers: r.headers, body: Buffer.from(await r.arrayBuffer()) }; };
  return { ask, noted, limits, dir, box };
}

test('the team of the line and the manager get the PDF; the other team, and no one signed in, do not', async () => {
  const d = await desk([buyer({ quote: quote(), quotes: [quote({ number: 'Q-1', total: 7 }), quote()] })]);
  for (const who of ['hana', 'meron']) {
    const r = await d.ask(who);
    assert.equal(r.status, 200);
    assert.equal(r.body.subarray(0, 5).toString(), '%PDF-');
    const h = (k) => r.headers.get(k);
    assert.deepEqual([h('content-type'), h('content-disposition'), h('x-content-type-options'), h('cache-control')], ['application/pdf', 'attachment; filename="Q-20261219-AAAA.pdf"', 'nosniff', 'private, no-store']);
    assert.match(h('content-security-policy'), /sandbox/);
    const text = pdfText(r.body);
    assert.match(text, /Total ETB 42,537\.01/);
    assert.deepEqual([text.includes('hana@example.com'), text.includes('meron@example.com')], [who === 'hana', false], 'the address under "Prepared by" is the one of who made it, when they ask themselves');
  }
  assert.match(pdfText((await d.ask('hana', undefined, 'Q-1')).body), /Total ETB 7\.00/, 'an earlier version is there under its own number');
  const other = await d.ask('abebe'), none = await d.ask('hana', 'inq_9_zzzz');
  assert.equal(other.status, 404);
  assert.deepEqual(other.body, none.body, 'the other team does not even learn that it exists');
  assert.equal((await d.ask('')).status, 401);
  assert.equal((await d.ask('hana', undefined, 'Q-2')).status, 404);
  assert.deepEqual(d.limits.map(([, max]) => max <= 30), [true], 'how often it may be asked for has a limit');
  const full = await desk([buyer({ quote: quote() })], { makeRateLimiter: () => (_q, res) => res.status(429).json({ error: 'Too many requests.' }) });
  assert.equal((await full.ask('hana')).status, 429, 'and the limit stands in front of the work');
  assert.deepEqual(d.noted.map(([w]) => w), ['quote_pdf_made', 'quote_pdf_made', 'quote_pdf_made']);
});

test('a client who called: an enquiry with a name and a phone number only has its PDF too', async () => {
  const { email, company, ...called } = buyer({ source: 'phone', product: undefined, message: undefined, quote: quote() });
  const d = await desk([called]), r = await d.ask('hana'), text = pdfText(r.body);
  assert.equal(r.status, 200);
  assert.match(text, /Prepared for\nSara Example\nProduct Quantity/, 'the name, and no empty line or "undefined" below it');
  assert.doesNotMatch(bare(text), /undefined|null|251/);
  assert.equal((await d.ask('abebe')).status, 404, 'with the same limits as any other');
});

test('what the PDF cannot write is said with its name, and no PDF is made', async () => {
  const d = await desk([buyer({ company: '李明饭店', quote: quote() })]), r = await d.ask('hana'), said = JSON.parse(r.body);
  assert.deepEqual([r.status, said.code, said.problems], [422, 'letters', ['the company name']]);
  assert.match(said.error, /^The PDF cannot write the company name\. Type it in Latin letters/);
});

test('a missing or broken logo is left out, the uploaded one is drawn, and the buyer is only ever text', async () => {
  const { default: sharp } = await import('sharp');
  const hostile = { name: ') Tj (x', company: '<script>alert(1)</script>', email: 'a@example.com' }, images = (b) => (b.toString('latin1').match(/\/Subtype \/Image/g) || []).length;
  let logo = null;
  const d = await desk([buyer({ ...hostile, quote: quote({ notes: 'See https://example.com/x and /uploads/logo.png' }) })], { readBranding: () => ({ logo }) });
  const plain = (await d.ask('hana')).body;
  assert.equal(images(plain), 0);
  for (const w of [...Object.values(hostile), 'https://example.com/x']) assert.ok(bare(pdfText(plain)).includes(bare(w)), w);
  assert.doesNotMatch(plain.toString('latin1'), /\/(URI|Link|Annots|JavaScript|JS|OpenAction|EmbeddedFile)\b/, 'no links and nothing that runs');
  fs.writeFileSync(path.join(d.dir, 'logo-1.webp'), await sharp({ create: { width: 900, height: 300, channels: 4, background: { r: 0, g: 100, b: 120, alpha: 0.5 } } }).webp().toBuffer());
  logo = '/uploads/logo-1.webp';
  assert.equal(images((await d.ask('hana')).body), 1, 'without transparency: one picture, no mask');
  fs.writeFileSync(path.join(d.dir, 'logo-2.webp'), 'not a picture');
  logo = '/uploads/logo-2.webp';
  const r = await d.ask('hana');
  assert.deepEqual([r.status, images(r.body)], [200, 0]);
  logo = '/uploads/../../secret.png';
  assert.deepEqual([(await d.ask('hana')).status, d.noted.some(([, m]) => /secret/.test(String(m)))], [200, false]);
});

test('one PDF at a time, and with too many waiting the answer is "in a moment"', async () => {
  const d = await desk([buyer({ quote: quote() })]), got = await Promise.all(Array.from({ length: 12 }, () => d.box.quotePdf(buyer(), quote(), null).then(() => 'made', (e) => e.code)));
  assert.deepEqual([got.filter((g) => g === 'made').length, got.filter((g) => g === 'busy').length], [8, 4]);
  assert.ok((await d.box.quotePdf(buyer(), quote(), null)).pdf, 'and afterwards it goes on');
});
