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
// Since the white-hat's round 6: an account the site administrator made or changed can neither type in nor
// confirm for three days (SEC-27); whoever confirms types the last four signs of the account number from the
// bank's own paper (SEC-28); and every "waits" and "changed" email also goes to the owner's fixed address
// (lib/notices.js). An email that did not leave stays marked on the change and is tried again (SEC-31).
//
// Stored in DATA_DIR/tax-and-bank.json: never in the repository, never seeded, in no public answer.
// The audit log and the page's own list name who and when, with the last four digits at most.
import path from 'node:path';
import crypto from 'node:crypto';
import { siteUrl } from './site-basics.js';
import { isKey } from './format.js';
import { BANK_CURRENCIES, checkBank, checkTax, sameBank, bankLines, lastFour } from './bank-details.js';
import { ownerAddress, samePerson, mailOn, sendToEach, soon, hourly, handsOffUntil, inWords } from './notices.js';

const FILE = 'tax-and-bank.json';
const QUIET = 10 * 60 * 1000; // one email about a currency in ten minutes, as handing over does
const MOST = 3; // and three in an hour: "type in, take back" cannot fill a mailbox (SEC-33)
const KEEP = 60; // lines of each of the page's two lists: what was confirmed or refused is never pushed out by the rest (SEC-32)
const DAY = 24 * 60 * 60 * 1000;
const FIRST_SETUP = DAY; // from the first confirmed details on: until then nothing is held up
const AGAIN = 10 * 60 * 1000, LATER = 60 * 60 * 1000, GIVE_UP = 7 * DAY; // an email that did not leave is tried again this often in the first hour, then every hour, for a week
const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function registerTaxAndBank(app, { dataDir, readJsonFile, writeJsonFile, audit, logError, roleAuth, teamAuth, accountsPeople, sendEmail, loadEmailConfig, makeRateLimiter }) {
  const file = path.join(dataDir, FILE);
  const read = () => { const d = readJsonFile(file, null) || {}, list = (x) => (Array.isArray(x) ? x : []); return { tax: { registered: null, rate: null, taxNumber: '', ...d.tax }, bank: d.bank || {}, waiting: d.waiting || {}, log: list(d.log), decided: list(d.decided), ...(d.firstAt && { firstAt: d.firstAt }) }; };
  const write = (d) => writeJsonFile(file, { ...d, log: d.log.slice(0, KEEP), decided: d.decided.slice(0, KEEP) });
  const both = roleAuth(['accountant', 'manager'], 'The tax and bank details are for the accountant and the manager.');
  const manager = roleAuth(['manager'], 'Only a manager confirms bank details.');
  const limit = makeRateLimiter(Number(process.env.TAX_AND_BANK_RATE_PER_MIN) || 20, 'tax-and-bank');

  const who = (u) => ({ id: u.id, name: u.name });
  const person = (u) => ({ ...who(u), email: u.email || '' });
  /** Did this person type any part of the waiting change? By account, and by email address (a new account for the same person). */
  const typed = (w, u) => (w?.typers || []).some((t) => t.id === u.id || samePerson(t.email, u.email));
  const mayType = (user) => user.role === 'accountant' || accountsPeople().accountants.length === 0;
  const names = (list) => list.map((p) => p.name);
  const line = (d, user, text, list = 'log') => { d[list].unshift({ at: new Date().toISOString(), by: who(user), text }); };
  const asPeople = (list) => list.map((p) => ({ name: p.name, email: p.email || '' }));

  /**
   * From when this account may type in or confirm: a time that is still to come, or null. Whoever holds the
   * site administrator's sign-in can make accounts; three days give the people who are told time to act.
   * The first setup is not held up: it counts from a day after the first details were confirmed.
   */
  function mayFrom(id, d) {
    if (!d.firstAt || Date.now() - Date.parse(d.firstAt) < FIRST_SETUP) return null;
    const { accountants, managers } = accountsPeople();
    return handsOffUntil([...accountants, ...managers].find((m) => m.id === id)?.adminSetAt);
  }
  function tooNew(req, res, d) {
    const from = mayFrom(req.user.id, d);
    if (!from) return false;
    audit('bank_details_new_account_refused', req, { by: req.user.id, currency: req.params.currency });
    res.status(403).json({ error: `The site administrator made or changed your account less than three days ago. It can type in and confirm bank details from ${inWords(from)}.`, code: 'new_account', from });
    return true;
  }
  const safe = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const failed = (res) => res.status(500).json({ error: 'It could not be saved. Try again.' });

  /** What the page shows this person: the numbers are only in this answer and on a quote. */
  function view(user) {
    const d = read(), { accountants, managers } = accountsPeople();
    const bank = {}, waiting = {}, untold = {}, gaveUp = Object.keys(BANK_CURRENCIES).filter((c) => d.waiting[c]?.gaveUp || (!d.waiting[c]?.untold && d.bank[c]?.gaveUp));
    for (const c of Object.keys(BANK_CURRENCIES)) {
      const b = d.bank[c], w = d.waiting[c];
      bank[c] = b?.value ? { value: b.value, typedBy: names(b.typers || []), typers: asPeople(b.typers || []), confirmedBy: b.confirmed?.by?.name || '', confirmer: asPeople([b.confirmed?.by || {}])[0], at: b.confirmed?.at || null } : null;
      if (b?.untold) untold[c] = 'changed';
      if (w) {
        const able = managers.filter((m) => !typed(w, m)), from = (m) => mayFrom(m.id, d);
        waiting[c] = { id: w.id, value: w.value, typedBy: names(w.typers), typers: asPeople(w.typers), at: w.at, mine: typed(w, user), mayConfirm: user.role === 'manager' && !typed(w, user) && !mayFrom(user.id, d), confirmers: names(able.filter((m) => !from(m))), later: able.filter(from).map((m) => ({ name: m.name, from: from(m) })) };
        if (w.untold) untold[c] = 'waits';
      }
    }
    return { tax: { ...d.tax, by: d.tax.by?.name || '' }, bank, waiting, mayType: mayType(user), accountants: names(accountants), mayFrom: mayFrom(user.id, d), untold, gaveUp, owner: !!ownerAddress(), log: [...d.log, ...d.decided].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).map((x) => ({ at: x.at, by: x.by?.name || '', text: x.text })) };
  }

  /* ---------------- who hears of it ---------------- */
  const page = (role) => `<p><a href="${escHtml(siteUrl())}/team/${role}/#taxbank">Open Tax and bank details</a></p>`;
  const letter = (...parts) => `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#222;max-width:640px">${parts.join('')}</div>`;
  const full = (p) => escHtml(p.email ? `${p.name} (${p.email})` : p.name), fullNames = (list) => list.map(full).join(' and ');
  const keyOf = (m) => m.member || 'owner';
  const send = (mails, what, failed = new Set()) => sendToEach(sendEmail, loadEmailConfig?.(), mails, (e, m) => { failed.add(keyOf(m)); logError(what, e, { member: keyOf(m) }); });
  /**
   * The same about a change of the bank details: { r, got }. Whoever got it already is left out, and an
   * email that reached nobody but those who typed the change in is 'own': the others still do not know (SEC-31).
   */
  async function sendAbout(x, typers, all) {
    const mails = all.filter((m) => !(x.got || []).includes(keyOf(m))), failed = new Set();
    if (!mails.length) return { r: all.length ? 'told' : 'nobody', got: [] };
    const r = await send(mails, 'bank_details_mail_failed', failed), got = mails.filter((m) => !failed.has(keyOf(m)));
    const own = (m) => typers.some((t) => t.id === m.member || samePerson(t.email, m.to));
    return { r: r === 'part' && got.every(own) ? 'own' : r, got: ['told', 'part'].includes(r) ? got.map(keyOf) : [] };
  }
  const owner = (subject, html) => (ownerAddress() ? [{ to: ownerAddress(), subject, html }] : []);

  /**
   * Every manager who did not type it, and the owner's address, hear that a change waits, without a
   * number in it: one email about a currency in ten minutes and three in an hour. Resolves to { r, got }:
   * what lib/notices.js sendToEach says, 'own' or 'lately', and who got it.
   */
  const waitMails = hourly(MOST, QUIET);
  async function tell(currency, w) {
    const user = w.typers.at(-1), to = accountsPeople().managers.filter((m) => !typed(w, m) && m.email);
    const subject = `Bank details for ${currency} wait for a manager to confirm`;
    const html = letter(`<p>${full(user)} ${w.value ? 'typed in new bank details' : 'asked to take the bank details off'} for quotes in ${escHtml(BANK_CURRENCIES[currency])} (${currency}).</p><p>Nothing changes on quotes until a manager confirms it. Before you confirm, compare the number with the bank's own paper, and ask ${escHtml(user.name)} in person or by phone, not by email.</p>`, page('manager'));
    const mails = [...to.map((m) => ({ to: m.email, subject, html, member: m.id })), ...owner(subject, html)];
    if (!mails.length || !mailOn(loadEmailConfig?.())) return { r: mails.length ? 'no mail' : 'nobody', got: [] };
    const giveBack = waitMails.take(currency);
    if (!giveBack) return { r: 'lately', got: [] };
    const out = await sendAbout(w, w.typers, mails);
    if (!heard(out.r)) giveBack();
    return out;
  }

  /**
   * A change came into force: every other active manager, every accountant and the owner's address hear
   * it at once, without a number, so that somebody who did not expect it can stop it. Never held back by
   * the limits of the email above.
   */
  function tellConfirmed(currency, b) {
    const { accountants, managers } = accountsPeople(), by = b.confirmed.by, subject = `Bank details for ${currency} were changed`;
    const at = new Date(b.confirmed.at).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Addis_Ababa' });
    const html = (role) => letter(`<p>${b.value ? 'New bank details stand on' : 'The bank details were taken off'} quotes in ${escHtml(BANK_CURRENCIES[currency])} (${currency}) from now on.</p><p>Typed in by ${fullNames(b.typers)}. Confirmed by ${full(by)} on ${escHtml(at)}, Addis Ababa time.</p><p><strong>If you did not expect this, look at Tax and bank details now and tell the company owner.</strong></p>`, page(role));
    const mails = [...managers.map((m) => [m, 'manager']), ...accountants.map((m) => [m, 'accountant'])].filter(([m]) => m.id !== by.id && m.email).map(([m, role]) => ({ to: m.email, subject, html: html(role), member: m.id }));
    return sendAbout(b, b.typers || [], [...mails, ...owner(subject, html('manager'))]);
  }

  /** The tax number, the rate or the registration changed: one person can do that, so the managers and the owner's address are told (SEC-29). */
  const taxMails = hourly(MOST);
  async function tellTax(user, said) {
    const subject = 'The tax details on Olira\'s quotes were changed', to = accountsPeople().managers.filter((m) => m.id !== user.id && m.email);
    const html = letter(`<p>${full(user)} changed the tax details: ${escHtml(said.map((x) => x.replace(/ ending in .*/, '')).join(', '))}. They stand on every new quote from now on.</p><p>If you did not expect this, look at Tax and bank details and ask ${escHtml(user.name)}.</p>`, page('manager'));
    const mails = [...to.map((m) => ({ to: m.email, subject, html, member: m.id })), ...owner(subject, html)];
    if (!mails.length || !mailOn(loadEmailConfig?.())) return mails.length ? 'no mail' : 'nobody';
    const giveBack = taxMails.take('tax');
    if (!giveBack) return 'lately';
    const r = await send(mails, 'tax_details_mail_failed');
    if (r === 'none') giveBack();
    return r;
  }

  /**
   * "untold" stands on a change from the moment it is saved until somebody was told: 'waits' or
   * 'changed'. The answer to the page waits a few seconds for the mail server; whatever did not leave
   * is tried again on a timer, for a week (SEC-31). After that the page goes on saying so until somebody
   * else has read it there.
   */
  const heard = (r) => ['told', 'part', 'lately'].includes(r);
  function settled(list, currency, id, { r, got }) {
    if (!heard(r) && !got.length) return r;
    const d = read(), x = d[list][currency];
    if (!x?.untold || x.untold !== id) return r;
    if (heard(r)) { delete x.untold; delete x.got; } else x.got = [...new Set([...(x.got || []), ...got])];
    write(d);
    return r;
  }
  const notify = (list, currency, x) => (list === 'waiting' ? tell(currency, x) : tellConfirmed(currency, x)).then((r) => settled(list, currency, x.untold, r));
  async function tryAgain(now = Date.now()) {
    for (const list of ['waiting', 'bank']) for (const c of Object.keys(BANK_CURRENCIES)) {
      const d = read(), x = d[list][c];
      if (!x?.untold || x.gaveUp) continue;
      const age = now - Date.parse(list === 'waiting' ? x.at : x.confirmed.at);
      if (now - Date.parse(x.triedAt) < (age < LATER ? AGAIN : LATER)) continue;
      if (age > GIVE_UP) { x.gaveUp = true; write(d); continue; }
      x.triedAt = new Date(now).toISOString(); // written first: another copy of the server leaves it alone
      if (write(d)) await notify(list, c, x);
    }
  }
  setInterval(() => tryAgain().catch((e) => logError('bank_details_mail_failed', e)), AGAIN).unref();
  /** Marks a change as not told yet. */
  const untold = () => ({ untold: crypto.randomBytes(6).toString('hex'), triedAt: new Date().toISOString() });

  app.get('/api/team/tax-and-bank', both, (req, res) => {
    res.set('Cache-Control', 'no-store');
    const seen = view(req.user);
    // no email left for a week, and here somebody who neither typed nor confirmed it reads it: now they know
    const d = read(), known = [...Object.values(d.waiting), ...Object.values(d.bank)].filter((x) => x?.gaveUp && !typed(x, req.user) && x.confirmed?.by?.id !== req.user.id);
    for (const x of known) { delete x.untold; delete x.gaveUp; delete x.got; }
    if (known.length) write(d);
    res.json(seen);
  });

  // whoever typed a change in may take it back, also when an accountant was added since
  const own = (req) => req.body?.back === true && isKey(BANK_CURRENCIES, req.params.currency) && typed(read().waiting[req.params.currency], req.user);
  const onlyTypist = (req, res, next) => (mayType(req.user) || own(req) ? next() : res.status(403).json({ error: `The accountant types these in (${names(accountsPeople().accountants).join(', ')}). A manager confirms the bank details.` }));

  app.post('/api/team/tax-and-bank', limit, both, onlyTypist, safe(async (req, res) => {
    let mail;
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
      mail = await soon(tellTax(req.user, said));
    }
    res.json({ success: true, changed: said.length > 0, ...(mail && { mail }), ...view(req.user) });
  }));

  app.post('/api/team/tax-and-bank/bank/:currency', limit, both, onlyTypist, safe(async (req, res) => {
    const c = req.params.currency;
    if (!isKey(BANK_CURRENCIES, c)) return res.status(404).json({ error: 'Quotes have no such currency.' });
    const d = read(), w = d.waiting[c], inForce = d.bank[c]?.value || null;
    if (req.body?.back === true) {
      if (!w) return res.status(409).json({ error: 'Nothing waits any more. Look at the page again.' });
      delete d.waiting[c];
      line(d, req.user, `${c}: took back the change that waited${w.value ? ` (account ending in ${lastFour(w.value.account)})` : ''}`);
      if (!write(d)) return failed(res);
      audit('bank_details_taken_back', req, { by: req.user.id, currency: c });
      return res.json({ success: true, ...view(req.user) });
    }
    if (tooNew(req, res, d)) return;
    let value = null;
    if (req.body?.remove === true) { if (!inForce) return res.status(409).json({ error: 'There are no bank details to take off.' }); } else {
      const r = checkBank(req.body?.bank);
      if (r.error) return res.status(400).json({ error: r.error, field: r.field });
      value = r.value;
    }
    if (sameBank(value, inForce)) return res.status(409).json({ error: `These are the bank details that quotes in ${c} have already.${w ? ' To drop the change that waits, press "Take this change back".' : ''}` });
    if (w && sameBank(value, w.value)) return res.json({ success: true, mail: 'same', ...view(req.user) });
    const me = person(req.user), typers = [...(w?.typers || []).filter((t) => t.id !== me.id), me];
    d.waiting[c] = { id: crypto.randomBytes(8).toString('hex'), value, typers, at: new Date().toISOString(), ...untold() };
    line(d, req.user, value ? `${c}: typed in bank details, account ending in ${lastFour(value.account)}. They wait for a manager` : `${c}: asked to take the bank details off. This waits for a manager`);
    if (!write(d)) return failed(res);
    audit('bank_details_typed', req, { by: req.user.id, currency: c, ...(value ? { last4: lastFour(value.account) } : { off: true }) });
    const mail = await soon(notify('waiting', c, d.waiting[c]));
    res.json({ success: true, mail, ...view(req.user) });
  }));

  app.post('/api/team/tax-and-bank/bank/:currency/answer', limit, manager, safe(async (req, res) => {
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
    if (yes && tooNew(req, res, d)) return;
    const four = w.value ? lastFour(w.value.account) : '', was = d.bank[c]?.value ? lastFour(d.bank[c].value.account) : '';
    // typed from the bank's paper, so that no press alone brings a number into force (SEC-28)
    if (yes) {
      const said = typeof req.body.four === 'string' ? req.body.four.replace(/[^0-9A-Za-z]/g, '').toUpperCase() : '';
      if (!said) return res.status(400).json({ error: `Type in the last four signs of the account number${w.value ? ' as they stand on the bank\'s own paper' : ' that is taken off'}.`, code: 'four', field: 'four' });
      if (said !== (four || was).toUpperCase()) {
        audit('bank_details_four_wrong', req, { by: req.user.id, currency: c });
        return res.status(400).json({ error: w.value ? 'These are not the last four signs of the account number that waits. Compare the whole number with the bank\'s paper. If the paper is different, refuse the change.' : 'These are not the last four signs of the account number that is taken off.', code: 'four', field: 'four' });
      }
      const now = new Date().toISOString();
      d.firstAt ||= Object.values(d.bank).map((b) => b?.confirmed?.at).filter(Boolean).sort()[0] || now;
      d.bank[c] = { value: w.value, typers: w.typers, confirmed: { by: person(req.user), at: now }, ...untold() };
    }
    delete d.waiting[c];
    line(d, req.user, `${c}: ${yes ? 'confirmed' : 'refused'} ${w.value ? `the bank details of ${names(w.typers).join(' and ')}, account ending in ${four}` : 'taking the bank details off'}${yes && was ? ` (before: ${was})` : ''}`, 'decided');
    if (!write(d)) return failed(res);
    waitMails.speak(c); // answered: the next change is news again
    audit(yes ? 'bank_details_confirmed' : 'bank_details_refused', req, { by: req.user.id, typedBy: w.typers.map((t) => t.id), currency: c, ...(four ? { last4: four } : { off: true }), ...(was ? { before: was } : {}) });
    const mail = yes ? await soon(notify('bank', c, d.bank[c])) : null;
    res.json({ success: true, ...(mail && { mail }), ...view(req.user) });
  }));

  /** The tax settings a new quote is made with: { registered, rate }. */
  const vatNow = () => { const { registered, rate } = read().tax; return { registered, rate }; };
  /** What stands on a quote in this currency: { taxNumber, bank: [[name, value]] }. Only for the quote itself. */
  const forPaper = (currency) => { const d = read(); return { taxNumber: d.tax.taxNumber || '', bank: bankLines(isKey(BANK_CURRENCIES, currency) ? d.bank[currency]?.value : null) }; };

  // the quote form asks which VAT choices there are: the rate, and nothing else of all this
  app.get('/api/team/quote-terms', teamAuth, (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ vat: vatNow() }); });

  /** The account numbers quotes carry now, for the question whether a text names another one (SEC-30). Never leaves the server. */
  const accountsInForce = () => Object.values(read().bank).map((b) => b?.value?.account).filter(Boolean);

  /** The same and the tax number, for what the AI worker must never be given (SEC-37). */
  const numbersInForce = () => [...accountsInForce(), read().tax.taxNumber].filter(Boolean);

  return { vatNow, forPaper, accountsInForce, numbersInForce, tryAgain };
}
