// WO-23 (the owner, 20 Dec 2026), the code part: the export form's "I would like a sample
// first", seen as such in the inbox and the team's email and promising nothing; coffee shows
// no purity once its grade, region, crop year and process are in; the agriculture team sees
// which export facts are still empty, sesame first. No fact is typed in here: the team does that.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-export-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
process.env.INQUIRY_RATE_PER_MIN = '1000';
process.env.GENERAL_RATE_PER_MIN = '1000';

const { app } = await import('../server.js');
const { purityOf, exportGaps, missingExportFacts, EXPORT_FACTS, SPEC_FIELDS } = await import('../lib/agri-spec.js');
const { cleanAgriTerms } = await import('../lib/enquiry.js');
const { teamMail } = await import('../lib/enquiry-mail.js');
const { detailsOf, flagChips } = await import('../lib/lead-rules.js');

let server, base;
test.before(async () => { await new Promise((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => { server?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const coffee = { id: 'c', name: 'Ethiopian Coffee', category: 'Coffee', purity: '98.50%' };
const four = { grade: 'Grade 1', origin: 'Yirgacheffe', cropYear: '2025/26', process: 'Washed' };

test('coffee shows no purity once grade, region, crop year and process are all in', () => {
  assert.equal(purityOf(coffee), '98.50%', 'until then the team\'s value shows');
  for (const k of Object.keys(four)) {
    const { [k]: _gone, ...three } = four;
    assert.equal(purityOf({ ...coffee, spec: three }), '98.50%', `${k} still missing`);
    assert.equal(purityOf({ ...coffee, spec: { ...four, [k]: '   ' } }), '98.50%', `${k} blank`);
  }
  assert.equal(purityOf({ ...coffee, spec: four }), '');
  assert.equal(purityOf({ id: 's', name: 'Cleaned Natural Sesame Seeds', category: 'Sesame', purity: '99.95%', spec: four }), '99.95%', 'only coffee');
  assert.equal(purityOf({ ...coffee, purity: '' }), '');
  assert.ok(SPEC_FIELDS.some((f) => f.key === 'process' && f.label === 'Process'), 'the team has a field for the process');
  // every place a visitor, a search engine or an assistant reads it goes through the rule
  const slug = read('src/pages/agriculture/[slug].astro');
  assert.match(slug, /const purity = purityOf\(p\);/);
  assert.doesNotMatch(slug, /p\.purity/, 'the product page, its structured data and its description');
  assert.doesNotMatch(read('src/lib/llms.ts'), /p\.purity/, 'llms.txt and llms-full.txt');
  assert.match(read('src/scripts/agri.js'), /\['Purity', purityOf\(p\)\]/, 'the details window');
  assert.match(read('src/scripts/pd-live.js'), /const purity = purityOf\(p\);\n\s+for \(const el of document\.querySelectorAll\('\[data-row="purity"\]'\)\) el\.hidden = !purity;/, 'the live update hides it too');
});

test('the agriculture team sees the export facts still empty, sesame first', () => {
  const list = [
    { id: 'p', name: 'Pulses & Legumes', category: 'Pulses', spec: {} },
    { id: 'c', ...coffee, spec: four },
    { id: 's1', name: 'Cleaned Natural Sesame Seeds', category: 'Sesame', spec: { moisture: '6% max' } },
    { id: 'x', name: 'Done', category: 'Spices', spec: Object.fromEntries(EXPORT_FACTS.other.map((k) => [k, 'set'])) },
    { id: 's2', name: 'Hulled & Roasted Sesame', category: 'Sesame' },
  ];
  const gaps = exportGaps(list);
  assert.deepEqual(gaps.map((g) => g.product.id), ['s1', 's2', 'c', 'p'], 'sesame in the team\'s order, then coffee, then the rest; a complete one is left out');
  assert.deepEqual(EXPORT_FACTS.sesame, ['moisture', 'oil', 'ffa', 'admixture', 'aflatoxin', 'cropYear', 'packing', 'container', 'documents', 'leadTime', 'terms', 'payment'], "the order's list for sesame");
  assert.equal(gaps[0].missing.includes('Moisture'), false, 'a filled one is not asked for');
  assert.equal(gaps[0].missing[0], 'Oil content');
  assert.deepEqual(missingExportFacts({ ...coffee, spec: four }), ['Packing', 'Container load', 'Documents supplied', 'Lead time', 'Trade terms', 'Payment terms']);
  for (const k of Object.values(EXPORT_FACTS).flat()) assert.ok(SPEC_FIELDS.some((f) => f.key === k), `${k} is a field the team can fill in`);
  const screen = read('src/scripts/team/agri-products.js');
  assert.match(screen, /exportFacts\(\$\('#productExport'\)\);/);
  assert.match(screen, /h\('h3', \{\}, 'Export facts still missing'\)/);
  assert.match(read('src/components/team/views/AgriProducts.astro'), /<div class="t-first" id="productExport" hidden><\/div>/);
});

test('"I would like a sample first": a tick box on the export form that promises nothing', () => {
  const form = read('src/components/site/InquiryForm.astro');
  const terms = form.slice(form.indexOf('{terms ? ('), form.indexOf(') : (', form.indexOf('{terms ? (')));
  assert.match(terms, /<label class="check check-row"><input type="checkbox" name="sample" value="1"> I would like a sample first<\/label>/, 'on the export form only');
  assert.doesNotMatch(form, /free sample|1 kg|courier at our|sample is free/i, 'no amount and no cost');
  const common = read('src/scripts/common.js');
  assert.match(common, /if \(data\.sample\) payload\.sample = true;/);
  assert.match(common, /payload\.sample && \['Sample', 'A sample first'\]/, 'the buyer sees what they sent');
  // the server keeps only a yes
  for (const yes of [true, '1', 'on']) assert.equal(cleanAgriTerms({ sample: yes }).terms.sample, true, String(yes));
  for (const no of [undefined, '', '0', 'no', false, {}, ['1']]) assert.equal('sample' in cleanAgriTerms({ sample: no }).terms, false, JSON.stringify(no));
});

test('a sample asked for on the form is seen as such: stored, in the inbox, in the team email', async () => {
  const r = await fetch(`${base}/api/inquiry`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 Chrome/140' }, body: JSON.stringify({ name: 'Abebe Buyer', email: 'buyer@example.com', product: 'Cleaned Natural Sesame Seeds', line: 'agri', volumeMt: '200', sample: true, message: '' }) });
  assert.equal(r.status, 200, await r.clone().text());
  const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'inquiries.json'), 'utf8')).at(-1);
  assert.equal(saved.sample, true);
  assert.equal(saved.message.includes('sample'), false, 'not from the words: from the tick box');
  assert.equal(detailsOf(saved).sample, true);
  assert.ok(flagChips(saved).includes('Wants a sample'), 'the inbox flags it');
  assert.equal(detailsOf({ ...saved, sample: undefined }).sample, false, 'without the tick, no flag');
  const inbox = read('src/scripts/team/inbox.js');
  assert.match(inbox, /l\.sample === true \? fact\('Sample', 'Would like a sample first \(tick box on the form\)'\) : null/);
  assert.match(inbox, /\['sample', 'Sample'\]/, 'and in the spreadsheet download');
  const mail = teamMail({ reference: 'A-1', product: 'Sesame', name: 'Abebe', email: 'buyer@example.com', terms: { sample: true } }).html;
  assert.match(mail, /Sample:<\/strong><br\/>\s*The buyer would like a sample first \(tick box on the form\)\./);
  assert.doesNotMatch(teamMail({ reference: 'A-2', product: 'Sesame', name: 'Abebe', email: 'buyer@example.com', terms: {} }).html, /Sample:/);
});
