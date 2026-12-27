// The inbox's search in the other tabs (SX-6): standing in "To accept" and typing the name of a
// client whose enquiry is closed says "1 in Closed", with a button, instead of "Nothing to accept".
// Pure, so the tests run it as the inbox does.

/**
 * tabs: [[key, the enquiries in that tab], ...] in the order they are on screen; current: the open
 * tab; shown: what it shows; hit(lead): whether the search finds it. Returns [[key, how many], ...]
 * for the tabs with something more. "Mine" and "To accept" are inside "All open", so they are left
 * out when All open is named.
 */
export function foundElsewhere(tabs, current, shown, hit) {
  const here = new Set(shown);
  let out = tabs.filter(([k]) => k !== current && k !== 'all')
    .map(([k, list]) => [k, list.filter((l) => !here.has(l) && hit(l)).length])
    .filter(([, n]) => n > 0);
  if (out.some(([k]) => k === 'open')) out = out.filter(([k]) => k !== 'mine' && k !== 'unassigned');
  return out;
}
