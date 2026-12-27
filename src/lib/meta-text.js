// Search result text: Google shows about 155 characters of a description and
// about 60 of a title, and cuts the rest mid-word. No imports, so tests run it.

/** The description cut to `max`: at the last full sentence when one ends late enough, else at a word, with an ellipsis. */
export function clipDescription(text, max = 155) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const head = t.slice(0, max + 1);
  const end = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '), /[.!?]$/.test(head) ? head.length - 1 : -1);
  // a sentence end is used only when it leaves a full description (about 110 characters
  // of 155): cut earlier, the page showed two thirds of its line in search results
  if (end >= max * 0.71) return head.slice(0, end + 1);
  const word = t.slice(0, max).replace(/[\s,;:.]+\S*$/, '');
  return `${word}…`;
}

/** The first title that fits in `max` characters, or the last (shortest) one. */
export const fitTitle = (candidates, max = 60) => candidates.find((c) => c.length <= max) || candidates[candidates.length - 1];

/** A packaging product's title: with the city buyers search for when it fits in 60
 *  characters, otherwise the title it had before (WO-35). */
export const packTitle = (name) => fitTitle([
  `${name} with your logo, Addis Ababa | Olira Packaging`,
  `${name}, printed with your logo | Olira Packaging`,
  `${name} with your logo | Olira Packaging`,
  `${name} | Olira Packaging`,
]);

/** The first words of an export product's search text. With the team's own search words, "Ethiopian ... from Ethiopia" is never written. */
export const agriLead = ({ name, searchName } = {}) => (searchName ? (/\bEthiopia/i.test(searchName) ? searchName : `${searchName} from Ethiopia`) : `${name} from Ethiopia`);

/** An export product's title, never saying a word twice: no category the name already
 *  holds ("Premium Spices, Spices from..."), no "from Ethiopia" after "Ethiopian" (WO-35). */
export function agriTitle({ name, category, searchName } = {}) {
  const n = String(searchName || name || '').trim(); // the team's own search words, when it gave some (WO-15)
  const says = (word) => new RegExp(`\\b${String(word).replace(/[^\w ]/g, '')}`, 'i').test(n);
  const origin = says('Ethiopia') ? '' : ' from Ethiopia';
  return fitTitle([
    ...(category && !says(category) ? [`${n}, ${category}${origin} | Olira Agro`] : []),
    ...(!category && origin ? [`${n}, Ethiopian export | Olira Agro`] : []),
    ...(origin ? [`${n}${origin} | Olira Agro`] : []),
    `${n} | Olira Agro`,
  ]);
}
