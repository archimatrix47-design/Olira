// The random code a filled-in request carries, so that pressing Send again after a lost answer
// never makes a second enquiry (lib/send-once.js). It is made of random bytes and says nothing
// about the visitor or the request.
const random = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

/** codeFor(what): the same code while the request stays the same, a new one when it changed. done(): it arrived, the next is a new request. */
export function codeKeeper() {
  let last = null;
  return {
    codeFor(what) { if (!last || last.what !== what) last = { what, code: random() }; return last.code; },
    done() { last = null; },
  };
}
