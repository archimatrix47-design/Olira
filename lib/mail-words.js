// What a mail server's answer means, in plain words with one next step (SX-13). The administrator
// read "connect ECONNREFUSED 127.0.0.1:1"; now they read what happened and what to do, and the
// server's own words stay behind "Details" for the technical helper. Used by the Overview, Email
// delivery and Activity. Pure: no secrets go in or out (the server's answer never holds the password).

const KINDS = [
  [/ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|getaddrinfo|ETIMEDOUT|ETIMEOUT|timed? ?out|Greeting never received|Connection closed/i,
    'The website could not reach the mail server.',
    'Check the mail server name and port under Email delivery with your technical helper; if they are right, ask the hosting company whether the mail server is running.'],
  [/\b535\b|\b534\b|EAUTH|Invalid login|authentication|Username and Password not accepted|AUTH/i,
    'The mail server did not accept the mail account name or its password.',
    'Under Email delivery, type the mail account\'s password again, press Save, then send a test email.'],
  [/certificate|self[- ]signed|\bSSL\b|\bTLS\b|wrong version number|ESOCKET/i,
    'The secure connection to the mail server failed.',
    'Ask your technical helper to check the port under Email delivery: usually 465, or 587.'],
  [/\b55[0-4]\b|recipient|mailbox (unavailable|not found)|User unknown|No such user|rejected/i,
    'The mail server refused the address the email was sent to.',
    'Check the address enquiries are sent to under Email delivery, then send a test email.'],
  [/\b4\d\d\b|try again later|temporar/i,
    'The mail server is busy and asked to try again later.',
    'Send a test email again in a few minutes.'],
];

/** { text, step }: what happened and the one thing to do. */
export function mailProblem(said) {
  const raw = String(said || '');
  for (const [re, text, step] of KINDS) if (re.test(raw)) return { text, step };
  return { text: 'The mail server did not take the email.', step: 'Send a test email again in a few minutes. If it fails again, show the details to your technical helper.' };
}
