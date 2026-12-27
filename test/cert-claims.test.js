// Words that name a certificate are shown only while that certificate is on the website (WO-15):
// the home and agriculture pages' fact, the search text, a product's key points, descriptions and
// specification, on the pages and in the public answers. The staff read their own text in full and
// are told what is left out. (A real build with an ended certificate: scripts/pipeline-test.mjs.)
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { certsNamed, namesOf, holds, withoutLapsed, lapsedIn, inWords } from '../lib/cert-claims.js';
import { certAlerts } from '../src/scripts/admin/cert-alerts.js';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-claims-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
process.env.ADMIN_LOGIN_RATE_PER_MIN = '1000';
process.env.GENERAL_RATE_PER_MIN = '1000';
const { app } = await import('../server.js');

let server, base;
test.before(async () => { await new Promise((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => server?.close());
const req = async (method, p, { token, body } = {}) => {
  const r = await fetch(base + p, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('the names of certificates in a text, however they are written', () => {
  assert.deepEqual(certsNamed('ISO 22000 certified'), ['ISO 22000']);
  assert.deepEqual(certsNamed('iso22000:2018, GMP and HACCP'), ['ISO 22000', 'GMP', 'HACCP']);
  assert.deepEqual(certsNamed('Good manufacturing practice, ISO/22000, ISO 22000'), ['ISO 22000', 'GMP']);
  assert.deepEqual(certsNamed('Exported weekly, 20 MT, Grade 1-4, isolated'), []);
  assert.deepEqual(certsNamed(null), []);
  assert.deepEqual([...namesOf([{ name: 'ISO 22000:2018' }, { name: 'GMP Certified' }, { name: 'Export Licensed' }])], ['ISO 22000', 'GMP', 'Export licence', 'ISO']);
  assert.equal(holds('ISO 22000 certified, HACCP plan', new Set(['ISO 22000'])), false, 'every name must stand, not one of them');
  assert.equal(inWords([]) + inWords(['A']) + inWords(['A', 'B']) + inWords(['A', 'B', 'C']), 'AA and BA, B and C');
});

test('a product loses only the words that name a missing certificate', () => {
  const p = {
    id: 'x', name: 'Sesame', specs: ['Humera variety', 'ISO 22000 certified', 'Export certified'],
    description: 'Cleaned in Burayu, 99.95% pure. ISO 22000 certified and packed to order. Ships weekly.',
    spec: { inspection: 'Lot analysis, HACCP plan; SGS before shipment', documents: 'ISO 22000 certificate', moisture: '6% max' },
  };
  const all = new Set(['ISO 22000', 'HACCP', 'Export licence']);
  assert.equal(withoutLapsed(p, all), p, 'nothing missing: the very same record, so today nothing changes');
  const cut = withoutLapsed(p, new Set(['Export licence']));
  assert.deepEqual(cut.specs, ['Humera variety', 'Export certified']);
  assert.equal(cut.description, 'Cleaned in Burayu, 99.95% pure. Ships weekly.');
  assert.deepEqual(cut.spec, { inspection: 'Lot analysis, SGS before shipment', moisture: '6% max' });
  assert.equal(p.specs.length, 3, 'the record itself is not changed');
  assert.deepEqual(lapsedIn(p, new Set(['HACCP'])), ['ISO 22000', 'Export licence']);
  assert.deepEqual(lapsedIn(p, all), []);
  assert.deepEqual(withoutLapsed({ id: 'y', name: 'Y' }, new Set()), { id: 'y', name: 'Y' });
});

test('the public answers leave the words out the moment the certificate ends; the teams keep their text and hear of it', async () => {
  const admin = (await req('POST', '/api/admin/login', { body: { password: process.env.ADMIN_PASSWORD } })).json.token;
  const staff = {};
  for (const role of ['agri', 'pack', 'manager']) {
    const email = `${role}.claims@example.com`, password = `${role}-claims-pass-1`;
    assert.equal((await req('POST', '/api/admin/team', { token: admin, body: { member: { name: `Claims ${role}`, email, role, password } } })).status, 200);
    staff[role] = (await req('POST', '/api/team/login', { body: { email, password } })).json.token;
  }
  const certs = [{ id: 'iso', name: 'ISO 22000:2018' }];
  const keep = (list) => fs.writeFileSync(path.join(tmp, 'certifications.json'), JSON.stringify(list));
  keep(certs);
  const product = { name: 'Claims Sesame', category: 'Sesame', description: 'Clean seed. ISO 22000 certified.', specs: ['Creamy color', 'ISO 22000 certified'] };
  assert.equal((await req('POST', '/api/products', { token: staff.agri, body: { product } })).status, 200);
  const box = await req('POST', '/api/team/packaging-products', { token: staff.pack, body: { product: { name: 'Claims Box', description: 'A box.', family: 'food', specs: ['Food safe board', 'HACCP plant'], site: true, sizes: [] } } });
  assert.equal(box.status, 200);
  const sesame = async (scope = '', token) => (await req('GET', `/api/products${scope}`, { token })).json.find((p) => p.name === 'Claims Sesame');
  const pack = async (scope = '', token) => (await req('GET', `/api/packaging-products${scope}`, { token })).json.find((p) => p.name === 'Claims Box');

  assert.deepEqual((await sesame()).specs, ['Creamy color', 'ISO 22000 certified'], 'listed: shown');
  assert.deepEqual((await pack()).specs, ['Food safe board'], 'HACCP is not listed: left out');

  keep([{ ...certs[0], validUntil: '2025-06-30' }]); // it ended
  assert.deepEqual((await sesame()).specs, ['Creamy color']);
  assert.equal((await sesame()).description, 'Clean seed.');
  keep([{ ...certs[0], hidden: true }]); // kept hidden by the admin (SX-14)
  assert.deepEqual((await sesame()).specs, ['Creamy color']);

  // the editors read the full text: saving the shortened one would lose the words for good
  assert.deepEqual((await sesame('?scope=team', staff.agri)).specs, product.specs);
  assert.equal((await sesame('?scope=team', staff.agri)).description, product.description);
  assert.deepEqual((await pack('?scope=all', staff.pack)).specs, ['Food safe board', 'HACCP plant']);
  for (const [who, status] of [[staff.pack, 403], [staff.manager, 403], [admin, 403], [undefined, 401]]) assert.equal((await req('GET', '/api/products?scope=team', { token: who })).status, status, 'the full text is the agriculture team\'s');
  assert.match(read('src/scripts/team/agri-products.js'), /api\('\/api\/products\?scope=team'\)/);

  // who hears of it: each team its own line, the admin and the manager both, nobody else
  const told = async (token) => (await req('GET', '/api/certifications/unlisted', { token })).json;
  const mine = (list) => list.filter((x) => x.name.startsWith('Claims ')).map(({ line, name, names }) => ({ line, name, names }));
  const A = { line: 'agri', name: 'Claims Sesame', names: ['ISO 22000'] }, P = { line: 'pack', name: 'Claims Box', names: ['HACCP'] };
  assert.deepEqual(mine(await told(staff.agri)), [A]);
  assert.deepEqual(mine(await told(staff.pack)), [P]);
  assert.deepEqual(mine(await told(staff.manager)), [A, P]);
  assert.deepEqual(mine(await told(admin)), [A, P]);
  assert.equal((await req('GET', '/api/certifications/unlisted')).status, 401, 'not public');
});

test('the admin and the manager read which products name it, and what to do', () => {
  const unlisted = [{ line: 'agri', id: 'a', name: 'Cleaned Natural Sesame Seeds', names: ['ISO 22000'] }];
  const [one] = certAlerts([], { unlisted });
  assert.equal(one.title, '1 product names a certificate that is not on the website');
  assert.equal(one.text, 'Cleaned Natural Sesame Seeds (ISO 22000). The website leaves those words out. Upload or renew the certificate, or ask the agriculture team to take the words out.');
  assert.match(certAlerts([], { forManager: true, unlisted })[0].text, /Ask the site administrator to upload or renew the certificate/);
  const many = [...unlisted, ...['B', 'C', 'D', 'E'].map((name) => ({ line: 'pack', name, names: ['GMP'] }))];
  assert.match(certAlerts(null, { unlisted: many })[0].text, /^Cleaned Natural Sesame Seeds \(ISO 22000\), B \(GMP\), C \(GMP\) and 2 more\. .*the agriculture and the packaging team/);
  assert.deepEqual(certAlerts([], { unlisted: [] }), []);
  assert.match(read('src/scripts/admin/setup.js'), /certAlerts\(setup\.certs, \{ unlisted: setup\.unlisted \}\)/);
  assert.match(read('src/scripts/team/manager/dashboard.js'), /certAlerts\(certs, \{ forManager: true, unlisted \}\)/);
  for (const [f, id] of [['agri-products.js', 'productCerts'], ['pack-products.js', 'packCerts']]) assert.ok(read(`src/scripts/team/${f}`).includes(`unlistedCerts($('#${id}')`), `${f} tells its team`);
});

test('no page types a certificate as fixed text: each such line asks the rule, and leaves the page between builds too', () => {
  // the one place the words stand, and it is filtered
  assert.match(read('src/lib/company.ts'), /export const FACILITY_FACTS: Fact\[\] = FACTS\.filter\(\(f\) => holds\(/);
  assert.match(read('src/pages/agriculture.astro'), /\$\{listedCerts\.has\('ISO 22000'\) \? ' ISO 22000 certified\.' : ''\}/);
  const site = ['src/pages/index.astro', 'src/pages/agriculture.astro', 'src/pages/packaging.astro', 'src/pages/privacy.astro', 'src/pages/404.astro', 'src/pages/agriculture/[slug].astro', 'src/pages/packaging/[slug].astro', 'src/lib/seo.ts', 'src/lib/llms.ts',
    ...fs.readdirSync(new URL('../src/components/site/', import.meta.url)).map((f) => `src/components/site/${f}`)];
  for (const f of site) {
    const text = read(f).replace(/\{listedCerts\.has\('ISO 22000'\)[^}]*\}/g, '').replace(/^\s*(\/\/|\*|<!--).*$/gm, '').replace(/ \/\/ .*$/gm, '');
    assert.deepEqual(certsNamed(text), [], `${f} names a certificate as fixed text`);
  }
  assert.match(read('src/lib/site-data.ts'), /export const products = \(withIds\(read<Product\[\]>\('products\.json', \[\]\)\) as Product\[\]\)\.map\(\(p\) => withoutLapsed\(p, listedCerts\)/);
  assert.match(read('src/lib/site-data.ts'), /withoutLapsed\(withoutPrices\(normalise\(raw\)\), listedCerts\)/);
  // the mark, and the script that acts on it, on both kinds of page
  for (const f of ['src/pages/index.astro', 'src/pages/agriculture.astro']) assert.match(read(f), /data-cert-claim=\{f\.claim\}/, f);
  assert.match(read('src/components/site/ProductPage.astro'), /<li data-cert-claim=\{certsNamed\(s\)\.join\('\|'\) \|\| null\}>/);
  assert.match(read('src/scripts/home.js'), /import '\.\/cert-claims\.js'/);
  assert.match(read('src/scripts/certs.js'), /from '\.\/cert-claims\.js'/);
});

test('in the browser: a marked line stays while its certificate stands, and goes when it does not', async () => {
  const el = (claim) => ({ dataset: { certClaim: claim }, gone: false, remove() { this.gone = true; } });
  const lines = { iso: el('ISO 22000'), both: el('ISO 22000|GMP'), haccp: el('HACCP') };
  // the script itself, with the two shared helpers it uses swapped for stand-ins
  const source = read('src/scripts/cert-claims.js').replace(/^import \{ \$\$, getJSON \} from '\.\/common\.js';\n/m, () => 'const { $$, getJSON } = globalThis.__stub;\n')
    .replace("'../../lib/cert-claims.js'", JSON.stringify(new URL('../lib/cert-claims.js', import.meta.url).href));
  assert.ok(source.includes('__stub'), 'the import was swapped for the stand-in');
  const answer = [{ name: 'ISO 22000:2018', status: 'no-proof' }, { name: 'GMP Certified', status: 'expired' }, { name: 'HACCP', status: 'hidden' }];
  let asked = 0;
  globalThis.__stub = { $$: (sel) => { assert.equal(sel, '[data-cert-claim]'); return Object.values(lines); }, getJSON: async (u) => { asked++; assert.equal(u, '/api/certifications'); return answer; } };
  try {
    const m = await import(`data:text/javascript,${encodeURIComponent(source)}`);
    await m.certifications(); await new Promise((r) => setTimeout(r, 5));
    assert.equal(asked, 1, 'one request for the whole page');
    assert.deepEqual([lines.iso.gone, lines.both.gone, lines.haccp.gone], [false, true, true]);
  } finally { delete globalThis.__stub; }
});
