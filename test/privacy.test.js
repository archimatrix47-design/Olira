// The Privacy page (work order WO-25): the owner's text, linked from the footer and under both
// send buttons, and each of its sentences held against what the site does. When one of these
// fails, the page may have become untrue: change the page with the code, not only the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { KEEP_YEARS, GOOGLE_OFF, googleToolsOn, googleSentence } from '../lib/privacy.js';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const EMAIL = JSON.parse(read('data/contact-details.json')).emails[0];

// the page's paragraphs as a visitor reads them (the build fills in the three values)
function pageText() {
  const src = read('src/pages/privacy.astro');
  const body = src.slice(src.indexOf('<div class="privacy-text">'), src.indexOf('</main>'))
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '') // comments are not on the page
    .replace('{kept}', `${KEEP_YEARS} years`).replace(/\{contact\.email\}/g, EMAIL).replace('{GOOGLE_OFF}', GOOGLE_OFF);
  return [...body.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
}

test('the page says the owner\'s text, kept for 3 years, and nothing the site does not do yet', () => {
  assert.equal(KEEP_YEARS, 3);
  assert.deepEqual(pageText(), [
    'When you send us a request, we keep what you typed and the files you attached: your name, company, email, phone, message and what you asked for. We use them to answer you, prepare your quote and work on your order.',
    'Only the Olira team that handles your request and our managers see them. They are stored on the server that runs this website and in our company mailbox. We do not sell them or pass them on for advertising.',
    `We keep a request for 3 years after our last contact with you, then delete it. You can ask us at any time what we hold about you, to correct it or to delete it: write to ${EMAIL}.`,
    'This website counts visits without cookies. The counter keeps no address and does not recognise you the next day. With your request we also note which website or campaign brought you to us that day. If we ever use Google\'s measuring tools, this page will say so.',
  ]);
  const src = read('src/pages/privacy.astro');
  assert.match(src, /<h1[^>]*>Privacy<\/h1>/);
  // the sentence about the source came with WO-17, which notes it (test/came-from.test.js)
  assert.match(read('lib/enquiries.js'), /if \(data\.came\) rec\.came = data\.came;/);
  assert.doesNotMatch(src, /\u2014/, 'no em dash');
});

test('linked in the footer and under both send buttons, with no tick box, and in the sitemap', () => {
  assert.match(read('src/components/site/SiteFooter.astro'), /<a href="\/privacy\/">Privacy<\/a>/);
  const form = read('src/components/site/InquiryForm.astro');
  const after = form.slice(form.indexOf('type="submit"'));
  assert.match(after, /^[^\n]*\n[^\n]*\n\s*<p class="note form-privacy">We use these details only to answer you\. <a href="\/privacy\/">Privacy<\/a><\/p>/, 'the line stands right under the send button');
  assert.doesNotMatch(form, /type="checkbox"[^>]*privacy|privacy[^<]*type="checkbox"/i, 'told, not asked');
  for (const page of ['src/pages/agriculture.astro', 'src/pages/packaging.astro']) assert.match(read(page), /<InquiryForm /, `${page} sends with that form`);
  assert.match(read('src/pages/sitemap.xml.ts'), /loc: '\/privacy\/'/);
});

test('"we keep what you typed": an enquiry holds the buyer\'s own fields, no address or browser', () => {
  const src = read('lib/enquiries.js');
  const rec = src.slice(src.indexOf('async function recordInquiryRecord'), src.indexOf('async function updateInquiryRecord'));
  const keys = new Set([...rec.matchAll(/^\s+([a-zA-Z]+):/gm)].map((m) => m[1]));
  for (const k of keys) assert.ok(['id', 'createdAt', 'name', 'email', 'company', 'product', 'phone', 'message', 'line', 'emailed', 'status'].includes(k), `the enquiry also keeps "${k}": does the Privacy page say so?`);
  assert.doesNotMatch(rec, /req\.ip|clientIp|user-agent|headers/i);
});

