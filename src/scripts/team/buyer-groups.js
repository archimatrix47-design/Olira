// Grouping enquiries by buyer, and what is known about each buyer. Pure: no page,
// no session, so the tests run it in Node (test/buyers.test.js); buyers.js shows it.
import { detailsOf, lineOfLead, phoneOf, phoneMark, productsAsked, latestQuote, sentQuote, worthOf, withoutValue } from '../../../lib/lead-rules.js';
import { withText } from '../whatsapp-text.js';

const OPEN = ['new', 'read', 'contacted', 'quoted'];

const LEGAL = /\b(l\.?l\.?c|ltd|limited|plc|inc|incorporated|corp|corporation|co|company|gmbh|b\.?v|n\.?v|s\.?a|sarl|s\.?r\.?l|s\.?p\.?a|fze|fzco|fz-llc|pte|pvt|private|ag|oy|ab|jsc|ojsc|llp|est|establishment)\b\.?/g;
/** A company name reduced to what identifies it: "Gulf Trading L.L.C." -> "gulf trading". */
export const companyKey = (name) => String(name || '').toLowerCase().replace(LEGAL, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** A phone number as one buyer's mark, however it was typed; none for made-up ones such as 0900000000. */
const phoneKey = (l) => phoneMark(l.phone);

/** The contact details a buyer is known by: email address, its business domain, phone number. A company name is not one: anybody can type it. */
const contactMarks = (l) => { const email = String(l.email || '').trim().toLowerCase(), d = domainOf(l), phone = phoneKey(l); return [d && `dom:${d}`, email && `em:${email}`, phone && `ph:${phone}`].filter(Boolean); };
const domainOf = (l) => { const d = detailsOf(l); return d.domain && !d.freeMail ? d.domain : ''; };

/** Enquiries that share a mark, directly or through others: [{ keys (a Set), leads }]. */
function joined(list, marksOf) {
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

/**
 * Enquiries grouped by buyer: the same company name, the same email address or the same phone
 * number is the same buyer, so nobody is split in two for leaving the company out once. An enquiry
 * without a company also joins the company that uses its business email domain. Two companies that
 * share only a domain stay two. Returns [{ key, keys, leads }]: key names the buyer in an address
 * (#buyers?b=), keys are all the names it answers to.
 */
export function groupBuyers(list) {
  const byDomain = new Map();
  for (const l of list) if (companyKey(l.company)) { const d = domainOf(l); if (d && !byDomain.has(d)) byDomain.set(d, `co:${companyKey(l.company)}`); }
  const marksOf = (l) => {
    const co = companyKey(l.company), d = domainOf(l);
    return [co ? `co:${co}` : d && (byDomain.get(d) || `dom:${d}`), ...contactMarks(l).filter((k) => !k.startsWith('dom:'))].filter(Boolean);
  };
  const rank = (k) => ['co:', 'dom', 'em:', 'ph:'].indexOf(k.slice(0, 3));
  return joined(list, marksOf).map(({ keys, leads }) => {
    const all = [...keys].sort((x, y) => rank(x) - rank(y) || x.localeCompare(y));
    return { key: all[0], keys: all, leads: leads.sort((x, y) => Date.parse(y.createdAt) - Date.parse(x.createdAt)) };
  });
}

/**
 * One buyer's enquiries split by who is proven to be the same: linked by an email address, its
 * business domain or a phone number. nameOnly: they joined this buyer later and by the company name
 * alone, which anyone can type, so they may be a colleague, or someone who pretends. Once an order
 * of their own was won, they are known.
 */
function split(leads) {
  const arrived = (l) => Date.parse(l.createdAt) || 0;
  const parts = joined(leads, contactMarks).map((p) => ({ leads: p.leads, first: Math.min(...p.leads.map(arrived)) })).sort((x, y) => x.first - y.first);
  return parts.map((p, k) => ({ leads: p.leads, nameOnly: k > 0 && !p.leads.some((l) => l.status === 'won') }));
}
export const NAME_ONLY = 'Same company name as an earlier buyer, but a new email address. Check who it is before you send prices.';

/**
 * What is known about the buyer of one enquiry from their other enquiries, or null when there are
 * none. Only enquiries proven to be theirs count; nameOnly says that the company name is known and
 * this person is not. list: the enquiries this account may see and nothing else, so a team never
 * learns about the other line from it. me: the id of who is looking.
 */
export function historyOf(lead, list, me) {
  const group = groupBuyers(list).find((g) => g.leads.some((l) => l.id === lead.id));
  const own = split(group?.leads || []).find((p) => p.leads.some((l) => l.id === lead.id)), nameOnly = !!own?.nameOnly;
  const others = (own?.leads || []).filter((l) => l.id !== lead.id).sort((x, y) => Date.parse(y.createdAt) - Date.parse(x.createdAt));
  if (!others.length && !nameOnly) return null;
  const won = others.filter((l) => l.status === 'won');
  const quote = others.map(theirQuote).filter((q) => Number(q?.total) > 0).sort((x, y) => Date.parse(y.at) - Date.parse(x.at))[0] || null;
  const talking = others.find((l) => OPEN.includes(l.status) && l.assignee && l.assignee.id !== me && l.assignee.id !== lead.assignee?.id);
  return { key: group.key, nameOnly, since: others.at(-1)?.createdAt || null, earlier: others.length, won: won.length, quote, servedBy: [...won, ...others].find((l) => l.assignee)?.assignee || null, talking: talking?.assignee || null,
    // everyone who worked with this buyer, the best one to hand the new enquiry to first
    people: [...new Set([talking, ...won, ...others].map((l) => l?.assignee?.id).filter(Boolean))] };
}
/** The line at the top of the enquiry: "Bought before: 1 won, last quote ETB 260,000, served by Hana." */
export const historyLine = (x, me) => `${x.won ? `Bought before: ${x.won} won` : `Wrote before: ${x.earlier} ${x.earlier === 1 ? 'enquiry' : 'enquiries'}`}${x.quote ? `, last quote ${money({ [x.quote.currency]: Number(x.quote.total) })}` : ''}${x.servedBy ? `, served by ${x.servedBy.id === me ? 'you' : x.servedBy.name}` : ''}.`;

/** The links behind a buyer's number: tel, and WhatsApp with the first words written (none when the number would open a wrong address). */
export function phoneLinks(l) {
  const p = phoneOf(l);
  return p ? { ...p, tel: `tel:${p.call}`, chat: p.whatsapp ? withText(`https://wa.me/${p.whatsapp}`, helloText(l)) : '' } : null;
}

/** The products a buyer asked about, in words: "Pizza boxes and Burger boxes", or '' when none is named. */
export function askedFor(l) {
  const asked = productsAsked(l).filter((n) => !GENERIC_NAME.test(n)), names = asked.slice(0, 3);
  return asked.length > 3 ? `${names.join(', ')} and more` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] || '';
}
/** The first words of a WhatsApp chat with a buyer, so they know at once who writes and why. */
export function helloText(l) {
  const first = String(l?.name || '').trim().split(/\s+/)[0], pack = lineOfLead(l) === 'pack', about = askedFor(l);
  return `Hello${first ? ` ${first}` : ''}, this is ${pack ? 'Olira Packaging' : 'Olira Agro Industry'} about your request${about ? ` for ${about}` : ''}.`;
}
const GENERIC_NAME = /^(Agricultural products|Packaging|Not specified|Other|Several products)$/i;

const mostCommon = (arr) => { const c = new Map(); for (const v of arr) if (v) c.set(v, (c.get(v) || 0) + 1); return [...c].sort((a, b) => b[1] - a[1])[0]?.[0] || null; };
const lastTouch = (l) => Math.max(Date.parse(l.createdAt) || 0, ...(l.activity || []).map((a) => Date.parse(a.at) || 0), ...(l.history || []).map((x) => Date.parse(x.at) || 0));
// the quote a buyer knows: the newest one that was sent, or the one they bought at; not one that is only saved
const theirQuote = (l) => (l.status === 'won' ? latestQuote(l) : sentQuote(l));
const sumBy = (list) => { const s = {}; for (const q of list) if (q && Number(q.total)) s[q.currency] = (s[q.currency] || 0) + Number(q.total); return s; };
export const money = (sums) => Object.entries(sums).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${Math.round(n).toLocaleString('en-US')}`).join(' and ');

// what a line is quoted in: a birr figure is never ranked against a dollar one
const CURRENCIES = { agri: ['USD', 'EUR'], pack: ['ETB'] };
const quotedIn = (b, list) => list.reduce((n, c) => n + (b.quoted[c] || 0), 0);
/**
 * "Highest value": by the total quoted in the line's own currencies (dollars and euros for
 * agriculture, birr for packaging); buyers quoted only in another currency come after, then the
 * ones without a quote. With both lines in view, dollars and euros come first, then birr.
 */
export function byValue(line) {
  const own = CURRENCIES[line === 'pack' ? 'pack' : 'agri'], other = CURRENCIES[line === 'pack' ? 'agri' : 'pack'];
  return (a, b) => quotedIn(b, own) - quotedIn(a, own) || quotedIn(b, other) - quotedIn(a, other) || b.last - a.last;
}

/* ---------- customers from before the website (WO-14) ---------- */

/** A customer from the imported list, in the shape of an enquiry so it groups with the client's own enquiries; never counted as one. */
export const asLead = (c) => ({ id: c.id, createdAt: c.at, name: c.name || '', company: c.company || '', email: c.email || '', phone: c.phone || '', product: c.buys || '', message: c.note || '', line: c.line, status: 'customer', customer: c });
export const BEFORE = 'Customer before the website';

/** The digits that say who a number is, however it is typed: without 00, the country code 251 and a leading 0. */
const core = (v) => String(v || '').replace(/\D/g, '').replace(/^00/, '').replace(/^251/, '').replace(/^0+/, '');
/**
 * "Who is it" while a phone number or an email address is typed into "Add an enquiry": the clients it
 * may be, at most three, newest first. A number matches from six digits, as it is being typed.
 * [{ key, name, line: what is known in one line, open: their open enquiry or null, latest, customer }]
 */
export function whoIsIt({ phone = '', email = '' } = {}, list = [], customers = []) {
  const p = core(phone), e = String(email || '').trim().toLowerCase();
  if (p.length < 6 && !e) return [];
  const hit = (x) => (p.length >= 6 && core(x.phone).startsWith(p) && core(x.phone).length >= p.length) || (e && String(x.email || '').trim().toLowerCase() === e);
  const found = [...list.filter(hit), ...customers.map(asLead).filter(hit)];
  if (!found.length) return [];
  return groupBuyers(found).map((g) => {
    const b = summarise({ ...g, leads: [...g.leads, ...list.filter((l) => !g.leads.includes(l) && g.leads.some((x) => sameClient(x, l)))] });
    const real = b.leads.filter((l) => !l.customer), open = real.find((l) => OPEN.includes(l.status)) || null, customer = b.before?.[0] || null;
    const quote = real.map(theirQuote).filter((q) => Number(q?.total) > 0).sort((x, y) => Date.parse(y.at) - Date.parse(x.at))[0];
    const said = [b.name !== (real[0]?.name || customer?.name) && (real[0]?.name || customer?.name) ? `${real[0]?.name || customer?.name}, ${b.name}` : b.name,
      real.length ? `${real.length} ${real.length === 1 ? 'enquiry' : 'enquiries'}` : BEFORE,
      quote ? `last quote ${money({ [quote.currency]: Number(quote.total) })}` : null,
      open ? `1 open${open.assignee ? `, held by ${open.assignee.name}` : ''}` : null,
      !real.length && customer?.buys ? `buys ${customer.buys}` : null].filter(Boolean).join(', ');
    return { key: b.key, name: b.name, said, open, latest: real[0] || null, customer, person: real[0] || asLead(customer || {}) };
  }).sort((x, y) => (Date.parse(y.latest?.createdAt) || 0) - (Date.parse(x.latest?.createdAt) || 0)).slice(0, 3);
}
const sameClient = (a, b) => { const m = new Set(contactMarks(a)); return contactMarks(b).some((k) => m.has(k)); };

/** What the list and the detail show about one buyer. Customers from the imported list are known, not counted. */
export function summarise({ key, keys = [key], leads: all }) {
  const ls = all.filter((l) => !l.customer), before = all.filter((l) => l.customer).map((l) => l.customer);
  if (!ls.length) {
    const c = before[0] || {};
    return { key, keys, leads: [], before, people: before.map((x) => ({ name: x.name || '', email: x.email || '', phone: x.phone || '', lead: asLead(x), nameOnly: false })), company: c.company || null,
      name: c.company || c.name || c.phone || c.email || 'Unknown buyer', market: null, lines: [...new Set(before.map((x) => x.line))], first: null, last: 0, // after every client with an enquiry
      open: 0, won: 0, lost: 0, quoted: {}, wonValue: {}, wonWithoutValue: 0, products: [...new Set(before.map((x) => x.buys).filter(Boolean))], ports: [] };
  }
  const b = summariseLeads({ key, keys, leads: ls });
  b.before = before;
  for (const x of before) if (!b.people.some((p) => (x.email && p.email === x.email) || (x.phone && phoneMark(p.phone) && phoneMark(p.phone) === phoneMark(x.phone)))) b.people.push({ name: x.name || '', email: x.email || '', phone: x.phone || '', lead: asLead(x), nameOnly: false });
  return b;
}
function summariseLeads({ key, keys = [key], leads: ls }) {
  const people = [], unproven = new Set(split(ls).filter((p) => p.nameOnly).flatMap((p) => p.leads));
  for (const l of ls) {
    const email = String(l.email || '').trim().toLowerCase();
    if (!people.some((p) => (email && p.email === email) || (!email && p.name === l.name))) people.push({ name: l.name || '', email, phone: l.phone || '', lead: l, nameOnly: unproven.has(l) }); // lead: their latest, for the first words of a chat
  }
  const company = mostCommon(ls.map((l) => String(l.company || '').trim()));
  const market = mostCommon(ls.map((l) => detailsOf(l).market?.name));
  return {
    key, keys, leads: ls, people, company,
    name: company || people[0]?.name || people[0]?.email || 'Unknown buyer',
    market,
    lines: [...new Set(ls.map(lineOfLead))],
    first: ls.at(-1)?.createdAt, last: Math.max(...ls.map(lastTouch)),
    open: ls.filter((l) => OPEN.includes(l.status)).length,
    won: ls.filter((l) => l.status === 'won').length,
    lost: ls.filter((l) => l.status === 'lost').length,
    quoted: sumBy(ls.map(theirQuote)),
    wonValue: sumBy(ls.filter((l) => l.status === 'won').map(worthOf)), wonWithoutValue: withoutValue(ls),
    // every product asked for: the one named, and those on a packing list or in a studio design (SX-6)
    products: [...new Set(ls.flatMap((l) => productsAsked(l)).filter((p) => p && !GENERIC_NAME.test(p)))],
    ports: [...new Set(ls.map((l) => detailsOf(l).port).filter(Boolean))],
  };
}
