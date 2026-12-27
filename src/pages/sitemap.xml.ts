// The sitemap, built with the pages: every public page and product page, the day
// its product was last saved (lib/freshness.js; no date when none is known), and
// each product's picture (Google and Bing read both). No priorities: search engines
// ignore them (WO-15).
import type { APIRoute } from 'astro';
import { SITE, products, packagingProducts, packagingSaves, certifications, partners } from '../lib/site-data';
import { savedDay, newestDay } from '../../lib/freshness.js';
import { agriUrl, packUrl } from '../lib/seo';
import { cutoutOf } from '../scripts/catalogue-panel.js';

const esc = (s: string) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const GET: APIRoute = () => {
  const packs = Object.values(packagingSaves);
  const pages: { loc: string; saved?: string; images?: { loc: string; title: string }[] }[] = [
    { loc: '/', saved: newestDay([...products, ...packs, ...certifications, ...partners]), images: [{ loc: '/og-home.jpg', title: 'Olira Agro Industry' }] },
    { loc: '/agriculture/', saved: newestDay([...products, ...certifications]), images: products.filter((p) => p.image).map((p) => ({ loc: p.image!, title: p.name })) },
    { loc: '/packaging/', saved: newestDay(packs), images: packagingProducts.filter((p) => p.image).map((p) => ({ loc: cutoutOf(p)?.cutout || p.image!, title: p.name })) },
    ...products.map((p) => ({ loc: agriUrl(p), saved: savedDay(p), images: p.image ? [{ loc: p.image, title: p.name }] : [] })),
    ...packagingProducts.map((p) => ({ loc: packUrl(p), saved: savedDay(packagingSaves[p.id]), images: p.image ? [{ loc: cutoutOf(p)?.cutout || p.image, title: p.name }] : [] })),
    { loc: '/privacy/' },
  ];
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${pages.map((p) => `  <url>
    <loc>${esc(SITE + p.loc)}</loc>${p.saved ? `
    <lastmod>${p.saved}</lastmod>` : ''}${(p.images || []).map((i) => `
    <image:image><image:loc>${esc(SITE + i.loc)}</image:loc><image:title>${esc(i.title)}</image:title></image:image>`).join('')}
  </url>`).join('\n')}
</urlset>
`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
