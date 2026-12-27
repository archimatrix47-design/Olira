// BOX agri-catalogue: the agriculture products. The public list, the agriculture
// team's edits, their order, photos, and the facts as a spreadsheet.
import path from 'path';
import { cleanSpec } from './agri-spec.js';
import { toCsv, agriRows, agriImport } from './facts-csv.js';
import { memoryUpload, processAndSaveImage } from './image-upload.js';
import { withoutLapsed } from './cert-claims.js';
import { newAgriId, withIds } from './product-paths.js';

/** The longest "Name buyers search for": with " | Olira Agro" it still makes a title of 60 characters (src/lib/meta-text.js). */
export const SEARCH_NAME_MAX = 47;
const words = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim() : '');
// a field's own text; a list or an object in its place is nothing
const text = (v, most) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, most) : '');
const same = (a, b) => words(a).toLowerCase() === words(b).toLowerCase();

export function registerAgriProducts(app, { dataDir, productImagesDir, readJsonFile, writeJsonFile, audit, roleAuth, listedNames }) {
  const productsPath = path.join(dataDir, 'products.json');
  const read = () => withIds(readJsonFile(productsPath, []));

  const AGRI_ONLY = 'Agriculture products are looked after by the agriculture team.';

  // for the names of photo files
  function makeSlug(str) {
    return String(str)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);
  }

  // ----- PRODUCTS -----

  // GET /api/products (public): without the words that name a certificate which is not on the
  // website (lib/cert-claims.js). ?scope=team (the agriculture team): as typed, for its editor,
  // which would otherwise save the shortened text over the full one.
  const teamList = roleAuth(['agri'], AGRI_ONLY);
  app.get('/api/products', (req, res, next) => (req.query.scope === 'team' ? teamList(req, res, next) : next()), (req, res) => {
    const products = read();
    if (req.query.scope === 'team') { res.set('Cache-Control', 'no-store'); return res.json(products); }
    const listed = listedNames();
    res.json(products.map(({ updatedAt: _saved, ...p }) => withoutLapsed(p, listed)));
  });

  // POST /api/products (agriculture team) — add or update one product (matched by id)
  // Body: { product: {...} }
  const PRODUCT_IMAGE_RE = /^\/(?:uploads\/products|products\/photos|images)\/[\w.-]+(?:\/[\w.-]+)*$/;
  app.post('/api/products', roleAuth(['agri'], AGRI_ONLY), (req, res) => {
    const { product } = req.body || {};

    if (product && typeof product === 'object') {
      // Validate required fields
      if (!text(product.name).trim() || !text(product.description).trim()) {
        return res.status(400).json({ error: 'Product name and description are required' });
      }
      if (product.image != null && product.image !== '' && (typeof product.image !== 'string' || !PRODUCT_IMAGE_RE.test(product.image) || product.image.includes('..'))) {
        return res.status(400).json({ error: 'Upload the photo again.' });
      }
      const list = read();
      // an id is plain letters, digits, - and _; without one it is a new product, which gets an id of
      // its own from its name and never takes the place of another (white-hat SEC-17)
      const known = typeof product.id === 'string' && /^[a-z0-9_-]{1,80}$/i.test(product.id);
      if (!known && list.some((p) => same(p.name, product.name))) return res.status(409).json({ error: 'A product with this name already exists. Edit that one, or choose another name.', field: 'name' });
      const id = known ? product.id : newAgriId(product.name, new Set(list.map((p) => p.id)));
      const idx = list.findIndex(p => p.id === id);
      // a colleague may have deleted it: saving never brings it back, nor makes a product at an address of the sender's choice
      if (known && idx < 0) return res.status(404).json({ error: 'This product is no longer in the list. Load the page again.' });
      // "Name buyers search for" (WO-15): only the title and the search text use it, and only when it is filled in
      const searchName = product.searchName === undefined ? words(list[idx]?.searchName) : words(product.searchName);
      if (searchName.length > SEARCH_NAME_MAX) return res.status(400).json({ error: `Keep the name buyers search for to ${SEARCH_NAME_MAX} characters, so Google shows it whole.`, field: 'searchName' });
      const twin = searchName && list.find((p) => p.id !== id && [p.searchName, p.name].some((n) => words(n).toLowerCase() === searchName.toLowerCase()));
      if (twin) return res.status(400).json({ error: `${twin.name} already uses that name in search results. Give each product its own.`, field: 'searchName' });
      const normalized = {
        id,
        name: text(product.name, 200),
        category: text(product.category, 50) || 'General',
        description: text(product.description, 2000),
        purity: text(product.purity, 50),
        moq: text(product.moq, 50),
        specs: Array.isArray(product.specs) ? product.specs.slice(0, 20).map((s) => text(s, 200)).filter(Boolean) : [],
        // the specification sheet (lib/agri-spec.js); kept as it was when the form does not send it
        spec: product.spec === undefined ? (idx >= 0 ? cleanSpec(list[idx].spec) : {}) : cleanSpec(product.spec),
        image: product.image || null,
        ...(searchName ? { searchName } : {}),
        updatedAt: new Date().toISOString() // the sitemap's date for its page (WO-15)
      };
      audit('product_saved', req, { id, by: req.teamUser.id });
      if (idx >= 0) list[idx] = normalized;
      else list.push(normalized);

      if (!writeJsonFile(productsPath, list)) {
        return res.status(500).json({ error: 'Failed to save product' });
      }
      return res.json({ success: true, product: normalized });
    }

    res.status(400).json({ error: 'Body must contain { product: {...} }' });
  });

  // The agriculture products' facts as a spreadsheet (lib/facts-csv.js, UX-2): the
  // purity, minimum and specification sheet of each product, downloaded and imported
  // back, previewed first and saved only when every row is acceptable.
  app.get('/api/products/facts.csv', roleAuth(['agri'], AGRI_ONLY), (req, res) => {
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="olira-agriculture-facts.csv"');
    res.set('Cache-Control', 'no-store');
    res.send(toCsv(agriRows(read())));
  });
  app.post('/api/products/facts', roleAuth(['agri'], AGRI_ONLY), (req, res) => {
    const text = typeof req.body?.csv === 'string' ? req.body.csv : '';
    if (!text.trim() || text.length > 300_000) return res.status(400).json({ error: 'Choose the CSV file you downloaded and filled in (up to 300 KB).' });
    const list = read();
    const r = agriImport(text, list);
    if (req.body?.apply !== true || r.errors.length || !r.changes.length) return res.json({ changes: r.changes, errors: r.errors, applied: false });
    const now = new Date().toISOString(), touched = new Set(r.changes.map((c) => c.id));
    const next = r.next.map((p) => ({ ...p, spec: cleanSpec(p.spec), ...(touched.has(p.id) ? { updatedAt: now } : {}) }));
    if (!writeJsonFile(productsPath, next)) return res.status(500).json({ error: 'The changes could not be saved.' });
    audit('agri_facts_imported', req, { changes: r.changes.length, by: req.teamUser.id });
    res.json({ changes: r.changes, errors: [], applied: true });
  });

  // POST /api/products/order (agriculture team) — body { ids: [...] }. Reorders the
  // existing products only (unknown ids are ignored, missing ones keep their relative
  // order at the end), so a stale tab can never drop or invent a product. The first
  // product is the front card of the agriculture page's stack.
  app.post('/api/products/order', roleAuth(['agri'], AGRI_ONLY), (req, res) => {
    const { ids } = req.body || {};
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) {
      return res.status(400).json({ error: 'Body must be { ids: [string, ...] }' });
    }
    const list = read();
    const byId = new Map(list.map((p) => [p.id, p]));
    const seen = new Set();
    const ordered = [];
    for (const id of ids) {
      if (byId.has(id) && !seen.has(id)) { ordered.push(byId.get(id)); seen.add(id); }
    }
    for (const p of list) if (!seen.has(p.id)) ordered.push(p);
    if (!writeJsonFile(productsPath, ordered)) {
      return res.status(500).json({ error: 'Failed to save order' });
    }
    res.json({ success: true, ids: ordered.map((p) => p.id) });
  });

  // DELETE /api/products/:id (agriculture team)
  app.delete('/api/products/:id', roleAuth(['agri'], AGRI_ONLY), (req, res) => {
    const list = read();
    const next = list.filter(p => p.id !== req.params.id);
    if (next.length === list.length) {
      return res.status(404).json({ error: 'Product not found' });
    }
    if (!writeJsonFile(productsPath, next)) {
      return res.status(500).json({ error: 'Failed to delete' });
    }
    audit('product_deleted', req, { id: req.params.id, by: req.teamUser.id });
    res.json({ success: true });
  });

  // POST /api/upload/product-image (agriculture team) — auto-resize to 1200px WebP + 480px thumb
  app.post('/api/upload/product-image', roleAuth(['agri'], AGRI_ONLY), (req, res) => {
    memoryUpload.single('image')(req, res, async (err) => {
      if (err) return res.status(400).json({ error: err.message });
      if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

      try {
        const baseName = `${makeSlug(req.body.productId || 'product') || 'product'}-${Date.now()}`;
        const { fullPath, thumbPath } = await processAndSaveImage(
          req.file.buffer,
          req.file.mimetype,
          productImagesDir,
          baseName,
          { maxWidth: 1200, thumbWidth: 480 }
        );
        res.json({
          success: true,
          path: `/uploads/products/${fullPath}`,
          thumb: `/uploads/products/${thumbPath}`,
          originalSize: req.file.size
        });
      } catch (error) {
        console.error('Image processing error:', error);
        res.status(500).json({ error: 'Failed to process image' });
      }
    });
  });

  return { agriProducts: read };
}
