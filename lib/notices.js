// BOX notices: warnings to the people who must know at once (white-hat SEC-27 and SEC-31): who the
// company owner is, whether two email addresses are the same person's, and one email to each of
// several people with an honest answer about what left.
import { isEmail } from './site-basics.js';

/**
 * The owner's own address, for warnings about bank details, manager accounts and email settings. It
 * stands in the server's settings (OWNER_ALERT_EMAIL) and on no screen, so that nobody who holds a
 * sign-in, the admin's included, can point the warnings somewhere else. '' when none is set.
 */
export function ownerAddress() {
  const a = String(process.env.OWNER_ALERT_EMAIL || '').replace(/^[\s"'<]*(?:mailto:)?[\s"'<]*|[\s"'>;,]+$/gi, '').toLowerCase(); // typed with quote marks around it, as a link or with a semicolon behind it, it still arrives
  return isEmail(a) ? a : '';
}

// "selam+2@example.com" arrives in the same mailbox as "selam@example.com"
const mailbox = (v) => String(v || '').trim().toLowerCase().replace(/\+[^@]*(?=@)/, '');
export const samePerson = (a, b) => !!mailbox(a) && mailbox(a) === mailbox(b);

/**
 * An account the site administrator made or changed keeps its hands off bank details for three days: it
 * neither types in nor confirms them (SEC-27), and it names no other account to a buyer (SEC-35). Whoever
 * is told about the account has that time to act. Returns when it is over, or null when it is.
 */
const NEW_ACCOUNT = 3 * 24 * 3600000;
export function handsOffUntil(adminSetAt, now = Date.now()) {
  const set = Date.parse(adminSetAt || '');
  return Number.isFinite(set) && set + NEW_ACCOUNT > now ? new Date(set + NEW_ACCOUNT).toISOString() : null;
}
/** "30 December at 14:05" in Addis Ababa. */
export const inWords = (iso) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Addis_Ababa' });

/** Is there a mail account to send from? */
export const mailOn = (config) => !!(config?.smtpUser && config?.smtpPassword);

/**
 * One email to each: [{ to, subject, html }]; an address stands in the list once. Resolves to
 * 'told' (all left), 'part' (some), 'none' (the mail server took none), 'no mail' (there is no mail
 * account) or 'nobody'. onError hears of each that failed.
 */
export async function sendToEach(sendEmail, config, mails, onError = () => {}) {
  const list = [...new Map(mails.filter((m) => m.to).map((m) => [String(m.to).toLowerCase(), m])).values()];
  if (!list.length) return 'nobody';
  if (!mailOn(config)) return 'no mail';
  const sent = await Promise.all(list.map((m) => Promise.resolve().then(() => sendEmail(m.to, m.subject, m.html, m.extra || {})).then(() => true, (e) => { onError(e, m); return false; })));
  const left = sent.filter(Boolean).length;
  return left === sent.length ? 'told' : left ? 'part' : 'none';
}

/** The answer to a page waits this long for the mail server; an email still on its way is 'going'. */
export function soon(p, ms = Number(process.env.MOVE_MAIL_WAIT_MS) || 5000) {
  let t;
  return Promise.race([p, new Promise((r) => { t = setTimeout(r, ms, 'going'); })]).finally(() => clearTimeout(t));
}
/** The same for work given to a colleague: the press answers within a second and a half. */
export const briefly = (p) => soon(p, 1500);

/** At most `most` in an hour for each key, and `quiet` ms between two. take(key) gives a function that hands the place back, or null. */
export function hourly(most, quiet = 0) {
  const HOUR = 3600000, taken = new Map(), silent = new Map();
  return {
    take(key, now = Date.now()) {
      for (const [k, at] of taken) if (!at.some((t) => now - t < HOUR)) { taken.delete(k); silent.delete(k); }
      const at = (taken.get(key) || []).filter((t) => now - t < HOUR);
      if (at.length >= most || now - (silent.get(key) || 0) < quiet) { taken.set(key, at); return null; }
      at.push(now); taken.set(key, at); silent.set(key, now);
      const giveBack = () => { const list = taken.get(key) || [], i = list.indexOf(now); if (i >= 0) list.splice(i, 1); if (silent.get(key) === now) silent.delete(key); };
      giveBack.last = at.length >= most; // the next one in this hour is not sent: this one can say so
      return giveBack;
    },
    /** The quiet ends early (somebody answered); the hour's number stays. */
    speak(key) { silent.delete(key); },
  };
}

// What one person's presses may write to colleagues in an hour, over all requests (white-hat round 6): it
// never stops the work itself, and handing out 200 requests with one press is one email.
export const toColleagues = hourly(Number(process.env.COLLEAGUE_MAILS_PER_HOUR) || 60);
