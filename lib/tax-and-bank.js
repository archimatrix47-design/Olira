// BOX tax-and-bank (WO-30): what a buyer's accountant needs from Olira, kept by Olira's own
// accountant: whether Olira is registered for VAT, the rate, the tax number, and the bank details of
// each currency. Everything starts empty.
//
//   GET  /api/team/tax-and-bank                          the accountant and the manager: all of it
//   POST /api/team/tax-and-bank                          VAT registration, rate, tax number
//   POST /api/team/tax-and-bank/bank/:currency           types bank details in (they wait), or takes a waiting change back
//   POST /api/team/tax-and-bank/bank/:currency/answer    a manager confirms or refuses the change that waits
//   GET  /api/team/quote-terms                           the teams and the manager: which VAT choices a quote has, no number
//
// Changed bank details are the usual way to steal a payment, so they need two people: whoever typed
// any part of a waiting change can never confirm it, whatever their role, also after a new role or a
// new account with the same email address. Until a manager confirms, the old details (or none) stay
// on quotes. The accountant types them in; while there is no accountant, a manager may.
//
// Stored in DATA_DIR/tax-and-bank.json: never in the repository, never seeded, in no public answer.
// The audit log and the page's own list name who and when, with the last four digits at most.
import path from 'node:path';
import crypto from 'node:crypto';
import { siteUrl } from './site-basics.js';
import { isKey } from './format.js';
import { BANK_CURRENCIES, checkBank, checkTax, sameBank, bankLines, lastFour } from './bank-details.js';

