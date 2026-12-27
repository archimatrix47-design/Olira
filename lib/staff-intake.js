// BOX staff-intake: clients who do not come through the website (WO-14). Many buyers call, write on
// WhatsApp or Telegram, walk in, or are customers of long standing. Staff add them here by hand,
// phone first: a name, a phone number or an email address, and one line of what they want is
// enough. The client gets no email from this: they did not fill in a form.
//
//   POST /api/team/new-enquiry   the teams (their own line) and the manager (either line); never the admin
//
// What it starts as: Contacted (the client has already spoken to someone), held by whoever adds it
// (the manager hands it to someone, or to nobody yet), with the first conversation written in its
// timeline by itself, the way the client reached us, and what was promised, with its day, as the
// next step (Follow-ups). It is left out of "contacted within 24 hours" (lib/lead-rules.js).
import crypto from 'node:crypto';
import { clean, oneLine, isEmail } from './site-basics.js';
import { LINES, referenceOf } from './enquiry.js';
import { WAYS, PROMISES } from './lead-rules.js';
import { realDay } from './outcome-rules.js';
import { dayKey, isKey } from './format.js';
import { sendOnce } from './send-once.js';
import { briefly } from './notices.js';

const DAY = 86400000;
export const MAX_ITEMS = 20; // as many products as a packing list holds

/**
 * What staff typed, checked: { rec } to store, or { error, field, status }. user: who adds it
 * ({ id, name, role }); members: the active staff; catalogue: the packaging products, so a product
 * named as in the catalogue is that product (its prices in the quote).
 */
export function checkAdded(b, { user, members = [], catalogue = [], now = Date.now() } = {}) {
  const body = b && typeof b === 'object' ? b : {};
  const no = (error, field, status = 400) => ({ error, field, status });
  const boss = user?.role === 'manager';
  if (!boss && !LINES.includes(user?.role)) return no('Only the teams and the manager add enquiries.', 'line', 403); // the admin never sees enquiries
  let line = boss ? body.line : user?.role;
  if (!boss && body.line !== undefined && body.line !== user?.role) return no('You add enquiries for your own line only.', 'line', 403);
  if (!LINES.includes(line)) return no('Choose the line: agriculture or packaging.', 'line');

  const phone = oneLine(body.phone, 40), email = oneLine(body.email, 200).toLowerCase(), name = oneLine(body.name, 100);
  const digits = phone.replace(/\D/g, '').length;
  if (phone && (digits < 6 || digits > 15)) return no('That phone number does not look complete. Check the digits.', 'phone');
  if (email && !isEmail(email)) return no('That email address is not complete. Check it, or leave it empty.', 'email');
  if (!phone && !email) return no('Give a phone number or an email address: one is enough.', 'phone');
  if (!name) return no('Write the client\'s name.', 'name');

  const way = body.way === undefined || body.way === '' ? 'call' : body.way;
  if (!isKey(WAYS, way)) return no('Choose how they reached us.', 'way');

  const note = clean(body.note, 2000), company = oneLine(body.company, 100);
  let product = oneLine(body.product, 200), quantity = oneLine(body.quantity, 60), bundle = [];
  if (line === 'pack' && Array.isArray(body.items)) {
    if (body.items.length > MAX_ITEMS) return no(`Up to ${MAX_ITEMS} products. Put the rest in the note.`, 'items');
    bundle = body.items.map((it) => {
      const n = oneLine(it?.name, 160), q = it?.qty === '' || it?.qty == null ? null : Number(String(it.qty).replace(/[,\s]/g, ''));
      const p = catalogue.find((x) => String(x?.name || '').toLowerCase() === n.toLowerCase());
      return { name: p?.name || n, ...(p && { productId: p.id }), qty: Number.isInteger(q) && q > 0 && q <= 1e9 ? q : '' };
    }).filter((it) => it.name);
    if (bundle.some((it, k) => body.items[k]?.qty !== '' && body.items[k]?.qty != null && it.qty === '')) return no('A quantity is a whole number of pieces, or empty.', 'items');
    if (bundle.length === 1 && !product) { product = bundle[0].name; quantity = quantity || (bundle[0].qty ? String(bundle[0].qty) : ''); bundle = []; }
    else if (bundle.length > 1 && !product) product = 'Several products';
  }
  if (!note && !product && !bundle.length) return no('Write in one line what they want.', 'note');

  // when they got in touch: now, or a moment staff give (an order that came in last week)
  let at = now;
  if (body.contactedAt !== undefined && body.contactedAt !== '' && body.contactedAt !== null) {
    at = Date.parse(body.contactedAt);
    if (!Number.isFinite(at)) return no('When did they contact us? Give a date and a time.', 'contactedAt');
    if (at > now + 10 * 60000) return no('That moment is still to come. When did they contact us?', 'contactedAt');
    if (at < now - 366 * DAY) return no('That is more than a year ago. Add an older order as a note on the client instead.', 'contactedAt');
  }

  // what was promised on the phone, and by when: the first next step (Follow-ups)
  let nextStep = null;
  const p = body.promise && typeof body.promise === 'object' ? body.promise : null;
  if (p && p.what && p.what !== 'none') {
    if (!isKey(PROMISES, p.what)) return no('Choose what you promised.', 'promise');
    if (!realDay(p.on, now)) return no('Give the day you promised it for.', 'promise');
    if (p.on < dayKey(now)) return no('That day has passed. Choose today or a later day.', 'promise');
    nextStep = { what: p.what, text: PROMISES[p.what], on: p.on, at: new Date(now).toISOString(), by: { id: user.id, name: user.name } };
  }

  // who holds it: whoever adds it; the manager hands it to someone on its team, or to nobody yet
  let holder = null;
  if (!boss) holder = { id: user.id, name: user.name };
  else if (body.holder) {
    const m = members.find((x) => x.id === body.holder && x.active !== false);
    if (!m || m.role !== line) return no('Choose an active member of this line\'s team, or nobody yet.', 'holder');
    holder = { id: m.id, name: m.name };
  }

  const by = { id: user.id, name: user.name }, iso = new Date(at).toISOString(), added = new Date(now).toISOString();
  const act = (o) => ({ id: `act_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`, ...o });
  const rec = {
    id: `inq_${now}_${crypto.randomBytes(5).toString('hex').slice(0, 6)}`,
    createdAt: iso, name, email, company, product, phone, message: note, line,
    ...(quantity && { quantity }), ...(bundle.length && { bundle }),
    status: 'contacted', source: way, addedAt: added, addedBy: by,
    history: [{ status: 'contacted', at: iso, from: 'new', by }],
    activity: [act({ at: iso, type: 'first', how: way, by, ...(note && { text: note }) })],
    ...(holder && { assignee: { ...holder, at: added } }),
    ...(nextStep && { nextStep }),
  };
  if (boss && holder) rec.activity.push(act({ at: added, type: 'assigned', by, text: holder.name }));
  rec.ref = referenceOf(rec);
  return { rec };
}

