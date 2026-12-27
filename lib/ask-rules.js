// Ask the data, answered by the website itself: no AI model. A question in plain
// words is read for what it asks about (visitors, sources, enquiries, speed,
// products, the team ...) and what it names (lib/ask-read.js: the period, the line, a
// product, a country, a person). Enquiries are counted as on the Scorecard and in the
// Report (lib/period-figures.js); visits come from the website's performance log
// (lib/ai-log.js) for the same days. Each answer has the figures, the change on the
// period before when the period is over, and the screen where to check them.
// When a part of the question is recognised and cannot be answered, that is said first:
// "I cannot split this by product. For all of packaging:" (WO-18). A question it cannot
// read gets the list of what it can answer. Pure: the browser
// (src/scripts/team/manager/ask.js) and the tests call it with the data.
import { int, hours, delta, countryName, pageName, longDate, dayKey, CHANNEL_NAMES } from './format.js';
import { STAGES, SOURCE_LABEL, stageWaits, noValueNote, contactFigure, contactSpeed, inPeriod, closedIn, lineOfLead, fromWebsite, sourceOf, productDemand, productsAsked, marketOf, scoreOf } from './lead-rules.js';
import { progress } from './targets-progress.js';
import { before, lastDays, monthSpan, monthName, kindOf, spanName } from './periods.js';
import { periodFigures, moneyText } from './period-figures.js';
import { buyerTimes } from './buyer-match.js';
import { norm, has, readQuestion, askedAbout, duringText, LINE_KEY } from './ask-read.js';

const pc = (share) => (share == null || !Number.isFinite(share) ? 'no share' : `${Math.round(share * 100)}%`);
const plural = (n, one, many = `${one}s`) => `${int(n)} ${n === 1 ? one : many}`;
const change = (cur, prev, opts) => delta(cur, prev, opts).spoken;
const secs = (ms) => `${(ms / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })} s`;
const sum = (o) => Object.values(o || {}).reduce((n, v) => n + (Number(v) || 0), 0);
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const LINES = [['agriculture', 'Agriculture'], ['packaging', 'Packaging']];

/** What the built-in answers cover, with a question that works for each. */
export const CAN_ANSWER = [
  ['Visitors and page views', 'How many visitors did we have this month?'],
  ['Where visitors come from', 'Where do our visitors come from?'],
  ['Enquiries, by line and period', 'How many packaging enquiries this week?'],
  ['Markets and products asked about', 'Which countries send the most enquiries?'],
  ['How fast enquiries are answered', 'How quickly are enquiries answered?'],
  ['Quotes, wins and losses', 'How much did we win this quarter?'],
  ['Why enquiries are lost', 'Why did we lose enquiries last month?'],
  ['The month against its targets', 'How are we doing against our targets?'],
  ['Buyers who came back', 'How many repeat buyers do we have?'],
  ['One product, one country or one person', 'How many pizza box enquiries this quarter?'],
  ['Where enquiries wait, and what is overdue', 'Where are enquiries stuck?'],
  ['Who holds what on the team', 'Who has the most overdue enquiries?'],
  ['Products looked at but rarely asked about', 'Which products do visitors look at but rarely ask about?'],
  ['What to fill in first in the catalogues', 'What should the teams fill in first in the catalogues?'],
  ['Website speed, on phones too', 'Is the website fast enough on phones?'],
  ['Pages, and where visitors leave', 'Which pages do visitors leave quickly?'],
  ['The visitor journey and the studio', 'How many visitors reach the packaging page and send an enquiry?'],
  ['Lead quality', 'How good are our leads?'],
  ['Certificates', 'Which certificates are missing a document?'],
];

/**
 * What a question asks, before anything is counted: { topic, read (lib/ask-read.js), kept (the parts of
 * it this topic can split by), span (the days), month (of the targets), first (what must be said first) }.
 * lists: { products ([{ id, name, line }]), members, days (the period chosen on the page), now }.
 * The page's period counts only when the question names none, for this question alone.
 */
export function planOf(question, { products = [], members = [], days = 30, now = Date.now() } = {}) {
  const q = norm(question), read = readQuestion(question, { products, members, now });
  const topic = !q.trim() || has(q, 'help', 'what can') ? null
    : TOPICS.find((t) => t.test(q, read)) || (read.products.length || read.country || read.person ? TOPICS.find((t) => t.id === 'enquiries') : null);
  const span = read.period?.span || lastDays(days, now), missed = !!q.trim() && !has(q, 'help', 'what can');
  if (!topic) return { q, topic: 'help', read, span, missed };
  const can = (part) => topic.splits.includes(part);
  const kept = { line: can('line') ? read.line : null, products: can('product') ? read.products : [], country: can('country') ? read.country : null, person: can('person') ? read.person : null };
  // recognised, and not answered: said before the answer, with what the answer is about instead
  const cannot = [read.products.length && !can('product') && 'product', read.country && !can('country') && 'country', read.person && !can('person') && 'person', read.line && !read.products.length && !can('line') && 'business line'].filter(Boolean);
  const first = [];
  if (cannot.length) first.push(`I cannot split this by ${cannot.join(' or by ')}.`);
  const p = read.period, named = p?.span && spanName(p.span, now), monthly = topic.time === 'month', today = p?.span?.from === dayKey(now);
  const month = monthly && p?.span && kindOf(p.span) === 'month' ? p.span.from.slice(0, 7) : dayKey(now).slice(0, 7);
  let of = '';
  if (topic.time === 'now' && p && !today) first.push(`I can only tell this as it is now, not for ${named || `"${p.unread}"`}.`);
  else if (monthly && p && kindOf(p.span || span) !== 'month') of = `Targets are set month by month, so this is ${monthName(`${month}-01`)}`;
  else if (p?.unread) { first.push(p.future ? `Nothing can be counted for "${p.unread}" yet.` : p.long ? 'I can count at most 365 days at a time.' : `I cannot tell which days "${p.unread}" means.`); of = `This is ${spanName(span, now)}`; }
  if (cannot.length) of = [of, `${of ? 'for' : 'For'} ${topic.visits ? 'the whole website' : kept.products.length ? 'these products' : kept.line ? `all of ${kept.line}` : 'both lines together'}`].filter(Boolean).join(', ');
  if (of) first.push(`${of}:`);
  return { q, topic: topic.id, read, kept, span, month, first: first.join(' ') };
}

