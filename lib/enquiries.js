// BOX enquiries: a buyer's enquiry arriving from the website. It is checked, saved
// before any email is tried (so a mail problem never loses a buyer), routed to its team,
// and acknowledged. Working it afterwards is the enquiry-work box.
import { checkBundle } from './packaging-rules.js';
import { clientIp } from './site-basics.js';
import { cleanAgriTerms, GENERIC_PRODUCT, lineOfProduct, referenceOf } from './enquiry.js';
import { buyerMail, checkedLines, isPlainAddress, teamMail } from './enquiry-mail.js';
import { DEFAULT_WEEK, closedToday, nextAnswerDay, dayInWords } from './working-time.js';
import { marketOf } from './lead-rules.js';
import { sendOnce } from './send-once.js';

// How long a visitor waits for the two emails once the enquiry is saved. The page gives up after
// 15 seconds and the mail server may need longer, or never answer: the emails go on by themselves.
const MAIL_WAIT_MS = 6000;

export function registerEnquiries(app, { rateLimit, audit, logError, leads, sendEmail, loadEmailConfig, parseIntake, saveIntakeFiles, teamEmailsFor, managerEmails, workspaceUrl, catalogue, agriProducts, recordInquiry, cameFrom = () => null, mayConfirm, workWeek = () => DEFAULT_WEEK, mailWaitMs = MAIL_WAIT_MS }) {
  app.use('/api/inquiry', rateLimit);
  const once = sendOnce();
  setInterval(once.clear, 10 * 60 * 1000).unref(); // the codes go after their hour, also when nobody writes

  // Limits on what a stranger can leave and make us send (white-hat, 23 Nov 2026): files are
  // capped per address per day (real artwork is a few MB; 24 MB a request with no daily cap
  // filled the store in minutes). The thank-you mail has limits of its own: lib/confirmation-limits.js.
  const DAY_FILE_BUDGET = (Number(process.env.INTAKE_DAY_BUDGET_MB) || 60) * 1024 * 1024;
  const filesToday = new Map();
  const today = () => new Date().toISOString().slice(0, 10);
  const budgetLeft = (ip) => { const r = filesToday.get(ip); return r && r.day === today() ? DAY_FILE_BUDGET - r.bytes : DAY_FILE_BUDGET; };
  const spend = (ip, bytes) => { if (filesToday.size > 5000) filesToday.clear(); const r = filesToday.get(ip); filesToday.set(ip, { day: today(), bytes: (r && r.day === today() ? r.bytes : 0) + bytes }); };

  // Helper function to validate email
  // the length first: the pattern's time grows with the square of a long input, and one
  // 1 MB "address" froze the whole server for minutes (white-hat, 23 Nov 2026)
  function isValidEmail(email) {
    const s = String(email).trim();
    if (s.length > 254) return false;
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
  }

  // wait for p, but no longer than ms
  const atMost = (p, ms) => { let t; return Promise.race([p, new Promise((r) => { t = setTimeout(r, ms); })]).finally(() => clearTimeout(t)); };

  const newId = () => `inq_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  // Submit product inquiry
  app.post('/api/inquiry', (req, res, next) => parseIntake(req, res, next), async (req, res) => {
    const { name, email, company, message, product, phone, website } = req.body || {};
    const uploads = Object.values(req.files || {}).flat();

    // Honeypot: the hidden `website` field is invisible to humans. If it's
    // filled, this is almost certainly a bot — return success so the bot sees no
    // signal to adapt, but send nothing. This blocks the confirmation-email
    // amplification vector without adding friction for real users.
    if (typeof website === 'string' && website.trim() !== '') {
      audit('inquiry_honeypot', req);
      // the same answer as a real one, so nothing tells the two apart
      const same = await once(req.body.sendCode, async () => ({ status: 200, body: { success: true, message: 'Inquiry sent successfully', reference: referenceOf({ id: newId(), createdAt: Date.now(), line: req.body.line }), confirmed: true } }));
      return res.status(same.status).json(same.body);
    }

    // Validate required fields (the message is checked once the line is known: an
    // agriculture enquiry that names its product may leave it empty)
    if (!name || !email) {
      return res.status(400).json({ error: 'Missing required fields: name, email, message' });
    }

    // Validate field types and lengths
    if (typeof name !== 'string' || name.trim().length === 0 || name.length > 100) {
      return res.status(400).json({ error: 'Invalid name field' });
    }

    if (typeof email !== 'string' || !isValidEmail(email)) {
      return res.status(400).json({ error: 'Invalid email format' });
    }

    if (message != null && message !== '' && (typeof message !== 'string' || message.length > 2000)) {
      return res.status(400).json({ error: 'Invalid message field' });
    }

    // Validate optional fields
    if (company && (typeof company !== 'string' || company.length > 100)) {
      return res.status(400).json({ error: 'Invalid company field' });
    }

    // 200 matches the cap the products API applies to a product name, since the
    // dropdown now submits the product name itself rather than a short slug.
    if (product && (typeof product !== 'string' || product.length > 200)) {
      return res.status(400).json({ error: 'Invalid product field' });
    }

    if (phone && (typeof phone !== 'string' || phone.length > 20)) {
      return res.status(400).json({ error: 'Invalid phone field' });
    }

    // A quote bundle (several packaging products, sizes and quantities) is checked
    // against the live catalogue, including each product's minimum order. The page
    // checks the same minimums, but only this check counts.
    let bundle = null;
    if (req.body.bundle !== undefined && req.body.bundle !== '') {
      let raw = req.body.bundle;
      if (typeof raw === 'string') { try { raw = raw.length <= 8000 ? JSON.parse(raw) : null; } catch { raw = null; } }
      const r = checkBundle(raw, catalogue());
      if (r.error) return res.status(400).json({ error: r.error, ...(r.code ? { code: r.code, productId: r.productId, min: r.min } : {}) });
      bundle = r.items;
    }

    // Which team gets it: the page says so (data-line), a bundle is always
    // packaging, and a product named in the packaging catalogue is packaging even
    // when its name has no "bag" in it (pizza boxes, foil bags).
    const catalogueNames = new Set(catalogue().map((p) => p.name.toLowerCase()));
    const line = req.body.line === 'pack' || bundle || catalogueNames.has(String(product || '').toLowerCase()) ? 'pack'
      : req.body.line === 'agri' ? 'agri' : lineOfProduct(product);

    // The agriculture form's own fields: volume (MT), destination port, Incoterm and
    // shipment window (lib/enquiry.js). With a named product they can stand in for
    // the message; without one, the message must say what the buyer wants.
    let terms = null;
    if (line === 'agri') {
      const t = cleanAgriTerms(req.body);
      if (t.error) return res.status(400).json({ error: t.error, code: 'invalid_field', field: t.field });
      if (Object.keys(t.terms).length) terms = t.terms;
    }
    let design = null;
    if (line === 'pack' && typeof req.body.design === 'string' && req.body.design.length <= 2000) {
      try { design = cleanDesign(JSON.parse(req.body.design)); } catch { design = null; }
    }
    // The message is optional exactly where the form says it is (checkField in
    // src/scripts/common.js): a packing list, a studio design or a chosen export product
    // already says what the buyer wants. Until 19 Dec 2026 a packing list without a message
    // was refused here and the request was lost (BA-1).
    const picked = typeof product === 'string' ? product.trim() : '';
    const named = line === 'agri' && !GENERIC_PRODUCT.test(picked); // "Other" and "Several products" need words: the form asks for them
    const listed = line === 'pack' && !!(bundle?.length || design?.template);
    if (!String(message || '').trim() && !named && !listed) {
      return res.status(400).json({ error: 'Tell us what you need: choose a product, or write a message.', code: 'invalid_field', field: 'message' });
    }

    // Files and the studio design are only taken with a packaging request, and
    // only when the visitor ticked the box to send them.
    if (uploads.length && line !== 'pack') {
      return res.status(400).json({ error: 'Files can only be sent with a packaging request.' });
    }
    if (uploads.length && req.body.consent !== '1') {
      return res.status(400).json({ error: 'Tick the box to send your files with the request.' });
    }
    // One press, one enquiry: a request whose answer got lost comes again with the same code
    // and gets the first answer (lib/send-once.js). A refused request never comes this far.
    const { status, body } = await once(req.body.sendCode, takeIn);
    return res.status(status).json(body);

    async function takeIn() {
      // The lead is saved before any email is attempted, so a mail problem never loses it.
      const rec = await recordInquiryRecord({ name, email, company, message, product, phone, design, bundle, line, terms, came: cameFrom(req) }, false);
      const ip = clientIp(req); // now: the visitor may be gone before the emails are
      let fileNote = '', fileProblem = '';
      if (rec && uploads.length) {
        const size = uploads.reduce((n, u) => n + (u.size || u.buffer?.length || 0), 0);
        const r = size > budgetLeft(ip) ? { saved: [], rejected: uploads.map((u) => u.originalname), full: true }
          : await saveIntakeFiles(rec, uploads).catch((e) => { logError('inquiry_files_failed', e); return { saved: [], rejected: uploads.map((u) => u.originalname), full: true }; }); // the request itself is in, and the visitor hears that
        if (r.saved.length) spend(ip, size);
        const rejected = r.rejected.slice(0, 5);
        await updateInquiryRecord(rec, (cur) => {
          const mine = rec.files || [];
          cur.files = [...mine, ...(cur.files || []).filter((f) => !mine.some((m) => m.id === f.id))];
          if (rejected.length) cur.filesRejected = rejected;
        });
        fileNote = r.saved.length ? `${r.saved.length} file${r.saved.length === 1 ? '' : 's'} attached` : 'the files sent could not be kept';
        if (r.rejected.length) {
          audit('inquiry_files_rejected', req, { count: r.rejected.length, full: !!r.full });
          // the visitor is told at the end: the enquiry itself is in, and the team hears of it like any other
          if (!r.saved.length) fileProblem = r.full ? 'Your request is in, but the files could not be stored. Send them by email when we reply.' : 'Your request is in, but the files were not a type we accept (PDF, AI, EPS, SVG, PNG, JPG or WebP). Send them by email when we reply.';
        }
      }

      // The two emails, each on its own and with a mark of its own: a mistyped buyer address must
      // not read as "the team was not told", nor the other way round. With no mail account, or none
      // that answers, the enquiry is still in the workspaces, marked as not delivered.
      // A saved enquiry is answered after six seconds at most; the emails, and their marks, follow.
      const mail = { told: false, confirmed: null }; // confirmed: null while not tried
      const sending = sendEmails(mail).catch((e) => logError('inquiry_emails_failed', e)).then(async () => {
        if (rec && (mail.told || mail.confirmed !== null)) await updateInquiryRecord(rec, (cur) => { if (mail.told) cur.emailed = true; if (mail.confirmed !== null) cur.confirmed = mail.confirmed; });
      });
      if (rec) await atMost(sending, mailWaitMs); else await sending; // not saved: the email is all there is of it
      const told = mail.told, confirmed = mail.confirmed === true;
      recordInquiry(product, req, line); // count as a conversion, attributed to the product
      if (!rec && !told) return { status: 500, body: { error: 'Failed to send inquiry. Please try again.' } }; // neither kept nor delivered
      // A request that is saved has arrived, whatever the mail server did; telling the visitor it
      // failed made them send it again (a duplicate lead). The page shows the reference, and says
      // an email went out only when one did by now.
      const answer = { ...(rec ? { reference: referenceOf(rec) } : {}), confirmed };
      if (fileProblem) return { status: 400, body: { error: fileProblem, saved: true, ...answer } };
      return { status: 200, body: { success: true, message: told ? 'Inquiry sent successfully' : 'Inquiry received', ...(told ? {} : { saved: true, emailed: false }), ...answer } };

      async function sendEmails(mail) {
        const config = loadEmailConfig();
        if (!config || !config.recipientEmail) return;
        const buyer = String(email).trim(), reference = rec ? referenceOf(rec) : '';
        const writable = isPlainAddress(buyer);
        const send = async (to, mail, extra) => {
          try { await sendEmail(to, mail.subject, mail.html, extra); return true; } catch (error) { console.error('Email send error:', error); return false; }
        };
        // the sales team for this line and the managers get the notice too, on blind copy; Reply writes to the buyer
        const everyone = teamEmailsFor(line), managers = new Set(managerEmails());
        const copies = everyone.filter((m) => m.toLowerCase() !== String(config.recipientEmail).toLowerCase());
        const groups = [everyone.some((m) => !managers.has(m)) && `the ${line === 'pack' ? 'packaging' : 'agriculture'} team`, managers.size && 'the managers'].filter(Boolean);
        mail.told = await send(config.recipientEmail, teamMail({
          line, name, email, company, message, product, phone, terms, bundle, design, fileNote, reference,
          market: marketOf({ phone, email, line }), openUrl: rec && workspaceUrl(rec), sentTo: groups.join(' and ') || 'this mailbox only',
        }), { ...(copies.length ? { bcc: copies.join(', ') } : {}), ...(writable ? { replyTo: buyer } : {}) });
        // the buyer is thanked only for an enquiry that arrived, within the day's limits
        if ((rec || mail.told) && writable && mayConfirm(buyer, ip)) {
          // on a closed day (a weekly closed day or a holiday), the day we answer (WO-29)
          const now = Date.now(), week = workWeek(), next = closedToday(now, week) ? nextAnswerDay(now, week) : null;
          mail.confirmed = await send(buyer, buyerMail({ line, name, reference, closed: next ? dayInWords(next.key) : null, lines: checkedLines({ product, bundle, design, terms }, [...catalogue(), ...agriProducts()]) }));
        }
      }
    }
  });

  // Persist a submitted inquiry so the teams can work it. The lead is captured
  // here regardless of whether the notification email is delivered, so an SMTP
  // outage never silently loses a customer (and with the database down it waits
  // in a file: lib/lead-store.js). Values are stored raw (not HTML): the staff
  // screens render them as text content, never as markup.
  async function recordInquiryRecord(data, emailed) {
    try {
      const rec = {
        id: newId(),
        createdAt: new Date().toISOString(),
        name: String(data.name || '').trim().slice(0, 100),
        email: String(data.email || '').trim().slice(0, 200),
        company: String(data.company || '').trim().slice(0, 100),
        product: String(data.product || '').trim().slice(0, 200),
        phone: String(data.phone || '').trim().slice(0, 40),
        message: String(data.message || '').trim().slice(0, 2000),
        line: data.line === 'pack' || data.line === 'agri' ? data.line : lineOfProduct(data.product),
        emailed: !!emailed,
        status: 'new'
      };
      if (data.design) rec.design = data.design;
      if (data.bundle?.length) rec.bundle = data.bundle;
      if (data.terms) Object.assign(rec, data.terms); // volumeMt, port, incoterm, window, sample (lib/enquiry.js)
      if (data.came) rec.came = data.came; // which website or campaign brought them that day (lib/came-from.js); the Privacy page says so
      rec.ref = referenceOf(rec);
      return await leads.add(rec);
    } catch (err) {
      logError('inquiry_record_failed', err);
      return null;
    }
  }

  // The website's own additions (the files, the two mail marks) are made on a fresh copy and change
  // nothing else: the enquiry is in the inbox before the emails have gone, so someone may already
  // have accepted it (lib/lead-store.js).
  async function updateInquiryRecord(rec, fn) {
    try {
      return await leads.change(rec.id, fn);
    } catch (err) {
      logError('inquiry_update_failed', err);
      return null;
    }
  }

  // The bag design a visitor made in the packaging studio, kept so the packaging
  // team can re-render it. Only known settings, in range, are stored.
  function cleanDesign(d) {
    if (!d || typeof d !== 'object') return null;
    const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max) : '');
    const numIn = (v, lo, hi, dflt) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };
    const faceId = (v) => (typeof v === 'string' && /^[A-Za-z0-9]{1,16}$/.test(v) ? v : '');
    return {
      template: str(d.template, 40), templateName: str(d.templateName, 60),
      // a size id from the product's own sizes (small, medium, large for older bags)
      size: str(d.size, 30).toLowerCase().replace(/[^a-z0-9-]/g, '') || 'medium',
      ink: ['black', 'teal', 'leaf', 'red', 'white'].includes(d.ink) ? d.ink : 'black',
      text1: str(d.text1, 18), text2: str(d.text2, 28),
      // full artwork may be moved further than a logo (up to half the panel)
      scale: numIn(d.scale, 0.5, 1.4, 1), dx: numIn(d.dx, -600, 600, 0), dy: numIn(d.dy, -1600, 1600, 0),
      oneInk: d.oneInk === true, hasLogo: d.hasLogo === true,
      // what the studio's logo check found in the file, and whether the visitor
      // removed a white box from it on the preview (the file sent is the original)
      logoCheck: ['boxed', 'light'].includes(d.logoCheck) ? d.logoCheck : '',
      boxRemoved: d.boxRemoved === true,
      // a logo and text, or the visitor's own full artwork (sent as a file) across the print area
      mode: d.mode === 'artwork' ? 'artwork' : 'brand',
      fit: d.fit === 'contain' ? 'contain' : 'cover',
      hasArtwork: d.mode === 'artwork' && d.hasArtwork === true,
      // seen as a 3D box (lib/box-styles.js) rather than the photo, and on which board
      view: d.view === '3d' ? '3d' : 'photo',
      board: d.view === '3d' && ['kraft', 'white', 'foil'].includes(d.board) ? d.board : '',
      // made on a product page's 3D view rather than in the studio: how it is printed, and on which faces
      source: d.source === 'page' ? 'page' : 'studio',
      print: ['logo', 'wrap', 'faces'].includes(d.print) ? d.print : '',
      face: faceId(d.face),
      faces: Array.isArray(d.faces) ? d.faces.map(faceId).filter(Boolean).slice(0, 8) : [],
    };
  }
}
