// The two emails an enquiry sends: the buyer's confirmation and the team's notice. Words and
// layout only; lib/enquiries.js decides whether and when they go out.

// THE WORDS OF THE BUYER'S EMAIL, all of them, per business line. Changing the email is a change
// here and nowhere else. "{reference}" may stand in any of them, the subject too. The opening,
// the subject and the signature are the owner's wording of 20 Dec 2026 (work order WO-34):
// each line thanks the buyer in its own name.
const SHARED = {
  subject: 'We have your request, reference {reference}',
  subjectPlain: 'We have your request', // when the request has no reference
  title: 'Thank You for Your Inquiry',
  dear: 'Dear {name},',
  hello: 'Hello,', // when what was typed as a name does not look like one
  reference: 'Your reference is {reference}. Please give it when you write to us.',
  asked: 'You asked for:',
  notYou: 'If you did not send this request, you can ignore this email.',
  regards: 'Best regards,',
};
const AGRI = {
  ...SHARED,
  thanks: 'Thank you for your enquiry to Olira Agro. We have received it and will get back to you within one working day.',
  signed: 'Olira Agro',
};
const PACK = {
  ...SHARED,
  thanks: 'Thank you for your request to Olira Packaging. We have received it and will get back to you within one working day.',
  signed: 'Olira Packaging',
};
export const BUYER_WORDS = { agri: AGRI, pack: PACK };

export const escapeHtml = (text) => String(text ?? '').trim()
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

/** An address the site may write to: one address and nothing else, so no second address, name or sentence can ride along. */
export const isPlainAddress = (v) => typeof v === 'string' && v.length <= 254 && /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/.test(v);

