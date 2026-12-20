// The first line of a WhatsApp chat started from the website, so the team sees at once what it
// is about. The buyer can change it before sending. It is added to the link in the browser, after
// the number has been asked for (reach.js): neither is ever in the page.

/** product: the name on a product page; list: the packing list as text; path: the page's address. */
export function firstLine({ path = '/', product = '', list = '' } = {}) {
  if (list) return `Hello Olira, I would like a quote for:\n${list}`;
  if (product) return `Hello Olira, I am looking at ${product}.`;
  if (path.startsWith('/packaging')) return 'Hello Olira, I have a question about packaging.';
  if (path.startsWith('/agriculture')) return 'Hello Olira, I have a question about your exports.';
  return 'Hello Olira, I have a question.';
}

/** The WhatsApp link with that text in the message box. WhatsApp documents %20-style encoding; URLSearchParams would write + for spaces. */
export function withText(href, text) {
  const wa = new URL(href);
  wa.search = '';
  return `${wa.href}?text=${encodeURIComponent(text)}`;
}
