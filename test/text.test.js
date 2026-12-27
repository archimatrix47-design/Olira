// One home for the text helpers (lib/text.js, work order WO-20). The copies that stood in the boxes
// before are written out here as they were: whatever people type, and whatever is saved already,
// comes out of the shared helper sign by sign as it came out of the copy it replaced.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as shared from '../lib/text.js';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
const code = (dir) => fs.readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /\.(m?js|ts|astro)$/.test(e.name))
  .map((e) => path.relative(ROOT, path.join(e.parentPath || e.path, e.name)).replaceAll('\\', '/'));
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

/* ---------- what people type, and what breaks things ---------- */
let seed = 20261227;
const next = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const PIECES = ['a', 'Zz', '9', ' ', '  ', '\t', '\n', '\r\n', '\r', '\u0000', '\u0007', '\u000b', '\u000c', '\u001b', '\u001f', '\u007f', '\u0085', '\u00a0', '\u200b', '\u2028', '\u202e', '\ufeff', 'é', 'e\u0301', 'ሰሊጥ', '芝麻', '🌱', '\ud83c', '&', '&amp;', '<b>', '"', "'", '`', '/', '-', '--', '.', ',', 'Kraft bags', 'O\'Neil & Sons', '18 x 8 x 22 cm', '1,200.50', '™', '\u212a', 'İ', 'ß', 'ﬁ', '½', '_'];
const SAID = [...PIECES, '', '   ', '\n\n', ...Array.from({ length: 4000 }, () => Array.from({ length: 1 + next(9) }, () => PIECES[next(PIECES.length)]).join(''))];
const ODD = [undefined, null, 0, 42, -1.5, NaN, true, false, [], ['a'], {}, { toString: () => 'x' }, () => 'x'];
const CAPS = [undefined, 0, 1, 5, 17, 80, 2000];
/** The first value on which two helpers differ, in words, or null. */
const differs = (one, two, { odd = ODD, caps = CAPS } = {}) => {
  for (const v of [...SAID, ...odd]) for (const max of caps) { const a = one(v, max), b = two(v, max); if (a !== b) return `${typeof v === 'string' ? JSON.stringify(v) : typeof v} cut to ${max}: ${JSON.stringify(a)} and ${JSON.stringify(b)}`; }
  return null;
};

/* ---------- the cleaners ---------- */
const WAS = {
  'site-basics clean': [shared.clean, (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max) : '')],
  'site-basics oneLine': [shared.oneLine, (v, max) => WAS['site-basics clean'][1](typeof v === 'string' ? v.replace(/[\r\n\t]+/g, ' ') : v, max)],
  'certificates clean': [shared.spaced, (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '')],
  'enquiry text': [shared.tidy, (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '')],
  'map-rules text': [shared.tidy, (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '')],
  'agri-products words': [(v) => shared.tidy(v), (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim() : '')],
  'packaging-rules and partners clean': [shared.joined, (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '')],
  'agri-products text': [shared.asTyped, (v, most) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, most) : '')],
};

test('each cleaner gives what the copy it replaced gave, for every kind of text', () => {
  for (const [name, [now, was]] of Object.entries(WAS)) assert.equal(differs(now, was), null, name);
});

test('the cleaners are not the same, and the difference between them is known', () => {
  const s = ' a\tb\u0007c  d\n';
  assert.deepEqual(Object.fromEntries(['clean', 'oneLine', 'tidy', 'spaced', 'joined'].map((k) => [k, shared[k](s, 50)])), { clean: 'a\tbc  d', oneLine: 'a bc  d', tidy: 'a b c d', spaced: 'a b c  d', joined: 'abc  d' });
  assert.equal(shared.asTyped(s, 4), ' a\tb', 'only cut');
  assert.equal(shared.asTyped(12.5, 9), '12.5'); assert.equal(shared.tidy(12.5, 9), '', 'the others take text only');
  assert.ok(differs(shared.spaced, shared.tidy) && differs(shared.joined, shared.spaced) && differs(shared.clean, shared.joined), 'the check sees a wrong one');
});

