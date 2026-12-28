// The website's contact channels and social pages: one list for the server,
// both marketing workspaces and the public pages, so a platform is added in one
// place. Both marketing teams (agriculture and packaging) set them; a blank one
// is hidden on the website.
//
// WhatsApp is special: its link carries a phone number, so the public never gets
// it in a page or from the public API; the WhatsApp buttons ask for it on press
// (POST /api/contact/reveal), like the call button.
// hosts: where a link of this kind really leads. A press on "WhatsApp" brings the visitor to whoever stands
// behind the link, and they take that person for Olira (white-hat SEC-43).
export const SOCIAL_PLATFORMS = [
  { key: 'whatsapp', label: 'WhatsApp', hosts: ['wa.me', 'api.whatsapp.com'], placeholder: 'https://wa.me/2519XXXXXXXX', hint: 'Used by every WhatsApp button. Leave blank to use the main phone number.' },
  { key: 'telegram', label: 'Telegram', hosts: ['t.me', 'telegram.me'], placeholder: 'https://t.me/yourname', hint: 'Shown with WhatsApp and email on every page. Leave blank to hide it.' },
  { key: 'facebook', label: 'Facebook', hosts: ['facebook.com', 'fb.com', 'fb.me'], placeholder: 'https://facebook.com/yourpage' },
  { key: 'instagram', label: 'Instagram', hosts: ['instagram.com'], placeholder: 'https://instagram.com/yourname' },
  { key: 'tiktok', label: 'TikTok', hosts: ['tiktok.com'], placeholder: 'https://tiktok.com/@yourname' },
  { key: 'messenger', label: 'Messenger', hosts: ['m.me', 'messenger.com', 'facebook.com'], placeholder: 'https://m.me/yourpage' },
  { key: 'linkedin', label: 'LinkedIn', hosts: ['linkedin.com'], placeholder: 'https://linkedin.com/company/yourcompany' },
  { key: 'x', label: 'X', hosts: ['x.com', 'twitter.com'], placeholder: 'https://x.com/yourname' },
  { key: 'youtube', label: 'YouTube', hosts: ['youtube.com', 'youtu.be'], placeholder: 'https://youtube.com/@yourname' },
];
export const SOCIAL_KEYS = SOCIAL_PLATFORMS.map((p) => p.key);
/** The social pages shown as links (not the contact channels, WhatsApp and Telegram). */
export const SOCIAL_PAGES = SOCIAL_PLATFORMS.filter((p) => p.key !== 'whatsapp' && p.key !== 'telegram');

/** Only an empty string or a clean http(s) link of up to 300 characters is kept. */
export function sanitizeSocialUrl(v) {
  if (typeof v !== 'string') return '';
  const s = v.trim().slice(0, 300);
  if (s === '') return '';
  return /^https?:\/\/[^\s]+$/i.test(s) ? s : '';
}

/** Why this cannot be the link of this platform, in words, or '' when it can. An empty one hides the button. */
export function linkProblem(key, v) {
  const p = SOCIAL_PLATFORMS.find((x) => x.key === key), s = typeof v === 'string' ? v.trim() : '';
  if (!s) return '';
  if (s.length > 300 || !sanitizeSocialUrl(s)) return 'Paste the full link, starting with https://';
  let u;
  try { u = new URL(s); } catch { return 'Paste the full link, starting with https://'; }
  const host = u.hostname.toLowerCase(), there = p.hosts.some((h) => host === h || host.endsWith(`.${h}`));
  if (!there || u.username || u.password || u.port) return `This link does not lead to ${p.label}. Such a link starts with ${p.hosts.map((h) => `https://${h}/`).join(' or ')}.`;
  if (u.pathname.length < 2 && !u.search) return `The name or the number is missing at the end, as in ${p.placeholder}.`;
  if (key === 'whatsapp' && /^\/(?:0|\d{1,7}(?!\d))/.test(u.pathname)) return 'WhatsApp needs the whole number with the country code and no zero before it: https://wa.me/2519XXXXXXXX.';
  return '';
}
