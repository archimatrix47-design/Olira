// BOX old-addresses: the pages of the WordPress site that stood on this domain before. Search
// engines and AI assistants still list them. Each one now leads to the page that replaced it
// (301, moved for good), or answers 410, gone for good, when it only held placeholder text.
//
// The list is fixed and exact: no patterns, and nothing from the visitor's address (not even
// its query) goes into the answer, so it cannot be used to send anyone to another website.
// An address that is not on the list is left to the pages and the 404 (static-site).
import fs from 'fs';
import path from 'path';

const ABOUT = '/agriculture/#specTitle'; // the company page, if there is one some day
/** Old address (without its last slash) -> the page that replaced it. */
export const MOVED = Object.freeze({
  '/our-farm': ABOUT,
  '/farm': ABOUT,
  '/processes': ABOUT,
  '/quality-assurance': ABOUT,
  '/about-us': ABOUT,
  '/our-produce': '/agriculture/',
  '/sesame-seeds-processing-and-export': '/agriculture/',
  '/products': '/agriculture/',
  '/product-application': '/agriculture/cleaned-natural-sesame-seeds/',
  '/pulses-and-spices': '/agriculture/pulses-legumes/',
  '/spices': '/agriculture/premium-spices/',
  '/coffee': '/agriculture/ethiopian-coffee/',
  '/contact-us': '/agriculture/#contact',
  '/contact': '/agriculture/#contact',
});
/** The picture every shared link showed until December 2026: old posts still ask for it, and get the new one (WO-20). */
export const PICTURES = Object.freeze({ '/og-image.png': '/og-home.jpg', '/og-image.webp': '/og-home.jpg' });
/** Old addresses that held placeholder text: nothing replaced them. */
export const GONE = Object.freeze([
  '/testimonial',
  '/blog-post/olira-agro-industry',
  '/2024/01/31/hello-world',
  '/author/admin',
  '/category/uncategorized',
]);

const gone = new Set(GONE);
const moved = new Map(Object.entries({ ...MOVED, ...PICTURES }));

export function registerOldAddresses(app, { distPath }) {
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const address = req.path.endsWith('/') ? req.path.slice(0, -1) : req.path;
    const to = moved.get(address);
    if (to) {
      // a day, not for ever: a browser that has seen the answer still follows a later change to the list
      res.set('Cache-Control', 'public, max-age=86400');
      return res.redirect(301, to);
    }
    if (!gone.has(address)) return next();
    const page = path.join(distPath, '404.html');
    if (fs.existsSync(page)) return res.status(410).sendFile(page);
    res.status(410).send('Gone');
  });
  return {};
}
