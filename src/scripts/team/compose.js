// Reply composer: start from a template written for the team's line, send it
// from the website's mail account with the team member as Reply-To, attach
// files on the enquiry. If the website cannot send, the same email opens in the
// member's own mail app and can be logged on the timeline.
import { h, api, toast, confirmDialog } from '../admin/api.js';
import { askingAboutAccount } from './other-account.js';
import { detailsOf, GENERIC, unsentQuote, sentQuote, sentOf } from '../../../lib/lead-rules.js';
import { payable, mailWaitsForVat } from '../../../lib/vat.js';
import { dayKey } from '../../../lib/format.js';
import { measuresIn, packingIn, coloursIn } from '../../../lib/buyer-words.js';
import { money, unitMoney, unitFor, longDate } from '../../../lib/quote-rules.js';
import { askedFor } from './buyer-groups.js';
import { downloadPdf, settle, canEmail, quoteText } from './quote-send.js';
import { session, lineOf, CLOSED } from './session.js';

const first = (name) => String(name || '').trim().split(/\s+/)[0] || '';
const signOff = (l) => `Kind regards,\n${session.user.name}\n${lineOf(l) === 'pack' ? 'Olira Packaging' : 'Olira Agro Industry'}`;
const productOf = (l) => askedFor(l) || (lineOf(l) === 'pack' ? 'kraft paper bags' : 'our products');

/** What the buyer did not tell us yet, phrased as questions; what the packing list, the design, the form or the message already says is not asked again. */
export function missingQuestions(l) {
  const d = detailsOf(l), msg = l.message, generic = GENERIC.test(String(l.product || '').trim());
  if (lineOf(l) === 'pack') {
    const list = Array.isArray(l.bundle) ? l.bundle : [];
    const unsized = list.filter((b) => !b.size && !b.dims).map((b) => b.name);
    const measured = list.length || l.design || measuresIn(msg);
    const things = [...(list.length ? list : [{ name: l.design?.templateName || l.product }])].every((b) => unitFor(b) === 'bags') ? 'bags' : 'pieces';
    return [
      unsized.length ? `the size of the ${unsized.join(', ')}, or the dimensions you need` : !measured ? (generic ? 'the product and size, or the dimensions you need' : 'the size, or the dimensions you need') : null,
      !list.some((b) => b.qty) && !d.volume ? `the quantity of ${things}` : null,
      (list.length ? list.some((b) => !Number.isInteger(b.colours)) : !l.design) && !coloursIn(msg) ? 'how many colours your print uses' : null,
      !d.place ? 'where the order should be delivered' : null,
      !d.when ? 'when you need it' : null,
    ].filter(Boolean);
  }
  const asked = [
    !d.volume ? 'the quantity you need, in metric tons' : null,
    // a price to a port (CFR, CIF) needs the port; otherwise the country will do for now
    !d.port && (/^(CIF|CFR)/i.test(d.incoterm || '') || (!d.market && !/Djibouti/i.test(d.incoterm || ''))) ? 'the destination port' : null,
    !d.when ? 'your preferred shipment period' : null,
    generic ? 'the exact product and grade' : null,
  ].filter(Boolean);
  // the form has no question about the packing: it is asked along with another question, never on its own
  return asked.length && !packingIn(msg) ? [...asked, 'the packing you prefer, for example 25 kg or 50 kg bags'] : asked;
}
const bullets = (list) => list.map((q) => `- ${q}`).join('\n');

