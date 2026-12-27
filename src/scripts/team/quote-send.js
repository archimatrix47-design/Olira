// A saved quote on its way to the buyer: whether it was sent, its PDF to look at, download or share,
// and "I sent it another way". What counts as sent: lib/lead-rules.js. The email itself goes out
// from the reply (compose.js).
import { h, api, toast, getToken, formatDate, timeAgo } from '../admin/api.js';
import { askingAboutAccount } from './other-account.js';
import { askDialog } from '../admin/ask-dialog.js';
import { sentOf } from '../../../lib/lead-rules.js';
import { SENT_ANOTHER_WAY, money, unitMoney, longDate, renewedQuote } from '../../../lib/quote-rules.js';
import { payable, lineAmount, vatRows, howToAccept, NOT_AN_INVOICE, waitsForVat, mailWaitsForVat, PAPER } from '../../../lib/vat.js';
import { helloText } from './buyer-groups.js';
import { isEmail } from '../../../lib/text.js';

export const HOW = { email: 'by email', whatsapp: 'by WhatsApp', telegram: 'by Telegram', hand: 'by hand', mailbox: 'from their own mailbox' };
export const NOT_SENT = 'Saved, not sent';
/** An address the website can write to: not every client comes from the website's form. */
export const canEmail = (l) => isEmail(String(l?.email || '').trim());
/** "Saved, not sent", or when, how and by whom: "Sent 2 hours ago by WhatsApp, Hana". */
export function stateOf(l, q) {
  const s = sentOf(l, q);
  return s ? `Sent ${timeAgo(new Date(s.at).toISOString())} ${HOW[s.how] || ''}${s.by?.name ? `, ${s.by.name}` : ''}` : NOT_SENT;
}

/** Ask how the quote was sent and write it down; the changed enquiry, or null. One press, one answer. */
export async function sentAnotherWay(l, q) {
  const how = await askDialog({ title: `How did you send quote ${q.number}?`, body: 'It then counts as sent to the buyer.', choices: Object.entries(SENT_ANOTHER_WAY) });
  return how ? settle(l, q, how) : null;
}
/** Write down that the quote went out without the website. text: the email, when there was one. */
export async function settle(l, q, how, text) {
  try {
    const r = await api(`/api/team/inquiries/${encodeURIComponent(l.id)}/quote/sent`, { method: 'POST', body: { number: q.number, how, text } });
    toast(`Quote ${q.number} counts as sent.`);
    return r.inquiry;
  } catch (e) { toast(e.message, 'error'); return null; }
}

/** The quote as plain text for an email body. */
export function quoteText(q) {
  if (!q) return '';
  const cash = (n) => money(q.currency, n);
  const lines = q.items.map((it) => `${it.item}${it.detail ? ` (${it.detail})` : ''}: ${Number(it.qty).toLocaleString('en-US')} ${it.unit || ''} at ${unitMoney(q.currency, it.price)} per ${it.unit ? it.unit.replace(/s$/i, '') : 'unit'} = ${cash(q.paper >= PAPER ? lineAmount(it) : it.qty * it.price)}`);
  if (q.extra) lines.push(`${q.extraLabel || 'Other charges'}: ${cash(q.extra)}`);
  const t = q.terms || {};
  const terms = [
    t.incoterm ? `Terms: ${t.incoterm}${t.port ? ` ${t.port}` : ''}` : t.port ? `Delivery: ${t.port}` : null,
    t.packing ? `Packing: ${t.packing}` : null, t.shipment ? `Shipment: ${t.shipment}` : null, t.leadTime ? `Lead time: ${t.leadTime}` : null,
    t.payment ? `Payment: ${t.payment}` : null, q.validUntil ? `Valid until: ${longDate(q.validUntil)}` : null,
  ].filter(Boolean);
  const vat = vatRows(q, cash).map(([k, v]) => `${k}: ${v}`), last = q.paper >= PAPER ? [`\n${howToAccept(q.number)}\n${NOT_AN_INVOICE}`] : [];
  return [`Quote ${q.number}`, ...lines, ...vat, `Total: ${cash(payable(q))}`, '', ...terms, ...(q.notes ? [`\n${q.notes}`] : []), ...last].join('\n').trim();
}

/** "Renew for 7 days" on an expired quote (WO-11): the same quote as a new version, valid a week from today, still to be sent. */
export async function renewQuote(l) {
  const quote = renewedQuote(l.quote), day = quote.validUntil;
  try {
    const r = await askingAboutAccount((more) => api(`/api/team/inquiries/${encodeURIComponent(l.id)}/quote`, { method: 'POST', body: { quote, ...more } }));
    if (!r) return null;
    const made = r.inquiry.quote, rate = made.vat?.rate;
    toast(`Quote ${made.number} made, valid until ${longDate(day)}.${rate && rate !== l.quote.vat?.rate ? ` VAT is ${rate}% now.` : ''} ${waitsForVat(made) ? 'Open it and choose about VAT, then send it.' : 'Send it to the buyer.'}`);
    return r.inquiry;
  } catch (e) { toast(e.message, 'error'); return null; }
}

