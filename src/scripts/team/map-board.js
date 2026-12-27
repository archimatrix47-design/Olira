// The picture of a request's map (WO-39): the client's box, then one box a step in order, each with who
// does it, its day and its documents, and lines between them: grey until the step before is done, then
// green. Never by colour alone: a done step has a tick and the word "Done", a document that is there a
// tick, one that is missing says so. For the keyboard and a screen reader it is a plain numbered list.
// Used by the Map tab and its print (map-tab.js) and beside the pattern editor (manager/patterns.js).
import { h, $$ } from '../admin/api.js';
import { stillBefore, isReady, isClosed, hasDoc, stateOf, sinceOf, stepDue, whoIs, noteOn, waitsFor, dayWords } from '../../../lib/map-rules.js';
import { staffDate } from '../../../lib/format.js';
import { money as cash } from '../../../lib/quote-rules.js';
import { linesBetween } from './map-lines.js';

const daysText = (n) => (n === 0 ? 'the same day' : `${n} ${n === 1 ? 'day' : 'days'}`);

/** The line under a step's name: "Done 8 Dec, Hana", "Waiting for the client, due 18 Dec", "Press, 4 days". */
export function stepLine(rec, s, { now = Date.now(), week, holder } = {}) {
  const map = rec.map, who = s.who.kind === 'holder' && holder ? holder : whoIs(rec, s), state = stateOf(map, s);
  if (state === 'done') return `Done ${dayWords(Date.parse(s.at))}, ${s.site ? 'seen by the website' : ['client', 'role'].includes(s.who.kind) ? who : s.by?.name || who}`;
  if (state === 'skip') return `Not needed: ${s.reason || 'no reason given'}`;
  const due = stepDue(map, s, week), when = due === null ? '' : now > due ? `late, was due ${dayWords(due)}` : `due ${dayWords(due)}`;
  if (state === 'client') return `Waiting for the client${when ? `, ${when}` : ` since ${staffDate(sinceOf(map, s), { weekday: true, year: false })}`}`;
  if (state === 'work') return `In work, ${who}${when ? `, ${when}` : ''}`;
  if (isReady(map, s)) return `${who}${when ? `, ${when}` : ''}`;
  return `${who}${s.days === null ? '' : `, ${daysText(s.days)}`}`;
}
/** What a document of a step holds, in words: the file's name, the note, or the quote's number. */
export function docText(rec, d) {
  if (d.file) return (rec.files || []).find((f) => f.id === d.file)?.name || 'A file that is no longer here';
  if (d.quote) return `Quote ${d.quote}`;
  return d.note || '';
}
/** "Bank slip: slip.jpg"; one name is enough where the file is called after its document. */
export const docLabel = (rec, d) => { const t = docText(rec, d); return !t ? d.name : t.toLowerCase().startsWith(d.name.toLowerCase()) ? t : `${d.name}: ${t}`; };

/** A date is not cut in two at the end of a line. */
const whole = (t) => t.replace(/(\d{1,2}) ([A-Z][a-z]{2})(?: (\d{4}))?\b/g, (_, d, m, y) => `${d}\u00a0${m}${y ? `\u00a0${y}` : ''}`);
const joined = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/**
 * The board. client: the words of the first box ({ name, lines }). acts: what may be pressed
 * ({ step, doc, add, done }, each optional); without them it is a picture to look at or to print.
 */
