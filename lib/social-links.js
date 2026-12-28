// BOX social-links: the site's social pages and WhatsApp link. The public list leaves
// the WhatsApp number out; the marketing teams edit the full record.
import path from 'path';
import { SOCIAL_KEYS, SOCIAL_PLATFORMS, sanitizeSocialUrl, linkProblem } from './social.js';
import { forHtml } from './text.js';
import { handsOffUntil, inWords } from './notices.js';

export function registerSocialLinks(app, { dataDir, readJsonFile, writeJsonFile, audit, roleAuth, readTeam = () => ({ members: [] }), tellManagers = async () => {}, logError = () => {} }) {
  const socialPath = path.join(dataDir, 'social-links.json');

  // The platforms and the link check live in lib/social.js (one list for the
  // server, the admin, the marketing workspaces and the public pages).
  function cleanSocial(body) {
    const data = {};
    for (const key of SOCIAL_KEYS) data[key] = sanitizeSocialUrl(body?.[key]);
    return data;
  }

  // The marketing teams edit these from their workspaces (/api/team/social-links).
  app.get('/api/social-links', (req, res) => {
    const data = readJsonFile(socialPath, {});
    // a WhatsApp link carries a phone number; the public gets it via /api/contact/reveal
    const { whatsapp, ...rest } = data;
    res.json({ ...rest, whatsapp: whatsapp ? 'set' : '' });
  });

  // Both marketing teams (agriculture and packaging) look after the contact links
  // and social pages, from their workspaces. The full record, WhatsApp link
  // included, is for them only.
  const marketingTeam = roleAuth(['agri', 'pack'], 'Contact links are looked after by the marketing teams.');
  app.get('/api/team/social-links', marketingTeam, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(cleanSocial(readJsonFile(socialPath, {})));
  });
  // Whoever presses one of these buttons takes the person behind it for Olira, and one sign-in of a team is
  // enough to change them. So a link leads only to its own platform, an account the administrator made or
  // changed in the last three days leaves them alone, and the managers and the owner are told (SEC-43).
  app.post('/api/team/social-links', marketingTeam, (req, res) => {
    const before = cleanSocial(readJsonFile(socialPath, {})), data = {}, changed = [];
    for (const p of SOCIAL_PLATFORMS) {
      const typed = typeof req.body?.[p.key] === 'string' ? req.body[p.key].trim() : '';
      data[p.key] = before[p.key];
      if (typed === before[p.key]) continue; // one that is there already stays as it is
      const problem = linkProblem(p.key, typed);
      if (problem) return res.status(400).json({ error: `${p.label}: ${problem}`, field: p.key });
      data[p.key] = typed.replace(/^http:/i, 'https:');
      changed.push(p);
    }
    if (!changed.length) return res.json({ success: true, data });
    const names = changed.map((p) => p.label), from = handsOffUntil(readTeam().members.find((m) => m.id === req.teamUser.id)?.adminSetAt);
    if (from) {
      audit('social_links_new_refused', req, { by: req.teamUser.id });
      return res.status(403).json({ error: `The site administrator made or changed your account less than three days ago, so it can change the contact links only from ${inWords(from)}. Ask a colleague of either marketing team to do it.`, code: 'new_account', from });
    }
    if (!writeJsonFile(socialPath, data)) return res.status(500).json({ error: 'The links could not be saved.' });
    audit('social_links_saved', req, { by: req.teamUser.id, role: req.teamUser.role, what: names });
    tellChanged(req.teamUser, changed, before, data).catch((e) => logError('warning_mail_failed', e));
    res.json({ success: true, data });
  });
  // Where the two buttons that open a chat lead stands in every one of these emails: of more than seven
  // changes in an hour only the last is told, and it may be the harmless one.
  function tellChanged(user, changed, before, now) {
    const list = changed.map((p) => p.label), named = list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0], one = list.length === 1, name = forHtml(user.name);
    const lines = changed.map((p) => `<li>${p.label}: before ${forHtml(before[p.key]) || 'nothing'}, now ${forHtml(now[p.key]) || 'nothing'}</li>`).join('');
    return tellManagers('contact-links', `The ${named} ${one ? 'link' : 'links'} on the Olira website ${one ? 'was' : 'were'} changed`,
      `<p>${name} (${user.role === 'pack' ? 'Packaging' : 'Agriculture'} team) changed ${one ? 'this link' : 'these links'} on ${new Date().toUTCString()}:</p><ul>${lines}</ul><p>WhatsApp on the website now opens ${forHtml(now.whatsapp) || 'the main phone number of the company'}, and Telegram opens ${forHtml(now.telegram) || 'nothing'}.</p><p>A client who presses the button on the website writes to whoever stands behind it, and takes them for Olira. Press both on the website and look whether they are ours.</p><p>If one is not, tell the company owner at once, have the administrator switch off the account of ${name}, and ask the other marketing team to put the link from before back.</p>`);
  }

  return { readSocialLinks: () => readJsonFile(socialPath, {}) };
}