const FILE = 'tax-and-bank.json';
const QUIET = 10 * 60 * 1000; // one email about a currency in ten minutes, as handing over does
const KEEP = 60; // lines of the page's own list
const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function registerTaxAndBank(app, { dataDir, readJsonFile, writeJsonFile, audit, logError, roleAuth, teamAuth, accountsPeople, sendEmail, loadEmailConfig, makeRateLimiter }) {
  const file = path.join(dataDir, FILE);
  const read = () => { const d = readJsonFile(file, null) || {}; return { tax: { registered: null, rate: null, taxNumber: '', ...d.tax }, bank: d.bank || {}, waiting: d.waiting || {}, log: Array.isArray(d.log) ? d.log : [] }; };
  const write = (d) => writeJsonFile(file, { ...d, log: d.log.slice(0, KEEP) });
  const both = roleAuth(['accountant', 'manager'], 'The tax and bank details are for the accountant and the manager.');
  const manager = roleAuth(['manager'], 'Only a manager confirms bank details.');
  const limit = makeRateLimiter(Number(process.env.TAX_AND_BANK_RATE_PER_MIN) || 20, 'tax-and-bank');

  const who = (u) => ({ id: u.id, name: u.name });
  const email = (v) => String(v || '').toLowerCase();
  /** Did this person type any part of the waiting change? By account, and by email address (a new account for the same person). */
  const typed = (w, u) => (w?.typers || []).some((t) => t.id === u.id || (email(t.email) && email(t.email) === email(u.email)));
  const mayType = (user) => user.role === 'accountant' || accountsPeople().accountants.length === 0;
  const names = (list) => list.map((p) => p.name);
  const line = (d, user, text) => { d.log.unshift({ at: new Date().toISOString(), by: who(user), text }); };
  const failed = (res) => res.status(500).json({ error: 'It could not be saved. Try again.' });

  /** What the page shows this person: the numbers are only in this answer and on a quote. */
  function view(user) {
    const d = read(), { accountants, managers } = accountsPeople();
    const bank = {}, waiting = {};
    for (const c of Object.keys(BANK_CURRENCIES)) {
      const b = d.bank[c], w = d.waiting[c];
      bank[c] = b?.value ? { value: b.value, typedBy: names(b.typers || []), confirmedBy: b.confirmed?.by?.name || '', at: b.confirmed?.at || null } : null;
      if (w) waiting[c] = { id: w.id, value: w.value, typedBy: names(w.typers), at: w.at, mine: typed(w, user), mayConfirm: user.role === 'manager' && !typed(w, user), confirmers: names(managers.filter((m) => !typed(w, m))) };
    }
    return { tax: { ...d.tax, by: d.tax.by?.name || '' }, bank, waiting, mayType: mayType(user), accountants: names(accountants), log: d.log.map((x) => ({ at: x.at, by: x.by?.name || '', text: x.text })) };
  }

  /** Every manager who can confirm hears that a change waits, without a number in it. Returns 'told', 'lately' or 'no mail'. */
  const told = new Map(); // currency -> when
  function tell(currency, w, user) {
    const to = accountsPeople().managers.filter((m) => !typed(w, m) && m.email), config = loadEmailConfig?.();
    if (!to.length || !config?.smtpUser || !config?.smtpPassword) return 'no mail';
    if (Date.now() - (told.get(currency) || 0) < QUIET) return 'lately';
    told.set(currency, Date.now());
    const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#222;max-width:640px"><p>${escHtml(user.name)} ${w.value ? 'typed in new bank details' : 'asked to take the bank details off'} for quotes in ${escHtml(BANK_CURRENCIES[currency])} (${currency}).</p><p>Nothing changes on quotes until a manager confirms it. Before you confirm, compare the number with the bank's own paper, and ask ${escHtml(user.name)} in person or by phone, not by email.</p><p><a href="${escHtml(siteUrl())}/team/manager/#taxbank">Open Tax and bank details</a></p></div>`;
    for (const m of to) Promise.resolve().then(() => sendEmail(m.email, `Bank details for ${currency} wait for a manager to confirm`, html)).catch((e) => { told.delete(currency); logError('bank_details_mail_failed', e, { member: m.id }); });
    return 'told';
  }

  /**
   * A change came into force: every other active manager and every accountant hears it at once, without
   * a number, so that somebody who did not expect it can stop it. Never held back by the quiet of the
   * email above. Returns 'told', 'nobody' (there is no one else) or 'no mail'.
   */
  function tellConfirmed(currency, w, user) {
    const { accountants, managers } = accountsPeople(), config = loadEmailConfig?.();
    const to = [...managers.map((m) => [m, 'manager']), ...accountants.map((m) => [m, 'accountant'])].filter(([m]) => m.id !== user.id && m.email);
    if (!to.length) return 'nobody';
    if (!config?.smtpUser || !config?.smtpPassword) return 'no mail';
    const at = new Date().toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Addis_Ababa' });
    const html = (page) => `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#222;max-width:640px"><p>${w.value ? 'New bank details stand on' : 'The bank details were taken off'} quotes in ${escHtml(BANK_CURRENCIES[currency])} (${currency}) from now on.</p><p>Typed in by ${escHtml(names(w.typers).join(' and '))}. Confirmed by ${escHtml(user.name)} on ${escHtml(at)}, Addis Ababa time.</p><p><strong>If you did not expect this, look at Tax and bank details now and tell the company owner.</strong></p><p><a href="${escHtml(siteUrl())}/team/${page}/#taxbank">Open Tax and bank details</a></p></div>`;
    for (const [m, page] of to) Promise.resolve().then(() => sendEmail(m.email, `Bank details for ${currency} were changed`, html(page))).catch((e) => logError('bank_details_mail_failed', e, { member: m.id }));
    return 'told';
  }

  app.get('/api/team/tax-and-bank', both, (req, res) => { res.set('Cache-Control', 'no-store'); res.json(view(req.user)); });

  // whoever typed a change in may take it back, also when an accountant was added since
  const own = (req) => req.body?.back === true && isKey(BANK_CURRENCIES, req.params.currency) && typed(read().waiting[req.params.currency], req.user);
  const onlyTypist = (req, res, next) => (mayType(req.user) || own(req) ? next() : res.status(403).json({ error: `The accountant types these in (${names(accountsPeople().accountants).join(', ')}). A manager confirms the bank details.` }));

  app.post('/api/team/tax-and-bank', limit, both, onlyTypist, (req, res) => {
    const r = checkTax(req.body?.tax);
    if (r.error) return res.status(400).json({ error: r.error, field: r.field });
    const d = read(), was = d.tax, now = r.value, said = [];
    if (was.registered !== now.registered) said.push(now.registered ? 'registered for VAT: yes' : now.registered === false ? 'registered for VAT: no' : 'registered for VAT: not said');
    if (was.rate !== now.rate) said.push(now.rate === null ? 'no VAT rate' : `VAT rate ${now.rate}%`);
    if (was.taxNumber !== now.taxNumber) said.push(now.taxNumber ? `a tax number ending in ${lastFour(now.taxNumber)}` : 'no tax number');
    if (said.length) {
      d.tax = { ...now, at: new Date().toISOString(), by: who(req.user) };
      line(d, req.user, `Saved: ${said.join(', ')}`);
      if (!write(d)) return failed(res);
      audit('tax_details_saved', req, { by: req.user.id, what: said.join(', ') });
    }
    res.json({ success: true, changed: said.length > 0, ...view(req.user) });
  });

  app.post('/api/team/tax-and-bank/bank/:currency', limit, both, onlyTypist, (req, res) => {
    const c = req.params.currency;
    if (!isKey(BANK_CURRENCIES, c)) return res.status(404).json({ error: 'Quotes have no such currency.' });
    const d = read(), w = d.waiting[c], inForce = d.bank[c]?.value || null;
    if (req.body?.back === true) {
      if (!w) return res.status(409).json({ error: 'Nothing waits any more. Look at the page again.' });
      delete d.waiting[c];
      line(d, req.user, `${c}: took back the change that waited${w.value ? ` (account ending in ${lastFour(w.value.account)})` : ''}`);
      if (!write(d)) return failed(res);
      told.delete(c);
      audit('bank_details_taken_back', req, { by: req.user.id, currency: c });
      return res.json({ success: true, ...view(req.user) });
    }
    let value = null;
    if (req.body?.remove === true) { if (!inForce) return res.status(409).json({ error: 'There are no bank details to take off.' }); } else {
      const r = checkBank(req.body?.bank);
      if (r.error) return res.status(400).json({ error: r.error, field: r.field });
      value = r.value;
    }
    if (sameBank(value, inForce)) return res.status(409).json({ error: `These are the bank details that quotes in ${c} have already.${w ? ' To drop the change that waits, press "Take this change back".' : ''}` });
    if (w && sameBank(value, w.value)) return res.json({ success: true, mail: 'same', ...view(req.user) });
    const me = { ...who(req.user), email: req.user.email }, typers = [...(w?.typers || []).filter((t) => t.id !== me.id), me];
    d.waiting[c] = { id: crypto.randomBytes(8).toString('hex'), value, typers, at: new Date().toISOString() };
    line(d, req.user, value ? `${c}: typed in bank details, account ending in ${lastFour(value.account)}. They wait for a manager` : `${c}: asked to take the bank details off. This waits for a manager`);
    if (!write(d)) return failed(res);
    audit('bank_details_typed', req, { by: req.user.id, currency: c, ...(value ? { last4: lastFour(value.account) } : { off: true }) });
    res.json({ success: true, mail: tell(c, d.waiting[c], req.user), ...view(req.user) });
  });

  app.post('/api/team/tax-and-bank/bank/:currency/answer', limit, manager, (req, res) => {
    const c = req.params.currency, yes = req.body?.confirm;
    if (!isKey(BANK_CURRENCIES, c)) return res.status(404).json({ error: 'Quotes have no such currency.' });
    if (typeof yes !== 'boolean' || typeof req.body?.id !== 'string') return res.status(400).json({ error: 'Confirm the change, or refuse it.' });
    const d = read(), w = d.waiting[c];
    // answered for exactly what was on the screen: a change made meanwhile has another id
    if (!w || w.id !== req.body.id) return res.status(409).json({ error: w ? 'The change was changed meanwhile. Look at it again before you confirm.' : 'Nothing waits any more. Look at the page again.', code: 'changed' });
    if (yes && typed(w, req.user)) {
      audit('bank_details_own_confirm_refused', req, { by: req.user.id, currency: c });
      return res.status(403).json({ error: 'You typed this in yourself, so somebody else must confirm it.', code: 'own' });
    }
    const four = w.value ? lastFour(w.value.account) : '', was = d.bank[c]?.value ? lastFour(d.bank[c].value.account) : '';
    if (yes) d.bank[c] = { value: w.value, typers: w.typers.map(who), confirmed: { by: who(req.user), at: new Date().toISOString() } };
    delete d.waiting[c];
    line(d, req.user, `${c}: ${yes ? 'confirmed' : 'refused'} ${w.value ? `the bank details of ${names(w.typers).join(' and ')}, account ending in ${four}` : 'taking the bank details off'}${yes && was ? ` (before: ${was})` : ''}`);
    if (!write(d)) return failed(res);
    told.delete(c);
    audit(yes ? 'bank_details_confirmed' : 'bank_details_refused', req, { by: req.user.id, typedBy: w.typers.map((t) => t.id), currency: c, ...(four ? { last4: four } : { off: true }), ...(was ? { before: was } : {}) });
    res.json({ success: true, ...(yes && { mail: tellConfirmed(c, w, req.user) }), ...view(req.user) });
  });

  /** The tax settings a new quote is made with: { registered, rate }. */
  const vatNow = () => { const { registered, rate } = read().tax; return { registered, rate }; };
  /** What stands on a quote in this currency: { taxNumber, bank: [[name, value]] }. Only for the quote itself. */
  const forPaper = (currency) => { const d = read(); return { taxNumber: d.tax.taxNumber || '', bank: bankLines(isKey(BANK_CURRENCIES, currency) ? d.bank[currency]?.value : null) }; };

  // the quote form asks which VAT choices there are: the rate, and nothing else of all this
  app.get('/api/team/quote-terms', teamAuth, (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ vat: vatNow() }); });

  return { vatNow, forPaper };
}