export function mapBoard(rec, client, { acts = {}, now = Date.now(), week, holder } = {}) {
  const { map } = rec, place = new Map(map.steps.map((s, i) => [s.id, i + 1]));
  const line = (s) => !stillBefore(map, s).length; // everything in front of it is done: its line is green
  const docItem = (s, d) => {
    const there = hasDoc(d), due = !isClosed(s) && (isReady(map, s) || s.state !== 'todo');
    const words = there ? docLabel(rec, d) : due ? `${d.name} is missing` : d.name;
    const inner = [there ? h('span', { class: 'rm-doc-tick', 'aria-hidden': 'true' }, '\u2713') : null, h('span', {}, words)];
    const cls = `rm-doc${there ? ' is-there' : due ? ' is-missing' : ''}`;
    const press = there ? acts.doc : isClosed(s) ? null : acts.add;
    return h('li', {}, press ? h('button', { type: 'button', class: cls, title: there ? docLabel(rec, d) : null, 'aria-label': there ? `${docLabel(rec, d)}. Open` : `${words}. Add it`, onclick: () => press(s, d) }, ...inner) : h('span', { class: cls }, ...inner));
  };
  const box = (s, i) => {
    const state = stateOf(map, s), ready = isReady(map, s), due = stepDue(map, s, week), late = due !== null && now > due, note = noteOn(rec, s);
    const cls = ['rm-box', state === 'done' ? 'is-done' : state === 'skip' ? 'is-skip' : ready || s.state !== 'todo' ? 'is-now' : 'is-later', late ? 'is-late' : '', line(s) ? 'is-in' : '', map.steps[i + 1] ? (line(map.steps[i + 1]) ? 'is-out' : '') : 'is-last'].filter(Boolean).join(' ');
    // where it does not simply follow the box above it, it says what it waits for
    const above = i ? [map.steps[i - 1].id] : [], follows = s.after.length === above.length && s.after.every((id) => above.includes(id));
    const name = [h('span', { class: 'rm-no' }, String(i + 1)), ' ', s.name];
    return h('li', { class: cls, 'data-step': s.id, 'data-focus-scope': `step-${s.id}` },
      h('span', { class: 'rm-dot', 'aria-hidden': 'true' }),
      h('h3', {}, acts.step ? h('button', { type: 'button', class: 'rm-name', 'aria-label': `${i + 1} ${s.name}. Change this step`, onclick: () => acts.step(s) }, ...name) : h('span', { class: 'rm-name' }, ...name)),
      state === 'done' ? h('span', { class: 'rm-tick', 'aria-hidden': 'true' }, '\u2713') : null,
      h('p', { class: 'rm-who' }, whole(stepLine(rec, s, { now, week, holder }))),
      follows ? null : h('p', { class: 'rm-after' }, s.after.length ? `After ${joined(s.after.map((id) => `${place.get(id)} ${map.steps[place.get(id) - 1]?.name}`))}` : 'From the start'),
      s.money ? h('p', { class: 'rm-money' }, `${cash(s.money.currency, s.money.amount)}, ${dayWords(Date.parse(`${s.money.on}T09:00:00Z`))}`) : null,
      note ? h('p', { class: 'rm-note' }, note) : null,
      s.docs.length ? h('ul', { class: 'rm-docs', 'aria-label': `Documents of ${s.name}` }, s.docs.map((d) => docItem(s, d))) : null,
      acts.done && !isClosed(s) && (ready || s.state !== 'todo') && s.docs.every(hasDoc) ? h('button', { type: 'button', class: 'btn btn-secondary btn-sm rm-done', 'aria-label': `Mark ${s.name} done`, onclick: () => acts.done(s) }, 'Mark done') : null);
  };
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'rm-lines'); svg.setAttribute('aria-hidden', 'true');
  const board = h('div', { class: 'rm-board' }, svg, h('ol', { class: 'rm-boxes', 'aria-label': 'Steps' },
    h('li', { class: `rm-box rm-client${map.steps[0] && line(map.steps[0]) ? ' is-out' : ''}` }, h('span', { class: 'rm-dot', 'aria-hidden': 'true' }), h('h3', {}, client.name), ...client.lines.map((t) => h('p', {}, t))),
    ...map.steps.map(box)));
  const links = Object.entries(waitsFor(map.steps)).flatMap(([id, before]) => (before.length ? before : [null]).map((b) => {
    const from = b === null ? null : map.steps[place.get(b) - 1];
    return { from: from ? place.get(b) : 0, to: place.get(id), done: !from || (isClosed(from) && !(from.state === 'skip' && stillBefore(map, from).length)) };
  }));
  board.__draw = () => drawLines(board, svg, links);
  if (typeof ResizeObserver === 'function') new ResizeObserver(board.__draw).observe(board);
  return board;
}

/** The lines, from where the boxes stand now. In one column (a phone) the page draws a rail instead (request-map.css). */
function drawLines(board, svg, links) {
  const items = $$('.rm-box', board);
  if (!board.offsetWidth || !items.length) return;
  const boxes = items.map((e) => ({ x: e.offsetLeft, y: e.offsetTop, w: e.offsetWidth, h: e.offsetHeight }));
  const wide = new Set(boxes.map((b) => b.x)).size > 1;
  svg.setAttribute('width', String(board.offsetWidth)); svg.setAttribute('height', String(board.offsetHeight));
  svg.replaceChildren(...(wide ? linesBetween(boxes, links) : []).map((l) => {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', l.d); p.setAttribute('class', l.done ? 'is-done' : '');
    return p;
  }));
}
