// The Privacy page: its sentence about Google's tools follows the admin's Marketing tags, which
// take effect without a rebuild (the layout loads Google's tag from /api/integrations), so the
// page reads the same answer. Without JavaScript no Google tag loads either, and the sentence
// written into the page stays true.
import { googleSentence } from '../../lib/privacy.js';

const el = document.querySelector('[data-google-tools]');
if (el) {
  fetch('/api/integrations')
    .then((r) => (r.ok ? r.json() : null))
    .then((c) => { if (c) el.textContent = googleSentence(c); })
    .catch(() => {});
}
