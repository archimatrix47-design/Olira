// The link maker of WO-17: a tagged link is counted under the name it was given, leads to a page
// that is there, and its QR code, made in the page, reads back as that link.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PLACES, campaignTag, linkPages, taggedLink, sourceName, campaignKey } from '../lib/came-from.js';
import { productPages } from '../lib/product-paths.js';
import { qrRows, drawQr } from '../src/scripts/team/qr.js';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r/g, '');
const PACK = [{ id: 'pk_pizza', name: 'Pizza boxes' }, { id: 'pk_flat', name: 'Flat handle bags' }, { id: 'pk_old', name: 'Hidden bags', site: false }];
const AGRI = [{ id: 'premium-spices', name: 'Premium Spices' }];

test('a name becomes one the address can hold and the counter keeps', () => {
  for (const [typed, tag] of [['Paper bags, January', 'paper-bags-january'], ['  Café & Tea  ', 'cafe-and-tea'], ['x'.repeat(90), 'x'.repeat(40)], ['a'.repeat(39) + ' b', 'a'.repeat(39)], ['\u12c8\u1228\u1240\u1275', ''], ['<b>&utm_source=x', 'b-and-utm-source-x'], ['', '']]) assert.equal(campaignTag(typed), tag, typed);
  const clean = read('lib/analytics.js').match(/const cleanTag = (.*);\n/)[1];
  const cleanTag = Function(`return ${clean}`)();
  for (const p of PLACES) for (const t of [p.source, p.medium, campaignTag(p.label)]) assert.equal(cleanTag(t), t, `${t} is counted as it was made`);
  assert.equal(new Set(PLACES.map((p) => `${p.source}/${p.medium}`)).size, PLACES.length, 'two places are never counted as one');
});

test('the link: a page that is there, tagged; nothing while something is missing', () => {
  const link = taggedLink({ base: 'https://oliraagroindustry.com', path: '/packaging/', place: 'telegram', name: 'Paper bags, January' });
  assert.equal(link, 'https://oliraagroindustry.com/packaging/?utm_source=telegram&utm_medium=post&utm_campaign=paper-bags-january');
  for (const o of [{ name: '' }, { name: '!!' }, { place: 'nowhere' }, { path: '' }, { base: '' }]) assert.equal(taggedLink({ base: 'https://x.example', path: '/', place: 'print', name: 'card', ...o }), null, JSON.stringify(o));
  assert.equal(sourceName('telegram'), 'Telegram');
  const u = new URL(link), key = campaignKey({ source: u.searchParams.get('utm_source'), medium: u.searchParams.get('utm_medium'), campaign: u.searchParams.get('utm_campaign') });
  assert.equal(key, 'telegram / post / paper-bags-january');
  assert.deepEqual(linkPages('pack', PACK, AGRI).map((p) => p.label), ['Packaging page', 'Flat handle bags', 'Pizza boxes'], 'a team links to its own line, and to no hidden product');
  assert.deepEqual(linkPages('agri', PACK, AGRI).map((p) => p.path), ['/agriculture/', '/agriculture/premium-spices/']);
  assert.deepEqual(linkPages(null, PACK, AGRI).map((p) => p.path), ['/', '/agriculture/', '/agriculture/premium-spices/', '/packaging/', '/packaging/flat-handle-bags/', '/packaging/pizza-boxes/']);
  const pages = productPages(PACK, AGRI);
  for (const p of linkPages(null, PACK, AGRI)) if (p.path.split('/').length > 3) assert.equal(pages.at(p.path)?.name, p.label, `${p.path} is that product's page`);
});

/* ---------- the QR code, read back by a reader written apart from the package that draws it ---------- */