// These keep a pattern of their own, each for a reason: the bag design keeps the ends as typed, a file name
// loses more signs than these, an email subject is cut nowhere, and what checks the AI worker's answers is
// not touched by a change made for something else.
const OWN = { 'lib/ai-answers.js': 1, 'lib/certificates.js': 1, 'lib/enquiries.js': 1, 'lib/enquiry-mail.js': 1, 'lib/site-basics.js': 1, 'lib/workspace.js': 1, 'lib/text.js': 2 };
test('no box has a text cleaner of its own again', () => {
  const found = {};
  for (const f of [...code('lib'), ...code('src')]) { const n = (read(f).match(/\[[^\]\n]*\\u0000-\\u00/g) || []).length; if (n) found[f] = n; }
  assert.deepEqual(found, OWN);
});

/* ---------- into a page or an email ---------- */
test('one way to put text into HTML, and it covers all five signs', () => {
  assert.equal(shared.forHtml(`<a href="x" title='y'>&amp;</a>`), '&lt;a href=&quot;x&quot; title=&#x27;y&#x27;&gt;&amp;amp;&lt;/a&gt;');
  assert.deepEqual([shared.forHtml(null), shared.forHtml(undefined), shared.forHtml(0), shared.forHtml('')], ['', '', '0', '']);
  // the two copies of the browser wrote the apostrophe &#39;, the certificate emails left it as it was; both read the same
  const browser = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const certificates = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const replies = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
  const cell = { odd: [null, 0, 12.5, ''], caps: [undefined] };
  assert.equal(differs((v) => shared.forHtml(v), (v) => browser(v).replaceAll('&#39;', '&#x27;'), cell), null, 'the product cards');
  assert.equal(differs((v) => shared.forHtml(v).replaceAll('&#x27;', "'"), certificates, cell), null, 'the certificate emails');
  assert.equal(differs((v) => shared.forHtml(v), replies, { odd: [], caps: [undefined] }), null, 'the replies');
});

test('the emails still leave out the spaces around a value', async () => {
  const { escapeHtml } = await import('../lib/enquiry-mail.js');
  const was = (text) => String(text ?? '').trim().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
  assert.equal(differs((v) => escapeHtml(v), was, { caps: [undefined] }), null);
});

