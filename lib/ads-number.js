// The Google Ads conversion number, as Google shows it ("AW-123456789") or only its digits: 8 to 12
// of them (WO-17). Shared by the server (lib/integrations.js), the admin's form and the Privacy
// page. src/layouts/SiteLayout.astro has the same rule in its inline script (test/ads-number.test.js).

/** The digits alone, as they are kept; '' when it is not such a number. */
export function adsNumber(v) {
  const m = (typeof v === 'string' || typeof v === 'number' ? String(v) : '').trim().match(/^(?:AW-?)?(\d{8,12})$/i);
  return m ? m[1] : '';
}
export const ADS_HINT = 'Google Ads shows it in the tag setup of your conversion. It looks like AW-123456789; with or without AW- is fine. Leave blank to turn it off.';
