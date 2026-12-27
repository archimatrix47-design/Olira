// BOX contact: the company's address, emails and phone numbers. Phone numbers never
// appear in a page or a public response: a visitor gets them only by pressing a call
// or WhatsApp button, which calls POST /api/contact/reveal.
import path from 'path';
import { BOT_RE, isEmail } from './site-basics.js';
import { sanitizeSocialUrl } from './social.js';
import { companyPhone } from './company-phone.js';
import { ownerAddress, sendToEach, hourly } from './notices.js';
import { namesOtherAccount, asciiDigits } from './other-account.js';

export function registerContact(app, { dataDir, readJsonFile, writeJsonFile, audit, adminAuth, checkOrigin, isAdminRequest, makeRateLimiter, readSocialLinks, sendEmail, loadEmailConfig, managerEmails = () => [], logError = () => {} }) {
  const contactsPath = path.join(dataDir, 'contact-details.json');
  // the record as it was before the admin's last save, for "Undo" (SX-4); never read by a public route
  const undoPath = path.join(dataDir, 'contact-details-undo.json');
  const UNDO_MS = 15 * 60000;

  // Phone numbers are kept away from scrapers: the public response leaves them
  // out, and a visitor gets them only by pressing a call or WhatsApp icon, which
  // calls POST /api/contact/reveal. A signed-in admin gets the full record.

  app.get('/api/contact-details', (req, res) => {
    if (isAdminRequest(req)) return res.json(readJsonFile(contactsPath, { phones: [], emails: [] }));
    res.set('Cache-Control', 'no-store');
    res.json(companyAddress());
  });
  /** The contact details anyone may have: without the phone numbers. */
  function companyAddress() {
    const { phones, ...rest } = readJsonFile(contactsPath, { phones: [], emails: [] });
    return { ...rest, phones: [] };
  }

  // POST /api/contact/reveal: the numbers behind the call and WhatsApp icons.
  // POST (not a link a crawler follows), rate limited, never cached, bots refused.
  const revealLimit = makeRateLimiter(Number(process.env.REVEAL_RATE_PER_MIN) || 20, 'contact-reveal');
  app.post('/api/contact/reveal', revealLimit, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex');
    if (BOT_RE.test(String(req.headers['user-agent'] || ''))) return res.status(403).json({ error: 'Forbidden' });
    if (!checkOrigin(req)) return res.status(403).json({ error: 'Forbidden' });
    const c = readJsonFile(contactsPath, { phones: [] });
    const social = readSocialLinks();
    const dial = (p) => String(p || '').replace(/[^\d+]/g, '');
    const phones = (Array.isArray(c.phones) ? c.phones : []).filter(Boolean).slice(0, 4)
      .map((p, i) => ({ label: i === 0 ? 'Sales' : i === 1 ? 'Office' : 'Phone', display: String(p).slice(0, 50), href: 'tel:' + dial(p) }));
    const mainDigits = dial(c.phones?.[0]).replace('+', '');
    const waUrl = sanitizeSocialUrl(social.whatsapp || '') || (mainDigits ? 'https://wa.me/' + mainDigits : '');
    const waDigits = (waUrl.match(/wa\.me\/(\d{8,15})/) || [])[1];
    res.json({
      phones,
      whatsapp: waUrl ? { href: waUrl, display: waDigits ? (waDigits === mainDigits ? phones[0].display : '+' + waDigits) : 'WhatsApp chat' } : null
    });
  });

  // Keep only known text fields (trimmed, capped) plus numeric coordinates. The
  // public pages print these at build time, so a stray object or a non-numeric
  // latitude must never reach them.
  function cleanPlace(obj, keys) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const out = {};
    for (const k of keys) if (typeof obj[k] === 'string' && obj[k].trim()) out[k] = obj[k].trim().slice(0, 120);
    for (const [k, lim] of [['lat', 90], ['lng', 180]]) {
      const v = typeof obj[k] === 'string' ? Number(obj[k]) : obj[k];
      if (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim) out[k] = v;
    }
    return Object.keys(out).length ? out : null;
  }

  // The address and the first email stand at the head of every quote, and the phone numbers are what a buyer
  // calls. One person changes them, so nothing that could pass for an account number gets in, and the managers
  // and the owner's fixed address hear of a change, without its words (white-hat SEC-36).
  const LONG_NUMBER = /\d(?:[\s./_*()-]{0,2}\d){7,}/;
  const PARTS = { address: ['line1', 'line2', 'poBox', 'city', 'country'], office: ['label', 'name', 'city'], factory: ['label', 'name', 'city'] };
  /** The first part of an address that holds such a number, by its name in the form ("address.line1"), or undefined. */
  const notAnAddress = (d) => Object.entries(PARTS).flatMap(([part, keys]) => keys.map((k) => [`${part}.${k}`, d[part]?.[k]])).find(([, t]) => t && (LONG_NUMBER.test(asciiDigits(t.normalize('NFKC'))) || namesOtherAccount(t)))?.[0];
  const changes = hourly(7);
  async function tellOfChange(was, now) {
    const said = [['the address', (c) => [c?.address?.line1, c?.address?.line2, c?.address?.poBox, c?.address?.city, c?.address?.country]], ['the email address', (c) => c?.emails?.[0]], ['the phone numbers', (c) => c?.phones || []]].filter(([, part]) => JSON.stringify(part(was) ?? null) !== JSON.stringify(part(now) ?? null)).map(([name]) => name);
    if (!said.length) return;
    const giveBack = changes.take('contact');
    if (!giveBack) return;
    const list = said.length > 1 ? `${said.slice(0, -1).join(', ')} and ${said.at(-1)}` : said[0], subject = 'The company details on the Olira website were changed';
    const html = `<p>The site administrator changed ${list} on ${new Date().toUTCString()}.</p><p>The address and the first email address stand at the head of every new quote, and buyers call the phone numbers. Look at the contact page of the website.</p>${giveBack.last ? '<p><strong>This is the seventh change in an hour. More of them are not told in this hour.</strong></p>' : ''}<p>If nobody expected this, tell the company owner.</p>`;
    const r = await sendToEach(sendEmail, loadEmailConfig?.(), [...managerEmails(), ownerAddress()].filter(Boolean).map((to) => ({ to, subject, html })), (e) => logError('contact_change_mail_failed', e));
    if (r === 'none') giveBack();
  }

  app.post('/api/contact-details', adminAuth, (req, res) => {
    const { phones, emails, address, office, factory } = req.body;
    // every Call and WhatsApp button dials these: a number with digits missing is refused, never saved (SX-4)
    const listed = Array.isArray(phones) ? phones.slice(0, 20).map((p) => String(p).slice(0, 50).trim()) : [];
    const wrong = listed.findIndex((p) => p && companyPhone(p).problem);
    if (wrong >= 0) {
      const which = wrong === 0 ? 'The main sales number' : wrong === 1 ? 'The office line' : `Phone number ${wrong + 1}`;
      return res.status(400).json({ error: `${which}: ${companyPhone(listed[wrong]).problem}`, field: ['phoneMain', 'phoneOffice'][wrong] || 'phones' });
    }

    const data = {
      phones: listed.filter(Boolean),
      emails: Array.isArray(emails) ? emails.slice(0, 20).map(e => String(e).slice(0, 200)) : [],
      address: cleanPlace(address, PARTS.address),
      office: cleanPlace(office, PARTS.office),
      factory: cleanPlace(factory, PARTS.factory)
    };

    const odd = notAnAddress(data);
    if (odd) return res.status(400).json({ error: 'This part of an address has a long number in it, like an account or a phone number. It stands on every quote, so it takes only an address.', field: odd });
    const wrongEmail = data.emails.findIndex((e) => e && !isEmail(e.trim()));
    if (wrongEmail >= 0) return res.status(400).json({ error: `"${data.emails[wrongEmail].slice(0, 60)}" is not an email address.`, field: 'emails' });

    const before = readJsonFile(contactsPath, null);
    if (!writeJsonFile(contactsPath, data)) {
      return res.status(500).json({ error: 'Failed to save contact details' });
    }
    writeJsonFile(undoPath, before ? { at: new Date().toISOString(), record: before } : {});
    audit('contact_details_saved', req);
    if (before) tellOfChange(before, data).catch((e) => logError('contact_change_mail_failed', e));
    res.json({ success: true, data, undo: !!before });
  });

  // "Undo" after a save (SX-4): the details as they were, once, within 15 minutes
  app.post('/api/contact-details/undo', adminAuth, (req, res) => {
    const u = readJsonFile(undoPath, {});
    if (!u?.record || !(Date.now() - Date.parse(u.at) <= UNDO_MS)) return res.status(409).json({ error: 'There is nothing to undo any more. Type the details you want and save.', code: 'nothing_to_undo' });
    const now = readJsonFile(contactsPath, null);
    if (!writeJsonFile(contactsPath, u.record)) return res.status(500).json({ error: 'It could not be undone. Try again.' });
    writeJsonFile(undoPath, {});
    audit('contact_details_undone', req);
    tellOfChange(now, u.record).catch((e) => logError('contact_change_mail_failed', e));
    res.json({ success: true, data: u.record });
  });

  return { companyAddress };
}
