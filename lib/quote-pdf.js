// BOX quote-pdf: a saved quote as a PDF, for the staff member to check and for the email to the
// buyer. Made here, only when asked for, from what is saved on the enquiry: what is on the paper
// comes from quoteSheet in lib/quote-rules.js, like the printed sheet, and the look follows its
// print styles (src/styles/team.css). Everything on it is plain text: no links, nothing of the
// buyer's in a file name or a path, no phone numbers. Drawn with pdfkit and the fonts in lib/fonts.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import sharp from 'sharp';
import { SHARP_SAFE } from './file-safety.js';
import { maySee } from './workspace.js';
import { quoteSheet, companyLines, MAX_QUOTE_LINES } from './quote-rules.js';
import { lineWords, unwritable, cannotWrite } from './quote-text.js';
import { waitsForVat, NEEDS_VAT } from './vat.js';

const FONT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fonts');
const FILES = { latin: 'inter-latin', 'latin-ext': 'inter-latin-ext', cyrillic: 'inter-cyrillic', ethiopic: 'noto-sans-ethiopic-ethiopic', arabic: 'noto-sans-arabic-arabic' };
const fontFile = (font, bold) => path.join(FONT_DIR, `${FILES[font]}-${bold ? 700 : 400}-normal.woff`);

const MM = 72 / 25.4, PX = 0.75;
const PAGE = { w: 595.28, h: 841.89, edge: 16 * MM };
const LEFT = PAGE.edge, RIGHT = PAGE.w - PAGE.edge, WIDE = RIGHT - LEFT;
const LONGEST = 4000; // letters in one text: more than any field of a quote can hold

