// Staff accounts a test makes through the admin carry the first-password mark (SX-9): until the
// person chooses their own password, the server answers that account's token only on the step that
// asks for it. Most tests are about something else, so this module stands in for the person. When a
// sign-in answers with mustChange, it chooses a password of its own, then goes back to the one the
// test knows (two changes: the server only refuses a new password equal to the current one), and
// hands the test the token of that last change, as if the account had been set up long ago.
// A test file imports it for this effect; test/first-morning.test.js, which tests the mark itself,
// does not. Holds no test.
const real = globalThis.fetch;

globalThis.fetch = async (url, opts = {}) => {
  const res = await real(url, opts);
  const where = String(url instanceof Request ? url.url : url);
  if (!res.ok || !/\/api\/team\/login(\?|$)/.test(where)) return res;
  const data = await res.clone().json().catch(() => null);
  if (!data?.member?.mustChange || !data.token) return res;
  const { password } = JSON.parse(typeof opts.body === 'string' ? opts.body : '{}');
  const headers = { ...(opts.headers || {}), 'Content-Type': 'application/json' };
  const change = async (token, current, next) => {
    const r = await real(where.replace(/\/api\/team\/login/, '/api/team/password'), { method: 'POST', headers: { ...headers, Authorization: `Bearer ${token}` }, body: JSON.stringify({ current, next }) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok || !body.token) throw new Error(`first-password.js could not choose a password: ${r.status} ${body.error || ''}`);
    return body.token;
  };
  const own = `${password}-own-1`;
  const token = await change(await change(data.token, password, own), own, password);
  return new Response(JSON.stringify({ ...data, token, member: { ...data.member, mustChange: false } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
