// A stand-in for the AI worker (WO-37), to try the control room without any AI: it fetches the jobs
// the website made, answers them by a few fixed rules, and stops. It knows only what a job tells it.
//
//   AI_WORKER_KEY=olira_ai_... node scripts/ai-test-worker.mjs [--url http://localhost:3456] [--watch]
//
// The key is made on the admin's page "AI worker". It speaks to this computer only: any other address
// is refused before anything is sent. The website's server never runs this file.
import { pathToFileURL } from 'node:url';

/** Only this computer, by its own names. */
export function localOnly(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error(`"${url}" is not an address.`); }
  if (u.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) || u.username || u.password) throw new Error('The test worker speaks to this computer only (http://localhost:3456). It is never pointed at the live or the staging website.');
  return u.origin;
}

const has = (text, words) => new RegExp(`\\b(?:${words})\\b`, 'i').test(text);
const wordsOf = (j) => [j.stranger?.product, j.stranger?.quantity, j.stranger?.message].filter(Boolean).join('\n');
const dayAfter = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function missingIn(j) {
  const text = wordsOf(j), f = j.facts, named = f.product || j.stranger?.product;
  if (j.line === 'agri') return [!named && 'product', !f.tons && 'quantity', !has(text, 'port|djibouti|jeddah|dubai|rotterdam|hamburg') && 'port', !has(text, 'fob|cfr|cif') && 'incoterm', !has(text, 'january|february|march|april|may|june|july|august|september|october|november|december|soon|week|month') && 'window'].filter(Boolean);
  return [!named && !(f.asked || []).length && 'product', !f.pieces && !(f.asked || []).some((a) => a.qty) && 'quantity', !/\d+\s*(?:x|by|cm)/i.test(text) && 'size', !has(text, 'colou?rs?|print(?:ed)?|plain') && 'print'].filter(Boolean);
}
const ASK = { product: 'which product you need', quantity: 'how many you need', size: 'the size', print: 'how many colours are printed', port: 'the destination port', incoterm: 'the terms you prefer, for example FOB Djibouti', window: 'when you need it' };

/** The fixed rules: an answer in the form of the job, or { skip: true }. */
export function answerFor(j) {
  const f = j.facts, text = wordsOf(j);
  switch (j.task) {
    case 'sort': return { answer: { kind: has(text, 'complain|broken|damaged|wrong') ? 'complaint' : has(text, 'sample') || f.sample ? 'sample' : has(text, 'price|quote|cost|how much') || f.pieces || f.tons ? 'price' : has(text, 'order') ? 'order' : 'question', missing: missingIn(j) } };
    case 'first-answer': {
      const ask = missingIn(j).map((m) => ASK[m]), about = f.product ? ` for ${f.product}` : '';
      return { answer: { subject: `Your request${about}`, body: `Dear [CLIENT NAME],\n\nThank you for your request${about}. ${ask.length ? `So that we can prepare a quote, could you tell us:\n${ask.map((a) => `- ${a}`).join('\n')}` : 'We have what we need, and our quote follows.'}\n\nKind regards,\n[YOUR NAME]\nOlira ${j.line === 'pack' ? 'Packaging' : 'Agro Industry'}` } };
    }
    case 'quote': {
      const all = j.catalogue || [], asked = (f.asked || []).filter((a) => a.qty), one = all.find((p) => p.name === f.product);
      const sizeOf = (p) => (p.sizes || []).find((s) => s.pricePer1000 && has(text, s.name))?.id || (p.sizes || []).find((s) => s.pricePer1000)?.id;
      const items = asked.length ? asked.map((a) => ({ product: a.product, ...(a.size && { size: a.size }), qty: a.qty })) : one && f.pieces ? [{ product: one.id, ...(sizeOf(one) && { size: sizeOf(one) }), qty: f.pieces }] : [];
      return items.length ? { answer: { items } } : { skip: true };
    }
    case 'follow-up': return { answer: f.quoteValidUntil && f.quoteValidUntil > dayAfter(f.today, 2) ? { on: dayAfter(f.today, 2), reason: 'Ask whether the quote is clear, before it runs out' } : { on: dayAfter(f.today, 1), reason: 'Ask whether they have decided' } };
    case 'documents': return f.open?.length ? { answer: { missing: f.open.map((o) => o.id) } } : { skip: true };
    case 'summary': return { answer: { lines: [`${plural(f.arrivedLastDay, 'enquiry', 'enquiries')} came in since yesterday, ${f.arrivedLast7Days} in the last seven days.`, `To accept: ${f.waitingToBeAccepted}. Late: ${f.late}. Due today: ${f.dueToday}.`, `Clients waiting for our answer: ${f.clientsWaitingForUs}. Saved quotes still to send: ${f.quotesToSend}.`] } };
    default: return { skip: true };
  }
}

/** Fetch what there is and answer it, until nothing is left. Resolves with what happened, job by job. */
export async function work({ url = 'http://localhost:3456', key, say = () => {} }) {
  const origin = localOnly(url), done = [];
  if (!key) throw new Error('Give the key in AI_WORKER_KEY. The admin makes one on the page "AI worker".');
  const ask = async (path, body) => {
    const r = await fetch(origin + path, { method: body ? 'POST' : 'GET', redirect: 'error', headers: { Authorization: `Bearer ${key}`, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
    return { status: r.status, ...(await r.json().catch(() => ({}))) };
  };
  for (;;) {
    const got = await ask('/api/ai/jobs');
    if (got.status !== 200) { say(`Refused (${got.status}): ${got.error || ''}`); return done; }
    if (!got.jobs.length) { say(got.state === 'paused' ? 'Paused.' : 'No jobs.'); return done; }
    const before = done.length;
    for (const j of got.jobs) {
      const r = await ask(`/api/ai/jobs/${encodeURIComponent(j.id)}`, answerFor(j));
      say(`${j.task}, ${j.line}: ${r.status === 200 ? 'handed in' : `${r.status} ${r.error || ''}`}`);
      if (r.status === 429) return done;
      done.push({ task: j.task, line: j.line, status: r.status });
    }
    if (!done.slice(before).some((x) => x.status === 200)) return done; // the same jobs again would not go better
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf('--url'), url = at > 0 ? process.argv[at + 1] : undefined, run = () => work({ url, key: process.env.AI_WORKER_KEY, say: console.log });
  try { await run(); if (process.argv.includes('--watch')) setInterval(() => run().catch((e) => console.error(e.message)), 20000); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
