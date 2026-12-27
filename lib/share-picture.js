// BOX share-pictures: the picture a chat shows when somebody passes on a link (WO-16).
// Every product page has its own: the product's name, "Olira Agro" or "Olira Packaging",
// the logo, and the product's own photo (or the site's own 3D picture of it).
//
// The build works in two steps. The pages name their picture (shareFile below: the name holds
// a fingerprint of everything on it, so a new photo or name is a new address and no chat shows
// an old one), and src/pages/share/pictures.json.ts lists them. Then astro.config.mjs calls
// makeShares: first today's picture of the line goes in under every name, so no page ever
// points at a file that is not there; then scripts/share-pictures.mjs draws the real ones in
// a process of its own and puts each in its place. A photo that cannot be drawn keeps the
// line's picture, and the build goes on.
//
// Read at build time only: no route, nothing for the browser.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd(); // the build bundles this file elsewhere, and always runs from the project's folder (as site-data.ts)
const PUBLIC = path.join(ROOT, 'public');
/** A new look for the pictures is a new number here: it makes every picture again, under a new address. */
export const DESIGN = 1;
export const SHARE_SIZE = { width: 1200, height: 630, maxBytes: 150_000 };
/** What a line's pictures fall back to: the picture of its own page. */
export const LINE_PICTURE = { agri: 'og-agriculture.jpg', pack: 'og-packaging.jpg' };

/** The file behind a product's photo address, or null when it is not one of ours or is gone. */
export function photoFile(image, uploadsDir = process.env.UPLOADS_DIR || path.join(PUBLIC, 'uploads')) {
  if (typeof image !== 'string' || !/^\/(uploads|products|images)\/[\w./-]+\.(webp|png|jpe?g|avif)$/i.test(image) || image.includes('..')) return null;
  const file = image.startsWith('/uploads/') ? path.join(uploadsDir, image.slice('/uploads/'.length)) : path.join(PUBLIC, image.slice(1));
  try { return fs.statSync(file).isFile() ? file : null; } catch { return null; }
}

/** The picture a product is shown with: its own photo, else the site's own 3D picture of it (the packaging line-up), else none. */
export const pictureOf = (p) => (photoFile(p.image) && p.image)
  || (/^[\w-]+$/.test(p.id || '') && photoFile(`/images/lineup/${p.id}-olira.webp`) && `/images/lineup/${p.id}-olira.webp`) || null;

const sha = (...parts) => { const h = crypto.createHash('sha256'); for (const x of parts) h.update(x); return h.digest('hex').slice(0, 10); };

/** The file name of a product's picture: its page's name and a fingerprint of what is on it. */
export function shareFile({ slug, name, line, picture }) {
  const file = picture ? photoFile(picture) : null;
  return `${slug}-${sha(`${DESIGN}\n${line}\n${name}\n`, fs.readFileSync(path.join(PUBLIC, 'logo.png')), file ? fs.readFileSync(file) : 'no photo')}.jpg`;
}

/** The three pictures of the main pages (public/og-*.jpg), with their fingerprint: a new picture is fetched again by the chats. */
export const mainPicture = (file) => `/${file}?v=${sha(fs.readFileSync(path.join(PUBLIC, file)))}`;

/** Called when the pages are built: a picture under every name, then the real ones in a separate process. */
export function makeShares(dist, { log = console.log, run = spawnSync } = {}) {
  const listFile = path.join(dist, 'share', 'pictures.json');
  let list;
  try { list = JSON.parse(fs.readFileSync(listFile, 'utf8')); } catch { return log('share pictures: no list, nothing to make'); }
  for (const x of list) fs.copyFileSync(path.join(dist, LINE_PICTURE[x.line]), path.join(dist, 'share', x.file));
  const r = run(process.execPath, [path.join(ROOT, 'scripts', 'share-pictures.mjs'), dist], { cwd: ROOT, encoding: 'utf8', timeout: 240_000 });
  log(`share pictures: ${(r.stdout || '').trim() || 'none made'}${r.status === 0 ? '' : `. The pictures not made show their line's picture. ${String(r.stderr || r.error?.message || '').trim().slice(-600)}`}`);
  fs.rmSync(listFile, { force: true });
}