export function templatesFor(l) {
  const name = first(l.name), product = productOf(l), hi = name ? `Dear ${name},` : 'Hello,';
  const missing = missingQuestions(l);
  const hasArtwork = (l.files || []).some((f) => f.source === 'client');
  // nothing to print a logo from is needed for plain packaging, or for a design with words only
  const noLogo = (l.bundle?.length && l.bundle.every((b) => b.colours === 0)) || (l.design && !l.design.hasLogo && !l.design.hasArtwork && !!(l.design.text1 || l.design.text2));
  const artwork = hasArtwork ? 'We have received your artwork and will send a mockup for your approval.' : noLogo ? '' : 'Please also send your logo as a PDF, AI, EPS or SVG file so we can prepare a mockup.';
  const complete = 'Thank you for your request. We have everything we need, and your quote follows.';
  // two with a reason to answer (WO-12): only when the reason is true for this buyer
  const sent = sentQuote(l), runsOut = sent && /^\d{4}-\d{2}-\d{2}$/.test(sent.validUntil || '') && sent.validUntil >= dayKey() ? longDate(sent.validUntil) : '';
  const mockup = (l.files || []).filter((f) => f.kind === 'mockup' && f.source === 'team').at(-1);
  const common = {
    followup: {
      label: 'Follow up on a quote',
      subject: `Following up: ${product}`,
      body: `${hi}\n\nI am following up on our offer for ${product}. Do you have any questions, or shall we go ahead and reserve ${lineOf(l) === 'pack' ? 'production time' : 'volume'} for you?\n\n${signOff(l)}`,
    },
    ...(runsOut ? { expiry: {
      label: `Your quote runs out on ${runsOut}`,
      subject: `Your quote ${sent.number} runs out on ${runsOut}`,
      body: `${hi}\n\nOur quote ${sent.number} for ${product} is valid until ${runsOut}: until then the prices in it hold. If you would like to go ahead, reply to this email and we will confirm the next steps. If something should change, tell us and we will send a new version.\n\n${signOff(l)}`,
    } } : {}),
  };
  if (lineOf(l) === 'pack') {
    return {
      details: {
        label: missing.length ? 'Thank you, and a few details' : 'Thank you, your quote follows',
        subject: `Your request for ${product}`,
        body: [hi, missing.length ? `Thank you for your request. So we can quote accurately, could you confirm:\n${bullets(missing)}` : hasArtwork || noLogo ? complete : 'Thank you for your request. We have everything we need for the quote, and it follows.', artwork, signOff(l)].filter(Boolean).join('\n\n'),
      },
      ...(mockup ? { ready: {
        label: 'Your mockup is ready',
        subject: `Your mockup is ready: ${product}`,
        body: `${hi}\n\nYour mockup is ready: it is attached to this email. Please look at it and reply "Approved", or tell us what to change in the size, position or colours of the print. Once you approve it, we go on with your order.\n\n${signOff(l)}`,
        attach: mockup.id,
      } } : {}),
      mockup: {
        label: 'Mockup for approval',
        subject: `Mockup of your ${product}`,
        body: `${hi}\n\nPlease find attached a mockup of your bag with your design. Let us know if you would like any changes to the size, position or colours of the print, and we will update it.\n\n${signOff(l)}`,
      },
      quote: {
        label: 'Send the quote',
        subject: `Quote for ${product}`,
        body: `${hi}\n\nThank you for your interest. Our quote is below.\n\n[quote]\n\n${signOff(l)}`,
      },
      ...common,
    };
  }
  return {
    details: {
      label: missing.length ? 'Thank you, and a few details' : 'Thank you, your quote follows',
      subject: `Your enquiry about ${product}`,
      body: missing.length ? `${hi}\n\nThank you for your enquiry about ${product}. To prepare a price, could you confirm:\n${bullets(missing)}\n\nWe quote as soon as we have these details.\n\n${signOff(l)}` : `${hi}\n\n${complete}\n\n${signOff(l)}`,
    },
    quote: {
      label: 'Send the quote',
      subject: `Offer for ${product}`,
      body: `${hi}\n\nThank you for your interest in ${product}. Our offer is below.\n\n[quote]\n\n${signOff(l)}`,
    },
    samples: {
      label: 'Offer a sample',
      subject: `Sample of ${product}`,
      body: `${hi}\n\nWe would be glad to send a sample of ${product} for your quality evaluation. Please send the delivery address and, if you have one, your courier account number.\n\n${signOff(l)}`,
    },
    ...common,
  };
}

// The certificates a team can attach: uploaded and not expired (the server checks
// again when sending). Loaded once per page.
let certList = null;
const sendableCerts = () => (certList ||= api('/api/certifications').then((list) => (Array.isArray(list) ? list : []).filter((c) => c.file && ['valid', 'expiring'].includes(c.status))).catch(() => { certList = null; return []; }));

