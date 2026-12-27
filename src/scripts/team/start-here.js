// "Start here" for a new colleague (SX-9): four steps at the top of the Inbox that tick themselves
// off from what the person has done: accept an enquiry, answer it, write down a call, look at
// Follow-ups. Shown to a team member while their account is new (30 days), until all four are done
// or they hide it. Pure, so the tests run it as the Inbox does; the Inbox draws it (inbox.js).

export const START_STEPS = [
  ['accept', 'Accept an enquiry', 'In To accept, open the oldest and press "Accept this enquiry". Now it is yours.'],
  ['answer', 'Answer it', 'Press Reply and send an email, or write on WhatsApp and note it under Log contact.'],
  ['call', 'Write down a call', 'Called a client? Log contact, "Phone call" or "Called, no answer", and one line.'],
  ['followups', 'Look at Follow-ups', 'Every morning: first Follow-ups, then the Inbox.'],
];
export const NEW_FOR_DAYS = 30;
// what counts as answering: an email from here or their own mailbox, WhatsApp, a meeting ("The buyer
// answered" is the buyer's answer, not ours); a call written down, with or without an answer
const ANSWERS = new Set(['reply', 'whatsapp', 'email', 'meeting']);
const CALLS = new Set(['call', 'noanswer']);

/** Which of the four steps this person has done: { accept, answer, call, followups }. */
export function startDone(list, me, seenFollowups) {
  const leads = Array.isArray(list) ? list : [];
  const acts = leads.flatMap((l) => (Array.isArray(l.activity) ? l.activity : []).filter((a) => a?.by?.id === me));
  return {
    accept: acts.some((a) => a.type === 'accepted') || leads.some((l) => l.assignee?.id === me),
    answer: acts.some((a) => ANSWERS.has(a.type)),
    call: acts.some((a) => CALLS.has(a.type)),
    followups: !!seenFollowups,
  };
}

/** Shown while the account is new, something is left to do, and the person has not hidden it. */
export const showStart = ({ since, done, hidden, now = Date.now() }) =>
  !hidden && Number.isFinite(Date.parse(since || '')) && now - Date.parse(since) < NEW_FOR_DAYS * 86400000 && !Object.values(done).every(Boolean);

// what this device remembers for the person: Follow-ups looked at, the list hidden
const KEY = 'startHere';
function stored() {
  try { return JSON.parse(globalThis.localStorage?.getItem(KEY) || '{}') || {}; } catch { return {}; }
}
function keep(user, patch) {
  try {
    const all = stored();
    all[user] = { ...(all[user] || {}), ...patch };
    globalThis.localStorage?.setItem(KEY, JSON.stringify(all));
  } catch { /* private mode: the list asks again next time */ }
}
export const startState = (user) => stored()[user] || {};
export const sawFollowups = (user) => keep(user, { followups: true });
export const hideStart = (user) => keep(user, { hidden: true });
