// Draws the share pictures (box share-pictures, WO-16), 1200 x 630, under 150 kB each.
//
//   node scripts/share-pictures.mjs <dist>    the products of a build, from <dist>/share/pictures.json
//                                             (astro.config.mjs runs this after the pages)
//   node scripts/share-pictures.mjs --site    the three main pages and the square logo, into public/
//                                             (by hand, after changing their photos; commit the files)
//
// Made for the live server's small memory: one picture at a time, one thread, no cache of
// pixels. A picture made before is copied, not drawn again: its name holds a fingerprint of
// everything on it, and node_modules/.cache/olira-share keeps the files between builds.
// The name is drawn as outlines from the site's own font files, so every machine draws the
// same picture; a letter those files do not have is an error, never an empty box.
//
// Only what the site has: the product's photo or 3D picture, its name, the line's name and
// the logo file as it is. No drawing of packaging, no other words.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import sharp from 'sharp';
import { photoFile, SHARE_SIZE } from '../lib/share-picture.js';
import { SHARP_SAFE } from '../lib/file-safety.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const CACHE = process.env.SHARE_CACHE || path.join(ROOT, 'node_modules', '.cache', 'olira-share');
const { width: W, height: H, maxBytes: MAX } = SHARE_SIZE;
sharp.concurrency(1); sharp.cache(false);

// cream for the exports, kraft for the packaging; the stage the products stand on; the site's inks
const CREAM = '#FAF6EE', KRAFT = '#E8DCC5', STAGE = '#F3EEE6', INK = '#1D1D1F', INK_2 = '#4A4A4F';
const LINE = { agri: { name: 'Olira Agro', paper: CREAM }, pack: { name: 'Olira Packaging', paper: KRAFT } };
const LEFT = 72, PANEL = 570;

/* ---------- words, as outlines ---------- */
const fontkit = createRequire(import.meta.url)('fontkit'); // comes with pdfkit, which writes the quotes
const fontAt = (file) => fontkit.create(fs.readFileSync(path.join(ROOT, 'node_modules/@fontsource-variable/inter/files', file)));
const FILES = ['inter-latin-opsz-normal.woff2', 'inter-latin-ext-opsz-normal.woff2'].map(fontAt);
const cuts = new Map();
const inter = (weight) => { if (!cuts.has(weight)) cuts.set(weight, FILES.map((f) => f.getVariation({ wght: weight, opsz: 32 }))); return cuts.get(weight); };

/** One line of text as drawn runs: [font, text] pairs, each in the file that has its letters. */
function runs(text, weight) {
  const out = [];
  for (const ch of text) {
    const font = inter(weight).find((f) => f.hasGlyphForCodePoint(ch.codePointAt(0)));
    if (!font) throw new Error(`no letter for "${ch}" in "${text}"`);
    if (out.at(-1)?.[0] === font) out.at(-1)[1] += ch; else out.push([font, ch]);
  }
  return out;
}
const TIGHT = -0.02; // the headings' letter spacing, in em
const widthOf = (text, size, weight, spacing = TIGHT) => runs(text, weight).reduce((n, [f, t]) => { const r = f.layout(t); return n + (r.advanceWidth / f.unitsPerEm) * size + r.glyphs.length * spacing * size; }, 0);
function outline(text, x, y, size, weight, colour, spacing = TIGHT) {
  let at = x; const paths = [];
  for (const [font, t] of runs(text, weight)) {
    const s = size / font.unitsPerEm, r = font.layout(t);
    r.glyphs.forEach((g, i) => { const p = r.positions[i]; paths.push(`<path transform="translate(${(at + p.xOffset * s).toFixed(2)} ${(y - p.yOffset * s).toFixed(2)}) scale(${s.toFixed(5)} ${(-s).toFixed(5)})" d="${g.path.toSVG()}"/>`); at += p.xAdvance * s + spacing * size; });
  }
  return `<g fill="${colour}">${paths.join('')}</g>`;
}
/** The name in as few lines as fit, as large as they fit: 68 px and at most three lines, smaller for a long name. */
export function fitName(name, room, sizes = [68, 60, 52, 44, 38]) {
  for (const size of sizes) {
    const lines = [];
    for (const word of name.split(/\s+/)) {
      const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
      if (lines.length && widthOf(longer, size, 600) <= room) lines[lines.length - 1] = longer; else lines.push(word);
    }
    if (lines.length <= 3 && lines.every((l) => widthOf(l, size, 600) <= room)) return { size, lines };
  }
  throw new Error(`"${name}" does not fit`);
}
/** Logo at the top as the file is, the name and the line's name at the bottom. */
function words({ name, under, room, x = LEFT, bottom = 536 }) {
  const { size, lines } = fitName(name, room), step = size * 1.06;
  const last = under ? bottom - 64 : bottom;
  return lines.map((l, i) => outline(l, x, last - (lines.length - 1 - i) * step, size, 600, INK)).join('') + (under ? outline(under, x, bottom, 32, 400, INK_2, -0.01) : '');
}

