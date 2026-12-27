// Small copies of catalogue photos for places that show them small: the studio's
// bag picker (56 px), related products on a product page, the teams' lists.
//
//   GET /thumb/<width>/<path of the photo>   width: 120, 240, 480, 640 or 960
//
// Only photos in the catalogue folders are resized (shipped ones and ones the
// teams uploaded), only at these widths, and each is made once with sharp and
// kept in DATA_DIR/thumbs until the photo changes. Anything else is a 404.
//
// The address is the same for every browser; the file is not (WO-16): one that says it reads
// AVIF gets that, about half the weight of WebP. AVIF takes half a second to make, so nobody
// waits for it: the first visitor gets the WebP, and the AVIF is made after that, one picture
// at a time (the live server has little memory), for everybody who comes later.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { THUMB_WIDTHS, PHOTO_RE } from './thumb-url.js';
import { SHARP_SAFE } from './file-safety.js';

export { THUMB_WIDTHS, thumbUrl } from './thumb-url.js';

const AVIF_QUALITY = 52; // set beside the photos at full size (spices, sesame, coffee): hardly a difference, at half the weight

export function registerThumbs(app, { dataDir, uploadsDir, publicDirs, logError }) {
  const cacheDir = path.join(dataDir, 'thumbs');
  const source = (rel) => {
    if (rel.startsWith('uploads/')) {
      const p = path.join(uploadsDir, rel.slice('uploads/'.length));
      return p.startsWith(uploadsDir + path.sep) && fs.existsSync(p) ? p : null;
    }
    for (const d of publicDirs) {
      const p = path.join(d, rel);
      if (p.startsWith(d + path.sep) && fs.existsSync(p)) return p;
    }
    return null;
  };
  const making = new Map(); // one resize per thumbnail at a time
  const fresh = (out, src) => fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(src).mtimeMs;
  const make = (out, src, width, format) => {
    if (!making.has(out)) {
      making.set(out, (async () => {
        fs.mkdirSync(path.dirname(out), { recursive: true });
        const tmp = `${out}.${process.pid}.tmp`;
        // read into memory first: sharp holding the file open stops it being deleted on Windows
        await format(sharp(fs.readFileSync(src), SHARP_SAFE).rotate().resize({ width, withoutEnlargement: true })).toFile(tmp);
        fs.renameSync(tmp, out);
      })().finally(() => making.delete(out)));
    }
    return making.get(out);
  };
  const webp = (s) => s.webp({ quality: 78, alphaQuality: 90 });
  const avif = (s) => s.avif({ quality: AVIF_QUALITY, effort: 4 });
  // the AVIF copies still to make, one after the other; one that fails is not tried again until a restart
  let line = Promise.resolve();
  const asked = new Set();
  const later = (out, src, width) => {
    if (asked.has(out) || asked.size > 2000) return;
    asked.add(out);
    line = line.then(() => make(out, src, width, avif)).then(() => asked.delete(out), (e) => logError('avif_failed', e, { width, file: path.basename(out) }));
  };

  app.get(/^\/thumb\/(\d+)\/(.+)$/, async (req, res, next) => {
    const width = Number(req.params[0]), rel = req.params[1];
    if (!THUMB_WIDTHS.includes(width) || !PHOTO_RE.test(rel) || rel.includes('..')) return next();
    const src = source(rel);
    if (!src) return next();
    const name = path.join(cacheDir, String(width), rel.replace(/[\\/]/g, '__'));
    let out = `${name}.webp`, type = 'image/webp';
    try {
      const light = /\bimage\/avif\b/.test(req.headers.accept || '');
      if (light && fresh(`${name}.avif`, src)) { out = `${name}.avif`; type = 'image/avif'; }
      else {
        if (!fresh(out, src)) await make(out, src, width, webp);
        if (light) later(`${name}.avif`, src, width);
      }
      res.set({ 'Content-Type': type, Vary: 'Accept', 'Cache-Control': 'public, max-age=2592000', 'X-Content-Type-Options': 'nosniff' });
      fs.createReadStream(out).pipe(res);
    } catch (e) {
      logError('thumbnail_failed', e, { rel, width });
      res.redirect(302, `/${rel}`); // the full photo still shows
    }
  });
}
