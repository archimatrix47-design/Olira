// BOX confirmation-limits: how many thank-you emails the enquiry form may send in 24 hours.
// Anyone can type a stranger's address in the form, and the site then writes to that stranger
// in Olira's name (white-hat, SEC-1). The enquiry itself is never touched by these limits: it is
// saved and the team is told whatever they say, and the page shows the buyer everything.
//
// The counts live in DATA_DIR/confirmations.json, so a restart does not reset them: when each
// email went out, with the two addresses as keyed codes (the key is the server's own secret),
// never as addresses. A code is dropped after a day.
import crypto from 'node:crypto';
import path from 'node:path';

const DAY = 24 * 3600 * 1000;
export const LIMITS = {
  perAddress: 3,          // a first request, a correction and a second product
  addressesPerVisitor: 3, // different email addresses one internet address can have written to
  site: 100,              // all of them together
};

/** Whether one more email may go out: sent = [{ t, to, by }] of the last 24 hours. */
export function mayWrite(sent, { to, by }) {
  if (sent.length >= LIMITS.site) return false;
  if (sent.filter((s) => s.to === to).length >= LIMITS.perAddress) return false;
  const others = new Set(sent.filter((s) => s.by === by).map((s) => s.to));
  return others.has(to) || others.size < LIMITS.addressesPerVisitor; // a repeat to the same address does not count again here
}

export function registerConfirmationLimits(app, { dataDir, readJsonFile, writeJsonFile, tokenSecret, audit, logError }) {
  const file = path.join(dataDir, 'confirmations.json');
  const code = (kind, value) => crypto.createHmac('sha256', tokenSecret).update(`confirmation|${kind}|${value}`).digest('base64url').slice(0, 22);
  let unsaved = null; // the counts, while the file cannot be written: the limits hold all the same

  const load = (now) => {
    const s = unsaved || readJsonFile(file, null);
    const all = Array.isArray(s?.sent) ? s.sent : [];
    return { before: all.length, sent: all.filter((x) => x && Math.abs(now - x.t) < DAY).slice(-LIMITS.site), toldAt: Number(s?.toldAt) || 0 };
  };
  const save = (sent, toldAt) => { unsaved = writeJsonFile(file, { sent, toldAt }) ? null : { sent, toldAt }; };

  /**
   * Asks for one email to `email`, caused by the visitor at `ip`, and counts it when the answer
   * is yes. A fault in the counting answers no: the buyer still has the page, and the enquiry
   * goes on as if nothing happened.
   */
  function mayConfirm(email, ip, now = Date.now()) {
    try {
      const one = { to: code('to', String(email).trim().toLowerCase()), by: code('by', ip) };
      const { sent, toldAt } = load(now);
      if (!mayWrite(sent, one)) return false;
      sent.push({ t: now, ...one });
      const full = sent.length >= LIMITS.site && now - toldAt >= DAY; // said once, in the admin's Activity
      save(sent, full ? now : toldAt);
      if (full) audit('confirmations_full', { ip: 'server', headers: { 'user-agent': 'enquiry form' } }, { limit: LIMITS.site });
      return true;
    } catch (e) {
      logError('confirmation_limits_failed', e);
      return false;
    }
  }

  // codes older than a day go even when no new enquiry comes in
  const clear = (now = Date.now()) => {
    try { const { before, sent, toldAt } = load(now); if (sent.length < before) save(sent, toldAt); } catch (e) { logError('confirmation_limits_failed', e); }
  };
  clear();
  setInterval(clear, 3600 * 1000).unref();

  return { mayConfirm, clearOldConfirmations: clear };
}
