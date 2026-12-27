// The address of each product's own page, and the way back from an address to its
// product. The pages are built with these rules (src/lib/seo.ts) and the visitor counts
// read them (lib/analytics.js), so a visit to a product's page counts as opening it.
import { dashed, shortName } from './text.js';

// The accents go after the capitals: the TM that a trade mark sign falls apart into is no letter of an address,
// and never was one.
export const slugify = (s) => dashed(String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/&/g, ' and ')).slice(0, 80);

/** A short code of a text, the same wherever it is worked out (FNV-1a): for a name that leaves nothing for an address, and for lib/came-from.js. */
export function codeOf(text) {
  let h = 2166136261;
  for (const c of String(text ?? '').normalize('NFC')) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0;
  return h.toString(36).padStart(7, '0');
}

/** Agriculture product ids are already readable slugs; packaging ids are not (pk_flat), so their names are used. */
export const agriSlug = (p) => (/^[a-z0-9-]+$/.test(p.id) ? p.id : slugify(p.name) || `product-${codeOf(p.name)}`);
export const packSlug = (p) => slugify(p.name) || p.id;

const usableId = (id) => typeof id === 'string' && /^[a-z0-9_-]{1,80}$/i.test(id);
/** The id of a new agriculture product, from its name: its letters and digits, a code when it has none ("ሰሊጥ"), and -2, -3 when another product has that id. */
export function newAgriId(name, taken = new Set()) {
  const base = shortName(name).slice(0, 76).replace(/-+$/, '') || `product-${codeOf(name)}`;
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}
/**
 * The agriculture list with an id of its own for every product. One kept without (a name in
 * Amharic, before 27 December 2026: white-hat SEC-17) stopped every page build and could be
 * neither changed nor removed. The server and the build both read the list through this.
 */
export function withIds(list) {
  if (!Array.isArray(list)) return [];
  const products = list.filter((p) => p && typeof p === 'object'), taken = new Set(products.map((p) => p.id).filter(usableId)), used = new Set();
  return products.map((p) => {
    let q = p;
    if (!usableId(p.id) || used.has(p.id)) q = { ...p, id: newAgriId(p.name, taken) };
    taken.add(q.id); used.add(q.id);
    return q;
  });
}

/** Every product page of the two catalogues: address without its last slash -> { name, line }. */
export function productPages(packaging = [], agri = []) {
  const pages = new Map();
  for (const p of agri || []) if (p?.name) pages.set(`/agriculture/${agriSlug(p)}`, { name: p.name, line: 'agri' });
  for (const p of packaging || []) if (p?.name && p.site !== false) pages.set(`/packaging/${packSlug(p)}`, { name: p.name, line: 'pack' });
  return { at: (path) => pages.get(String(path || '').replace(/\/(index\.html)?$/, '')) || null };
}