/* ---------- pictures ---------- */
const svg = (inner, w = W, h = H) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${inner}</svg>`);
const LOGO = path.join(PUBLIC, 'logo.png');
const read = (image) => { const f = photoFile(image); if (!f) throw new Error(`${image} is not there`); return sharp(fs.readFileSync(f), SHARP_SAFE).rotate(); };

/** A picture on its place: a photo fills it, a cut-out stands whole on the stage. */
async function placed(image, box) {
  const src = read(image), { hasAlpha } = await src.metadata();
  const see = hasAlpha && !(await sharp(fs.readFileSync(photoFile(image)), SHARP_SAFE).stats()).isOpaque;
  if (!see) return [{ input: await src.resize(box.width, box.height, { fit: 'cover' }).toBuffer(), left: box.left, top: box.top }];
  const pad = Math.round(Math.min(box.width, box.height) * 0.09);
  const { data, info } = await sharp(await src.trim().png().toBuffer()).resize(box.width - 2 * pad, box.height - 2 * pad, { fit: 'inside' }).png().toBuffer({ resolveWithObject: true });
  return [
    { input: { create: { width: box.width, height: box.height, channels: 3, background: STAGE } }, left: box.left, top: box.top },
    { input: data, left: box.left + Math.round((box.width - info.width) / 2), top: box.top + Math.round((box.height - info.height) / 2) },
  ];
}
/** The finished picture, at the best quality that stays under 150 kB. */
async function jpeg(paper, layers) {
  const flat = await sharp({ create: { width: W, height: H, channels: 3, background: paper } }).composite(layers).png({ compressionLevel: 1 }).toBuffer();
  for (const quality of [84, 76, 68, 58, 46]) {
    const out = await sharp(flat).jpeg({ quality, mozjpeg: true }).toBuffer();
    if (out.length < MAX) return out;
  }
  throw new Error('over 150 kB at every quality');
}
const logo = (left = LEFT, top = 72) => ({ input: LOGO, left, top });

/** One product: words on its line's paper, its picture beside them; without a picture the paper alone. */
export async function productPicture({ line, name, picture }) {
  const { name: under, paper } = LINE[line];
  const room = (picture ? PANEL : W) - LEFT - (picture ? 36 : 120);
  const beside = picture ? await placed(picture, { left: PANEL, top: 0, width: W - PANEL, height: H }) : [];
  return jpeg(paper, [...beside, logo(), { input: svg(words({ name, under, room })), left: 0, top: 0 }]);
}

/* ---------- the products of a build ---------- */
async function build(dist) {
  const t0 = Date.now(), dir = path.join(dist, 'share');
  const list = JSON.parse(fs.readFileSync(path.join(dir, 'pictures.json'), 'utf8'));
  let made = 0, kept = 0, peak = 0; const failed = [];
  try { fs.mkdirSync(CACHE, { recursive: true }); } catch { /* no cache: every picture is drawn */ }
  for (const x of list) {
    const out = path.join(dir, x.file), cached = path.join(CACHE, x.file);
    try {
      if (fs.existsSync(cached)) { fs.copyFileSync(cached, out); fs.utimesSync(cached, new Date(), new Date()); kept++; continue; }
      const jpg = await productPicture(x);
      fs.writeFileSync(`${out}.tmp`, jpg); fs.renameSync(`${out}.tmp`, out); // whole or not at all
      try { fs.writeFileSync(`${cached}.${process.pid}`, jpg); fs.renameSync(`${cached}.${process.pid}`, cached); } catch { /* drawn again next time */ }
      made++;
    } catch (e) { failed.push(`${x.name}: ${e.message}`); fs.rmSync(`${out}.tmp`, { force: true }); }
    peak = Math.max(peak, process.memoryUsage().rss);
  }
  // pictures no build has used for two months
  try { for (const f of fs.readdirSync(CACHE)) { const p = path.join(CACHE, f); if (Date.now() - fs.statSync(p).mtimeMs > 60 * 86400000) fs.rmSync(p, { force: true }); } } catch { /* no cache */ }
  console.log(`${made} made, ${kept} kept from before, ${failed.length} failed, ${((Date.now() - t0) / 1000).toFixed(1)} s${peak ? `, ${Math.round(peak / 1048576)} MB at most` : ''}`);
  for (const f of failed) console.log(`  kept the line's picture for ${f}`);
}