/** The quote as a PDF (a Buffer). s: quoteSheet's words, logo: a PNG without transparency, or null. */
export async function drawQuote(s, logo = null) {
  const { default: PDFDocument } = await import('pdfkit'); // loaded with the first PDF, not with the site
  const doc = new PDFDocument({ size: 'A4', margin: 0, lang: 'en', info: { Title: `Quotation ${s.number}`, Author: s.business } });
  const parts = [], done = new Promise((resolve, reject) => { doc.on('data', (c) => parts.push(c)); doc.on('end', () => resolve(Buffer.concat(parts))); doc.on('error', reject); });
  const known = new Set();
  const use = (font, { bold, size }) => {
    const id = `${font}${bold ? '-bold' : ''}`;
    if (!known.has(id)) { doc.registerFont(id, fontFile(font, bold)); known.add(id); }
    return doc.font(id).fontSize(size);
  };
  const width = (text, font, st) => use(font, st).widthOfString(text);
  const wide = (words, st) => words.reduce((n, w) => n + w.width, 0) + Math.max(0, words.length - 1) * width(' ', 'latin', st);

  /** Text broken into lines no wider than `max`: [{ rtl, words }]. */
  function wrap(text, st, max) {
    const lines = [], space = width(' ', 'latin', st);
    for (const row of String(text).slice(0, LONGEST).split('\n')) {
      const { rtl, words } = lineWords(row) || { rtl: false, words: [] };
      let line = [], used = 0;
      const push = () => { lines.push({ rtl, words: line }); line = []; used = 0; };
      const add = (w) => { w.width = w.pieces.reduce((n, p) => n + width(p.text, p.font, st), 0); if (line.length && used + space + w.width > max) push(); used += (line.length ? space : 0) + w.width; line.push(w); };
      for (const w of words) {
        const n = w.pieces.reduce((sum, p) => sum + width(p.text, p.font, st), 0);
        if (n <= max) { add(w); continue; }
        // one word wider than its place: cut where it no longer fits
        const letters = [...w.text], at = Math.max(1, Math.floor(letters.length * max / n * 0.9));
        for (let k = 0; k < letters.length; k += at) { const cut = lineWords(letters.slice(k, k + at).join('')); if (cut) cut.words.forEach(add); }
      }
      push();
    }
    return lines;
  }
  /** One line, its baseline at y. align: 'right' ends it at x. */
  function drawLine({ rtl, words }, x, y, st, align) {
    const space = width(' ', 'latin', st);
    let at = align === 'right' ? x - wide(words, st) : x;
    const put = (text, font) => { use(font, st).fillColor(st.color || '#111111').text(text, at, y, { lineBreak: false, baseline: 'alphabetic' }); at += doc.widthOfString(text); };
    if (rtl) { for (const w of [...words].reverse()) { for (const p of w.pieces) put(p.text, p.font); at += space; } return; }
    // neighbours in the same font go in one piece, with the spaces between them
    const runs = [];
    words.forEach((w, i) => { if (i) runs.at(-1).text += ' '; for (const p of w.pieces) { if (runs.at(-1)?.font === p.font) runs.at(-1).text += p.text; else runs.push({ ...p }); } });
    for (const r of runs) put(r.text, r.font);
  }
  const lead = (st) => st.size * (st.lead || 1.45);
  let y = PAGE.edge;
  const room = (need) => { if (y + need <= PAGE.h - PAGE.edge) return false; doc.addPage(); y = PAGE.edge; return true; };
  /** Lines of text from the top at `top`; returns the height they take. */
  const block = (lines, x, top, st, align) => { lines.forEach((l, i) => drawLine(l, x, top + lead(st) * i + lead(st) * 0.5 + st.size * 0.36, st, align)); return lines.length * lead(st); };
  const rule = (at, color, thick) => doc.moveTo(LEFT, at).lineTo(RIGHT, at).lineWidth(thick).strokeColor(color).stroke();

  const small = { size: 9, color: '#444444' }, label = { size: 8.5, color: '#666666' }, body = { size: 10.5 }, strong = { size: 10.5, bold: true };

  /* the head: our logo, who we are */
  let h = 0;
  if (logo) { try { const img = doc.openImage(logo), w = 120 * PX, tall = Math.min(60, w * img.height / img.width); doc.image(img, LEFT, y, { fit: [w, tall] }); h = tall; } catch { /* the paper goes without a logo */ } }
  const name = { size: 12, bold: true };
  let right = block(wrap(s.business, name, 300), RIGHT, y, name, 'right');
  for (const line of s.from) right += block(wrap(line, small, 300), RIGHT, y + right, small, 'right');
  y += Math.max(h, right) + 14 * PX;
  rule(y, '#186078', 1.5 * PX);
  y += 22 * PX;

  /* the title, the number and the date */
  const title = { size: 24, bold: true, lead: 1.05 };
  let x = RIGHT;
  for (const [k, v] of [...s.facts].reverse()) {
    const a = wrap(k, label, 220), b = wrap(v, strong, 220), w = Math.max(...[...a.map((l) => wide(l.words, label)), ...b.map((l) => wide(l.words, strong))]);
    block(a, x - w, y, label); block(b, x - w, y + lead(label), strong);
    x -= w + 22 * PX;
  }
  block(wrap('Quotation', title, 260), LEFT, y + 2, title);
  y += lead(label) + lead(strong) + 14 * PX;

  if (s.to.length) {
    y += block(wrap('Prepared for', label, WIDE), LEFT, y, label);
    s.to.forEach((line, i) => { y += block(wrap(line, i ? body : strong, WIDE), LEFT, y, i ? body : strong); });
    y += 16 * PX;
  }

  /* the lines of the quote */
  const gap = 16, heads = ['Quantity', 'Unit price', 'Amount'], all = [...s.rows.map((r) => [r.qty, r.price, r.amount]), ...(s.extra ? [['', '', s.extra.amount]] : [])];
  const one = (text, st) => wrap(text, st, Infinity)[0];
  const colWidth = (st) => heads.map((t, k) => Math.max(wide(one(t, label).words, label), ...all.map((r) => wide(one(r[k], st).words, st))));
  let cell = body, cols = colWidth(cell);
  for (const size of [9, 8, 7, 6]) if (WIDE - cols.reduce((n, w) => n + w + gap, 0) < 130) { cell = { size }; cols = colWidth(cell); } // very large amounts
  const ends = [RIGHT - cols[2] - gap - cols[1] - gap, RIGHT - cols[2] - gap, RIGHT], first = Math.max(90, ends[0] - cols[0] - gap - LEFT);
  const headRow = () => { const hy = y + 6 * PX; block([one('Product', label)], LEFT, hy, label); heads.forEach((t, k) => block([one(t, label)], ends[k], hy, label, 'right')); y = hy + lead(label) + 6 * PX; rule(y, '#999999', PX); };
  y += 6 * PX;
  headRow();
  const row = (item, detail, cells) => {
    const a = wrap(item, detail === null ? body : strong, first), d = detail ? wrap(detail, { ...small, color: '#555555' }, first) : [];
    const tall = a.length * lead(strong) + d.length * lead(small);
    if (room(tall + 16 * PX)) headRow();
    y += 8 * PX;
    const top = y;
    block(a, LEFT, top, detail === null ? body : strong);
    block(d, LEFT, top + a.length * lead(strong), { ...small, color: '#555555' });
    cells.forEach((t, k) => { if (t) block([one(t, cell)], ends[k], top, { ...cell, lead: lead(strong) / cell.size }, 'right'); });
    y = top + tall + 8 * PX;
    rule(y, '#dddddd', PX);
  };
  for (const r of s.rows) row(r.item, r.detail, [r.qty, r.price, r.amount]);
  if (s.extra) row(s.extra.label, null, ['', '', s.extra.amount]);
  const sum = { size: 11.5, bold: true }, sums = s.sums || [];
  room(40 + sums.length * lead(body));
  rule(y, '#111111', 1.5 * PX);
  y += 8 * PX;
  // what stands above the total: before VAT, and the VAT
  for (const [k, v] of sums) { block([one(k, body)], LEFT, y, body); y += block([one(v, body)], RIGHT, y, body, 'right') + 3 * PX; }
  block([one('Total', sum)], LEFT, y, sum);
  y += block([one(s.total, sum)], RIGHT, y, sum, 'right') + 8 * PX + 16 * PX;

  /* the terms in two columns, the notes, who prepared it */
  const half = (WIDE - 24 * PX) / 2;
  const inPairs = (list) => Array.from({ length: Math.ceil(list.length / 2) }, (_, i) => {
    const pair = list.slice(i * 2, i * 2 + 2).map(([k, v]) => [one(k, label), wrap(v, strong, half)]);
    return { pair, tall: Math.max(...pair.map(([, v]) => lead(label) + v.length * lead(strong))) };
  });
  const drawPair = ({ pair, tall }) => { pair.forEach(([k, v], n) => { const at = LEFT + n * (half + 24 * PX); block([k], at, y, label); block(v, at, y + lead(label), strong); }); y += tall + 8 * PX; };
  for (const p of inPairs(s.terms)) { room(p.tall); drawPair(p); }
  y += 6 * PX;
  if (s.notes) { for (const line of wrap(s.notes.replace(/\n{3,}/g, '\n\n'), body, WIDE)) { room(lead(body)); y += block([line], LEFT, y, body); } y += 14 * PX; }
  /* the bank details, never cut in two by the end of a page, and how to accept */
  if (s.bank?.length) {
    const rows = inPairs(s.bank);
    room(lead(strong) + 6 * PX + rows.reduce((n, p) => n + p.tall + 8 * PX, 0));
    y += block([one('Bank details', strong)], LEFT, y, strong) + 6 * PX;
    rows.forEach(drawPair);
    y += 6 * PX;
  }
  if (s.accept) { const lines = wrap(s.accept, strong, WIDE); room(lines.length * lead(strong)); y += block(lines, LEFT, y, strong); }
  const foot = [...wrap(s.foot, { ...small, color: '#555555' }, WIDE), ...(s.kind ? wrap(s.kind, small, WIDE) : [])];
  room(36 * PX + foot.length * lead(small));
  y += 26 * PX;
  rule(y, '#dddddd', PX);
  block(foot, LEFT, y + 10 * PX, { ...small, color: '#555555' });
  doc.end();
  return done;
}