export function composer(l, { onSent, draft } = {}) {
  let ai = draft?.ai || ''; // the draft of the AI worker this email began as (WO-37): told to the server, which writes down whether it was changed
  const tpls = templatesFor(l);
  const select = h('select', { class: 'input', 'aria-label': 'Start from a template' },
    h('option', { value: '' }, 'Start from a template'),
    Object.entries(tpls).map(([k, t]) => h('option', { value: k }, t.label)));
  const subject = h('input', { class: 'input', name: 'subject', maxlength: '200', 'aria-label': 'Subject', placeholder: 'Subject' });
  const body = h('textarea', { class: 'input', name: 'body', rows: '10', maxlength: '10000', 'aria-label': 'Email', placeholder: `Write to ${l.name || 'the buyer'}` });
  if (draft) { subject.value = draft.subject || ''; body.value = draft.body || ''; if (draft.fromTemplate) body.dataset.fromTemplate = draft.fromTemplate; }
  else { subject.value = `Re: your enquiry${l.product && !/^(Agricultural products|Packaging)$/i.test(l.product) ? ` about ${l.product}` : ''}`; }

  // a birr quote that says nothing about VAT does not go to the buyer (WO-30): the email has no quote until it does
  const held = !!l.quote && mailWaitsForVat(l.quote, !!sentOf(l, l.quote)), quote = held ? null : l.quote;
  const PLACE = /\[Save a quote below[^\]]*\]/, withQuote = (text) => text.replace('[quote]', () => (quote ? quoteText(quote) : '[Save a quote below, then choose "Insert the quote"]'));
  // the saved quote as a PDF, made by the server when the email is sent
  const pdf = quote ? h('input', { type: 'checkbox', name: 'quotePdf', checked: draft?.quotePdf || null }) : null;
  const pdfBox = pdf ? h('fieldset', { class: 'a-fieldset t-attach' }, h('legend', { class: 'a-label' }, 'Quote'),
    h('div', { class: 't-attach-pdf' }, h('label', { class: 'a-check' }, pdf, `Attach quote ${l.quote.number} as a PDF`), h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => downloadPdf(l, l.quote) }, 'Look at the PDF'))) : held ? h('p', { class: 'a-note' }, `Quote ${l.quote.number} does not say whether VAT is added, included or does not apply, so it cannot go with an email.${CLOSED.includes(l.status) ? '' : ' Choose it under "Quote" and save.'}`) : null;
  const quoteGoes = () => !!quote && (pdf.checked || (body.value.includes(quote.number) && body.value.includes(money(quote.currency, payable(quote)))));

  const apply = async () => {
    const t = tpls[select.value];
    if (!t) return;
    if (body.value.trim() && body.dataset.fromTemplate !== 'yes') {
      const ok = await confirmDialog({ title: 'Replace your email?', body: 'The template replaces what you have written so far.', confirm: 'Replace' });
      if (!ok) { select.value = ''; return; }
    }
    subject.value = t.subject;
    body.value = withQuote(t.body);
    if (pdf && t === tpls.quote) pdf.checked = true;
    if (t.attach) { const box = form.querySelector(`input[name=attach][value="${CSS.escape(t.attach)}"]`); if (box) box.checked = true; }
    body.dataset.fromTemplate = 'yes';
    began('');
    body.focus();
  };
  select.addEventListener('change', apply);
  body.addEventListener('input', () => { body.dataset.fromTemplate = 'no'; if (!body.value.trim()) began(''); });

  const files = (l.files || []);
  const attach = files.length ? h('fieldset', { class: 'a-fieldset t-attach' }, h('legend', { class: 'a-label' }, 'Attach'),
    files.map((f) => h('label', { class: 'a-check' }, h('input', { type: 'checkbox', name: 'attach', value: f.id, checked: f.kind === 'mockup' && f.source === 'team' && (Date.now() - Date.parse(f.at)) < 86400000 ? true : null }), `${f.name}`))) : null;
  // importers ask for the certificates in almost every first exchange
  const certBox = h('fieldset', { class: 'a-fieldset t-attach t-certs', hidden: true }, h('legend', { class: 'a-label' }, 'Certificates'));
  sendableCerts().then((list) => {
    if (!list.length) {
      if (lineOf(l) === 'agri') { certBox.hidden = false; certBox.append(h('p', { class: 'a-note' }, 'No certificate files to send yet. The administrator uploads them in Admin, Certifications.')); }
      return;
    }
    certBox.hidden = false;
    certBox.append(...list.map((c) => h('label', { class: 'a-check' }, h('input', { type: 'checkbox', name: 'cert', value: c.id }),
      `${c.name}${c.issuer ? `, ${c.issuer}` : ''}${c.status === 'expiring' && c.daysLeft != null ? ` (expires in ${c.daysLeft} day${c.daysLeft === 1 ? '' : 's'})` : ''}`)));
  });
  const copyMe = session.user?.email ? h('label', { class: 'a-check' }, h('input', { type: 'checkbox', name: 'copyMe', checked: true }), `Send a copy to ${session.user.email}`) : null;
  const insertQuote = quote ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => {
    const text = quoteText(l.quote);
    const at = body.selectionStart ?? body.value.length;
    body.value = PLACE.test(body.value) ? body.value.replace(PLACE, () => text) : `${body.value.slice(0, at)}${text}${body.value.slice(at)}`;
    pdf.checked = true;
    body.focus();
  } }, `Insert quote ${l.quote.number}`) : null;

  const send = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Send email');
  const mailApp = h('a', { class: 'btn btn-secondary', href: '#', target: '_blank', rel: 'noopener' }, 'Open in my email app');
  const status = h('p', { class: 'a-note', role: 'status', 'aria-live': 'polite' });
  const logSent = h('button', { class: 'btn btn-ghost btn-sm', type: 'button', hidden: true }, 'I sent it from my email app, log it');

  const aiNote = h('p', { class: 'a-note', hidden: !ai || null }, 'It began as a draft of the AI worker. Read it through before you send it.');
  const began = (id) => { ai = id; form.dataset.ai = id; aiNote.hidden = !id; };
  const form = h('form', { class: 't-compose', 'data-compose': '', 'data-ai': ai, novalidate: true },
    // not every client came by email: nothing here that could only fail
    h('p', { class: 'a-note' }, canEmail(l) ? `To ${l.email}. ${session.user?.email ? `Replies from the buyer go to ${session.user.email}.` : 'Replies go to the company inbox.'}` : 'This enquiry has no email address, so the website cannot write to this buyer. If they gave you one, write from your own email app.'),
    h('div', { class: 't-compose-row' }, select, insertQuote), subject, body, aiNote, ...(canEmail(l) ? [pdfBox, attach, certBox, copyMe] : []),
    h('div', { class: 'a-actions' }, canEmail(l) ? send : null, mailApp, logSent), status);

  const refreshMailto = () => { mailApp.href = `mailto:${encodeURIComponent(l.email || '')}?subject=${encodeURIComponent(subject.value)}&body=${encodeURIComponent(body.value)}`; };
  [subject, body].forEach((el) => el.addEventListener('input', refreshMailto));
  refreshMailto();
  mailApp.addEventListener('click', () => { refreshMailto(); logSent.hidden = false; });
  logSent.addEventListener('click', async () => {
    const text = `${subject.value}\n\n${body.value}`.slice(0, 2000);
    // the quote was in it: one press says that the quote was sent, too
    if (quoteGoes() && unsentQuote(l)) { const rec = await settle(l, l.quote, 'mailbox', text); if (rec) onSent?.(rec); return; }
    try {
      const r = await api(`/api/team/inquiries/${encodeURIComponent(l.id)}/activity`, { method: 'POST', body: { type: 'email', text } });
      toast('Logged on the timeline.');
      onSent?.(r.inquiry);
    } catch (e) { toast(e.message, 'error'); }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!canEmail(l)) return toast('This enquiry has no email address. Call or message the buyer and log it below.', 'error');
    if (!subject.value.trim()) { toast('Add a subject.', 'error'); return subject.focus(); }
    if (body.value.trim().length < 10) { toast('Write the email first.', 'error'); return body.focus(); }
    if (/\[Save a quote below/.test(body.value)) { toast('Save the quote below and insert it, or remove the placeholder.', 'error'); return body.focus(); }
    send.disabled = true; send.textContent = 'Sending';
    status.textContent = 'Sending the email.';
    try {
      const attachments = [...form.querySelectorAll('input[name=attach]:checked')].map((i) => i.value);
      const certificates = [...form.querySelectorAll('input[name=cert]:checked')].map((i) => i.value);
      const withPdf = !!pdf?.checked, goes = quoteGoes();
      const r = await askingAboutAccount((more) => api(`/api/team/inquiries/${encodeURIComponent(l.id)}/reply`, { method: 'POST', body: { subject: subject.value, body: body.value, attachments, certificates, quote: withPdf ? l.quote.number : undefined, ...(ai && { draft: ai }), copyMe: form.querySelector('input[name=copyMe]')?.checked ?? false, ...more } }));
      status.textContent = '';
      if (!r) return;
      const parts = [goes ? `quote ${l.quote.number}` : '', certificates.length ? `${certificates.length} certificate${certificates.length === 1 ? '' : 's'}` : ''].filter(Boolean);
      toast(r.warning || `Email sent to ${l.email}${parts.length ? `, with ${parts.join(' and ')}` : ''}.`, r.warning ? 'error' : 'ok');
      subject.value = ''; body.value = ''; began(''); if (pdf) pdf.checked = false;
      onSent?.(r.inquiry);
    } catch (x) {
      if (/^draft_/.test(x.data?.code || '')) { began(''); status.textContent = x.message; toast(x.message, 'error'); return; }
      if (x.data?.code === 'held_back') { status.textContent = x.message; toast(x.message, 'error'); body.focus(); return; } // still this draft: it waits for a correction
      status.textContent = x.status === 503 || x.status === 502 ? `${x.message} Use "Open in my email app" instead${pdf?.checked ? ', attach the PDF yourself' : ''}, then log it.` : x.message;
      toast(x.message, 'error');
      logSent.hidden = false;
    } finally { send.disabled = false; send.textContent = 'Send email'; }
  });
  /** A draft of the AI worker goes into the email: from here on it is an email like any other. */
  form.__ai = async (d) => {
    if (body.value.trim() && body.dataset.fromTemplate !== 'yes' && !ai && !(await confirmDialog({ title: 'Replace your email?', body: 'The draft replaces what you have written so far.', confirm: 'Replace' }))) return;
    subject.value = d.subject; body.value = d.body; body.dataset.fromTemplate = 'no';
    began(d.id); refreshMailto();
    status.textContent = canEmail(l) ? 'The draft is in this email. Change what you want, then press Send email.' : '';
    body.focus({ preventScroll: true });
  };
  /** Put the saved quote into the email: its text in place and the PDF ticked. What was typed stays. */
  form.__quote = () => {
    if (!quote) return;
    const text = quoteText(l.quote), earlier = (l.quotes || []).filter((q) => q?.items).map(quoteText).find((t) => t !== text && body.value.includes(t));
    if (earlier) body.value = body.value.replace(earlier, () => text); // the version before, put in and not sent yet
    else if (PLACE.test(body.value)) body.value = body.value.replace(PLACE, () => text);
    else if (!body.value.includes(text)) {
      if (!body.value.trim() || body.dataset.fromTemplate === 'yes') { subject.value = tpls.quote.subject; body.value = withQuote(tpls.quote.body); body.dataset.fromTemplate = 'yes'; }
      else body.value = `${body.value.trimEnd()}\n\n${text}`;
    }
    pdf.checked = true;
    refreshMailto();
    status.textContent = `Quote ${l.quote.number} is saved and in this email. Read it through, then press Send email.`;
    body.focus({ preventScroll: true });
  };
  return form;
}
