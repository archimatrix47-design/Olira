// What time it is where a buyer is, from the country of their phone code or email domain. A country
// with several time zones gives the range from its west to its east. Nothing is looked up online:
// the browser and Node know the clocks, this is only which clock belongs to which country.
const ZONES = {
  US: ['America/Los_Angeles', 'America/New_York'], CA: ['America/Vancouver', 'America/Halifax'], MX: ['America/Tijuana', 'America/Mexico_City'], BR: ['America/Manaus', 'America/Sao_Paulo'],
  RU: ['Europe/Kaliningrad', 'Asia/Vladivostok'], AU: ['Australia/Perth', 'Australia/Sydney'], ID: ['Asia/Jakarta', 'Asia/Jayapura'],
  EG: 'Africa/Cairo', ZA: 'Africa/Johannesburg', GR: 'Europe/Athens', NL: 'Europe/Amsterdam', BE: 'Europe/Brussels', FR: 'Europe/Paris', ES: 'Europe/Madrid', IT: 'Europe/Rome', RO: 'Europe/Bucharest', CH: 'Europe/Zurich',
  GB: 'Europe/London', DK: 'Europe/Copenhagen', SE: 'Europe/Stockholm', NO: 'Europe/Oslo', PL: 'Europe/Warsaw', DE: 'Europe/Berlin', MY: 'Asia/Kuala_Lumpur', PH: 'Asia/Manila', NZ: 'Pacific/Auckland', SG: 'Asia/Singapore',
  TH: 'Asia/Bangkok', JP: 'Asia/Tokyo', KR: 'Asia/Seoul', VN: 'Asia/Ho_Chi_Minh', CN: 'Asia/Shanghai', TR: 'Europe/Istanbul', IN: 'Asia/Kolkata', PK: 'Asia/Karachi', LK: 'Asia/Colombo', IR: 'Asia/Tehran',
  SS: 'Africa/Juba', MA: 'Africa/Casablanca', DZ: 'Africa/Algiers', TN: 'Africa/Tunis', LY: 'Africa/Tripoli', GH: 'Africa/Accra', NG: 'Africa/Lagos', SD: 'Africa/Khartoum', ET: 'Africa/Addis_Ababa', SO: 'Africa/Mogadishu',
  DJ: 'Africa/Djibouti', KE: 'Africa/Nairobi', TZ: 'Africa/Dar_es_Salaam', UG: 'Africa/Kampala', ER: 'Africa/Asmara', PT: 'Europe/Lisbon', IE: 'Europe/Dublin', FI: 'Europe/Helsinki', UA: 'Europe/Kiev', HK: 'Asia/Hong_Kong',
  BD: 'Asia/Dhaka', TW: 'Asia/Taipei', LB: 'Asia/Beirut', JO: 'Asia/Amman', SY: 'Asia/Damascus', IQ: 'Asia/Baghdad', KW: 'Asia/Kuwait', SA: 'Asia/Riyadh', YE: 'Asia/Aden', OM: 'Asia/Muscat', PS: 'Asia/Gaza', AE: 'Asia/Dubai',
  IL: 'Asia/Jerusalem', BH: 'Asia/Bahrain', QA: 'Asia/Qatar', AT: 'Europe/Vienna', CZ: 'Europe/Prague', HU: 'Europe/Budapest', BG: 'Europe/Sofia', HR: 'Europe/Zagreb', RS: 'Europe/Belgrade', RW: 'Africa/Kigali',
};
export const knownZones = (cc) => [].concat(ZONES[cc] || []);

const clock = (zone, now) => { try { return new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now); } catch (e) { return ''; } };
/** "07:10", "04:10 to 07:10" in a country with several time zones, or '' when it is not known. */
export function timeThere(cc, now = Date.now()) {
  const times = [...new Set(knownZones(cc).map((z) => clock(z, now)))];
  return times.includes('') ? '' : times.join(' to ');
}
