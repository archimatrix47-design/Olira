// BOX sources: which website, app or campaign brought a visitor, and the enquiries that came of
// it (work order WO-17). Rules only, used by the server (lib/analytics.js, lib/enquiries.js) and
// the staff screens. Nothing is stored with the visitor and no cookie is set: the server keeps
// the source beside the anonymous code it already has for the day (lib/analytics.js), and drops
// it when the day is over. So an enquiry knows its source only when it was sent that same day.
import { CHANNEL_NAMES } from './format.js';
import { slugify, agriSlug, packSlug, codeOf } from './product-paths.js';
import { SOURCE_LABEL, fromWebsite, sourceOf } from './lead-rules.js';

const NONE = '(none)';
const MOST_SOURCES = 8; // counted for one visitor in one day: somebody trying links does not fill the figures

/** "telegram / post / paper-bags-jan": the name a tagged link is counted under. */
export const campaignKey = (a) => [a.source, a.medium || NONE, a.campaign || NONE].join(' / ');
// which of two arrivals says more: a tagged link, then any known website, then "direct" (nothing known)
const rank = (a) => (a.tagged ? 2 : a.channel === 'direct' ? 0 : 1);

/**
 * A visitor arrives. kept: what the day already holds of them (or undefined).
 * a: { channel, source, medium, campaign, tagged, inside }; inside: opened from the site itself.
 * Answers { count, kept }: whether this arrival counts, and what to keep of the visitor now.
 * Each source counts once a day for a visitor; "direct" only when nothing else brought them, so
 * four pages read after a search are one search. Kept is the first source of the day that says
 * something: a tagged link before a website, a website before "direct".
 */
export function arrival(kept, a) {
  if (a.inside) return { count: false, kept };
  // only a short code of each source is kept: 20,000 visitors with long names made a file of 37 MB (white-hat SEC-19)
  const key = codeOf(a.tagged ? campaignKey(a) : a.source), seen = kept?.seen || [];
  if (seen.includes(key) || seen.length >= MOST_SOURCES || (a.channel === 'direct' && seen.length)) return { count: false, kept };
  const { channel, source, medium, campaign, tagged } = a;
  const first = kept && rank(kept.first) >= rank(a) ? kept.first : { channel, source, ...(tagged && { medium, campaign, tagged }) };
  return { count: true, kept: { first, seen: [...seen, key] } };
}

/** What an enquiry keeps of it: { channel }, with the source, and for a tagged link its medium and campaign. */
export function noteOf(kept) {
  const f = kept?.first;
  if (!f) return null;
  return { channel: f.channel, ...(f.channel !== 'direct' && { source: f.source }), ...(f.tagged && { medium: f.medium || '', campaign: f.campaign || '' }) };
}

/* ---------- in words ---------- */

const NAMES = [[/(^|\.)google\.|^google$/, 'Google'], [/(^|\.)bing\.|^bing$/, 'Bing'], [/(^|\.)(facebook|fb)\.com$|^facebook$/, 'Facebook'], [/(^|\.)instagram\.com$|^instagram$/, 'Instagram'], [/(^|\.)(linkedin\.com|lnkd\.in)$|^linkedin$/, 'LinkedIn'], [/(^|\.)(t\.me|telegram\.org)$|^telegram$/, 'Telegram'], [/(^|\.)(whatsapp\.com|wa\.me)$|^whatsapp$/, 'WhatsApp'], [/(^|\.)tiktok\.com$|^tiktok$/, 'TikTok'], [/(^|\.)(youtube\.com|youtu\.be)$|^youtube$/, 'YouTube'], [/^(t\.co|x\.com|twitter\.com)$/, 'X'],
  [/(^|\.)duckduckgo\.com$/, 'DuckDuckGo'], [/(^|\.)yahoo\.(com|co\.[a-z]{2})$/, 'Yahoo'], [/(^|\.)yandex\.[a-z.]{2,6}$/, 'Yandex'], [/(^|\.)baidu\.com$/, 'Baidu'], [/(^|\.)ecosia\.org$/, 'Ecosia'], [/(^|\.)search\.brave\.com$/, 'Brave'],
  [/^print$/, 'Print'], [/^fair$/, 'Trade fair'], [/^directory$/, 'Trade directory'], [/^email$/, 'Email'], [/^social$/, 'Social media']]; // the link maker's own places
const knownName = (s) => NAMES.find(([re]) => re.test(String(s || '').toLowerCase()))?.[1] || null;
export const sourceName = (s) => knownName(s) || String(s || '');

/** The chip on an enquiry: "Telegram, paper-bags-jan", "Google"; null when nothing is known, or only "direct". */
export function cameText(lead) {
  const c = lead?.came;
  if (!c || typeof c !== 'object' || !fromWebsite(lead) || !c.source) return null;
  return [sourceName(c.source), typeof c.campaign === 'string' && c.campaign ? c.campaign : null].filter(Boolean).join(', ');
}

/* ---------- making a tagged link ---------- */

