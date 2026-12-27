// SX-2: what someone is writing for an enquiry (the email, the quote, the note) is kept on this
// device until it is sent or cleared, so a phone call, another enquiry, a reload or a sign-in that
// ended loses nothing. Only in this browser's storage, never sent to the server; deleted at sign-out,
// when someone else signs in on this device, and after 14 days.
const KEY = 'teamDrafts', DAYS = 14;
let kept = null; // { owner, items: { [leadId]: { reply?, quote?, quoteTyped?, log?, at } } }

const read = () => { try { const d = JSON.parse(localStorage.getItem(KEY) || 'null'); return d && typeof d === 'object' && d.items && typeof d.items === 'object' ? d : null; } catch { return null; } };
const write = () => { try { if (kept) localStorage.setItem(KEY, JSON.stringify(kept)); } catch { /* storage full or off: the text stays on screen */ } };

/** Start for the person signed in: someone else's drafts on this device are deleted, old ones too. */
export function draftsFor(userId, now = Date.now()) {
  const d = read();
  kept = d && d.owner === userId ? d : { owner: userId, items: {} };
  for (const [id, x] of Object.entries(kept.items)) if (!(Date.parse(x?.at) > now - DAYS * 86400000)) delete kept.items[id];
  write();
}

/** Only what was really written: an email with words in it, a quote someone typed in, a note. */
export function worthKeeping(p = {}) {
  const out = {};
  if (String(p.reply?.body || '').trim()) out.reply = p.reply;
  if (p.quote && p.quoteTyped) { out.quote = p.quote; out.quoteTyped = true; }
  if (String(p.log?.text || '').trim()) out.log = p.log;
  return Object.keys(out).length ? out : null;
}

export const draftOf = (id) => kept?.items[id] || null;
export const hasDraft = (id) => !!kept?.items[id];

/** Keep what is on screen for this enquiry (or forget it when nothing is left). True when "Draft" appears or goes. */
export function keepDraft(id, parts) {
  if (!kept || !id) return false;
  const had = !!kept.items[id], real = worthKeeping(parts);
  if (real) kept.items[id] = { ...real, at: new Date().toISOString() };
  else delete kept.items[id];
  write();
  return had !== !!real;
}
export function dropDraft(id) { if (kept?.items[id]) { delete kept.items[id]; write(); } }

/** Signing out: nothing written is left on the device. */
export function clearDrafts() { kept = null; try { localStorage.removeItem(KEY); } catch { /* nothing to remove */ } }