// tax-and-bank and staff-accounts were being tested by the security round when the others came together
// (27 Dec 2026); theirs covers the same five signs. A sitemap is XML, read by machines only.
const OWN_SIGNS = ['lib/staff-accounts.js', 'lib/tax-and-bank.js', 'lib/text.js', 'src/pages/sitemap.xml.ts'];
test('no file escapes HTML in a way of its own again', () => {
  assert.deepEqual([...code('lib'), ...code('src')].filter((f) => /['"]&lt;['"]/.test(read(f))).sort(), OWN_SIGNS);
});

/* ---------- short names ---------- */
test('a short name is what it was in every place that makes one, so no address, id or file name changes', async () => {
  const { slugify, newAgriId, codeOf } = await import('../lib/product-paths.js');
  const lower = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const was = {
    certificate: [(s) => shared.shortName(s).slice(0, 60) || 'certificate', (s) => lower(String(s || '')).replace(/^-+|-+$/g, '').slice(0, 60) || 'certificate'],
    'agriculture photo': [(s) => shared.shortName(s).slice(0, 80), (s) => lower(String(s)).replace(/^-+|-+$/g, '').slice(0, 80)],
    size: [(s) => shared.shortName(s).slice(0, 30), (s) => lower(s).replace(/^-|-$/g, '').slice(0, 30)],
    'packaging photo, partner logo': [shared.shortName, (s) => lower(s).replace(/^-|-$/g, '')],
    'address of a page': [slugify, (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)],
    'id of an agriculture product': [(s) => newAgriId(s), (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 76).replace(/-+$/, '') || `product-${codeOf(s)}`],
  };
  const long = Array.from({ length: 400 }, () => Array.from({ length: 30 }, () => PIECES[next(PIECES.length)]).join(''));
  for (const [name, [now, then]] of Object.entries(was)) for (const s of [...SAID, ...long]) assert.equal(now(s), then(s), `${name}: ${JSON.stringify(s)}`);
  assert.equal(shared.shortName('Kraft Bags, 5 kg'), 'kraft-bags-5-kg'); assert.equal(shared.shortName('ሰሊጥ'), '');
  assert.equal(slugify('Kraft™ Bags & Crème'), 'kraft-bags-and-creme');
});

// a 3D picture's name on the buyer's computer keeps its dash at the end: nothing is saved under it
const OWN_NAMES = ['lib/text.js', 'src/scripts/package-3d/viewer.js'];
test('no file makes a short name in a way of its own again', () => {
  assert.deepEqual([...code('lib'), ...code('src')].filter((f) => read(f).includes("[^a-z0-9]+/g, '-')")).sort(), OWN_NAMES);
});

/* ---------- numbers, money and dates in words ---------- */
test('a number, an amount and a date read as they did in every place that wrote them', async () => {
  const numbers = [0, 1, 999, 1000, 1200.5, 0.125, 1234567.891, 12345.6789, -4500, 2500.005, '7000', '12.50', null, NaN];
  for (const n of numbers) {
    assert.equal(shared.num(n), Number(n).toLocaleString('en-US'), `the lists: ${n}`);
    assert.equal(shared.num(n, 2), Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 }), `minimum orders: ${n}`);
    assert.equal(shared.wholeMoney('ETB', n), `ETB ${Math.round(n).toLocaleString('en-US')}`, `the pipeline: ${n}`);
  }
  const { longDate } = await import('../lib/quote-rules.js');
  const key = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const moment = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Addis_Ababa' });
  const quotes = (v) => { const day = /^\d{4}-\d{2}-\d{2}$/.test(v || ''), t = v ? Date.parse(v) : NaN; return Number.isNaN(t) ? '' : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: day ? 'UTC' : 'Africa/Addis_Ababa' }); };
  for (let i = 0; i < 900; i += 1) {
    const at = new Date(Date.UTC(2024, 0, 1) + i * 31.7 * 3600000), iso = at.toISOString(), day = iso.slice(0, 10);
    assert.equal(shared.dateInWords(day), key(day), 'certificates'); assert.equal(shared.dateInWords(iso), moment(iso), 'the day a price was confirmed'); assert.equal(shared.dateInWords(at.getTime()), moment(at.getTime()), 'since when callers count');
    for (const v of [day, iso]) assert.equal(longDate(v), quotes(v), 'quotes');
    assert.equal(shared.dayAndMonth(day), new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }));
  }
  for (const v of ['', null, undefined, 'soon', '2026-13-40']) { assert.equal(shared.dateInWords(v), ''); assert.equal(quotes(v), ''); }
  assert.deepEqual([shared.num(1200.5), shared.wholeMoney('USD', 40000.4), shared.dateInWords('2026-12-20'), shared.dateInWords('2026-12-20T22:30:00Z'), shared.dayAndMonth('2026-12-20')], ['1,200.5', 'USD 40,000', '20 December 2026', '21 December 2026', '20 December']);
});

test('no file has its own way of writing an amount, a long date, the currencies or an email address again', () => {
  const LONG = "{ day: 'numeric', month: 'long', year: 'numeric', timeZone";
  const has = (...bits) => [...code('lib'), ...code('src')].filter((f) => { const t = read(f); return bits.some((b) => t.includes(b)); }).sort();
  assert.deepEqual(has(".toLocaleDateString('en-GB', " + LONG), ['lib/text.js']);
  assert.deepEqual(has("${Math.round(n).toLocaleString", "${Math.round(v).toLocaleString", "=> Number(n).toLocaleString('en-US')"), []);
  assert.deepEqual(has("['USD', 'EUR', 'ETB']"), ['lib/quote-rules.js']);
  // the AI worker's own check is not touched by a change made for something else, and enquiries take an address the buyer typed
  // a little less strictly; the page's own form has a copy because the home page would load a file more for one line
  assert.deepEqual(has('/^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$/'), ['lib/ai-jobs.js', 'lib/text.js', 'src/scripts/common.js']);
});

test('an email address: complete, and never longer than one can be', () => {
  for (const ok of ['a@b.co', "o'neil+bags@example.com", 'ሰላም@example.et']) assert.ok(shared.isEmail(ok), ok);
  for (const no of ['', 'a@b', 'a@b.c', 'a b@c.de', 'a@@b.de', '@b.de', null, 5, ['a@b.co'], `${'a'.repeat(250)}@b.co`]) assert.ok(!shared.isEmail(no), String(no));
});