// a name, not a link or a sales pitch: letters first, and no "word.word" that a mail program turns into a link
const NAME_LIKE = /^[\p{L}\p{M}][\p{L}\p{M} .'-]{0,59}$/u, LINK_LIKE = /\.[\p{L}\p{M}]{2,}/u;
export const looksLikeName = (v) => NAME_LIKE.test(v) && !LINK_LIKE.test(v);

const num = (n) => Number(n).toLocaleString('en-US');
const colours = (c) => (c === 0 ? 'plain' : Number.isInteger(c) ? `${c} print colour${c === 1 ? '' : 's'}` : '');

/**
 * What the buyer asked for, as far as the site can check it: names and sizes as our own
 * catalogues write them, numbers, and choices from our lists. Never the message, the company,
 * the port or any other free text, because the form must not become a way to send a stranger's
 * words to anyone. products: both catalogues ({ id, name, sizes }).
 */
export function checkedLines({ product, bundle, design, terms }, products) {
  const named = (p, rest = []) => [p.name, ...rest].filter(Boolean).join(', ');
  const listed = (bundle || []).map((b) => `${named(b, [b.size])}: ${[num(b.qty), colours(b.colours)].filter(Boolean).join(', ')}`);
  const lines = [...listed];
  const drawn = design?.template && products.find((p) => p.id === design.template);
  if (drawn && !(bundle || []).some((b) => b.productId === drawn.id)) lines.push(named(drawn, [(drawn.sizes || []).find((s) => s.id === design.size)?.label]));
  const asked = String(product || '').trim().toLowerCase();
  const own = asked && products.find((p) => String(p.name || '').toLowerCase() === asked);
  if (own && own !== drawn && !(bundle || []).some((b) => b.productId === own.id)) lines.push(own.name);
  if (terms?.volumeMt != null) lines.push(`Volume: ${num(terms.volumeMt)} MT`);
  if (terms?.incoterm) lines.push(`Incoterm: ${terms.incoterm === 'Other' ? 'another term' : terms.incoterm}`);
  return lines;
}

const frame = (title, body) => `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
      <div style="background: linear-gradient(135deg, #39572f 0%, #2a3f20 100%); color: white; padding: 20px; border-radius: 8px 8px 0 0;">
        <h2 style="margin: 0;">${title}</h2>
      </div>
      <div style="background: #f9f9f9; padding: 20px; border-radius: 0 0 8px 8px; border: 1px solid #ddd;">${body}
      </div>`;

/** The buyer's confirmation: { subject, html }. lines: checkedLines above. closed: on a closed day, the
 *  next day we answer in words ("Monday 4 January"), from the manager's Working week (WO-29). */
export function buyerMail({ line, name, reference, lines, closed = null }) {
  const w = BUYER_WORDS[line] || AGRI, person = String(name || '').trim();
  const say = (text) => text.replaceAll('{reference}', reference || '');
  const p = (text) => `\n        <p>${escapeHtml(say(text))}</p>`;
  return {
    subject: say(reference ? w.subject : w.subjectPlain),
    html: `${frame(escapeHtml(w.title), [
      p(looksLikeName(person) ? w.dear.replace('{name}', () => person) : w.hello),
      p(w.thanks),
      closed ? p(`We are closed today and answer on ${closed}.`) : '',
      reference ? p(w.reference) : '',
      lines.length ? `${p(w.asked)}\n        <ul style="margin: 0; padding-left: 20px;">${lines.map((l) => `<li style="margin-bottom: 4px;">${escapeHtml(l)}</li>`).join('')}</ul>` : '',
      p(w.notYou),
      `\n        <p style="margin-top: 20px;">${escapeHtml(w.regards)}<br/><strong>${escapeHtml(w.signed)}</strong></p>`,
    ].join(''))}
    </div>`,
  };
}

/** The team's notice: { subject, html }. e: the enquiry as it came in, with what the server worked out. */
export function teamMail(e) {
  const row = (label, html) => (html ? `
        <div style="margin-bottom: 15px;">
          <strong style="color: #39572f;">${label}:</strong><br/>
          ${html}
        </div>` : '');
  const t = e.terms || {}, phone = escapeHtml(e.phone), product = escapeHtml(e.product || 'Not specified');
  const design = e.design ? (e.design.source === 'page' ? 'Design made on the product page in 3D' : `Design from the mockup studio${e.design.view === '3d' ? ' (3D box)' : ''}`) : '';
  return {
    subject: `New Product Inquiry: ${product.replace(/[\u0000-\u001f\u007f]+/g, ' ')}`,
    html: `${frame('New Product Inquiry', [
      row('Reference', escapeHtml(e.reference)),
      row('Product', product),
      row('Volume', t.volumeMt != null ? `${num(t.volumeMt)} MT` : ''),
      row('Destination port', escapeHtml(t.port)),
      row('Incoterm', escapeHtml(t.incoterm)),
      row('Shipment window', escapeHtml(t.window)),
      row('Sample', t.sample ? 'The buyer would like a sample first (tick box on the form).' : ''),
      row('Name', escapeHtml(e.name)),
      row('Email', `<a href="mailto:${escapeHtml(e.email)}">${escapeHtml(e.email)}</a>`),
      row('Phone', phone && `<a href="tel:${escapeHtml(String(e.phone).replace(/[^\d+]/g, ''))}">${phone}</a>`),
      row('Company', escapeHtml(e.company)),
      row('Market', e.market ? escapeHtml(`${e.market.name}, from the ${e.market.from}`) : ''),
      row('Message', escapeHtml(e.message || 'No message: the details are above.').replace(/\n/g, '<br/>')),
      e.bundle ? `
        <div style="margin-bottom: 15px;">
          <strong style="color: #39572f;">Quote bundle:</strong>
          <table style="border-collapse: collapse; margin-top: 6px; font-size: 14px;">
            ${e.bundle.map((b) => `<tr>
              <td style="padding: 4px 12px 4px 0;">${escapeHtml(b.name)}${b.size ? `, ${escapeHtml(b.size)}` : ''}${b.dims ? ` <span style="color:#666">(${escapeHtml(b.dims)})</span>` : ''}</td>
              <td style="padding: 4px 12px 4px 0; text-align: right;">${num(b.qty)}</td>
              <td style="padding: 4px 0; color: #666;">${b.colours === 0 ? 'plain' : b.colours ? `${b.colours} colour print` : ''}</td>
            </tr>`).join('')}
          </table>
        </div>` : '',
      row('Design and files', escapeHtml([design, e.fileNote].filter(Boolean).join(', '))),
      e.openUrl ? `
        <p style="margin: 22px 0 6px;"><a href="${escapeHtml(e.openUrl)}" style="display: inline-block; background: #186078; color: #ffffff; font-weight: bold; text-decoration: none; padding: 14px 26px; border-radius: 8px;">Open and accept</a></p>` : '',
      `
        <p style="margin: 14px 0 0; font-size: 13px; color: #595959;">Sent to: ${escapeHtml(e.sentTo)}</p>`,
    ].join(''))}
      <div style="background: #f0f0f0; padding: 15px; text-align: center; font-size: 12px; color: #666; border-radius: 0 0 8px 8px;">
        <p style="margin: 0;">This is an automated inquiry from Olira Agro Industry website</p>
      </div>
    </div>`,
  };
}
