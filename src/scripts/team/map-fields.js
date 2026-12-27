// The fields a step is written with (WO-39), the same on a request's map and in the pattern editor:
// who does it, and which people there are to choose from.
import { h } from '../admin/api.js';
import { session, LINE_LABEL } from './session.js';
import { ROLE_WORDS, LIMITS } from '../../../lib/map-rules.js';

/** Who can do a step of this line: its active team and the managers. */
export const peopleFor = (line) => session.members.filter((m) => m.role === line || m.role === 'manager');

const keyOf = (w) => (!w || w.kind === 'holder' ? 'holder' : w.kind === 'client' ? 'client' : w.kind === 'role' ? `role:${w.name}` : `person:${w.id}`);
/**
 * "Who does it": whoever holds the request, the client, a word for someone who does not sign in here
 * (the press, the driver), or a person. Returns { select, word, read(), shown() }: word is the field
 * for a word of one's own, there only while "Another word" is chosen; read() gives { kind, ... }.
 */
export function whoField(line, value, { name = 'who', label = 'Who does it', holder = 'Whoever holds the request' } = {}) {
  const words = [...new Set([...ROLE_WORDS, ...(value?.kind === 'role' ? [value.name] : [])])], people = peopleFor(line);
  const gone = value?.kind === 'person' && !people.some((m) => m.id === value.id) ? value : null, now = keyOf(value);
  const opt = (v, t) => h('option', { value: v, selected: v === now || null }, t);
  const select = h('select', { class: 'input', name, 'aria-label': label },
    opt('holder', holder), opt('client', 'The client'),
    h('optgroup', { label: 'Someone else' }, ...words.map((w) => opt(`role:${w}`, w)), opt('word', 'Another word')),
    h('optgroup', { label: 'People' }, gone ? opt(`person:${gone.id}`, `${gone.name} (no longer on this team)`) : null, ...people.map((m) => opt(`person:${m.id}`, `${m.name}${m.role === 'manager' ? ', manager' : `, ${LINE_LABEL[m.role]}`}`))));
  const word = h('input', { class: 'input', name: `${name}Word`, maxlength: String(LIMITS.word), autocomplete: 'off', placeholder: 'For example Tailor', 'aria-label': `${label}, in a word`, hidden: true });
  select.addEventListener('change', () => { word.hidden = select.value !== 'word'; if (!word.hidden) word.focus(); });
  const read = () => {
    const v = select.value;
    if (v === 'word') return { kind: 'role', name: word.value.trim() };
    if (v.startsWith('role:')) return { kind: 'role', name: v.slice(5) };
    return v.startsWith('person:') ? { kind: 'person', id: v.slice(7) } : { kind: v };
  };
  return { select, word, read };
}
/** Working days as typed: a number, null for empty; anything else as it is, for the server to refuse in words. */
export const readDays = (input) => { const v = input.value.trim(); return v === '' ? null : /^\d+$/.test(v) ? Number(v) : v; };
/** The names of documents, one a line. */
export const readDocs = (area) => area.value.split('\n').map((x) => x.trim()).filter(Boolean);
