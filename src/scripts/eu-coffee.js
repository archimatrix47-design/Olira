// WO-24 (owner, 20 Dec 2026): coffee for importers in the EU. From 30 December 2026 the EU
// deforestation rules ask importers for the farm locations of coffee. Olira does not say it
// complies: it asks the buyer to check with us before ordering, and confirms lot by lot.
// The owner's words: "there should be a button that asks, are you EU importer: Ask us before
// ordering coffee for the EU". One place for the words: the coffee page, the export form and
// the export questions all read them from here.

export const EU_COFFEE = {
  question: 'Are you an EU importer?',
  answer: 'Ask us before ordering coffee for the EU: we confirm for each lot whether farm locations are available.',
  faqQuestion: 'I import coffee into the EU. What should I know?',
  link: 'Ask about coffee for the EU',
  // what the form's message starts with when the buyer comes from the button
  note: 'Coffee for the EU: please confirm whether farm locations are available for the lot. ',
};

/** A coffee product, by its category or its name. */
export const isCoffee = (p) => /\bcoffee\b/i.test(`${p?.category || ''} ${p?.name || ''}`);

/** The coffee page's link to the export form, with the product chosen and the EU noted. */
export const euAskHref = (id) => `/agriculture/?ask=${encodeURIComponent(id)}&eu=1#contact`;

/** True when the export form was opened from the button: ?eu=1 together with a coffee product. */
export function askedEu(search, products) {
  const q = new URLSearchParams(search);
  if (q.get('eu') !== '1') return false;
  const p = products.find((x) => x.id === q.get('ask'));
  return !!p && isCoffee(p);
}
