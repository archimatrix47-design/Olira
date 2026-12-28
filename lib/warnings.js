// BOX warnings: what the managers and the owner must hear of does not get lost (white-hat round 8). Each
// email is written down before it is tried. What the mail server does not take is tried again every ten
// minutes, for a week. Used for staff accounts, the company details, the contact links, the logo and other
// bank accounts named to a buyer; the bank details themselves keep a record of their own, which has more to
// say (lib/tax-and-bank.js).
import path from 'path';
import crypto from 'crypto';
import { ownerAddress, mailOn, hourly } from './notices.js';

const HOUR = 3600000, WEEK = 7 * 24 * HOUR, AGAIN = 10 * 60000;
const MOST = 7;    // of one kind in an hour; what comes after them is one more email when the hour is over
const ROOM = 500;  // emails that may wait

export function registerWarnings(_app, { dataDir, readJsonFile, writeJsonFile, sendEmail, loadEmailConfig, managerEmails = () => [], logError = () => {} }) {
  const file = path.join(dataDir, 'warnings-waiting.json');
  const read = () => { const l = readJsonFile(file, []); return Array.isArray(l) ? l.filter((m) => m?.id && m.to) : []; };
  const put = (list) => {
    if (list.length > ROOM) logError('warnings_list_full', new Error(`${list.length - ROOM} of the oldest given up`));
    return writeJsonFile(file, list.slice(-ROOM));
  };
  const time = (iso) => Date.parse(iso) || 0;

  async function deliver(list) {
    if (!list.length || !mailOn(loadEmailConfig?.())) return { left: 0, waiting: list.length };
    const left = new Set();
    await Promise.all(list.map((m) => Promise.resolve().then(() => sendEmail(m.to, m.subject, m.html, {})).then(() => left.add(m.id), (e) => logError('warning_mail_failed', e, { subject: m.subject }))));
    if (left.size) put(read().filter((m) => !left.has(m.id)));
    return { left: left.size, waiting: list.length - left.size };
  }
  /** One email to each address, now, and again until it has left: [{ to, subject, html }]. Resolves to { left, waiting }. */
  async function warn(mails, more = {}) {
    const now = new Date().toISOString();
    const list = [...new Map(mails.filter((m) => m.to).map((m) => [String(m.to).toLowerCase(), m])).values()].map(({ to, subject, html }) => ({ id: crypto.randomBytes(8).toString('hex'), to, subject, html, at: now, tried: now, ...more }));
    if (!list.length) return { left: 0, waiting: 0 };
    put([...read(), ...list]);
    return more.after ? { left: 0, waiting: list.length } : deliver(list);
  }

  const taken = hourly(MOST);
  /**
   * To every manager and the owner's address, at most seven an hour for one `key`. The seventh says that more
   * may follow (`look`: where to look then), and the newest of those goes out when the hour is over: a row of
   * harmless changes cannot hide the one that counts. but: an address that needs no telling.
   */
  async function tellManagers(key, subject, html, { but, look = '' } = {}) {
    const to = [...managerEmails(), ownerAddress()].filter((a) => a && a.toLowerCase() !== String(but || '').toLowerCase());
    const place = taken.take(key);
    if (place) return warn(to.map((a) => ({ to: a, subject, html: place.last ? `${html}<p><strong>This is the seventh in an hour.</strong> If there are more, you hear of the last one when the hour is over.${look && ` ${look}`}</p>` : html })));
    put(read().filter((m) => m.key !== key || !m.after));
    return warn(to.map((a) => ({ to: a, subject: `${subject} (and more before it)`, html: `<p>There were more than seven of these in an hour. This is the last one.${look && ` ${look}`}</p>${html}` })), { key, after: new Date(Date.now() + HOUR).toISOString() });
  }

  async function tryAgain(now = Date.now()) {
    const all = read(), due = all.filter((m) => now - time(m.at) <= WEEK && now >= time(m.after) && now - time(m.tried) >= AGAIN - 5000);
    const over = all.filter((m) => now - time(m.at) > WEEK);
    if (over.length) logError('warning_never_left', new Error(`${over.length} given up after a week`));
    if (!due.length && !over.length) return { left: 0, waiting: 0 };
    // marked before they are tried: a second copy of the server on the same folder leaves them alone
    const mine = new Set(due.map((m) => m.id));
    put(all.filter((m) => !over.includes(m)).map((m) => (mine.has(m.id) ? { ...m, tried: new Date(now).toISOString() } : m)));
    return deliver(due);
  }
  if (process.env.NODE_ENV !== 'test') {
    const again = () => tryAgain().catch((e) => logError('warning_mail_failed', e));
    setTimeout(again, 60000).unref(); setInterval(again, AGAIN).unref();
  }

  return { warn, tellManagers, tryAgain };
}
