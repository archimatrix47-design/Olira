// The address of each product's own page, and the way back from an address to its
// product. The pages are built with these rules (src/lib/seo.ts) and the visitor counts
// read them (lib/analytics.js), so a visit to a product's page counts as opening it.
export const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

/** Agriculture product ids are already readable slugs; packaging ids are not (pk_flat), so their names are used. */
export const agriSlug = (p) => (/^[a-z0-9-]+$/.test(p.id) ? p.id : slugify(p.name));
export const packSlug = (p) => slugify(p.name) || p.id;

/** Every product page of the two catalogues: address without its last slash -> { name, line }. */
export function productPages(packaging = [], agri = []) {
  const pages = new Map();
  for (const p of agri || []) if (p?.name) pages.set(`/agriculture/${agriSlug(p)}`, { name: p.name, line: 'agri' });
  for (const p of packaging || []) if (p?.name && p.site !== false) pages.set(`/packaging/${packSlug(p)}`, { name: p.name, line: 'pack' });
  return { at: (path) => pages.get(String(path || '').replace(/\/(index\.html)?$/, '')) || null };
}
