// BOX enquiry-work: which enquiries come from the same buyer, by what cannot be made up: the email
// address, its business domain or the phone number. A company name proves nothing, anybody can type
// it (src/scripts/team/buyer-groups.js, which shows it with a warning). Here, because the server
// counts repeat buyers too (lib/period-figures.js). Pure.
import { detailsOf, phoneMark } from './lead-rules.js';

export const domainOf = (l) => { const d = detailsOf(l); return d.domain && !d.freeMail ? d.domain : ''; };
/** The contact details a buyer is known by; a phone number however it was typed, none for made-up ones such as 0900000000. */
export const contactMarks = (l) => { const email = String(l.email || '').trim().toLowerCase(), d = domainOf(l), phone = phoneMark(l.phone); return [d && `dom:${d}`, email && `em:${email}`, phone && `ph:${phone}`].filter(Boolean); };

/** Enquiries that share a mark, directly or through others: [{ keys (a Set), leads }]. */
export function joined(list, marksOf) {
  const up = new Map(); // every mark points to another mark of its group
  const top = (k) => { while (up.get(k) !== k) { up.set(k, up.get(up.get(k))); k = up.get(k); } return k; };
  const marks = new Map(list.map((l) => [l, marksOf(l)]));
  for (const [l, own] of marks) {
    if (!own.length) own.push(`em:${l.id}`);
    for (const k of own) if (!up.has(k)) up.set(k, k);
    for (const k of own.slice(1)) up.set(top(k), top(own[0]));
  }
  const groups = new Map();
  for (const [l, own] of marks) {
    const g = groups.get(top(own[0])) || { keys: new Set(), leads: [] };
    groups.set(top(own[0]), g); g.leads.push(l); for (const k of own) g.keys.add(k);
  }
  return [...groups.values()];
}

/** For each buyer, when they wrote (ms), oldest first: what repeatIn counts from. Group once, count many periods. */
export const buyerTimes = (list) => joined(list, contactMarks).map((g) => g.leads.map((l) => Date.parse(l.createdAt)).filter(Number.isFinite).sort((a, b) => a - b));
/** Buyers who wrote in this period and had written before: each once, however often they wrote. */
export const repeatIn = (times, { days, until }) => times.filter((t) => t.some((x, k) => k > 0 && x > until - days * 86400000 && x <= until)).length;
