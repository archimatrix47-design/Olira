// What the certifications need, as attention items for the admin's overview and
// the manager's dashboard. The admin fixes them (Certifications); the manager
// sees the same facts and is told who to ask. Statuses come from the server
// (lib/certificates.js): valid, expiring, expired, no-proof, hidden (SX-14).
import { staffDate } from '../../../lib/format.js';

const names = (list) => list.map((c) => c.name).join(', ');
const fmt = (d) => staffDate(`${d}T09:00:00Z`); // "4 Sep 2026", the staff tools' one date style

/** The products that name a certificate which is not on the website (GET /api/certifications/unlisted), as one item, or null. */
function unlistedAlert(all, forManager) {
  const products = (Array.isArray(all) ? all : []).filter((p) => p.names.length);
  if (!products.length) return null;
  const one = products.length === 1, shown = products.slice(0, 3).map((p) => `${p.name} (${p.names.join(', ')})`);
  const teams = [...new Set(products.map((p) => (p.line === 'pack' ? 'packaging' : 'agriculture')))].join(' and the ');
  return {
    level: 'medium',
    title: `${products.length} ${one ? 'product names' : 'products name'} a certificate that is not on the website`,
    text: `${shown.join(', ')}${products.length > 3 ? ` and ${products.length - 3} more` : ''}. The website leaves those words out. ${forManager ? 'Ask the site administrator to upload or renew the certificate' : 'Upload or renew the certificate'}, or ask the ${teams} team to take the words out.`,
  };
}

/** The products with words that sound like a certificate nobody added ("Halal"), as one item, or null. */
function askAlert(all) {
  const products = (Array.isArray(all) ? all : []).filter((p) => p.ask?.length);
  if (!products.length) return null;
  const shown = products.slice(0, 3).map((p) => `${p.name} (${p.ask.join(', ')})`);
  return {
    level: 'medium',
    title: `${products.length} ${products.length === 1 ? 'product may' : 'products may'} need a certificate`,
    text: `${shown.join(', ')}${products.length > 3 ? ` and ${products.length - 3} more` : ''}. The website shows these words. Is there a certificate for them? If not, ask the team to take them out.`,
  };
}

/** [{ level, title, text }] for the certifications that need someone, and the products that name a missing one. */
export function certAlerts(certs, { forManager = false, unlisted = null } = {}) {
  const named = [unlistedAlert(unlisted, forManager), askAlert(unlisted)].filter(Boolean);
  if (!Array.isArray(certs)) return named;
  const out = [];
  const ask = forManager ? ' Ask the site administrator to' : '';
  const expired = certs.filter((c) => c.status === 'expired');
  const missing = certs.filter((c) => c.status === 'no-proof');
  const hidden = certs.filter((c) => c.status === 'hidden');
  const soon = certs.filter((c) => c.status === 'expiring').sort((a, b) => a.daysLeft - b.daysLeft);
  if (expired.length) out.push({ level: 'high', title: `${expired.length} ${expired.length === 1 ? 'certification has' : 'certifications have'} expired`, text: `${names(expired)}. ${expired.length === 1 ? 'It was' : 'They were'} taken off the website, so buyers no longer see ${expired.length === 1 ? 'it' : 'them'}.${ask ? `${ask} upload the renewed certificate.` : ' Upload the renewed certificate and its new dates.'}` });
  if (soon.length) out.push({ level: 'medium', title: `${soon[0].name} expires in ${soon[0].daysLeft} ${soon[0].daysLeft === 1 ? 'day' : 'days'}`, text: `On ${fmt(soon[0].validUntil)} it comes off the website.${soon.length > 1 ? ` ${soon.length - 1} more expire${soon.length === 2 ? 's' : ''} within 60 days.` : ''} Start the renewal with the issuer now.${ask ? `${ask} upload the new certificate when it arrives.` : ''}` });
  if (missing.length) out.push({ level: 'medium', title: `${missing.length} ${missing.length === 1 ? 'certification has' : 'certifications have'} no certificate uploaded`, text: `${names(missing)}. Buyers see "copy on request" instead of a document they can check, and importers often move on.${ask ? `${ask} upload the certificates.` : ' Upload the PDFs or scans.'}` });
  if (hidden.length) out.push({ level: 'medium', title: `${hidden.length} ${hidden.length === 1 ? 'certification is' : 'certifications are'} hidden until the certificate is uploaded`, text: `${names(hidden)}. Buyers do not see ${hidden.length === 1 ? 'it' : 'them'} yet.${ask ? `${ask} upload the certificates.` : ' Upload the PDFs or scans to put them on the website.'}` });
  out.push(...named);
  return out;
}

/** The setup checklist line: done only when every certification has its document and none has expired. */
export function certHealth(certs) {
  if (!Array.isArray(certs)) return ['optional', 'Certifications', 'Could not check just now'];
  if (!certs.length) return ['todo', 'Certifications', 'None listed'];
  const proven = certs.filter((c) => c.status === 'valid' || c.status === 'expiring').length;
  const done = proven === certs.length;
  return [done ? 'ok' : 'todo', 'Certifications', `${proven} of ${certs.length} shown with the certificate itself${done ? '' : '. Upload the rest so buyers can check them'}`];
}