/* ---------- the PDF ---------- */
async function pdfFile(l, q) {
  let res;
  try { res = await fetch(`/api/team/inquiries/${encodeURIComponent(l.id)}/quotes/${encodeURIComponent(q.number)}/pdf`, { headers: { Authorization: `Bearer ${getToken()}` } }); } catch (e) { throw new Error('Could not reach the server. Check the connection and try again.'); }
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || 'The PDF could not be made. Use "Print or save as PDF" instead.');
  return new File([await res.blob()], `${q.number}.pdf`, { type: 'application/pdf' });
}
function keep(file) {
  const a = h('a', { href: URL.createObjectURL(file), download: file.name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const reminder = (l, q) => (sentOf(l, q) ? '' : ' Once the buyer has it, press "Sent by WhatsApp" or "Sent by Telegram".');
/** The quote as text for a chat (WO-14): the first words, then the quote, ready to paste in WhatsApp or Telegram. */
export const chatText = (l, q) => `${helloText(l)}\n\n${quoteText(q)}`;
async function copyText(l, q) {
  try { await navigator.clipboard.writeText(chatText(l, q)); toast(`Quote ${q.number} copied as text. Paste it in the chat.${reminder(l, q)}`); }
  catch (e) { toast('Copying did not work here. Use "Download the PDF" instead.', 'error'); }
}
export async function downloadPdf(l, q) {
  try { keep(await pdfFile(l, q)); toast(`Quote ${q.number} downloaded.${reminder(l, q)}`); } catch (e) { toast(e.message, 'error'); }
}
// phones, and some computers, hand a file straight to WhatsApp or another app
const canShare = () => { try { return !!navigator.canShare?.({ files: [new File(['x'], 'quote.pdf', { type: 'application/pdf' })] }); } catch (e) { return false; } };
async function sharePdf(l, q) {
  let file;
  try { file = await pdfFile(l, q); } catch (e) { return toast(e.message, 'error'); }
  try { await navigator.share({ files: [file], title: `Quotation ${q.number}` }); toast(`Quote ${q.number} shared.${reminder(l, q)}`); }
  catch (e) { if (e.name !== 'AbortError') { keep(file); toast(`Sharing did not work here, so quote ${q.number} was downloaded.`); } } // AbortError: they closed the list of apps
}

/** Under "Quote" on the enquiry: the state of the saved quote and what can be done with it. */
export function quoteBar(l, { onChange, onSend, onPrint, onVat }) {
  const q = l.quote;
  if (!q) return null;
  const sent = sentOf(l, q), btn = (text, onclick, cls = 'btn-secondary') => h('button', { class: `btn ${cls} btn-sm`, type: 'button', onclick }, text);
  // a birr quote without the choice about VAT is a draft; one from before the choice existed may be printed, not emailed (WO-30)
  const first = mailWaitsForVat(q, !!sent), choose = first && onVat ? btn('Choose about VAT', onVat, 'btn-primary') : null;
  if (waitsForVat(q)) return h('div', { class: 't-quote-bar' }, h('p', {}, h('span', { class: 'a-tag warn' }, 'Draft'), ' ', h('span', { title: formatDate(q.at) }, `Saved ${timeAgo(q.at)}${q.by?.name ? ` by ${q.by.name}` : ''}. It does not say yet whether VAT is added, included or does not apply. Until it does, it cannot be sent, printed or made into a PDF.`)), choose ? h('div', { class: 'a-actions' }, choose) : null);
  return h('div', { class: 't-quote-bar' },
    h('p', {}, h('span', { class: `a-tag${sent ? '' : ' warn'}` }, sent ? 'Sent' : NOT_SENT), ' ',
      h('span', { title: formatDate(sent ? new Date(sent.at).toISOString() : q.at) }, sent ? `${stateOf(l, q).replace(/^Sent (.)/, (_, a) => a.toUpperCase())}.` : `Saved ${timeAgo(q.at)}${q.by?.name ? ` by ${q.by.name}` : ''}. ${canEmail(l) ? 'The buyer does not have it yet.' : 'This enquiry has no email address: send the PDF by WhatsApp or print it, then say so here.'}`)),
    h('div', { class: 'a-actions' },
      !sent && canEmail(l) ? (first ? choose : btn('Send by email', onSend, 'btn-primary')) : null,
      // a phone hands the PDF to WhatsApp or Telegram; a laptop copies the quote as text or downloads it
      canShare() ? btn('Share the PDF', () => sharePdf(l, q), !sent && !canEmail(l) ? 'btn-primary' : 'btn-secondary') : null,
      btn('Copy the quote as text', () => copyText(l, q)),
      btn('Download the PDF', () => downloadPdf(l, q)),
      btn('Print or save as PDF', onPrint)),
    sent ? null : h('div', { class: 'a-actions t-sent-how' }, h('span', { class: 'a-note' }, 'Then, once they have it:'),
      ...['whatsapp', 'telegram'].map((how) => btn(`Sent by ${SENT_ANOTHER_WAY[how]}`, async (e) => { if (e.currentTarget.disabled) return; e.currentTarget.disabled = true; const rec = await settle(l, q, how); if (rec) onChange(rec); else e.currentTarget.disabled = false; })),
      btn('I sent it another way', async () => { const rec = await sentAnotherWay(l, q); if (rec) onChange(rec); })));
}
