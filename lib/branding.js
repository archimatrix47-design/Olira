// BOX branding: the logo and tagline every page shows, saved by the admin. The logo stands on the PDF of every
// quote as well, also of the ones made before, so the managers and the owner hear when it changes (white-hat SEC-42).
import fs from 'fs';
import path from 'path';
import { memoryUpload, processAndSaveImage } from './image-upload.js';

export function registerBranding(app, { dataDir, uploadsDir, readJsonFile, writeJsonFile, audit, adminAuth, tellManagers = async () => {}, logError = () => {} }) {
  const brandingPath = path.join(dataDir, 'branding.json');

  // a logo saved by /api/upload/logo: /uploads/logo-<time>.<ext>
  const LOGO_RE = /^\/uploads\/logo-\d+\.(webp|png|jpe?g|svg)$/;

  const logoChanged = (was, now) => {
    if ((was || null) === (now || null)) return;
    tellManagers('logo', 'The logo on the Olira website was changed', `<p>The site administrator ${now ? 'put another logo on the website' : 'took the logo off the website'} on ${new Date().toUTCString()}. It stands at the head of every page, and on the PDF of every quote that is made from now on, also of quotes saved before.</p><p>Look at the website. If nobody expected this, tell the company owner.</p>`).catch((e) => logError('warning_mail_failed', e));
  };

  const readBranding = () => readJsonFile(brandingPath, { logo: null, tagline: '' });
  app.get('/api/branding', (req, res) => {
    res.json(readBranding());
  });

  app.post('/api/branding', adminAuth, (req, res) => {
    const { logo, tagline } = req.body;
    const current = readJsonFile(brandingPath, { logo: null, tagline: '' });
    // every page puts the logo in its header: only a file uploaded through
    // /api/upload/logo (or none) may be saved, never a link or another path
    if (logo !== undefined && logo !== null && logo !== '') {
      const ok = typeof logo === 'string' && LOGO_RE.test(logo) && fs.existsSync(path.join(uploadsDir, path.basename(logo)));
      if (!ok) return res.status(400).json({ error: 'Upload the logo again.' });
    }
    const next = {
      logo: logo !== undefined ? (logo || null) : current.logo,
      tagline: tagline !== undefined ? String(tagline).slice(0, 500) : current.tagline
    };
    if (!writeJsonFile(brandingPath, next)) {
      return res.status(500).json({ error: 'Failed to save branding' });
    }
    audit('branding_saved', req, { logo: !!next.logo });
    logoChanged(current.logo, next.logo);
    res.json({ success: true, data: next });
  });

  // POST /api/upload/logo (admin) — resize to 600px WebP, no thumb (logos are small)
  app.post('/api/upload/logo', adminAuth, (req, res) => {
    memoryUpload.single('logo')(req, res, async (err) => {
      if (err) return res.status(400).json({ error: err.message });
      if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

      try {
        const baseName = `logo-${Date.now()}`;
        const { fullPath } = await processAndSaveImage(
          req.file.buffer,
          req.file.mimetype,
          uploadsDir,
          baseName,
          { maxWidth: 600, makeThumb: false, quality: 90 }
        );
        const publicPath = `/uploads/${fullPath}`;
        // Persist new logo path in branding.json so all pages can read it
        const branding = readJsonFile(brandingPath, { logo: null, tagline: '' }), was = branding.logo;
        branding.logo = publicPath;
        if (!writeJsonFile(brandingPath, branding)) return res.status(500).json({ error: 'The logo could not be saved.' });
        audit('branding_saved', req, { logo: true });
        logoChanged(was, publicPath);
        res.json({ success: true, path: publicPath, originalSize: req.file.size });
      } catch (error) {
        // sharp says this of a file that calls itself a picture and is none
        if (/unsupported image format|input buffer|corrupt|VipsJpeg|pngload|webpload|svgload/i.test(String(error?.message))) return res.status(400).json({ error: 'This file is not a picture that can be opened. Save it again as PNG or JPG and upload that.' });
        logError('logo_upload_failed', error);
        res.status(500).json({ error: 'Failed to process logo' });
      }
    });
  });

  return { readBranding };
}
