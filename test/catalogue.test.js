// The packaging catalogue: families, per-product sizes, minimum orders set by the
// packaging team, quote bundles checked against those minimums, routing of
// packaging enquiries, and the boot-time merge that brings new catalogue
// products to a live data folder. Runs the real app on a temporary DATA_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import './first-password.js'; // accounts made here have chosen their own password (SX-9)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

for (const key of ['NODE_ENV', 'PORT', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM_NAME', 'RECIPIENT_EMAIL', 'CORS_ORIGINS', 'SITE_URL']) process.env[key] = '';
process.env.NODE_ENV = 'test';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-cat-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.EMAIL_CONFIG_PATH = path.join(tmp, 'email-config.json');
process.env.INTEGRATIONS_CONFIG_PATH = path.join(tmp, 'integrations-config.json');
process.env.JWT_SECRET = 'test_secret_that_is_at_least_32_chars_long';
process.env.ADMIN_PASSWORD = 'test_admin_password_123';
process.env.ADMIN_LOGIN_RATE_PER_MIN = '1000';
process.env.GENERAL_RATE_PER_MIN = '1000';
process.env.INQUIRY_RATE_PER_MIN = '1000';

const { app } = await import('../server.js');
const { normalise, checkBundle, minimumFor, units, FAMILIES } = await import('../lib/packaging-rules.js');
const { mergeSeedCatalogue } = await import('../lib/packaging.js');

let server, base;
const UA = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36';
test.before(async () => { await new Promise((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => { server?.close(); });

const req = (method, p, { token, body } = {}) => fetch(base + p, {
  method,
  headers: { 'User-Agent': UA, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
  body: body !== undefined ? JSON.stringify(body) : undefined,
});
const json = async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
const adminToken = async () => (await (await req('POST', '/api/admin/login', { body: { password: process.env.ADMIN_PASSWORD } })).json()).token;
async function member(admin, { name, email, role }) {
  const password = 'member-password-123';
  const r = await req('POST', '/api/admin/team', { token: admin, body: { member: { name, email, role, password } } });
  assert.equal(r.status, 200, JSON.stringify(await json(r.clone())));
  return (await (await req('POST', '/api/team/login', { body: { email, password } })).json()).token;
}
const inquiries = () => JSON.parse(fs.readFileSync(path.join(tmp, 'inquiries.json'), 'utf8'));
const send = (extra) => req('POST', '/api/inquiry', { body: { name: 'Test Buyer', email: 'buyer@example.com', message: 'A price for these, please.', ...extra } });

test('older records read as bags with the studio sizes; minimum parsed from the old text', () => {
  const p = normalise({ id: 'x', name: 'Old bag', moq: '5,000 bags' });
  assert.equal(p.family, 'bags');
  assert.deepEqual(p.sizes.map((s) => s.id), ['small', 'medium', 'large']);
  assert.equal(p.minOrder, 5000);
  // a product saved with an empty size list keeps it empty (no sizes offered)
  assert.deepEqual(normalise({ id: 'y', name: 'Box', family: 'food', sizes: [] }).sizes, []);
  // unknown family falls back, bad numbers are dropped
  assert.equal(normalise({ id: 'z', name: 'Z', family: 'rockets' }).family, 'bags');
  // print colours: blank is "not set", 0 is "plain" (they must not be confused)
  for (const blank of [null, undefined, '']) assert.equal(normalise({ id: 'c', name: 'C', printColours: blank }).printColours, null, `printColours ${blank}`);
  assert.equal(normalise({ id: 'c', name: 'C', printColours: 0 }).printColours, 0);
  assert.equal(normalise({ id: 'c', name: 'C', printColours: '3' }).printColours, 3);
  assert.equal(normalise({ id: 'c', name: 'C', printColours: 9 }).printColours, null);
  assert.equal(units('12,000'), 12000);
  for (const bad of ['', '0', '-5', '1.5', 'many', 20_000_000]) assert.equal(units(bad), null, `units(${bad})`);
});

test('a size minimum wins over the product minimum', () => {
  const p = normalise({ id: 'a', name: 'A', minOrder: 1000, sizes: [{ id: 's', label: 'Small', minOrder: 5000 }, { id: 'm', label: 'Medium' }] });
  assert.equal(minimumFor(p, 's'), 5000);
  assert.equal(minimumFor(p, 'm'), 1000);
});

test('bundle check: below minimum, unknown product, duplicate line, missing size, hidden product', () => {
  const cat = [
    normalise({ id: 'a', name: 'Pizza boxes', family: 'food', minOrder: 2000, sizes: [{ id: 'l', label: 'Large' }] }),
    normalise({ id: 'b', name: 'Medical packets', family: 'medical', sizes: [] }),
    normalise({ id: 'h', name: 'Hidden', family: 'food', site: false, sizes: [] }),
  ];
  assert.equal(checkBundle([{ productId: 'a', sizeId: 'l', qty: 1999 }], cat).code, 'below_minimum');
  assert.match(checkBundle([{ productId: 'a', sizeId: 'l', qty: 1999 }], cat).error, /minimum order for Pizza boxes, Large is 2,000/);
  assert.ok(checkBundle([{ productId: 'zzz', qty: 5 }], cat).error);
  assert.ok(checkBundle([{ productId: 'h', qty: 5 }], cat).error, 'products hidden from the site cannot be bundled');
  assert.match(checkBundle([{ productId: 'a', qty: 5000 }], cat).error, /Choose a size/);
  assert.match(checkBundle([{ productId: 'b', qty: 10 }, { productId: 'b', qty: 20 }], cat).error, /twice/);
  assert.ok(checkBundle([], cat).error);
  assert.ok(checkBundle('nope', cat).error);
  const ok = checkBundle([{ productId: 'a', sizeId: 'l', qty: '2,000', colours: 2 }, { productId: 'b', qty: 300, colours: null }], cat);
  assert.deepEqual(ok.items.map((i) => [i.name, i.size, i.qty, i.colours]), [['Pizza boxes', 'Large', 2000, 2], ['Medical packets', '', 300, null]], 'colours null stays "to discuss", not plain');
  assert.equal(checkBundle([{ productId: 'b', qty: 300, colours: 0 }], cat).items[0].colours, 0, 'plain is kept');
});

test('the catalogue API groups products and gives the new fields', async () => {
  const list = await json(await req('GET', '/api/packaging-products'));
  const fams = new Set(list.map((p) => p.family));
  for (const f of FAMILIES) assert.ok(fams.has(f.id), `family ${f.id} has products`);
  for (const id of ['pk_sos', 'pk_vbottom', 'pk_bakery', 'pk_pizza', 'pk_burger', 'pk_medical', 'pk_foil']) assert.ok(list.some((p) => p.id === id), id);
  const flat = list.find((p) => p.id === 'pk_flat');
  assert.deepEqual(flat.sizes.map((s) => s.id), ['small', 'medium', 'large'], 'the existing bags keep their three sizes');
  assert.ok('minOrder' in flat && 'printColours' in flat);
});

test('the packaging team sets minimums; the agriculture team cannot', async () => {
  const admin = await adminToken();
  const pack = await member(admin, { name: 'Dawit', email: 'dawit.cat@example.com', role: 'pack' });
  const agri = await member(admin, { name: 'Hana', email: 'hana.cat@example.com', role: 'agri' });
  const url = '/api/team/packaging-products/pk_pizza/minimums';
  assert.equal((await req('POST', url, { body: { minOrder: 10 } })).status, 401);
  assert.equal((await req('POST', url, { token: agri, body: { minOrder: 10 } })).status, 403);
  assert.equal((await req('POST', url, { token: pack, body: { minOrder: 'lots' } })).status, 400);
  const r = await req('POST', url, { token: pack, body: { minOrder: '2,000', sizes: { large: 5000 } } });
  const data = await json(r);
  assert.equal(r.status, 200, JSON.stringify(data));
  assert.equal(data.product.minOrder, 2000);
  assert.equal(data.product.sizes.find((s) => s.id === 'large').minOrder, 5000);
  assert.equal(data.product.sizes.find((s) => s.id === 'small').minOrder, null);
  // only the minimums changed
  const stored = JSON.parse(fs.readFileSync(path.join(tmp, 'packaging-products.json'), 'utf8')).find((p) => p.id === 'pk_pizza');
  assert.equal(stored.name, 'Pizza boxes');
  assert.equal(stored.description.startsWith('Folding pizza boxes'), true);
  // the administrator no longer edits the catalogue; the team clears it again
  assert.equal((await req('POST', url, { token: admin, body: { minOrder: '' } })).status, 403);
  const c = await json(await req('POST', url, { token: pack, body: { minOrder: '' } }));
  assert.equal(c.product.minOrder, null);
  await req('POST', url, { token: pack, body: { minOrder: 2000 } });
});

test('prices and lead time: set by the packaging team, the price for the team only (WO-21), and kept when the product form saves', async () => {
  const { priceFor, pricePer1000, leadDays } = await import('../lib/packaging-rules.js');
  // self-check of the readers
  assert.equal(pricePer1000('1,250.555'), 1250.56);
  assert.equal(pricePer1000(''), null);
  for (const bad of ['0', '-3', 'cheap', 20_000_000]) assert.ok(Number.isNaN(pricePer1000(bad)), `price ${bad}`);
  assert.equal(leadDays('15'), 15);
  for (const bad of ['0', '1.5', '400', 'soon']) assert.ok(Number.isNaN(leadDays(bad)), `days ${bad}`);
  const p0 = normalise({ id: 'p', name: 'P', family: 'food', pricePer1000: 900, sizes: [{ id: 's', label: 'Small', pricePer1000: 700 }, { id: 'l', label: 'Large' }] });
  assert.equal(priceFor(p0, 's'), 700, 'a size price wins');
  assert.equal(priceFor(p0, 'l'), 900, 'the product price covers sizes without one');

  const admin = await adminToken();
  const pack = await member(admin, { name: 'Dawit', email: 'dawit.price@example.com', role: 'pack' });
  const agri = await member(admin, { name: 'Hana', email: 'hana.price@example.com', role: 'agri' });
  const url = '/api/team/packaging-products/pk_pizza/minimums';
  assert.equal((await req('POST', url, { token: agri, body: { leadTimeDays: 10 } })).status, 403, 'only the packaging team');
  assert.equal((await req('POST', url, { token: pack, body: { prices: { small: '-5' } } })).status, 400);
  assert.equal((await req('POST', url, { token: pack, body: { pricePer1000: 'cheap' } })).status, 400);
  assert.equal((await req('POST', url, { token: pack, body: { leadTimeDays: '0' } })).status, 400);
  const r = await json(await req('POST', url, { token: pack, body: { prices: { small: '1,250.50', large: 2000 }, leadTimeDays: 15 } }));
  assert.equal(r.product.sizes.find((s) => s.id === 'small').pricePer1000, 1250.5);
  assert.equal(r.product.sizes.find((s) => s.id === 'medium').pricePer1000, null);
  assert.equal(r.product.leadTimeDays, 15);
  assert.equal(r.product.minOrder, 2000, 'a field not sent keeps its value');
  // public: the lead time, never the price (owner, 20 Dec 2026, WO-21); the team still gets it
  const pub = (await json(await req('GET', '/api/packaging-products'))).find((p) => p.id === 'pk_pizza');
  assert.equal(pub.leadTimeDays, 15);
  assert.equal(pub.sizes.find((s) => s.id === 'large').pricePer1000, undefined);
  assert.equal('pricePer1000' in pub || 'priceConfirmed' in pub, false);
  const team = (await json(await req('GET', '/api/packaging-products?scope=team', { token: pack }))).find((p) => p.id === 'pk_pizza');
  assert.equal(team.sizes.find((s) => s.id === 'large').pricePer1000, 2000);
  assert.ok(team.priceConfirmed, 'a price the team sets is dated');
  // the product form sends sizes without prices: the prices stay
  const full = (await json(await req('GET', '/api/packaging-products?scope=all', { token: pack }))).find((p) => p.id === 'pk_pizza');
  const sizes = full.sizes.map(({ pricePer1000: _, ...s }) => s);
  const saved = await req('POST', '/api/team/packaging-products', { token: pack, body: { product: { ...full, sizes, description: `${full.description}` } } });
  assert.equal(saved.status, 200, JSON.stringify(await json(saved.clone())));
  const after = JSON.parse(fs.readFileSync(path.join(tmp, 'packaging-products.json'), 'utf8')).find((p) => p.id === 'pk_pizza');
  assert.equal(after.sizes.find((s) => s.id === 'small').pricePer1000, 1250.5, 'kept through a product save');
  assert.equal(after.leadTimeDays, 15);
  // cleared again
  const c = await json(await req('POST', url, { token: pack, body: { prices: { small: '', large: '' }, leadTimeDays: '' } }));
  assert.equal(c.product.sizes.find((s) => s.id === 'small').pricePer1000, null);
  assert.equal(c.product.leadTimeDays, null);
});

test('the packaging team sets a 3D shape and board; the page gets them, nothing else may', async () => {
  const admin = await adminToken();
  const pack = await member(admin, { name: 'Selam', email: 'selam.box@example.com', role: 'pack' });
  const full = (await json(await req('GET', '/api/packaging-products?scope=all', { token: pack }))).find((p) => p.id === 'pk_pizza');
  assert.equal(full.shape3d, null, 'none until the team chooses');
  assert.equal(full.board3d, 'kraft');
  const save = (extra) => req('POST', '/api/team/packaging-products', { token: pack, body: { product: { ...full, ...extra } } });
  assert.equal((await save({ shape3d: 'rocket' })).status, 400, 'an unknown style is refused');
  assert.equal((await save({ board3d: 'gold' })).status, 400, 'an unknown board is refused');
  const r = await save({ shape3d: 'mailer', board3d: 'both' });
  assert.equal(r.status, 200, JSON.stringify(await json(r.clone())));
  // the public catalogue carries the shape only while both 3D switches are on (box packaging-3d)
  assert.equal((await json(await req('GET', '/api/packaging-products'))).find((p) => p.id === 'pk_pizza').shape3d, null, 'switches off: no 3D in public');
  const mgr = await member(admin, { name: 'Mesfin', email: 'mesfin.box@example.com', role: 'manager' });
  for (const token of [pack, mgr]) assert.equal((await req('POST', '/api/team/packaging-3d', { token, body: { on: true } })).status, 200);
  const pub = (await json(await req('GET', '/api/packaging-products'))).find((p) => p.id === 'pk_pizza');
  assert.equal(pub.shape3d, 'mailer');
  assert.equal(pub.board3d, 'both');
  // a save without the fields keeps them; None clears the style
  assert.equal((await save({ shape3d: undefined, board3d: undefined })).status, 200);
  assert.equal((await json(await req('GET', '/api/packaging-products'))).find((p) => p.id === 'pk_pizza').shape3d, 'mailer');
  assert.equal((await save({ shape3d: '' })).status, 200);
  assert.equal((await json(await req('GET', '/api/packaging-products'))).find((p) => p.id === 'pk_pizza').shape3d, null);
});

test('the teams import their facts from a spreadsheet: previewed, then saved whole or not at all', async () => {
  const admin = await adminToken();
  const pack = await member(admin, { name: 'Yonas', email: 'yonas.sheet@example.com', role: 'pack' });
  const agri = await member(admin, { name: 'Meron', email: 'meron.sheet@example.com', role: 'agri' });
  const { toCsv, parseCsv } = await import('../lib/facts-csv.js');
  assert.equal((await req('GET', '/api/team/packaging-products/facts.csv', { token: agri })).status, 403, "packaging facts are the packaging team's");
  assert.equal((await req('GET', '/api/products/facts.csv', { token: pack })).status, 403, "agriculture facts are the agriculture team's");
  const dl = await req('GET', '/api/team/packaging-products/facts.csv', { token: pack });
  assert.equal(dl.status, 200);
  assert.match(dl.headers.get('content-type'), /text\/csv/);
  const rows = parseCsv(await dl.text());
  const fries = rows.findIndex((r) => r[0] === 'pk_fries' && r[2] === '');
  rows[fries][9] = '900';
  const csv = toCsv(rows);
  const stored = () => JSON.parse(fs.readFileSync(path.join(tmp, 'packaging-products.json'), 'utf8')).find((p) => p.id === 'pk_fries');
  const preview = await json(await req('POST', '/api/team/packaging-products/facts', { token: pack, body: { csv } }));
  assert.equal(preview.applied, false);
  assert.deepEqual(preview.changes.map((c) => [c.field, c.to]), [['Price per 1,000', 900]]);
  assert.notEqual(stored().pricePer1000, 900, 'a preview saves nothing');
  const bad = parseCsv(csv); bad[fries][8] = 'lots';
  const refused = await json(await req('POST', '/api/team/packaging-products/facts', { token: pack, body: { csv: toCsv(bad), apply: true } }));
  assert.equal(refused.applied, false);
  assert.ok(refused.errors.length);
  assert.notEqual(stored().pricePer1000, 900, 'a file with a bad row saves nothing at all');
  const saved = await json(await req('POST', '/api/team/packaging-products/facts', { token: pack, body: { csv, apply: true } }));
  assert.equal(saved.applied, true);
  assert.equal(stored().pricePer1000, 900);
  assert.equal((await json(await req('GET', '/api/packaging-products'))).find((p) => p.id === 'pk_fries').pricePer1000, undefined, 'the website never shows it (WO-21)');
  assert.equal((await json(await req('GET', '/api/packaging-products?scope=team', { token: pack }))).find((p) => p.id === 'pk_fries').pricePer1000, 900, 'the team has it at once, for its quotes');
  // agriculture
  const arows = parseCsv(await (await req('GET', '/api/products/facts.csv', { token: agri })).text());
  arows[1][arows[0].indexOf('HS code')] = '1207.40';
  const a = await json(await req('POST', '/api/products/facts', { token: agri, body: { csv: toCsv(arows), apply: true } }));
  assert.equal(a.applied, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'products.json'), 'utf8')).find((p) => p.id === arows[1][0]).spec.hsCode, '1207.40');
});

test('a bundle under the minimum is refused by the server, and nothing is saved', async () => {
  const before = fs.existsSync(path.join(tmp, 'inquiries.json')) ? inquiries().length : 0;
  const r = await send({ product: 'Packaging', line: 'pack', bundle: [{ productId: 'pk_pizza', sizeId: 'small', qty: 500 }] });
  const data = await json(r);
  assert.equal(r.status, 400);
  assert.equal(data.code, 'below_minimum');
  assert.equal(data.min, 2000);
  const after = fs.existsSync(path.join(tmp, 'inquiries.json')) ? inquiries().length : 0;
  assert.equal(after, before);
});

test('a valid bundle is saved on the lead and routed to the packaging team', async () => {
  const r = await send({ product: 'Packaging', line: 'pack', bundle: JSON.stringify([
    { productId: 'pk_pizza', sizeId: 'large', qty: 6000, colours: 2 },
    { productId: 'pk_foil', sizeId: 'medium', qty: 1500 },
  ]) });
  assert.ok([200, 500].includes(r.status), String(r.status)); // 500 = no mail account in tests; the lead is still saved
  const lead = inquiries()[0];
  assert.equal(lead.line, 'pack');
  assert.deepEqual(lead.bundle.map((b) => [b.productId, b.size, b.qty]), [['pk_pizza', 'Large', 6000], ['pk_foil', 'Medium', 1500]]);
});

test('a measurement that is not one is refused with its size named; a decimal comma is read', async () => {
  const admin = await adminToken();
  const pack = await member(admin, { name: 'Tigist', email: 'tigist.sizes@example.com', role: 'pack' });
  const save = (sizes) => req('POST', '/api/team/packaging-products', { token: pack, body: { product: { name: 'Size check box', description: 'Checks sizes', family: 'food', sizes } } });
  for (const bad of [600, 0, -2, 'wide', '1e9']) {
    const r = await save([{ label: 'Small', w: 20, d: 20, h: 5 }, { label: 'Odd', w: 20, d: 20, h: bad }]);
    assert.equal(r.status, 400, `height ${bad} refused`);
    assert.match((await json(r)).error, /Odd/, 'the size is named');
  }
  const r = await save([{ label: 'Small', w: '20,5', d: ' 12 ', h: '' }]);
  assert.equal(r.status, 200);
  const s = (await json(r)).product.sizes[0];
  assert.deepEqual([s.w, s.d, s.h], [20.5, 12, null], 'a decimal comma is read; blank stays blank');
});

test('a studio design keeps only a known view and board (3D box or photo)', async () => {
  const sent = async (design) => {
    const r = await send({ product: 'Pizza boxes', line: 'pack', name: `Design ${design.view}`, design: JSON.stringify({ template: 'pk_pizza', templateName: 'Pizza boxes', ...design }) });
    assert.ok([200, 500].includes(r.status), String(r.status));
    return inquiries()[0].design;
  };
  const ok = await sent({ view: '3d', board: 'white' });
  assert.equal(ok.view, '3d');
  assert.equal(ok.board, 'white');
  const odd = await sent({ view: 'hologram', board: '<b>gold</b>' });
  assert.equal(odd.view, 'photo', 'an unknown view is read as the photo mockup');
  assert.equal(odd.board, '', 'an unknown board never reaches the team inbox');
  const photo = await sent({ view: 'photo', board: 'kraft' });
  assert.equal(photo.board, '', 'a board only goes with a 3D design');
});

test('a saved request is reported as received even when no mail can be sent', async () => {
  const r = await send({ product: 'Pizza boxes', name: 'No Mail Buyer' });
  const data = await json(r);
  assert.equal(r.status, 200, JSON.stringify(data));
  assert.equal(data.saved, true);
  assert.equal(data.emailed, false);
  const lead = inquiries()[0];
  assert.equal(lead.name, 'No Mail Buyer');
  assert.equal(lead.emailed, false, 'the lead stays flagged as not emailed for the admin');
});

test('packaging products without "bag" in the name still go to the packaging team', async () => {
  for (const product of ['Pizza boxes', 'Aluminium foil bags', 'Medical packets']) {
    await send({ product });
    assert.equal(inquiries()[0].line, 'pack', product);
  }
  await send({ product: 'Sesame seeds' });
  assert.equal(inquiries()[0].line, 'agri');
});

test('boot merge: new catalogue products reach a live folder once; deleted ones stay deleted', () => {
  const live = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-live-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-repo-'));
  const io = {
    readJsonFile: (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } },
    writeJsonFile: (f, v) => { fs.writeFileSync(f, JSON.stringify(v)); return true; },
  };
  const write = (dir, list) => fs.writeFileSync(path.join(dir, 'packaging-products.json'), JSON.stringify(list));
  const ids = () => io.readJsonFile(path.join(live, 'packaging-products.json'), []).map((p) => p.id);
  // a live site from before: the admin deleted the twisted bag and renamed the flat one
  write(live, [{ id: 'pk_flat', name: 'Renamed by admin' }, { id: 'pk_wide', name: 'Wide' }]);
  write(repo, [{ id: 'pk_flat', name: 'Flat' }, { id: 'pk_wide', name: 'Wide' }, { id: 'pk_twisted', name: 'Twisted' }, { id: 'pk_pizza', name: 'Pizza boxes' }]);
  assert.deepEqual(mergeSeedCatalogue(live, repo, io), ['pk_pizza']);
  assert.deepEqual(ids(), ['pk_flat', 'pk_wide', 'pk_pizza'], 'the deleted first-seed bag is not brought back');
  assert.equal(io.readJsonFile(path.join(live, 'packaging-products.json'))[0].name, 'Renamed by admin', 'existing products are untouched');
  // the admin deletes the new one: a later boot does not re-add it
  write(live, [{ id: 'pk_flat', name: 'Renamed by admin' }, { id: 'pk_wide', name: 'Wide' }]);
  assert.deepEqual(mergeSeedCatalogue(live, repo, io), []);
  assert.deepEqual(ids(), ['pk_flat', 'pk_wide']);
  // a product added to the repo later still arrives
  write(repo, [{ id: 'pk_flat' }, { id: 'pk_pizza' }, { id: 'pk_foil', name: 'Foil' }]);
  assert.deepEqual(mergeSeedCatalogue(live, repo, io), ['pk_foil']);

  // a photo added to a repo product reaches a live product without one, once;
  // everything else about the live product stays as the admin left it
  const quad = [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]];
  write(live, [{ id: 'pk_twisted', name: 'Renamed twisted', image: null, minOrder: 5000 }]);
  write(repo, [{ id: 'pk_twisted', name: 'Twisted', image: '/images/packaging/products/t.webp', width: 1000, height: 1500, quad, safeTop: 0.04 }]);
  assert.deepEqual(mergeSeedCatalogue(live, repo, io), ['pk_twisted (photo)']);
  const t = io.readJsonFile(path.join(live, 'packaging-products.json'))[0];
  assert.equal(t.image, '/images/packaging/products/t.webp');
  assert.deepEqual(t.quad, quad);
  assert.equal(t.name, 'Renamed twisted', 'the name the admin chose is kept');
  assert.equal(t.minOrder, 5000, 'the minimum the team set is kept');
  // the admin removes the photo: it is not put back
  write(live, [{ ...t, image: null, quad: null }]);
  assert.deepEqual(mergeSeedCatalogue(live, repo, io), []);
  assert.equal(io.readJsonFile(path.join(live, 'packaging-products.json'))[0].image, null);
  // a shipped stock photo is upgraded to its new version, with its new print corners
  const q2 = [[0.2, 0.3], [0.8, 0.3], [0.8, 0.8], [0.2, 0.8]];
  write(live, [{ id: 'pk_flat', name: 'Flat', image: '/images/packaging/products/flat.webp', width: 1400, height: 1983, quad }]);
  write(repo, [{ id: 'pk_flat', image: '/images/packaging/products/flat-v2.webp', width: 1200, height: 1500, quad: q2 }]);
  assert.deepEqual(mergeSeedCatalogue(live, repo, io), ['pk_flat (photo)']);
  const f2 = io.readJsonFile(path.join(live, 'packaging-products.json'))[0];
  assert.deepEqual([f2.image, f2.width, f2.height, f2.quad], ['/images/packaging/products/flat-v2.webp', 1200, 1500, q2]);
  // a print area corrected in the repo reaches a live product still on its shipped corners, once
  const old = [[0.15, 0.34], [0.85, 0.34], [0.85, 0.86], [0.15, 0.86]], fixed = [[0.2, 0.48], [0.8, 0.48], [0.78, 0.83], [0.22, 0.83]];
  write(live, [{ id: 'pk_fries', image: '/images/packaging/products/fries.webp', quad: old }]);
  write(repo, [{ id: 'pk_fries', image: '/images/packaging/products/fries.webp', quad: fixed, quadWas: [old] }]);
  assert.deepEqual(mergeSeedCatalogue(live, repo, io), ['pk_fries (print area)']);
  assert.deepEqual(io.readJsonFile(path.join(live, 'packaging-products.json'))[0].quad, fixed);
  assert.deepEqual(mergeSeedCatalogue(live, repo, io), [], 'nothing to do the second time');
  // corners the team moved themselves are kept
  const theirs = [[0.21, 0.5], [0.79, 0.5], [0.77, 0.82], [0.23, 0.82]];
  write(live, [{ id: 'pk_fries', image: '/images/packaging/products/fries.webp', quad: theirs }]);
  assert.deepEqual(mergeSeedCatalogue(live, repo, io), []);
  assert.deepEqual(io.readJsonFile(path.join(live, 'packaging-products.json'))[0].quad, theirs);
  // a shipped photo withdrawn from the repo is removed from a live product still showing it
  write(live, [{ id: 'pk_sos', name: 'Square', image: '/images/packaging/products/sos-v2.webp', width: 1200, height: 1500, quad, minOrder: 3000 }]);
  write(repo, [{ id: 'pk_sos', image: null, quad: null, imageWas: ['/images/packaging/products/sos-v2.webp'] }]);
  assert.deepEqual(mergeSeedCatalogue(live, repo, io), ['pk_sos (photo removed)']);
  const s2 = io.readJsonFile(path.join(live, 'packaging-products.json'))[0];
  assert.deepEqual([s2.image, s2.quad, s2.name, s2.minOrder], [null, null, 'Square', 3000], 'only the photo goes');
  // a photo the team uploaded in its place is theirs
  write(live, [{ id: 'pk_sos', image: '/uploads/packaging/theirs-cutout-1.webp', quad }]);
  assert.deepEqual(mergeSeedCatalogue(live, repo, io), []);
  assert.equal(io.readJsonFile(path.join(live, 'packaging-products.json'))[0].image, '/uploads/packaging/theirs-cutout-1.webp');
  // a live product that has its own photo is never touched
  write(live, [{ id: 'pk_twisted', image: '/uploads/packaging/own.webp' }]);
  write(repo, [{ id: 'pk_twisted', image: '/images/packaging/products/new.webp', quad }]);
  assert.deepEqual(mergeSeedCatalogue(live, repo, io), []);
  assert.equal(io.readJsonFile(path.join(live, 'packaging-products.json'))[0].image, '/uploads/packaging/own.webp');
});