const ECC = { 1: { M: [10, 1] }, 2: { M: [16, 1] }, 3: { M: [26, 1] }, 4: { M: [18, 2] }, 5: { M: [24, 2] }, 6: { M: [16, 4] }, 7: { M: [18, 4] }, 8: { M: [22, 4] }, 9: { M: [22, 5] }, 10: { M: [26, 5] }, 11: { M: [30, 5] }, 12: { M: [22, 8] } }; // error-correction bytes a block, blocks (level M, ISO 18004 table 9)
const ALIGN = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50], 11: [6, 30, 54], 12: [6, 32, 58] };
const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => ((x * y) % 2) + ((x * y) % 3), (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2];
const gf = (a, b) => { let r = 0; for (; b; b >>= 1) { if (b & 1) r ^= a; a = (a << 1) ^ (a & 128 ? 0x11d : 0); } return r; };
function readQr(rows) {
  const quiet = rows.findIndex((r) => r.some(Boolean)), n = rows.length - 2 * quiet, at = (x, y) => (rows[y + quiet][x + quiet] ? 1 : 0), v = (n - 17) / 4;
  assert.ok(ECC[v], `version ${v}`);
  const fixed = (x, y) => (x < 9 && y < 9) || (x >= n - 8 && y < 9) || (x < 9 && y >= n - 8) || x === 6 || y === 6 || (v >= 7 && ((x >= n - 11 && y < 6) || (y >= n - 11 && x < 6)))
    || ALIGN[v].some((cy) => ALIGN[v].some((cx) => Math.abs(cx - x) < 3 && Math.abs(cy - y) < 3 && !((cx === 6 && cy === 6) || (cx === 6 && cy === n - 7) || (cx === n - 7 && cy === 6))));
  let format = 0; // beside the top left corner, the highest bit first
  for (const [x, y] of [[0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8], [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0]]) format = (format << 1) | at(x, y);
  format ^= 0x5412;
  assert.equal(format >> 13, 0, 'level M');
  const mask = MASKS[(format >> 10) & 7], bits = [];
  for (let right = n - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right = 5;
    for (let i = 0; i < n; i++) for (const x of [right, right - 1]) { const y = up ? n - 1 - i : i; if (!fixed(x, y)) bits.push(at(x, y) ^ (mask(x, y) === 0 ? 1 : 0)); }
  }
  const bytes = Array.from({ length: bits.length >> 3 }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((a, b) => (a << 1) | b, 0));
  const [ecc, count] = ECC[v].M, short = Math.floor(bytes.length / count) - ecc, longer = bytes.length % count, blocks = Array.from({ length: count }, () => []);
  let p = 0;
  for (let i = 0; i <= short; i++) for (let b = 0; b < count; b++) if (i < short || b >= count - longer) blocks[b].push(bytes[p++]);
  const data = blocks.flat();
  for (let i = 0; i < ecc; i++) for (const b of blocks) b.push(bytes[p++]);
  for (const b of blocks) for (let i = 0, root = 1; i < ecc; i++, root = gf(root, 2)) assert.equal(b.reduce((s, x) => gf(s, root) ^ x, 0), 0, 'the error correction adds up');
  let bit = 0; const all = data.flatMap((d) => Array.from({ length: 8 }, (_, i) => (d >> (7 - i)) & 1)), take = (k) => { let r = 0; while (k--) r = (r << 1) | all[bit++]; return r; };
  assert.equal(take(4), 4, 'bytes');
  return Buffer.from(Array.from({ length: take(v < 10 ? 8 : 16) }, () => take(8))).toString('utf8');
}

test('the QR code reads back as the link, short and long, with its white edge', () => {
  const links = PLACES.flatMap((p) => ['a', 'paper-bags-january', 'x'.repeat(40)].map((name) => taggedLink({ base: 'https://oliraagroindustry.com', path: name === 'a' ? '/' : '/packaging/bakery-and-confectionery-boxes/', place: p.id, name })));
  const sizes = new Set();
  for (const link of links) { const rows = qrRows(link); sizes.add(rows.length); assert.equal(readQr(rows), link); }
  assert.ok(sizes.size > 3, 'several sizes of code were read');
  const rows = qrRows(links[0]), edge = [...rows.slice(0, 4), ...rows.slice(-4)].flat().concat(rows.flatMap((r) => [...r.slice(0, 4), ...r.slice(-4)]));
  assert.ok(!edge.some(Boolean) && rows[4][4], 'four white modules on every side');
  const drawn = []; const canvas = { getContext: () => ({ set fillStyle(v) { this.now = v; }, fillRect(...r) { drawn.push([this.now, ...r]); } }) };
  drawQr(canvas, links[0], 1200);
  const unit = Math.floor(1200 / rows.length);
  assert.deepEqual([canvas.width, canvas.height], [rows.length * unit, rows.length * unit]);
  assert.deepEqual(drawn[0], ['#ffffff', 0, 0, canvas.width, canvas.width]);
  assert.equal(drawn.length - 1, rows.flat().filter(Boolean).length);
  assert.ok(drawn.slice(1).every(([c, x, y, w, hh]) => c === '#000000' && rows[y / unit][x / unit] && w === unit && hh === unit));
});

test('no outside service: the code is made here, by one small package at an exact version', () => {
  const pkg = JSON.parse(read('package.json')), lock = JSON.parse(read('package-lock.json')).packages['node_modules/uqr'];
  assert.equal(pkg.dependencies.uqr, lock.version);
  assert.match(pkg.dependencies.uqr, /^\d+\.\d+\.\d+$/);
  assert.equal(lock.license, 'MIT'); assert.ok(!lock.hasInstallScript && !lock.dependencies);
  for (const f of ['src/scripts/team/qr.js', 'src/scripts/team/sources.js']) assert.doesNotMatch(read(f), /https?:\/\/|fetch\(|new Image/, f);
});
