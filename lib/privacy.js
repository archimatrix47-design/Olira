// BOX privacy: what the Privacy page (src/pages/privacy.astro) promises, kept in one place,
// and the one part of it that the site's own settings change: whether Google's measuring
// tools are switched on (the admin's Marketing tags, lib/integrations.js). The page says only
// what the site does on the day it is live: read each sentence against the code before
// changing it (test/privacy.test.js does part of that). Pages and tests use it.
import { adsNumber } from './ads-number.js';

/** How long a request is kept after the last contact with the buyer (the owner, 20 Dec 2026). */
export const KEEP_YEARS = 3;

/** Google's tools that load on the public pages with these settings, read exactly as
 *  src/layouts/SiteLayout.astro reads them before it loads Google's tag. */
export function googleToolsOn(config) {
  const ga = /^G-[A-Z0-9]{10}$/.test(String(config?.analytics?.measurementId || ''));
  const ads = !!adsNumber(config?.ads?.conversionId);
  return [ga && 'Google Analytics', ads && 'Google Ads'].filter(Boolean);
}

/** The owner's promise while none of Google's tools is on. */
export const GOOGLE_OFF = 'If we ever use Google\'s measuring tools, this page will say so.';

/** The page's sentence about Google's tools: the promise while none is on, and saying so when one is. */
export function googleSentence(config) {
  const on = googleToolsOn(config);
  if (!on.length) return GOOGLE_OFF;
  return on.length === 1
    ? `We now use ${on[0]}, one of Google's measuring tools. It sets cookies of its own.`
    : `We now use ${on.join(' and ')}, Google's measuring tools. They set cookies of their own.`;
}