export function registerStaffIntake(app, { leads, teamAuth, readTeam, audit, logError, catalogue = () => [], seen = (r) => r, makeRateLimiter = () => (_q, _s, next) => next(), handedOver = async () => 'none' }) {
  const once = sendOnce(); // the same press sent twice adds one enquiry
  // written down for a colleague, it writes to them: a limit a minute (white-hat SEC-20)
  const limit = makeRateLimiter(Number(process.env.TEAM_REPLY_RATE_PER_MIN) || 20, 'team-new');
  app.post('/api/team/new-enquiry', teamAuth, (req, res, next) => (req.body?.holder ? limit(req, res, next) : next()), async (req, res) => {
    const r = checkAdded(req.body, { user: req.user, members: readTeam().members, catalogue: catalogue() });
    if (r.error) return res.status(r.status).json({ error: r.error, field: r.field });
    const { status, body } = await once(req.body?.code, async () => {
      try { await leads.add(r.rec); } catch (e) {
        if (e?.code === 'store_full') return { status: 507, body: { error: 'The enquiry list is full of open enquiries. Close some, then add this one again.' } };
        logError('lead_store_unavailable', e);
        return { status: 503, body: { error: 'The enquiry list cannot be reached right now. Try again in a minute.', code: 'store_unavailable' } };
      }
      audit('inquiry_added', req, { inquiry: r.rec.id, by: req.user.id, line: r.rec.line, way: r.rec.source });
      // written down for a colleague: they hear of it as of any enquiry handed to them (WO-12)
      const holder = r.rec.assignee && readTeam().members.find((m) => m.id === r.rec.assignee.id);
      const told = holder && holder.id !== req.user.id ? await briefly(handedOver(holder, [r.rec], { id: req.user.id, name: req.user.name })) : null;
      return { status: 200, body: { success: true, inquiry: seen(r.rec), ...(told && { told }) } };
    });
    return res.status(status).json(body);
  });
  return {};
}