/**
 * Answer a question. data: the lists of planOf, and { log (lib/ai-log.js for the plan's days), leads
 * (enquiries), overdue ([{ lead }], follow-ups past due), targets (of the plan's month:
 * { targets, result }) }.
 * Returns { topic, lines: [sentence], bars?: [{ label, value, display?, note? }], link?: { href, label } }.
 */
export function answer(question, data) {
  const { log, now = Date.now(), products = [] } = data;
  const plan = planOf(question, { days: log?.period?.days || 30, ...data, now });
  if (plan.topic === 'help') return help(plan.missed);
  const { kept, span } = plan, topic = TOPICS.find((t) => t.id === plan.topic);
  const leads = askedAbout(data.leads || [], kept, products), was = span.soFar ? null : before(span, now);
  const names = kept.products.map((p) => p.name), when = duringText(span, now);
  const tail = `${names.length > 3 ? ` for one of ${names.length} products` : names.length ? ` for ${names.join(' or ')}` : ''}${kept.country ? ` from ${countryName(kept.country)}` : ''}${kept.person ? ` held by ${kept.person.name}` : ''}`;
  const ctx = {
    ...plan, data, log, now, products, leads, when, When: capital(when), line: kept.line, named: !!plan.read.period?.span,
    cur: inPeriod(leads, span.days, 0, span.until), prev: was && inPeriod(leads, was.days, 0, was.until),
    figures: () => periodFigures(leads, span, { now }),
    // "up 20% on the previous period", and nothing while the period is not over: three days are not a week
    than: (cur, prev, opts) => (was ? change(cur, prev, opts) : ''),
    /** "6 packaging enquiries", "1 enquiry for Pizza boxes from Kenya". */
    enquiries: (n) => `${int(n)} ${names.length || !kept.line ? '' : `${kept.line} `}${n === 1 ? 'enquiry' : 'enquiries'}${tail}`,
    report: { href: `#report?${[span.rolling ? `days=${span.days}` : `from=${span.from}&to=${span.to}`, kept.line && `line=${LINE_KEY[kept.line]}`].filter(Boolean).join('&')}`, label: 'Report' },
  };
  // visits are known from the day counting began: before that the answer is "not known", never 0
  const since = topic.visits && log?.trackedSince;
  const out = since && dayKey(span.until) < since ? { lines: [`Not known: visitors are counted from ${longDate(since)}.`], link: { href: '#traffic', label: 'Traffic' } } : topic.answer(ctx);
  if (since && since > span.from && dayKey(span.until) >= since) out.lines.push(`Visitors are counted from ${longDate(since)}, so the days before it are missing here.`);
  if (names.length > 3) out.lines.push(`Counted: ${names.join(', ')}.`);
  if (plan.first) out.lines.unshift(plan.first);
  return { topic: plan.topic, ...out };
}

function help(missed = false) {
  return {
    topic: 'help',
    lines: [missed
      ? 'I could not tell what that asks about. These are the questions the website can answer from its own numbers; press one, or ask in your own words with one of these subjects.'
      : 'The website can answer these from its own numbers. Press one, or ask in your own words.'],
    ideas: CAN_ANSWER.map(([, example]) => example),
  };
}

/*
 * The subjects, in the order they are tried. test(q, read): is the question about this? splits: what
 * the figures can be split by. time: 'period' the days asked about, 'now' as it stands today, 'month'
 * the targets' month. visits: counted from the website's visitors, not from the enquiries.
 */
