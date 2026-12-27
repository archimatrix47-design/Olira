// BOX analytics: the site's own visitor counts. No cookies, no third party, no IP
// address kept: a visitor is a hash that changes every day, and only totals are stored.
// Takes page views, actions and page speed, and answers the Traffic and Insights screens.
import path from 'path';
import crypto from 'crypto';
import { clientIp, BOT_RE, siteUrl, builtPage } from './site-basics.js';
import { lineOfProduct } from './enquiry.js';
import { cleanSample, addSample, mergeInto, pageGroup, summarise } from './vitals.js';
import { dayKey as todayKey, dayStart } from './format.js';
import { productPages } from './product-paths.js';
import { inPeriod, productDemand, lineOfLead } from './lead-rules.js';
import { arrival, noteOf, campaignKey, enquirySources, campaignRows, linkPages } from './came-from.js';

/** Adds n under a name a visitor may have sent (a product, a referring site). Only the
 *  object's own keys are read: a name like "toString" or "constructor" would otherwise add
 *  to what every object inherits and store text where a count belongs, breaking the
 *  reports. Such names go under "other", and past `cap` names new ones do too, so a
 *  flood of made-up names cannot grow the statistics file. */
export function tally(obj, key, n = 1, cap = 200) {
  if (key in Object.prototype) key = 'other'; // __proto__, toString, constructor...: never a real product or site
  if (!Object.hasOwn(obj, key) && Object.keys(obj).length >= cap) key = 'other';
  obj[key] = (Object.hasOwn(obj, key) ? Number(obj[key]) || 0 : 0) + n;
}

