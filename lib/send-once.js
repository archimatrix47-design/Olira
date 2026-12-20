// One press, one enquiry. The page makes a random code for each filled-in request and sends it
// along (src/scripts/send-code.js). When the same code comes again within the hour, the buyer
// pressed Send again because no answer had reached them: they get the first answer, and nothing
// is stored or emailed a second time. Two at the same moment share one answer, too.
// The codes live in memory only, each with the answer it got (the reference and the two yes/no
// marks), for an hour and up to a ceiling: past either, the request is simply taken as new.

export const CODE = /^[0-9a-f]{32}$/;

/** once(code, fn): fn's answer ({ status, body }), or the first one for a code already seen. */
export function sendOnce({ keepMs = 3600 * 1000, max = 5000, now = Date.now } = {}) {
  const seen = new Map(); // code -> { at, answer }, oldest first
  const clear = () => { for (const [k, v] of seen) { if (now() - v.at < keepMs) break; seen.delete(k); } };

  function once(code, fn) {
    if (typeof code !== 'string' || code.length !== 32 || !CODE.test(code)) return fn(); // an old page or a script: as before
    clear();
    const first = seen.get(code);
    if (first) return first.answer;
    while (seen.size >= max) seen.delete(seen.keys().next().value);
    const mine = { at: now(), answer: fn() };
    seen.set(code, mine);
    // an answer that says it failed is not kept, so that trying again really tries again
    const forget = () => { if (seen.get(code) === mine) seen.delete(code); };
    mine.answer.then((a) => { if (a.status >= 500) forget(); }, forget);
    return mine.answer;
  }
  once.clear = clear;
  once.size = () => seen.size;
  return once;
}