test('"without cookies": no public page or route sets one (only the password of the staging copy)', () => {
  const files = ['server.js', ...fs.readdirSync(new URL('../lib/', import.meta.url)).filter((f) => f.endsWith('.js')).map((f) => `lib/${f}`)];
  const setting = files.filter((f) => /Set-Cookie|res\.cookie\(/i.test(read(f)));
  assert.deepEqual(setting, ['lib/staging.js']);
  const scripts = fs.readdirSync(new URL('../src/scripts/', import.meta.url)).filter((f) => f.endsWith('.js'));
  assert.ok(scripts.length > 20);
  for (const f of scripts) assert.doesNotMatch(read(`src/scripts/${f}`), /document\.cookie/, f);
  assert.doesNotMatch(read('src/layouts/SiteLayout.astro'), /document\.cookie/);
});

test('"keeps no address and does not recognise you the next day": the visitor is a hash with the day in it', () => {
  const src = read('lib/analytics.js');
  assert.match(src, /function visitorHash\(ip, ua, dayKey\) \{\s*return crypto\.createHash\('sha256'\)\.update\(`\$\{ip\}\|\$\{ua\}\|\$\{dayKey\}\|\$\{tokenSecret\}`\)/, 'the day is part of the hash');
  assert.match(src, /visitorHash\(clientIp\(req\), String\(req\.headers\['user-agent'\] \|\| ''\), todayKey\(\)\)/, 'and it is today\'s day');
  assert.match(src, /if \(d\.came && key !== today\) \{ delete d\.came;/, '"that day": what brought a visitor is gone with the day');
  assert.match(src, /delete d\.visitors;/, 'a finished day keeps counts only');
  assert.doesNotMatch(src.replace(/visitorHash\(clientIp\(req\)/g, ''), /clientIp\(req\)[^;\n]*(day|analytics)\./, 'the address itself is never written into the counts');
});

test('Google\'s tools: read from the integration settings exactly as the pages load them', () => {
  // the same two patterns the layout checks before it loads Google's tag
  const layout = read('src/layouts/SiteLayout.astro');
  assert.ok(layout.includes('/^G-[A-Z0-9]{10}$/.test(ga'), 'Analytics: the layout\'s pattern');
  assert.ok(layout.includes('/^(AW-?)?[0-9]{8,12}$/i.test(c.ads.conversionId'), 'Ads: the layout\'s pattern (8 to 12 digits since WO-17, test/ads-number.test.js)');
  const off = { analytics: { measurementId: '', propertyId: '' }, ads: { conversionId: '', conversionLabel: '', conversionValue: 10 } };
  assert.deepEqual(googleToolsOn(off), []);
  assert.deepEqual(googleToolsOn({}), [], 'the staging copy answers {}');
  assert.deepEqual(googleToolsOn({ analytics: { measurementId: 'G-ABC123DEF4' } }), ['Google Analytics']);
  assert.deepEqual(googleToolsOn({ analytics: { measurementId: 'G-short' }, ads: { conversionId: '123456789' } }), ['Google Ads'], 'an ID the layout would not load is not "on"');
  assert.equal(googleSentence(off), GOOGLE_OFF);
  assert.equal(googleSentence({ analytics: { measurementId: 'G-ABC123DEF4' } }), 'We now use Google Analytics, one of Google\'s measuring tools. It sets cookies of its own.');
  assert.equal(googleSentence({ analytics: { measurementId: 'G-ABC123DEF4' }, ads: { conversionId: '1234567890' } }), 'We now use Google Analytics and Google Ads, Google\'s measuring tools. They set cookies of their own.');
  // the defaults a new data folder starts with: none on, so the page's promise holds
  const defaults = read('lib/integrations.js').match(/const defaultConfig = (\{[\s\S]*?\n {6}\});/)[1];
  assert.deepEqual(googleToolsOn(Function(`return (${defaults})`)()), []);
});

test('the page\'s sentence changes by itself when a Google tool is switched on, and back when it is off', async () => {
  const run = async (answer) => {
    const el = { textContent: GOOGLE_OFF };
    globalThis.document = { querySelector: (s) => (s === '[data-google-tools]' ? el : null) };
    globalThis.fetch = async (url) => { assert.equal(url, '/api/integrations'); return { ok: true, json: async () => answer }; };
    await import(`../src/scripts/privacy.js?${Math.random()}`);
    await new Promise((r) => setTimeout(r, 10));
    return el.textContent;
  };
  const realFetch = globalThis.fetch;
  try {
    assert.equal(await run({ ads: { conversionId: '1234567890' } }), 'We now use Google Ads, one of Google\'s measuring tools. It sets cookies of its own.');
    assert.equal(await run({ analytics: { measurementId: '' }, ads: { conversionId: '' } }), GOOGLE_OFF);
    assert.equal(await run({}), GOOGLE_OFF);
  } finally { globalThis.fetch = realFetch; delete globalThis.document; }
  assert.match(read('src/pages/privacy.astro'), /<span data-google-tools>\{GOOGLE_OFF\}<\/span>/, 'the page holds the sentence the script changes');
  assert.match(read('src/pages/privacy.astro'), /import '\.\.\/scripts\/privacy\.js';/, 'and loads the script');
});