const TOPICS = [
  { id: 'targets', splits: ['line'], time: 'month', test: (q) => has(q, 'target', 'goal', 'on track', 'on pace'), answer: ({ data, now, month, line }) => {
    const { targets = {}, result = null } = data.targets || {}, m = monthSpan(Date.parse(`${month}-15T09:00:00Z`)), over = m.end <= now, name = monthName(m.from);
    const said = (text, r, unit) => `${text(r.done == null ? null : int(r.done))}${r.target == null ? ' (no target)' : ` of ${int(r.target)}${unit === '%' ? '%' : ''} (${r.done >= r.target ? 'reached' : over || unit === '%' ? 'below the target' : r.onPace ? 'on pace' : 'behind pace'})`}`;
    const rows = LINES.filter(([l]) => !line || l === line).map(([l, label]) => {
      const key = LINE_KEY[l], p = result?.lines?.[key] || progress(data.leads || [], targets[key] || {}, key, Math.min(now, m.until), now);
      return { any: [p.enquiries, p.quotes, p.wonValue, p.contacted].some((r) => r.target != null), text: `${label}: ${[
        said((n) => `${n} enquiries received`, p.enquiries), said((n) => `${n} quotes sent`, p.quotes), said((n) => `${p.wonValue.currency} ${n} won`, p.wonValue),
        p.contacted.done == null ? 'buyers contacted within 24 hours not known yet' : said((n) => `${n}% of buyers contacted within 24 hours`, p.contacted, '%')].join(', ')}${p.wonValue.withoutValue ? `. ${noValueNote(p.wonValue.withoutValue)}: not in this sum` : ''}.` };
    });
    const head = !rows.some((r) => r.any) ? `No targets are set for ${name}. What happened${over ? '' : ' so far'}:` : over ? `${name}, the result:` : `${name} so far:`;
    return { lines: [head, ...rows.map((r) => r.text)], link: { href: '#targets', label: 'Targets' } };
  } },
  { id: 'repeat', splits: ['line'], time: 'period', test: (q) => has(q, 'repeat', 'returning', 'came back', 'come back', 'wrote again', 'loyal', 'regular', 'old buyer', 'old client'), answer: ({ leads, figures, When, line, named, report }) => {
    const all = buyerTimes(leads), again = all.filter((t) => t.length > 1).length, n = figures().repeatBuyers;
    const total = `${plural(again, 'buyer')} ${again === 1 ? 'has' : 'have'} written more than once${line ? ` about ${line}` : ''}, of ${int(all.length)} in all.`;
    const period = `${When}: ${plural(n, 'repeat buyer')}, who wrote and had written before.`;
    return { lines: [...(named ? [period, total] : [total, period]), 'A buyer is known by the email address or phone number.'], link: report };
  } },
  { id: 'reasons', splits: ['line', 'product', 'country', 'person'], time: 'period', test: (q) => has(q, 'why', 'reason') && has(q, 'lost', 'lose', 'losing', 'loss'), answer: ({ figures, enquiries, When, report }) => {
    const f = figures(), top = f.topLost;
    if (!f.lost) return { lines: [`${When}: ${enquiries(0)} lost.`], link: report };
    return { lines: [`${When}: ${enquiries(f.lost)} lost, most for: ${top.labels.join(', ')} (${int(top.count)} of ${int(f.lost)}).`], bars: f.lostReasons.map((r) => ({ label: r.label, value: r.count })), link: report };
  } },
  { id: 'per100', splits: ['line'], time: 'period', visits: true, test: (q) => has(q, 'per 100', 'per hundred'), answer: ({ log, cur, When, line, span }) => {
    const web = cur.filter(fromWebsite).length, seen = log.traffic.totals.visitors, link = { href: '#scorecard', label: 'Scorecard' };
    if (log.trackedSince && log.trackedSince > span.from) return { lines: [`${When}: not known.`], link };
    if (web > seen) return { lines: [`${When}: not known. ${plural(web, 'enquiry', 'enquiries')} from ${plural(seen, 'visitor')}: the visitors were under-counted.`], link };
    return { lines: [`${When}: ${seen ? (Math.round((web / seen) * 1000) / 10).toLocaleString('en-US') : 'no'} website enquiries for every 100 visitors (${int(web)} of ${int(seen)})${line ? `, those of ${line} against the visitors of the whole website` : ''}.`, 'Clients who called or came in are not in this.'], link };
  } },
  { id: 'speed', splits: [], time: 'period', visits: true, test: (q) => has(q, 'fast', 'slow', 'speed', 'load', 'performance') && !has(q, 'answer', 'respond', 'repl'), answer: ({ q, log }) => {
    const sp = log.speed;
    const phones = has(q, 'phone', 'mobile');
    const part = phones ? sp?.byDevice?.mobile : sp?.overall;
    if (!part || !part.pageViews) return { lines: [phones ? 'No page views from phones were measured in this period, so their speed is not known yet.' : 'No speed measurements yet in this period.'], link: { href: '#traffic', label: 'Traffic' } };
    const rate = (m) => (m?.rating === 'good' ? 'good' : m?.rating === 'poor' ? 'poor' : m?.rating ? 'needs improvement' : 'not measured');
    const out = [`${phones ? 'On phones' : 'Overall'}, from ${plural(part.pageViews, 'measured page view')}:`];
    if (part.lcp?.p75AtMost != null) out.push(`Main content showed within ${secs(part.lcp.p75AtMost)} for three in four views (${rate(part.lcp)}; good is under 2.5 s).`);
    if (part.cls?.p75AtMost != null) out.push(`The layout held still: ${part.cls.p75AtMost} (${rate(part.cls)}; good is under 0.1).`);
    if (part.ttfb?.p75AtMost != null) out.push(`The server answered within ${secs(part.ttfb.p75AtMost)} (${rate(part.ttfb)}).`);
    const slow = Object.entries(sp.byPage || {}).filter(([, v]) => v?.lcp?.rating && v.lcp.rating !== 'good').map(([k]) => k);
    out.push(slow.length ? `Pages to look at: ${slow.join(', ')}.` : 'No page is slow.');
    return { lines: out, link: { href: '#traffic', label: 'Traffic, under Page speed' } };
  } },
  { id: 'certificates', splits: [], time: 'now', test: (q) => has(q, 'certif', 'iso', 'haccp', 'gmp', 'expir'), answer: ({ log }) => {
    const c = log.certificates;
    if (!c?.total) return { lines: ['No certifications are listed on the website yet.'] };
    const dated = c.valid || c.expired || c.expiringWithin60Days;
    return { lines: [`${plural(c.total, 'certification')} listed${dated ? `: ${int(c.valid)} valid, ${int(c.expired)} expired, ${int(c.expiringWithin60Days)} expiring within 60 days` : ', none with its dates filled in'}.`, c.withoutProofFile ? `${int(c.withoutProofFile)} have no certificate document uploaded, so buyers see "copy on request". The site administrator uploads them.` : c.hiddenUntilProof ? null : 'Every one has its document uploaded.',
      // kept off the website until the paper arrives (SX-14)
      c.hiddenUntilProof ? `${int(c.hiddenUntilProof)} ${c.hiddenUntilProof === 1 ? 'is' : 'are'} kept off the website until the certificate is uploaded. The site administrator uploads it.` : null].filter(Boolean) };
  } },
  { id: 'health', splits: [], time: 'now', test: (q) => has(q, 'email', 'broken', 'health', 'not working', 'problem with the'), answer: ({ log }) => {
    const hl = log.health || {};
    const out = [];
    if (hl.emailDelivery) out.push(hl.emailDelivery.working ? 'Email delivery is working.' : 'Email delivery is not working: the last attempt failed. The site administrator checks it under Email delivery.');
    if (hl.enquiryStore) out.push(hl.enquiryStore.reachable ? 'Enquiries are being stored.' : 'The enquiry store did not answer; enquiries wait to be stored.');
    out.push(hl.failingChecks?.length ? `Failing checks: ${hl.failingChecks.join(', ')}.` : 'No health check is failing.');
    return { lines: out };
  } },
  { id: 'response', splits: ['line', 'product', 'country', 'person'], time: 'period', test: (q) => has(q, 'answer', 'respond', 'response', 'repl', 'first contact', 'contacted', '24 hour', 'within a day') || (has(q, 'quick', 'how fast') && has(q, 'enquir', 'inquir', 'lead', 'buyer')), answer: ({ cur, prev, when, than, now, report }) => {
    // contacted means a logged reply, call, message or meeting; accepting an enquiry is said apart
    const c = contactFigure(cur, now), was = prev ? contactFigure(prev, now) : {}, others = cur.length - cur.filter(fromWebsite).length;
    const lines = [!c.of
      ? `No website enquiry that arrived ${when} is a day old yet, so the 24 hours cannot be judged.`
      : `${int(c.inTime)} of ${plural(c.of, 'buyer')} who wrote ${when} (${pc(c.share)}) ${c.inTime === 1 ? 'was' : 'were'} contacted within 24 hours${was.of ? `; ${than(c.share * 100, was.share * 100, { points: true })}` : ''}.`];
    if (c.notYet) lines.push(`${plural(c.notYet, 'enquiry', 'enquiries')} from the period ${c.notYet === 1 ? 'has' : 'have'} no reply, call or message logged yet. Buyers answered within an hour are far more likely to go ahead.`);
    if (c.takenMedian != null) lines.push(`Half of those accepted were taken within ${hours(c.takenMedian)} of arriving.`);
    if (others) lines.push(`Website enquiries only: ${plural(others, 'client')} who called or came in ${others === 1 ? 'is' : 'are'} not in this.`);
    return { lines, bars: contactSpeed(cur, now).map(({ label, value }) => ({ label, value })), link: report };
  } },
  { id: 'won', splits: ['line', 'product', 'country', 'person'], time: 'period', test: (q) => has(q, 'won', 'win', 'sale', 'sell', 'sold', 'deal', 'revenue', 'lost', 'lose', 'closed', 'earn'), answer: ({ When, enquiries, figures, leads, products, kept, span, report }) => {
    const f = figures(), worth = moneyText(f.wonValue), v = moneyText(f.quotedValue), missing = noValueNote(f.wonWithoutValue);
    const lines = [`${When}: ${enquiries(f.won)} won and ${int(f.lost)} lost${f.winRate != null ? `, a win rate of ${pc(f.winRate)}` : ''}, counted on the day they were closed.`];
    if (f.won) lines.push([worth ? `Value won: ${worth}.` : '', missing ? `${missing}: nobody has written down the agreed amount.` : ''].filter(Boolean).join(' ') || 'The value won is not known: no quote is saved on what was won.');
    // one value for an enquiry with several products: it cannot be shared out between them
    if (worth && kept.products.length && closedIn(leads, 'won', span.days, 0, span.until).some((l) => productsAsked(l, products).length > 1)) lines.push('The value is that of the whole enquiry, with the other products in it.');
    lines.push(f.quoted ? `${plural(f.quoted, 'enquiry', 'enquiries')} quoted${v ? `, worth ${v}` : ''}.` : 'No quotes were sent in the period.');
    if (!f.won && !f.lost) lines.push('Nothing was marked Won or Lost, so the win rate cannot be measured yet: mark enquiries Won or Lost as they close.');
    return { lines, link: report };
  } },
  { id: 'quotes', splits: ['line', 'product', 'country', 'person'], time: 'period', test: (q) => has(q, 'quote'), answer: ({ when, enquiries, figures, span, now, kept, report }) => {
    const f = figures(), v = moneyText(f.quotedValue), r = f.quoteRate, over = span.until < now && !span.rolling;
    return { lines: [`${enquiries(f.quoted)} quoted ${when}${v ? `, worth ${v}` : ''}.`,
      r.of ? `Of the ${int(r.of)} that arrived ${when}, ${int(r.quoted)} (${pc(r.share)}) ${r.quoted === 1 ? 'has' : 'have'} been quoted since.` : '',
      `${plural(f.quotedWaiting, 'enquiry', 'enquiries')} ${over ? (f.quotedWaiting === 1 ? 'was' : 'were') : f.quotedWaiting === 1 ? 'is' : 'are'} quoted and waiting on the buyer ${over ? 'at the end of it' : 'now'}.`].filter(Boolean), link: report };
  } },
  { id: 'quality', splits: ['line', 'product', 'country', 'person'], time: 'period', test: (q) => has(q, 'quality', 'score', 'good lead', 'strong lead', 'how good'), answer: ({ cur, when, report }) => {
    if (!cur.length) return { lines: [`No enquiries arrived ${when}.`], link: report };
    const scores = cur.map(scoreOf), missing = {}, band = (b) => scores.filter((s) => s.band === b).length; // as in the Report
    for (const s of scores) for (const c of s.checks) if (!c.ok) missing[c.gap] = (missing[c.gap] || 0) + 1;
    const miss = Object.entries(missing).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, n]) => `${name} (${pc(n / cur.length)})`).join(', ');
    return { lines: [`Enquiries that arrived ${when} scored ${int(Math.round(scores.reduce((n, s) => n + s.score, 0) / scores.length))} out of 100 on average.`, miss ? `What they most often leave out: ${miss}. Asking for it in the reply makes the quote faster.` : ''].filter(Boolean),
      bars: [['Strong (70 and over)', 'strong'], ['Fair (40 to 69)', 'fair'], ['Thin (under 40)', 'thin']].map(([label, b]) => ({ label, value: band(b) })), link: report };
  } },
  { id: 'gaps', splits: ['line'], time: 'now', test: (q) => has(q, 'fill', 'missing', 'complete', 'incomplete', 'catalog', 'photo', 'price', 'minimum', 'lead time'), answer: ({ log, line }) => {
    const c = log.catalogue || {};
    const lines = [], bars = [];
    for (const [key, label] of [['packaging', 'Packaging'], ['agriculture', 'Agriculture']]) {
      const k = c[key];
      if (!k || (line && line !== key)) continue;
      lines.push(key === 'packaging'
        ? `Packaging: ${int(k.products)} products, ${int(k.withPhoto)} with a photo, ${int(k.withPrice)} with a price, ${int(k.withMinimumOrder)} with a minimum order, ${int(k.withLeadTime)} with a lead time; ${int(k.sizesMeasured)} of ${int(k.sizes)} sizes measured.`
        : `Agriculture: ${int(k.products)} products, ${int(k.withPhoto)} with a photo, ${int(k.withMinimumOrder)} with a minimum order; ${int(k.averageCompleteness)}% complete on average.`);
      for (const p of (k.leastComplete || []).slice(0, key === 'packaging' ? 4 : 2)) bars.push({ label: `${p.name} (${label.toLowerCase()})`, value: p.score, display: `${int(p.score)}% complete`, note: `Missing: ${p.missing.join(', ')}` });
    }
    lines.push('Start with the least complete products below, and with prices and minimums: buyers ask for them first.');
    return { lines, bars, link: { href: '#products', label: 'Products' } };
  } },
  { id: 'interest', splits: ['line', 'product'], time: 'period', visits: true, test: (q, r) => (r.products.length ? has(q, 'look', 'view', 'visit', 'interest', 'popular', 'opened') && !has(q, 'enquir', 'inquir') : has(q, 'look', 'view', 'interest', 'popular', 'rarely', 'attention', 'open') && has(q, 'product')) || has(q, 'rarely ask'), answer: ({ log, line, kept, cur, when, products }) => {
    const rows = [];
    for (const key of ['packaging', 'agriculture']) if (!line || line === key) for (const p of log.catalogue?.[key]?.interest || []) rows.push(p);
    if (kept.products.length) {
      const own = kept.products.map((p) => ({ name: p.name, opened: rows.find((r) => r.name === p.name)?.opened || 0, enquiries: cur.filter((l) => productsAsked(l, products).includes(p.name)).length }));
      return { lines: own.map((p) => `${p.name}: opened ${plural(p.opened, 'time')} ${when}, and ${plural(p.enquiries, 'enquiry', 'enquiries')} named it.`), link: { href: '#products', label: 'Products' } };
    }
    if (!rows.length) return { lines: ['No product was opened in this period yet.'] };
    const quiet = rows.filter((p) => p.opened >= 3).sort((a, b) => (a.enquiries / a.opened) - (b.enquiries / b.opened) || b.opened - a.opened).slice(0, 5);
    const lines = quiet.length
      ? [`Looked at but rarely asked about: ${quiet.slice(0, 3).map((p) => `${p.name} (opened ${int(p.opened)} times, ${plural(p.enquiries, 'enquiry', 'enquiries')})`).join('; ')}.`, 'A clearer price, minimum order or photo on these pages often turns looks into enquiries.']
      : ['No product has been opened often enough yet to judge.'];
    return { lines, bars: quiet.map((p) => ({ label: p.name, value: p.opened, display: `${int(p.opened)} opens`, note: `${plural(p.enquiries, 'enquiry', 'enquiries')}` })), link: { href: '#products', label: 'Products' } };
  } },
  { id: 'products', splits: ['line', 'country', 'person'], time: 'period', test: (q, r) => !r.products.length && has(q, 'product', 'item', 'what do', 'ask for', 'asked for', 'most requested'), answer: ({ cur, when, products, report }) => {
    const top = Object.entries(productDemand(cur, products)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6);
    if (!top.length) return { lines: [`No enquiries named a product ${when}.`], link: report };
    return { lines: [`Most asked for ${when}: ${top.slice(0, 3).map(([name, n]) => `${name} (${int(n)})`).join(', ')}.`], bars: top.map(([label, value]) => ({ label, value })), link: report };
  } },
  { id: 'markets', splits: ['line', 'product', 'person'], time: 'period', test: (q, r) => !r.country && has(q, 'countr', 'market', 'nation', 'abroad', 'where are our buyer', 'where do our buyer', 'which buyer'), answer: ({ log, cur, when, kept, report }) => {
    const count = {};
    for (const l of cur) { const cc = marketOf(l)?.cc || ''; count[cc] = (count[cc] || 0) + 1; }
    const { '': unknown = 0, ...known } = count, m = Object.entries(known).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const lines = m.length ? [`Enquiries ${when} came most from ${m.slice(0, 3).map(([cc, n]) => `${countryName(cc)} (${int(n)})`).join(', ')}.`] : [`No market could be read from the enquiries ${when}.`];
    if (unknown) lines.push(`For ${pc(unknown / cur.length)} of them the market could not be told: it is read from phone codes and email addresses.`);
    const visits = kept.line || kept.products.length ? [] : (log.traffic.countries || []).slice(0, 3);
    if (visits.length) lines.push(`Visitors came most from ${visits.map((x) => `${/^[A-Z]{2}$/.test(x.name) ? countryName(x.name) : x.name} (${pc(x.share)})`).join(', ')}.`);
    return { lines, bars: m.slice(0, 6).map(([cc, value]) => ({ label: countryName(cc), value })), link: report };
  } },
  { id: 'sources', splits: [], time: 'period', visits: true, test: (q, r) => !r.country && has(q, 'come from', 'comes from', 'came from', 'source', 'channel', 'referr', 'google', 'search', 'social', 'campaign', 'find us', 'found us'), answer: ({ log, when, When, than }) => {
    const t = log.traffic;
    const ch = (t.channels || []).slice(0, 6);
    if (!ch.length) return { lines: [`No visits were recorded ${when}.`] };
    const prev = Object.fromEntries((t.previousChannels || []).map((c) => [c.name, c.count]));
    const lines = [`${When}, visits came ${ch.slice(0, 3).map((c) => `${pc(c.share)} from ${(CHANNEL_NAMES[c.name] || c.name).toLowerCase()}`).join(', ')}.`];
    if (ch[0]?.name === 'direct') lines.push('Direct includes links opened in WhatsApp and most apps, which hide where they came from.');
    const ref = (t.referrers || []).filter((r) => r.name !== 'direct').slice(0, 3);
    if (ref.length) lines.push(`Websites that sent visitors: ${ref.map((r) => r.name).join(', ')}.`);
    // and what brought the enquiries: the website's, noted when sent on the day of the visit (WO-17)
    const by = (log.enquiries?.websiteBySource || []).filter((s) => s.name !== 'unknown');
    if (by.length) lines.push(`Website enquiries sent on the day of the visit came ${by.slice(0, 4).map((s) => `${int(s.count)} from ${(CHANNEL_NAMES[s.name] || s.name).toLowerCase()}`).join(', ')}.`);
    if (t.sourcesRightFrom) lines.push(`Visits by source are right from ${longDate(t.sourcesRightFrom)}: before that, every page opened inside the website counted as direct.`);
    return { lines, bars: ch.map((c) => ({ label: CHANNEL_NAMES[c.name] || c.name, value: c.count, note: than(c.count, prev[c.name] ?? 0) })), link: { href: '#traffic', label: 'Traffic' } };
  } },
  { id: 'devices', splits: [], time: 'period', visits: true, test: (q) => !has(q, 'enquir', 'inquir') && has(q, 'phone', 'mobile', 'device', 'desktop', 'tablet', 'computer'), answer: ({ log, when, When }) => {
    const d = log.traffic.devices || {};
    const total = sum(d);
    if (!total) return { lines: [`No visits were recorded ${when}.`] };
    return { lines: [`${When}: ${pc((d.mobile || 0) / total)} of page views were on phones, ${pc((d.desktop || 0) / total)} on computers and ${pc((d.tablet || 0) / total)} on tablets.`], bars: [['Phones', d.mobile], ['Computers', d.desktop], ['Tablets', d.tablet]].map(([label, value]) => ({ label, value: value || 0 })), link: { href: '#traffic', label: 'Traffic' } };
  } },
  { id: 'journey', splits: ['line'], time: 'period', visits: true, test: (q) => !has(q, 'enquiries per', 'inquiries per') && has(q, 'journey', 'funnel', 'step', 'convert', 'conversion', 'studio', 'whatsapp', '3d', 'mockup', 'reach'), answer: ({ log, line, When }) => {
    const f = log.funnel?.thisPeriod || {};
    const steps = line === 'agriculture'
      ? [['Visitors', f.visitors], ['Reached agriculture', f.reachedAgriculture], ['Opened a product', f.openedAgricultureProduct], ['Sent an enquiry', f.sentAgricultureEnquiry]]
      : line === 'packaging'
        ? [['Visitors', f.visitors], ['Reached packaging', f.reachedPackaging], ['Opened a product', f.openedPackagingProduct], ['Used the studio', f.usedStudio], ['Sent an enquiry', f.sentPackagingEnquiry]]
        : [['Visitors', f.visitors], ['Reached agriculture', f.reachedAgriculture], ['Reached packaging', f.reachedPackaging], ['Sent an enquiry', (f.sentAgricultureEnquiry || 0) + (f.sentPackagingEnquiry || 0)]];
    const a = log.actions || {};
    const extra = [a.reveal_whatsapp?.count ? `${plural(a.reveal_whatsapp.count, 'WhatsApp button press', 'WhatsApp button presses')}` : null, a.view_3d?.count ? `${plural(a.view_3d.count, '3D view')}` : null, a.studio_download?.count ? `${plural(a.studio_download.count, 'mockup download')}` : null].filter(Boolean);
    return { lines: [`${When}, of ${plural(f.visitors || 0, 'visitor')}: ${steps.slice(1).map(([label, n]) => `${label.toLowerCase()} ${int(n || 0)}`).join(', ')}.`, extra.length ? `Also: ${extra.join(', ')}.` : '', line && log.funnel?.productStepsRightFrom ? `Opened a product is right from ${longDate(log.funnel.productStepsRightFrom)}: before that, every opened product counted as agriculture.` : ''].filter(Boolean),
      bars: steps.map(([label, value]) => ({ label, value: value || 0 })), link: { href: '#traffic', label: 'Traffic' } };
  } },
  { id: 'pages', splits: [], time: 'period', visits: true, test: (q) => has(q, 'page', 'leave', 'bounce', 'read', 'engag'), answer: ({ q, log, when }) => {
    const pages = (log.traffic.pages || []).filter((p) => p.views > 0);
    if (!pages.length) return { lines: [`No page views were recorded ${when}.`] };
    if (has(q, 'leave', 'bounce', 'quick')) {
      const quick = pages.filter((p) => p.views >= 5 && p.engagedShare != null).sort((a, b) => a.engagedShare - b.engagedShare).slice(0, 5);
      return { lines: quick.length ? [`Pages most often left quickly: ${quick.slice(0, 3).map((p) => `${pageName(p.path)} (${pc(1 - p.engagedShare)} left within 15 seconds or before scrolling halfway)`).join('; ')}.`] : ['No page has had enough views yet to judge.'],
        bars: quick.map((p) => ({ label: pageName(p.path), value: Math.round((1 - p.engagedShare) * 100), display: `${pc(1 - p.engagedShare)} left quickly`, note: `${int(p.views)} views` })), link: { href: '#traffic', label: 'Traffic' } };
    }
    return { lines: [`Most viewed ${when}: ${pages.slice(0, 3).map((p) => `${pageName(p.path)} (${int(p.views)})`).join(', ')}.`], bars: pages.slice(0, 6).map((p) => ({ label: pageName(p.path), value: p.views, note: p.engagedShare != null ? `${pc(p.engagedShare)} stayed with it` : null })), link: { href: '#traffic', label: 'Traffic' } };
  } },
  { id: 'team', splits: ['line', 'person'], time: 'now', test: (q, r) => has(q, 'who', 'team', 'person', 'staff', 'workload', 'busiest', 'holds', 'each of') || !!r.person, answer: ({ kept, line, named, when, span, leads, data }) => {
    const OPEN = ['new', 'read', 'contacted', 'quoted'];
    const people = (data.members || []).filter((m) => (line ? m.role === LINE_KEY[line] : m.role === 'agri' || m.role === 'pack'));
    const wonBy = (id) => (named ? closedIn(leads, 'won', span.days, 0, span.until) : leads.filter((l) => l.status === 'won')).filter((l) => l.assignee?.id === id).length;
    const rows = people.map((m) => ({ m,
      open: leads.filter((l) => l.assignee?.id === m.id && OPEN.includes(l.status)).length,
      overdue: (data.overdue || []).filter((d) => d.lead.assignee?.id === m.id).length,
      won: wonBy(m.id) }));
    const one = kept.person;
    if (one) {
      const r = rows.find((x) => x.m.id === one.id);
      return { lines: [`${one.name} holds ${plural(r.open, 'open enquiry', 'open enquiries')}, ${int(r.overdue)} overdue, and has ${int(r.won)} won${named ? ` ${when}` : ''}.`], link: { href: `#inbox?filter=open&owner=${encodeURIComponent(one.id)}`, label: `${one.name}'s enquiries` } };
    }
    if (!rows.length) return { lines: ['No one is on the marketing teams yet.'] };
    const loose = leads.filter((l) => !l.assignee && OPEN.includes(l.status)).length;
    const byOverdue = [...rows].sort((a, b) => b.overdue - a.overdue || b.open - a.open);
    const lines = [`${byOverdue[0].m.name} has the most overdue: ${int(byOverdue[0].overdue)} of ${plural(byOverdue[0].open, 'open enquiry', 'open enquiries')}.`];
    if (loose) lines.push(`${plural(loose, 'open enquiry', 'open enquiries')} ${loose === 1 ? 'is' : 'are'} not handed out to anyone.`);
    return { lines, bars: byOverdue.map((r) => ({ label: r.m.name, value: r.open, note: `${int(r.overdue)} overdue, ${int(r.won)} won` })), link: { href: '#people', label: 'Team performance' } };
  } },
  { id: 'waiting', splits: ['line', 'product', 'country', 'person'], time: 'now', test: (q) => has(q, 'overdue', 'late', 'wait', 'stuck', 'pipeline', 'stage', 'open', 'follow', 'behind'), answer: ({ data, leads, line, enquiries }) => {
    const waits = stageWaits(leads), late = (data.overdue || []).filter((d) => leads.some((l) => l.id === d.lead.id)).length;
    const open = waits.reduce((n, w) => n + w.count, 0);
    if (!open) return { lines: [`${enquiries(0)} open: nothing is waiting.`] };
    const worst = waits.filter((w) => w.count).sort((a, b) => b.count * (b.medianDays || 0) - a.count * (a.medianDays || 0))[0];
    const d = (x) => (x == null ? 'no time' : x < 1 ? 'under a day' : `${int(Math.round(x))} days`);
    return { lines: [`${enquiries(open)} open, ${int(late)} overdue.`, `Most of the waiting is at ${worst.label}: ${int(worst.count)}, typically ${d(worst.medianDays)} there.`],
      bars: waits.map((w) => ({ label: w.label, value: w.count, note: w.count ? `typically ${d(w.medianDays)}, the oldest ${d(w.oldestDays)}` : 'none' })), link: { href: '#pipeline', label: 'Pipeline' } };
  } },
  { id: 'enquiries', splits: ['line', 'product', 'country', 'person'], time: 'period', test: (q) => has(q, 'enquir', 'inquir', 'lead', 'request', 'buyer', 'client', 'customer', 'walk in', 'caller', 'called'), answer: ({ cur, prev, kept, line, when, than, enquiries, report }) => {
    const n = cur.length, by = (l) => cur.filter((x) => (l === 'agriculture') === (lineOfLead(x) === 'agri')).length, both = !line && !kept.products.length;
    const st = STAGES.map((s) => [s.label, cur.filter((l) => (l.status || 'new') === s.id).length]).filter(([, v]) => v);
    const ways = {}, vs = prev ? `, ${than(n, prev.length)}` : '';
    for (const l of cur) ways[sourceOf(l)] = (ways[sourceOf(l)] || 0) + 1;
    return { lines: [`${enquiries(n)} ${when}${vs}${both ? `: ${int(by('agriculture'))} agriculture and ${int(by('packaging'))} packaging` : ''}.`,
      // callers and walk-ins are enquiries too: how they came, when it was not the website alone
      Object.keys(ways).some((k) => k !== 'website') ? `How they came: ${Object.entries(ways).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${SOURCE_LABEL[k]} ${int(v)}`).join(', ')}.` : '',
      st.length ? `Where they are now: ${st.map(([k, v]) => `${k} ${int(v)}`).join(', ')}.` : ''].filter(Boolean),
      ...(both && { bars: LINES.map(([l, label]) => ({ label, value: by(l) })) }), link: report };
  } },
  { id: 'visitors', splits: ['line'], time: 'period', visits: true, test: (q) => has(q, 'visit', 'traffic', 'view', 'audience', 'how busy', 'people came'), answer: ({ log, line, When, than }) => {
    const t = log.traffic.totals, p = log.traffic.previous || {}, vs = (a, b) => { const x = than(a, b); return x && ` (${x})`; };
    if (line) return { lines: [`${When}: ${plural(log.funnel?.thisPeriod?.[line === 'agriculture' ? 'reachedAgriculture' : 'reachedPackaging'] || 0, 'visitor')} opened ${line === 'agriculture' ? 'an agriculture' : 'a packaging'} page, of ${plural(t.visitors, 'visitor')} to the whole website.`], link: { href: '#traffic', label: 'Traffic' } };
    return { lines: [`${When}: ${plural(t.visitors, 'visitor')}${vs(t.visitors, p.visitors)} and ${plural(t.views, 'page view')}${vs(t.views, p.views)}.`, t.visitors ? `A visitor saw ${t.viewsPerVisitor ?? 'no'} pages on average and stayed about ${int(t.averageSecondsOnPage)} seconds on each.` : ''].filter(Boolean),
      link: { href: '#traffic', label: 'Traffic' } };
  } },
];