export function registerQuotePdf(app, { uploadsDir, publicDirs, leads, teamAuth, makeRateLimiter, audit, logError, companyAddress = () => ({}), readBranding = () => ({}), forPaper = () => ({}) }) {
  // the logo of the website as a small PNG on white; kept until the admin changes it
  let kept = { key: '', png: null };
  async function logoPng() {
    const own = String(readBranding()?.logo || '');
    const file = [own.startsWith('/uploads/') ? path.join(uploadsDir, path.basename(own)) : null, ...publicDirs.map((d) => path.join(d, 'logo.png'))].find((f) => f && fs.existsSync(f));
    if (!file) return null;
    const key = `${file}:${fs.statSync(file).mtimeMs}`;
    if (kept.key !== key) kept = { key, png: await sharp(file, SHARP_SAFE).resize({ width: 360, withoutEnlargement: true }).flatten({ background: '#ffffff' }).png().toBuffer().catch((e) => { logError('quote_pdf_logo_failed', e); return null; }) };
    return kept.png;
  }

  // one at a time: drawing takes the server's only thread for a moment, and its memory
  let last = Promise.resolve(), waiting = 0;
  function inTurn(fn) {
    if (waiting >= 8) return Promise.reject(Object.assign(new Error('Several PDFs are being made. Try again in a few seconds.'), { code: 'busy' }));
    waiting++;
    const mine = last.then(fn);
    last = mine.catch(() => {}).then(() => { waiting--; });
    return mine;
  }

  /**
   * The PDF of one saved quote: { pdf (Buffer), filename }, or { problems } when a part of it cannot
   * be written in the fonts we have. user: who asks; their email stands on it when the quote is theirs.
   */
  async function quotePdf(rec, q, user) {
    const by = q.by?.id === user?.id ? user?.email : '';
    const problems = unwritable(rec, q, by);
    if (problems.length) return { problems };
    const s = quoteSheet(rec, { ...q, items: (q.items || []).slice(0, MAX_QUOTE_LINES) }, companyLines(companyAddress()), by, forPaper(q.currency));
    return { pdf: await inTurn(async () => drawQuote({ ...s, number: q.number }, await logoPng())), filename: `${String(q.number || '').replace(/[^A-Za-z0-9-]/g, '') || 'Quotation'}.pdf` };
  }

  const limit = makeRateLimiter(Number(process.env.QUOTE_PDF_RATE_PER_MIN) || 20, 'quote-pdf');
  /** The quote that was asked for, for someone who may see it: { rec, q }, or null when the answer was given. A birr quote without the choice about VAT is a draft: no paper of it (WO-30). */
  async function find(req, res) {
    let rec;
    const no = (status, error, code) => { res.status(status).json({ error, ...(code && { code }) }); return null; };
    try { rec = await leads.get(req.params.id); } catch (e) { logError('lead_store_unavailable', e); return no(503, 'The enquiry list cannot be reached right now. Try again in a minute.', 'store_unavailable'); }
    if (!rec || !maySee(req.user, rec)) return no(404, 'Enquiry not found.');
    const q = [rec.quote, ...(Array.isArray(rec.quotes) ? rec.quotes : [])].find((x) => x && x.number === req.params.number);
    if (!q) return no(404, 'This quote is no longer on the enquiry.');
    return waitsForVat(q) ? no(409, NEEDS_VAT, 'vat_needed') : { rec, q };
  }

  // what the browser needs to print a quote and is in no other answer: the tax number and the bank details
  app.get('/api/team/inquiries/:id/quotes/:number/paper', limit, teamAuth, async (req, res) => {
    const found = await find(req, res);
    if (!found) return undefined;
    audit('quote_printed', req, { inquiry: found.rec.id, quote: found.q.number });
    res.set('Cache-Control', 'private, no-store');
    return res.json(found.q.paper ? forPaper(found.q.currency) : {});
  });

  app.get('/api/team/inquiries/:id/quotes/:number/pdf', limit, teamAuth, async (req, res) => {
    const found = await find(req, res);
    if (!found) return undefined;
    const { rec, q } = found;
    try {
      const r = await quotePdf(rec, q, req.user);
      if (r.problems) return res.status(422).json({ error: cannotWrite(r.problems), code: 'letters', problems: r.problems });
      audit('quote_pdf_made', req, { inquiry: rec.id, quote: q.number });
      res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${r.filename}"`, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'private, no-store' });
      return res.send(r.pdf);
    } catch (e) {
      if (e.code === 'busy') return res.status(503).json({ error: e.message, code: 'busy' });
      logError('quote_pdf_failed', e, { inquiry: rec.id });
      return res.status(500).json({ error: 'The PDF could not be made. Use "Print or save as PDF" instead.' });
    }
  });

  return { quotePdf };
}