export function registerAnalytics(app, { dataDir, distPath, readJsonFile, writeJsonFile, tokenSecret, makeRateLimiter, roleAuth, catalogue, agriProducts, leads, logError }) {
  // ============================================
  // FIRST-PARTY ANALYTICS
  // ============================================
  // Privacy-preserving, no third party, no cookies. We never store an IP or any
  // raw identifier: a visitor is counted via sha256(ip + UA + date + secret)
  // truncated, and because the date is in the hash the value rotates every day —
  // so visitors cannot be correlated across days. Only aggregates are persisted.

  const analyticsPath = path.join(dataDir, 'analytics.json');
  const ANALYTICS_RETENTION_DAYS = 400; // a year plus, for same-period-last-year comparisons
  const MAX_VISITOR_HASHES_PER_DAY = 20000; // bound memory on a traffic spike



  // Loaded once, mutated in memory, flushed on a timer so a burst of pageviews
  // doesn't hammer the disk.
  let analytics = readJsonFile(analyticsPath, { days: {} });
  if (!analytics || typeof analytics !== 'object' || !analytics.days) analytics = { days: {} };
  let analyticsDirty = false;

  function visitorHash(ip, ua, dayKey) {
    return crypto.createHash('sha256').update(`${ip}|${ua}|${dayKey}|${tokenSecret}`).digest('base64url').slice(0, 16);
  }

  function deviceFromUa(ua = '') {
    if (/tablet|ipad/i.test(ua)) return 'tablet';
    if (/mobi|android|iphone/i.test(ua)) return 'mobile';
    return 'desktop';
  }

  function emptyDay() {
    return {
      views: 0, visitors: {}, pages: {}, referrers: {},
      devices: { desktop: 0, mobile: 0, tablet: 0 },
      inquiries: 0,
      // Per-product interest:
      //   products        → product details opened on the catalogue pages; a visit to a
      //                     product's own page is read from `pages` (opensOf below)
      //   inquiryProducts → product named on an enquiry that was captured; kept, but the
      //                     screens count demand from the stored enquiries (lead-rules.js)
      products: {}, inquiryProducts: {},
      // Since December 2026 opening a product marks the visitor's own line. Days without
      // this mark counted every opened product as agriculture, and cannot be worked out again.
      byLine: true,
      // Since 27 December 2026 a source counts once per visit, on arrival (lib/came-from.js). Days
      // without this mark counted it at every page, and pages opened from the site as "direct".
      byVisit: true,
      // Added 2026-09 for the admin insights (all aggregates, nothing personal):
      channels: {},      // direct / search / social / referral / campaign / paid / email
      campaigns: {},     // "source / medium / campaign" from utm_ parameters
      campaignLines: { agri: {}, pack: {} }, // the same, by the line whose page the link led to
      came: {},          // today only: beside each visitor's code, the source and campaign that brought them (WO-17)
      langs: {},         // browser language, a rough signal for the buyer's market
      countries: {},     // only when a CDN supplies CF-IPCountry; never derived from the IP here
      entries: {},       // first page a visitor opened that day
      heat: {},          // "weekday-hour" in Addis Ababa time (EAT, UTC+3)
      eng: {},           // per page: leaves, engaged, seconds, time buckets, deep scrolls
      events: {},        // contact, bag designer and form actions
      inquiryLines: {},  // agri / pack
      vitals: {}         // real visitors' page speed: counts per bucket, per kind of page and device (lib/vitals.js)
    };
  }

  function getDay(key) {
    if (!analytics.days[key]) analytics.days[key] = emptyDay();
    const d = analytics.days[key];
    // Defensive: older/partial records
    // a compacted day keeps counts (uniq, fn) instead of hashes; don't recreate them
    if (d.uniq === undefined) d.visitors ||= {};
    d.pages ||= {}; d.referrers ||= {};
    d.devices ||= { desktop: 0, mobile: 0, tablet: 0 };
    d.products ||= {}; d.inquiryProducts ||= {};
    d.views ||= 0; d.inquiries ||= 0;
    d.channels ||= {}; d.campaigns ||= {}; d.langs ||= {}; d.countries ||= {};
    d.campaignLines ||= { agri: {}, pack: {} };
    d.entries ||= {}; d.heat ||= {}; d.eng ||= {}; d.events ||= {}; d.inquiryLines ||= {};
    d.vitals ||= {};
    return d;
  }

  // ---- insight helpers ----
  // Same-day funnel: each daily visitor hash keeps a bitmask of what that visitor
  // did. Hashes rotate daily, so a person is never followed across days.
  const STEP = { visit: 1, agri: 2, pack: 4, product: 8, studio: 16, contactAgri: 32, enquiryAgri: 64, enquiryPack: 128, contactPack: 256, contactHome: 512, productPack: 1024 };
  const LINE_STEP = { agri: STEP.agri, pack: STEP.pack }, PRODUCT_STEP = { agri: STEP.product | STEP.agri, pack: STEP.productPack | STEP.pack };
  // lineOfProduct (agriculture or packaging, from the product name) comes from lib/enquiry.js
  const bump = tally;
  // A new name (a campaign, a website) is anyone's to make up, and a day has room for a set number:
  // one address may add ten a day, the rest of its names count as "other" (white-hat SEC-19). In memory only.
  const NEW_NAMES = 10;
  let named = { day: '', by: new Map() };
  function nameFor(day, field, key, req) {
    if (Object.hasOwn(day[field], key)) return key;
    if (named.day !== todayKey()) named = { day: todayKey(), by: new Map() };
    const who = `${field} ${clientIp(req)}`, n = named.by.get(who) || 0;
    if (n >= NEW_NAMES || (n === 0 && named.by.size >= 50000)) return 'other';
    named.by.set(who, n + 1);
    return key;
  }
  // The website's own pages and products always count under their own name, however full the day is; what a
  // browser says it opened and the website does not have is "other" (white-hat SEC-22): 300 made-up
  // addresses pushed the real ones out of the day's figures.
  const pageAt = (address) => pagesOfProducts().at(address) ? address : builtPage(distPath, address);
  const isProduct = (name) => catalogue().some((p) => p.name === name) || agriProducts().some((p) => p.name === name);
  function markVisitor(day, req, bits) {
    const h = visitorHash(clientIp(req), String(req.headers['user-agent'] || ''), todayKey());
    if (!day.visitors) return false; // compacted day
    const known = day.visitors[h] !== undefined;
    if (!known && Object.keys(day.visitors).length >= MAX_VISITOR_HASHES_PER_DAY) return false;
    day.visitors[h] = (Number(day.visitors[h]) || 0) | STEP.visit | bits;
    return !known;
  }
  const SEARCH_RE = /(^|\.)(google|bing|duckduckgo|yahoo|yandex|baidu|ecosia|naver|seznam|qwant|startpage|brave|so|sogou)\.[a-z.]+$/i;
  const SOCIAL_HOSTS = ['facebook.com', 'fb.com', 'instagram.com', 'linkedin.com', 'lnkd.in', 't.co', 'x.com', 'twitter.com', 'youtube.com', 'youtu.be', 'tiktok.com', 't.me', 'telegram.org', 'whatsapp.com', 'wa.me', 'reddit.com', 'pinterest.com'];
  const onHost = (h, list) => list.some((d) => h === d || h.endsWith('.' + d));
  function channelOf(refHost, utm) {
    if (utm.medium && /^(cpc|ppc|paid|paidsearch|paid_social|display|ads?)$/i.test(utm.medium)) return 'paid';
    if (utm.medium && /e-?mail|newsletter/i.test(utm.medium)) return 'email';
    if (utm.source) return 'campaign';
    if (refHost === 'direct') return 'direct';
    if (SEARCH_RE.test(refHost)) return 'search';
    if (onHost(refHost, SOCIAL_HOSTS)) return 'social';
    if (/(^|\.)(mail|outlook|gmail)\./i.test(refHost)) return 'email';
    return 'referral';
  }
  const cleanTag = (v) => (typeof v === 'string' ? v.trim().replace(/[^\w .+\-]/g, '').slice(0, 60) : '');
  // Weekday and hour in Addis Ababa (UTC+3, no daylight saving)
  function eatHeatKey(now = Date.now()) {
    const t = new Date(now + 3 * 3600000);
    return `${t.getUTCDay()}-${t.getUTCHours()}`;
  }
  // studio_quote_only: asked for a quote on a bag that has no photo in the studio yet.
  // studio_logo_warn / studio_logo_fix: the logo check flagged an upload, and the
  // visitor applied its one-click fix. home_product: pointed at a product on the
  // home page to see its photo.
  const TRACK_EVENTS = new Set(['reveal_phone', 'reveal_whatsapp', 'telegram', 'email', 'studio_logo', 'studio_artwork', 'studio_download', 'view_3d', 'lid_3d', 'flat_3d', 'art_3d', 'save_3d', 'quote_3d', 'bundle_add_page', 'studio_quote', 'studio_change', 'studio_quote_only', 'studio_logo_warn', 'studio_logo_fix', 'home_product', 'bundle_add', 'bundle_remove', 'bundle_below_min', 'bundle_send', 'catalogue_filter', 'form_start', 'form_invalid', 'form_refused', 'form_fail']);

  function pruneAnalytics() {
    const cutoff = new Date(Date.now() - ANALYTICS_RETENTION_DAYS * 86400000);
    const cutoffKey = todayKey(cutoff);
    // Compact finished days: once a day is over its visitor hashes are replaced by
    // counts (uniques and funnel steps), so no per-visitor value outlives the day
    // and a year of history stays small.
    const yesterdayKey = todayKey(new Date(Date.now() - 86400000));
    for (const key of Object.keys(analytics.days)) {
      if (key < cutoffKey) { delete analytics.days[key]; continue; }
      const d = analytics.days[key];
      if (key < yesterdayKey && d.visitors) {
        d.uniq = Object.keys(d.visitors).length;
        d.fn = dayFunnel(d);
        delete d.visitors;
      }
    }
  }

  // where visitors came from is needed only for an enquiry of the same day: gone with the day
  function forgetSources() {
    const today = todayKey();
    for (const [key, d] of Object.entries(analytics.days)) if (d.came && key !== today) { delete d.came; analyticsDirty = true; }
  }

  function flushAnalytics() {
    forgetSources();
    if (!analyticsDirty) return;
    pruneAnalytics();
    if (writeJsonFile(analyticsPath, analytics)) analyticsDirty = false;
  }
  setInterval(flushAnalytics, 10000).unref();
  process.on('SIGINT', () => { flushAnalytics(); process.exit(0); });
  process.on('SIGTERM', () => { flushAnalytics(); process.exit(0); });

  // a signed-in staff browser says so (src/scripts/common.js): its enquiry counts, the visitor does not
  const isVisitor = (req) => !!req && req.headers['x-staff-browser'] !== '1' && !BOT_RE.test(String(req.headers['user-agent'] || ''));
  const hashOf = (req) => visitorHash(clientIp(req), String(req.headers['user-agent'] || ''), todayKey());

  /** What brought this visitor to the website today, for the enquiry they are sending; null when not known (lib/came-from.js). */
  function cameFrom(req) {
    if (!isVisitor(req)) return null;
    const came = analytics.days[todayKey()]?.came, h = hashOf(req);
    return came && Object.hasOwn(came, h) ? noteOf(came[h]) : null;
  }

  // Record a conversion (an inquiry actually sent). Called from /api/inquiry.
  // `product` is the option the visitor picked, so the dashboard can show which
  // products actually convert — not just which ones get clicked.
  // Every captured lead counts, whether or not the notification email went out
  // (previously only emailed leads were counted, so an SMTP problem hid demand).
  function recordInquiry(product, req, knownLine) {
    const day = getDay(todayKey());
    day.inquiries++;
    const name = typeof product === 'string' && product.trim() ? product.trim().slice(0, 80) : 'Not specified';
    tally(day.inquiryProducts, name, 1, 200);
    // the enquiry's own line when the caller knows it: "Pizza boxes" is packaging though it says no "bag"
    const line = knownLine === 'pack' || knownLine === 'agri' ? knownLine : lineOfProduct(name);
    bump(day.inquiryLines, line);
    if (isVisitor(req)) markVisitor(day, req, line === 'pack' ? STEP.enquiryPack : STEP.enquiryAgri);
    analyticsDirty = true;
  }

  // POST /api/track — public beacon fired by the client on page view.
  // Rate-limited so it can't be used to inflate numbers cheaply.
  app.post('/api/track', makeRateLimiter(60, 'track'), (req, res) => {
    // Analytics is non-critical: a failure here must never surface an error to
    // the visitor's browser. On any unexpected problem, log it server-side and
    // quietly no-op (204) instead of returning 500.
    try {
    const ua = String(req.headers['user-agent'] || '');
    // Never count bots/monitors, and never track the admin area.
    if (BOT_RE.test(ua)) return res.status(204).end();

    const dayKey = todayKey();
    const body = req.body || {};
    let rawPath = typeof body.path === 'string' ? body.path : '/';
    if (!rawPath.startsWith('/')) rawPath = '/';
    rawPath = rawPath.split('?')[0].split('#')[0].slice(0, 120) || '/';
    if (rawPath.startsWith('/admin')) return res.status(204).end();
    const lineOfPath = rawPath.startsWith('/packaging') ? 'pack' : rawPath.startsWith('/agriculture') ? 'agri' : 'home';

    // Product-interest event: product details opened on a catalogue page. Counted
    // separately from pageviews so it doesn't inflate traffic. The page it was opened
    // on says which line's journey it belongs to.
    if (body.event === 'product') {
      const name = typeof body.product === 'string' ? body.product.trim().slice(0, 80) : '';
      if (!name) return res.status(204).end();
      const d = getDay(dayKey);
      // a name that is in neither catalogue may be one that was changed since the page was built
      const own = isProduct(name);
      tally(d.products, own ? name : nameFor(d, 'products', name, req), 1, own ? Infinity : 200);
      markVisitor(d, req, PRODUCT_STEP[lineOfPath] || 0);
      analyticsDirty = true;
      return res.status(204).end();
    }

    // Engagement, sent once when a visitor leaves or hides the page: seconds the
    // page was visible and the deepest scroll. Engaged = 15s+ or half the page.
    if (body.event === 'leave') {
      const secs = Math.max(0, Math.min(1800, Math.round(Number(body.seconds) || 0)));
      const scroll = Math.max(0, Math.min(100, Math.round(Number(body.scroll) || 0)));
      const page = pageAt(rawPath);
      if (!page) return res.status(204).end();
      const d = getDay(dayKey), e = (d.eng[page] ||= { n: 0, engaged: 0, secs: 0, deep: 0, b: [0, 0, 0, 0, 0] });
      e.n++; e.secs += secs;
      if (secs >= 15 || scroll >= 50) e.engaged++;
      if (scroll >= 75) e.deep++;
      e.b[secs < 10 ? 0 : secs < 30 ? 1 : secs < 60 ? 2 : secs < 180 ? 3 : 4]++;
      analyticsDirty = true;
      return res.status(204).end();
    }

    // Page speed, measured in the visitor's browser (src/scripts/vitals.js): each
    // number only adds 1 to a bucket for its kind of page and device (lib/vitals.js)
    if (body.event === 'vitals') {
      const sample = cleanSample(body);
      if (!sample) return res.status(204).end();
      addSample(getDay(dayKey).vitals, pageGroup(rawPath), deviceFromUa(ua), sample);
      analyticsDirty = true;
      return res.status(204).end();
    }

    // Contact, bag designer and form actions (fixed list; anything else ignored)
    if (typeof body.event === 'string') {
      if (!TRACK_EVENTS.has(body.event)) return res.status(204).end();
      const d = getDay(dayKey);
      const name = body.event === 'form_start' ? `form_start_${lineOfPath}` : body.event;
      bump(d.events, name, 1, 40);
      const contact = /^(reveal_|telegram|email|form_start)/.test(body.event);
      const bits = body.event.startsWith('studio_') ? STEP.studio | STEP.pack
        : contact ? (lineOfPath === 'pack' ? STEP.contactPack : lineOfPath === 'agri' ? STEP.contactAgri : STEP.contactHome) : 0;
      if (bits) markVisitor(d, req, bits);
      analyticsDirty = true;
      return res.status(204).end();
    }

    const day = getDay(dayKey);

    day.views++;
    day.devices[deviceFromUa(ua)]++;
    const page = pageAt(rawPath);
    tally(day.pages, page || 'other', 1, Infinity);
    bump(day.heat, eatHeatKey(), 1, 7 * 24);

    const utm = { source: cleanTag(body.utm?.source), medium: cleanTag(body.utm?.medium), campaign: cleanTag(body.utm?.campaign) };
    const lang = typeof body.lang === 'string' && /^[a-z]{2,3}(-[a-z]{2})?$/i.test(body.lang) ? body.lang.slice(0, 2).toLowerCase() + body.lang.slice(2).toUpperCase() : '';
    // one address brings ten new names a day at most: made-up ones cannot push the real ones out (SEC-34)
    if (lang) tally(day.langs, nameFor(day, 'langs', lang, req), 1, 200);
    // only when a CDN in front sets it (TRUST_CDN_COUNTRY=1): otherwise any visitor could write
    // made-up countries into the Traffic report (white-hat, 23 Nov 2026)
    const cc = process.env.TRUST_CDN_COUNTRY === '1' ? String(req.headers['cf-ipcountry'] || '').toUpperCase() : '';
    if (/^[A-Z]{2}$/.test(cc) && cc !== 'XX' && cc !== 'T1') bump(day.countries, cc, 1, 80);

    // Referrer: store hostname only (aggregate + privacy). Self-referrals and
    // empty referrers collapse to "direct".
    let refHost = 'direct', inside = false;
    const ref = typeof req.body?.referrer === 'string' ? req.body.referrer : '';
    if (ref) {
      try {
        const h = new URL(ref).hostname.replace(/^www\./, '');
        const selfHost = String(req.headers.host || '').split(':')[0].replace(/^www\./, '');
        inside = !!h && h === selfHost;
        refHost = h && !inside ? h.slice(0, 100) : 'direct';
      } catch { refHost = 'direct'; }
    }

    // Unique visitor (daily-rotating hash, never an IP), with the section reached
    // and, on a product's own page, the product opened
    const product = lineOfPath === 'home' ? null : pagesOfProducts().at(rawPath);
    const firstToday = markVisitor(day, req, product ? PRODUCT_STEP[product.line] : LINE_STEP[lineOfPath] || 0);
    if (firstToday) bump(day.entries, page || 'other', 1, Infinity);

    // Where the visit came from, once, on arrival (lib/came-from.js). Kept beside the visitor's
    // code of the day, so that an enquiry sent today can say what brought it.
    const h = hashOf(req), known = !!day.visitors && Object.hasOwn(day.visitors, h); // past the day's bound nothing is kept
    const from = { channel: channelOf(refHost, utm), source: utm.source || refHost, medium: utm.medium, campaign: utm.campaign, tagged: !!utm.source, inside };
    const came = known ? (day.came ||= {}) : {};
    const a = arrival(Object.hasOwn(came, h) ? came[h] : undefined, from);
    if (a.kept) came[h] = a.kept;
    if (a.count) {
      tally(day.referrers, nameFor(day, 'referrers', refHost, req), 1, 200);
      bump(day.channels, from.channel, 1, 20);
      if (from.tagged) {
        const name = nameFor(day, 'campaigns', campaignKey(from), req);
        bump(day.campaigns, name, 1, 60);
        if (lineOfPath !== 'home') bump(day.campaignLines[lineOfPath], name, 1, 60);
      }
    }

    analyticsDirty = true;
    res.status(204).end();
    } catch (err) {
      console.error('track error:', (err && err.stack) || err);
      if (!res.headersSent) res.status(204).end();
    }
  });

  // GET /api/analytics?days=30 (admin) — aggregated summary. Visitor hashes are
  // counted server-side and never returned.
  const FUNNEL_KEYS = Object.keys(STEP);
  // visitors of one day, from live hashes or, for compacted days, stored counts
  function dayUniques(d) { return d?.visitors ? Object.keys(d.visitors).length : (d?.uniq || 0); }
  function dayFunnel(d) {
    if (!d) return {};
    if (!d.visitors) return d.fn || {};
    const out = {};
    for (const v of Object.values(d.visitors)) {
      const bits = Number(v) || 1;
      for (const k of FUNNEL_KEYS) if (bits & STEP[k]) out[k] = (out[k] || 0) + 1;
    }
    return out;
  }

  const pagesOfProducts = () => productPages(catalogue(), agriProducts());
  /** Products opened on one day: their details on a catalogue page, and visits to their own pages. */
  function opensOf(d, pages) {
    const out = { ...(d?.products || {}) };
    for (const [p, n] of Object.entries(d?.pages || {})) { const at = pages.at(p); if (at) tally(out, at.name, Number(n) || 0, Infinity); }
    return out;
  }
  // the period's stored enquiries; null when they cannot be read now
  async function enquiriesOf(days) {
    try { return inPeriod(await leads.all(), days); } catch (e) { logError('period_enquiries', e); return null; }
  }
  // how many of them ask for each product: one with a packing list counts for every product in it
  const demandOf = (list) => list && productDemand(list, [...catalogue(), ...agriProducts()]);
  const askedFor = (demand, name) => (demand ? (Object.hasOwn(demand, name) ? demand[name] : 0) : null);

  // Sum `days` days ending `offset` days before today.
  function aggregateAnalytics(days, offset = 0) {
    const a = {
      series: [], views: 0, uniques: 0, inquiries: 0,
      pages: {}, referrers: {}, devices: { desktop: 0, mobile: 0, tablet: 0 }, productClicks: {},
      productDaily: {}, channels: {}, campaigns: {}, campaignLines: { agri: {}, pack: {} }, langs: {}, countries: {}, entries: {}, heat: {}, events: {},
      inquiryLines: {}, funnel: {}, eng: {}, leaves: 0, engaged: 0, secs: 0, deep: 0, trackedDays: 0, vitals: {},
      journeysFrom: null, // the first day whose product steps are right for each line, when the period has older days
      sourcesFrom: null // the first day whose sources are counted once per visit, when the period has older days
    };
    const productsAt = pagesOfProducts();
    const add = (target, src) => { for (const [k, v] of Object.entries(src || {})) tally(target, k, Number(v) || 0, Infinity); };
    for (let i = days - 1; i >= 0; i--) {
      const key = todayKey(new Date(Date.now() - (i + offset) * 86400000));
      const d = analytics.days[key];
      const uniques = dayUniques(d);
      let dayLeaves = 0, dayEngaged = 0;
      for (const e of Object.values(d?.eng || {})) { dayLeaves += e.n || 0; dayEngaged += e.engaged || 0; }
      a.series.push({ date: key, views: d?.views || 0, uniques, inquiries: d?.inquiries || 0, leaves: dayLeaves, engaged: dayEngaged });
      if (!d) continue;
      if (d.heat) a.trackedDays++;
      a.views += d.views || 0; a.uniques += uniques; a.inquiries += d.inquiries || 0;
      add(a.pages, d.pages); add(a.referrers, d.referrers); add(a.devices, d.devices);
      const opens = opensOf(d, productsAt);
      add(a.productClicks, opens);
      for (const [name, n] of Object.entries(opens)) (a.productDaily[name] ||= new Array(days).fill(0))[days - 1 - i] += n;
      add(a.channels, d.channels); add(a.campaigns, d.campaigns); add(a.langs, d.langs); add(a.countries, d.countries);
      add(a.entries, d.entries); add(a.heat, d.heat); add(a.events, d.events); add(a.inquiryLines, d.inquiryLines);
      for (const l of ['agri', 'pack']) add(a.campaignLines[l], d.campaignLines?.[l]);
      if (!d.byVisit && Object.keys(d.channels || {}).length) a.sourcesFrom = todayKey(dayStart(key) + 86400000);
      const steps = dayFunnel(d);
      add(a.funnel, steps);
      if (!d.byLine && steps.product) a.journeysFrom = todayKey(dayStart(key) + 86400000);
      mergeInto(a.vitals, d.vitals);
      for (const [p, e] of Object.entries(d.eng || {})) {
        const t = (a.eng[p] ||= { n: 0, engaged: 0, secs: 0, deep: 0, b: [0, 0, 0, 0, 0] });
        t.n += e.n || 0; t.engaged += e.engaged || 0; t.secs += e.secs || 0; t.deep += e.deep || 0;
        (e.b || []).forEach((v, j) => { t.b[j] += v || 0; });
        a.leaves += e.n || 0; a.engaged += e.engaged || 0; a.secs += e.secs || 0; a.deep += e.deep || 0;
      }
    }
    return a;
  }

  function summaryOf(a) {
    return {
      views: a.views,
      // Sum of daily uniques (a returning visitor counts once per day).
      uniques: a.uniques,
      inquiries: a.inquiries,
      conversionRate: a.views ? +((a.inquiries / a.views) * 100).toFixed(2) : 0,
      enquiriesPer100Visitors: a.uniques ? +((a.inquiries / a.uniques) * 100).toFixed(2) : 0,
      engagedRate: a.leaves ? +((a.engaged / a.leaves) * 100).toFixed(1) : null,
      avgSeconds: a.leaves ? Math.round(a.secs / a.leaves) : null,
      deepRate: a.leaves ? +((a.deep / a.leaves) * 100).toFixed(1) : null, // read to the end, over every page
      viewsPerVisitor: a.uniques ? +(a.views / a.uniques).toFixed(2) : null
    };
  }

  // GET /api/analytics?days=30 (manager) — aggregated summary for the period and
  // the one before it. Visitor hashes are counted server-side and never returned.
  // A marketing team's own line (the manager may ask for either): views of its pages
  // day by day, its products' opens and enquiries, its enquiries, and where the
  // website's visitors come from (that part is site-wide and labelled so).
  app.get('/api/team/insights', roleAuth(['agri', 'pack', 'manager'], 'Insights are for the marketing teams and the manager.'), async (req, res) => {
    const role = req.user.role;
    const line = role === 'manager' ? (req.query.line === 'pack' ? 'pack' : 'agri') : role;
    const days = Math.min(Math.max(parseInt(req.query.days) || 30, 7), 365);
    const cur = aggregateAnalytics(days, 0), prev = aggregateAnalytics(days, days);
    const arrived = await enquiriesOf(days), demand = demandOf(arrived);
    const own = arrived && arrived.filter((l) => lineOfLead(l) === line); // never the other line's
    const prefix = line === 'pack' ? '/packaging' : '/agriculture';
    const mine = (p) => p === prefix || p === `${prefix}/` || p.startsWith(`${prefix}/`);
    const viewsOf = (pages) => Object.entries(pages || {}).reduce((n, [p, v]) => n + (mine(p) ? Number(v) || 0 : 0), 0);
    const series = [];
    for (let i = days - 1; i >= 0; i--) {
      const key = todayKey(new Date(Date.now() - i * 86400000)), before = todayKey(new Date(Date.now() - (i + days) * 86400000));
      series.push({ date: key, views: viewsOf(analytics.days[key]?.pages), prevViews: viewsOf(analytics.days[before]?.pages) });
    }
    const pages = Object.entries(cur.pages).filter(([p]) => mine(p)).sort((x, y) => y[1] - x[1]).slice(0, 10).map(([path, views]) => {
      const e = cur.eng[path];
      return { path, views, prevViews: prev.pages[path] || 0, avgSeconds: e?.n ? Math.round(e.secs / e.n) : null, engagedRate: e?.n ? +((e.engaged / e.n) * 100).toFixed(1) : null };
    });
    const names = line === 'pack' ? catalogue().filter((p) => p.site !== false).map((p) => p.name) : agriProducts().map((p) => p.name);
    const products = names.map((name) => ({ name, opens: cur.productClicks[name] || 0, prevOpens: prev.productClicks[name] || 0, enquiries: askedFor(demand, name), daily: cur.productDaily[name] || new Array(days).fill(0) }))
      .sort((x, y) => y.opens - x.opens || y.enquiries - x.enquiries || x.name.localeCompare(y.name));
    const top = (obj, n = 8) => Object.entries(obj).sort((x, y) => y[1] - x[1]).slice(0, n).map(([name, count]) => ({ name, count }));
    res.set('Cache-Control', 'no-store');
    res.json({
      line, days,
      views: viewsOf(cur.pages), prevViews: viewsOf(prev.pages),
      enquiries: cur.inquiryLines[line] || 0, prevEnquiries: prev.inquiryLines[line] || 0,
      series, pages, products,
      site: { channels: top(cur.channels, 7), countries: top(cur.countries, 8), devices: cur.devices },
      // this line's enquiries by what brought them, and the campaigns that led to its pages (WO-17)
      sourcesFrom: cur.sourcesFrom, enquirySources: own && enquirySources(own), campaigns: campaignRows(cur.campaignLines[line], own),
      links: { base: siteUrl(), pages: linkPages(line, catalogue(), agriProducts()) }, // for the link maker on the same card
    });
  });

  app.get('/api/analytics', roleAuth(['manager'], 'Traffic reports are for managers.'), async (req, res) => {
    const days = Math.min(Math.max(parseInt(req.query.days) || 30, 1), 365);
    const cur = aggregateAnalytics(days, 0);
    const prev = aggregateAnalytics(days, days);
    const arrived = await enquiriesOf(days), demand = demandOf(arrived);

    const top = (obj, n = 8) => Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, count]) => ({ name, count }));

    // One row per product the visitor showed interest in, so the admin can see
    // opens and actual enquiries side by side rather than in two lists.
    const products = [...new Set([...Object.keys(cur.productClicks), ...Object.keys(demand || {})])]
      .map((name) => ({ name, clicks: cur.productClicks[name] || 0, inquiries: askedFor(demand, name), daily: cur.productDaily[name] || new Array(days).fill(0), prevClicks: prev.productClicks[name] || 0 }))
      .sort((a, b) => (b.clicks - a.clicks) || (b.inquiries - a.inquiries))
      .slice(0, 20);

    // 7 x 24 grid, weekday 0 = Sunday, Addis Ababa time
    const heatmap = Array.from({ length: 7 }, (_, dow) => Array.from({ length: 24 }, (_, h) => cur.heat[`${dow}-${h}`] || 0));

    const pages = Object.entries(cur.pages).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([path, views]) => {
      const e = cur.eng[path];
      return {
        path, views, entries: cur.entries[path] || 0,
        leaves: e?.n || 0,
        engagedRate: e?.n ? +((e.engaged / e.n) * 100).toFixed(1) : null,
        avgSeconds: e?.n ? Math.round(e.secs / e.n) : null,
        deepRate: e?.n ? +((e.deep / e.n) * 100).toFixed(1) : null,
        timeBuckets: e?.b || [0, 0, 0, 0, 0]
      };
    });

    // first day holding the newer fields, so the panel can say "since"
    const firstTracked = Object.keys(analytics.days).filter((k) => analytics.days[k].heat).sort()[0] || null;

    res.json({
      range: days,
      firstTracked,
      totals: summaryOf(cur),
      previous: summaryOf(prev),
      series: cur.series,
      previousSeries: prev.series,
      topPages: top(cur.pages),
      topReferrers: top(cur.referrers, 12),
      devices: cur.devices,
      products,
      channels: cur.channels,
      previousChannels: prev.channels,
      campaigns: campaignRows(cur.campaigns, arrived),
      enquirySources: arrived && enquirySources(arrived),
      links: { base: siteUrl(), pages: linkPages(null, catalogue(), agriProducts()) },
      // the days counted before a source counted once per visit; compared only when neither period has them
      sourcesFrom: cur.sourcesFrom, sourcesComparable: !cur.sourcesFrom && !prev.sourcesFrom,
      languages: top(cur.langs, 12),
      countries: top(cur.countries, 12),
      entries: top(cur.entries, 10),
      pages,
      heatmap,
      events: cur.events,
      previousEvents: prev.events,
      funnel: cur.funnel,
      previousFunnel: prev.funnel,
      journeysFrom: cur.journeysFrom,
      // real visitors' page speed, phones and computers apart (lib/vitals.js)
      speed: { mobile: summarise(cur.vitals, (k) => k.endsWith('|mobile')), desktop: summarise(cur.vitals, (k) => k.endsWith('|desktop')) },
      inquiryLines: cur.inquiryLines
    });
  });

  return { recordInquiry, cameFrom, aggregateAnalytics, analyticsPath, todayKey, firstTracked: () => Object.keys(analytics.days).filter((k) => analytics.days[k].heat).sort()[0] || null };
}