/* ---------- the main pages and the square logo, by hand ---------- */
const STILLS = [['pk_twisted', 100], ['pk_foil', 74], ['pk_medbox', 58], ['pk_pizza', 50]]; // heights as in src/lib/panels.ts
const GAP = 32; // between the packages of the line-up
async function site() {
  const photo = (n) => `/products/photos/${n}.webp`, still = (id) => `/images/lineup/${id}-olira.webp`;
  const save = (file, buf) => { fs.writeFileSync(path.join(PUBLIC, file), buf); console.log(file, Math.round(buf.length / 1024), 'kB'); };
  // agriculture: the four lines of produce
  const half = (W - PANEL) / 2;
  const four = await Promise.all(['sesame-natural', 'pulses', 'spices', 'coffee'].map((n, i) => placed(photo(n), { left: PANEL + (i % 2) * half, top: Math.floor(i / 2) * half, width: half, height: half })));
  save('og-agriculture.jpg', await jpeg(CREAM, [...four.flat(), logo(), { input: svg(words({ name: 'Olira Agro', room: 440 })), left: 0, top: 0 }]));
  // packaging: the line-up of the page's first screen, on one floor
  const left = 440, floor = 440, scale = 2.46;
  const row = []; let at = 0;
  for (const [id, h] of STILLS) { const { data, info } = await sharp(await read(still(id)).trim().png().toBuffer()).resize({ height: Math.round(h * scale) }).png().toBuffer({ resolveWithObject: true }); row.push({ data, info, at }); at += info.width + GAP; }
  const start = left + Math.round((W - left - (at - GAP)) / 2);
  save('og-packaging.jpg', await jpeg(KRAFT, [
    { input: { create: { width: W - left, height: H, channels: 3, background: STAGE } }, left, top: 0 },
    ...row.map((r) => ({ input: r.data, left: start + r.at, top: floor - r.info.height })),
    logo(), { input: svg(words({ name: 'Olira Packaging', room: 360 })), left: 0, top: 0 }]));
  // home: both businesses side by side
  const w = 365, x = W - 2 * w;
  save('og-home.jpg', await jpeg(CREAM, [
    ...await placed(photo('sesame-natural'), { left: x, top: 0, width: w, height: H }),
    ...await placed(still('pk_twisted'), { left: x + w, top: 0, width: w, height: H }),
    logo(), { input: svg(outline('Olira Agro', LEFT, 476, 48, 600, INK) + outline('Olira Packaging', LEFT, 536, 48, 600, INK)), left: 0, top: 0 }]));
  // (public/og-*.webp and logo-*.webp are never asked for, so convert-to-webp.mjs leaves them out)
  // the square logo: the same file with clear space around it, nothing redrawn. The large one for
  // search results; the small one, for the browser's tab, is the file itself, pixel for pixel
  for (const [side, wide] of [[512, 432], [112, 96]]) {
    const mark = await sharp(LOGO).resize({ width: wide, kernel: 'lanczos3' }).png().toBuffer({ resolveWithObject: true });
    save(`logo-${side}.png`, await sharp({ create: { width: side, height: side, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: mark.data, left: Math.round((side - wide) / 2), top: Math.round((side - mark.info.height) / 2) }]).png({ palette: true, quality: 95, effort: 10 }).toBuffer());
  }
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) await (process.argv[2] === '--site' ? site() : build(path.resolve(process.argv[2])));