/** Where a link can be put, and the source and medium it is counted under. */
export const PLACES = [
  { id: 'telegram', label: 'Telegram: a post or a message', source: 'telegram', medium: 'post' },
  { id: 'whatsapp', label: 'WhatsApp: a message or a status', source: 'whatsapp', medium: 'message' },
  { id: 'facebook', label: 'Facebook: a post', source: 'facebook', medium: 'post' },
  { id: 'instagram', label: 'Instagram: the profile or a story', source: 'instagram', medium: 'post' },
  { id: 'linkedin', label: 'LinkedIn: a post', source: 'linkedin', medium: 'post' },
  { id: 'tiktok', label: 'TikTok: the profile or a video', source: 'tiktok', medium: 'post' },
  { id: 'email', label: 'An email or a newsletter', source: 'email', medium: 'email' },
  { id: 'directory', label: 'A trade directory or another website', source: 'directory', medium: 'listing' },
  { id: 'print', label: 'Print: a card, a flyer or a label', source: 'print', medium: 'qr' },
  { id: 'fair', label: 'A trade fair: the stand or a badge', source: 'fair', medium: 'qr' },
  { id: 'google-ad', label: 'A paid ad on Google', source: 'google', medium: 'cpc' },
  { id: 'social-ad', label: 'A paid ad on social media', source: 'social', medium: 'paid' },
];
/** A campaign's name as it stands in the address: "Paper bags, January" is paper-bags-january. */
export const campaignTag = (name) => slugify(name).slice(0, 40).replace(/-+$/, '');
const OTHER = '(other)';
/** Websites that sent visitors, as outside readers get them: the ones known above by name and "direct". Any other name can be made up by whoever sends the visit, so it is only counted (white-hat SEC-18). */
export function knownWebsites(referrers) {
  const out = {};
  for (const [host, n] of Object.entries(referrers || {})) { const k = host === 'direct' ? host : knownName(host) || OTHER; out[k] = (out[k] || 0) + (Number(n) || 0); }
  return out;
}
/** The same for campaigns: a name the link maker can have written, for one of its places, that brought an enquiry or at least five visits. */
export function knownCampaigns(campaigns, list) {
  const places = new Set(PLACES.map((p) => `${p.source} / ${p.medium}`));
  const brought = new Set((list || []).filter((l) => fromWebsite(l) && l.came?.source && 'campaign' in l.came).map((l) => campaignKey(l.came)));
  const out = {};
  for (const [key, n] of Object.entries(campaigns || {})) {
    const [, place, name] = /^(.+? \/ .+?) \/ (.+)$/.exec(key) || [];
    const k = places.has(place) && /^[a-z0-9-]{1,40}$/.test(name) && (Number(n) >= 5 || brought.has(key)) ? key : OTHER;
    out[k] = (out[k] || 0) + (Number(n) || 0);
  }
  return out;
}
/** The pages a link can lead to: a team's own line, or every page (line null, the manager). */
export function linkPages(line, packaging = [], agri = []) {
  const byName = (a, b) => a.label.localeCompare(b.label);
  const own = { agri: [{ path: '/agriculture/', label: 'Agriculture page' }, ...agri.filter((p) => p?.name).map((p) => ({ path: `/agriculture/${agriSlug(p)}/`, label: p.name })).sort(byName)],
    pack: [{ path: '/packaging/', label: 'Packaging page' }, ...packaging.filter((p) => p?.name && p.site !== false).map((p) => ({ path: `/packaging/${packSlug(p)}/`, label: p.name })).sort(byName)] };
  return line ? own[line] : [{ path: '/', label: 'Home page' }, ...own.agri, ...own.pack];
}
/** The tagged link, or null while something is missing. */
export function taggedLink({ base, path, place, name }) {
  const at = PLACES.find((p) => p.id === place), campaign = campaignTag(name);
  if (!base || !path || !at || !campaign) return null;
  return `${base}${path}?${new URLSearchParams({ utm_source: at.source, utm_medium: at.medium, utm_campaign: campaign })}`;
}

/* ---------- the figures ---------- */

const ownChannel = (l) => (Object.hasOwn(CHANNEL_NAMES, String(l?.came?.channel)) ? l.came.channel : null);
/** Enquiries by source, most first: [{ key, channel, label, count }]. The website's by what brought the
 *  visitor that day, and beside them the ones staff added (a call, a visit, a trade fair). */
export function enquirySources(list) {
  const rows = new Map();
  for (const l of list || []) {
    const web = fromWebsite(l), channel = web ? ownChannel(l) : null;
    const key = web ? `website:${channel || 'unknown'}` : sourceOf(l);
    const label = web ? `Website, ${channel ? CHANNEL_NAMES[channel].toLowerCase() : 'source not known'}` : SOURCE_LABEL[key];
    const row = rows.get(key) || { key, channel, label, count: 0 };
    row.count++; rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** The campaigns table: visits (counted under campaignKey) with the enquiries each brought, the most visited
 *  first; one that brought an enquiry is never left out. visits null: it led to a page outside these figures. */
export function campaignRows(visits, list, most = 12) {
  const asked = new Map();
  for (const l of list || []) if (fromWebsite(l) && l.came?.source && 'campaign' in l.came) { const k = campaignKey(l.came); asked.set(k, (asked.get(k) || 0) + 1); }
  const names = new Set([...Object.keys(visits || {}), ...asked.keys()]);
  return [...names].map((name) => ({ name, count: Object.hasOwn(visits || {}, name) ? visits[name] : null, enquiries: list ? asked.get(name) || 0 : null }))
    .sort((a, b) => (b.count || 0) - (a.count || 0) || (b.enquiries || 0) - (a.enquiries || 0) || a.name.localeCompare(b.name))
    .filter((r, i) => i < most || r.enquiries).slice(0, 40);
}
