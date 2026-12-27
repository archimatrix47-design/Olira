// On a team's products screen: the products that name a certificate which is not on the website,
// because it ended, is hidden or was removed. The website leaves those words out by itself
// (lib/cert-claims.js); the team hears it here, so the words are corrected or the certificate renewed.
// "Halal" and the like stay on the website, and the team is asked whether there is a certificate.
import { h, api } from '../admin/api.js';

/** Fill `box` with those products; onOpen(id) opens one to edit. */
export async function unlistedCerts(box, onOpen) {
  if (!box) return;
  const found = await api('/api/certifications/unlisted').catch(() => []);
  const list = Array.isArray(found) ? found : [];
  box.hidden = !list.length;
  if (!list.length) { box.replaceChildren(); return; }
  box.replaceChildren(
    h('h3', {}, 'Names a certificate that is not on the website'),
    list.some((p) => p.names.length) ? h('p', { class: 'a-note' }, 'It has ended, is hidden or was never added, so the website leaves these words out. Ask the administrator to upload or renew the certificate, or take the words out.') : null,
    h('ol', {}, list.map((p) => h('li', {},
      h('span', { class: 'grow' },
        h('strong', {}, p.name),
        p.names.length ? h('span', {}, `Names ${p.names.join(', ')}`) : null,
        p.ask ? h('span', {}, `Says ${p.ask.join(', ')}. Is there a certificate for this? The website still shows these words: take them out if there is none.`) : null),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'aria-label': `Open ${p.name}`, onclick: () => onOpen(p.id) }, 'Open')))));
}
