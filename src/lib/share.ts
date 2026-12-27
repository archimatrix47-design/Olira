// The share picture of each product page (lib/share-picture.js, WO-16): what is on it and what
// the file is called. The pages and the list the build draws from read it here, so they agree.
import { products, packagingProducts } from './site-data';
import { agriSlug, packSlug } from './seo';
import { shareFile, pictureOf } from '../../lib/share-picture.js';

interface Item { id: string; name: string; image?: string | null }
const entry = (p: Item, line: 'agri' | 'pack', slug: string) => {
  const picture = pictureOf(p), name = p.name.trim();
  return { file: shareFile({ slug, name, line, picture }) as string, line, name, picture };
};
const agri = new Map(products.map((p) => [p.id, entry(p, 'agri', agriSlug(p))]));
const pack = new Map(packagingProducts.map((p) => [p.id, entry(p, 'pack', packSlug(p))]));

export const agriShare = (p: { id: string }) => `/share/${agri.get(p.id)!.file}`;
export const packShare = (p: { id: string }) => `/share/${pack.get(p.id)!.file}`;
/** Every picture to make, one product at a time. */
export const shareList = [...agri.values(), ...pack.values()];
