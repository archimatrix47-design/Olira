// The lines of a request's map (WO-39): from the places of the boxes to the paths between them. Pure
// arithmetic, no page, so the tests can prove that no line ever runs through a box
// (test/map-screen.test.js). map-board.js draws them.
//
// The boxes stand in rows, all as wide as each other. A line leaves a box on the right for its
// neighbour, and otherwise at the bottom: down into the space under its row, along it, and up or down
// into the box it leads to. One that skips rows goes down between two columns.

const LAST = 28;  // the space under the last row
const PORT = 9;   // with several lines about, lines leave a box a little right of its middle and arrive a little left of it

/**
 * boxes: [{ x, y, w, h }], in the order of the page. links: [{ from, to, done }], places in boxes.
 * Returns [{ points: [[x, y], ...], d, done }], the grey ones first so that a green one lies on top.
 */
export function linesBetween(boxes, links) {
  const tops = [...new Set(boxes.map((b) => b.y))].sort((a, b) => a - b);
  const rows = tops.map((y) => ({ y, end: Math.max(...boxes.filter((b) => b.y === y).map((b) => b.y + b.h)) }));
  const rowOf = (b) => tops.indexOf(b.y);
  const cols = [...new Set(boxes.map((b) => b.x))].sort((a, b) => a - b);
  const gap = cols.length > 1 ? cols[1] - cols[0] - boxes[0].w : LAST;
  const straight = ({ from, to }) => { const a = boxes[from], b = boxes[to]; return a.y === b.y && b.x > a.x && cols.indexOf(b.x) === cols.indexOf(a.x) + 1; };
  const bent = links.filter((l) => !straight(l));
  // which lines use the space under each row: every box that sends one there has its own height in it
  const under = rows.map(() => new Set());
  for (const l of bent) { const a = rowOf(boxes[l.from]), b = rowOf(boxes[l.to]); under[a].add(l.from); if (b > a + 1) under[b - 1].add(l.from); if (b < a) under[b].add(l.from); }
  const level = (row, from) => {
    const list = [...under[row]].sort((a, b) => a - b), high = (rows[row + 1]?.y ?? rows[row].end + LAST) - rows[row].end;
    return rows[row].end + (high * (list.indexOf(from) + 1)) / (list.length + 1);
  };
  const far = [...new Set(bent.filter((l) => { const a = rowOf(boxes[l.from]), b = rowOf(boxes[l.to]); return b > a + 1 || b < a; }).map((l) => l.from))];
  const port = bent.length > 1 ? PORT : 0, middle = (b) => b.x + b.w / 2;
  const path = (l) => {
    const a = boxes[l.from], b = boxes[l.to], ra = rowOf(a), rb = rowOf(b);
    if (straight(l)) { const y = a.y + Math.min(a.h, b.h) / 2; return [[a.x + a.w, y], [b.x, y]]; }
    const out = middle(a) + port, into = middle(b) - port, y1 = level(ra, l.from);
    if (rb === ra + 1) return [[out, a.y + a.h], [out, y1], [into, y1], [into, b.y]];
    if (rb === ra) return [[out, a.y + a.h], [out, y1], [into, y1], [into, b.y + b.h]];
    // past other rows: down (or up) between two columns
    const side = (cols.indexOf(b.x) > 0 ? b.x - gap / 2 : b.x + b.w + gap / 2) + (far.indexOf(l.from) - (far.length - 1) / 2) * Math.min(6, gap / (far.length + 1));
    const y2 = level(rb > ra ? rb - 1 : rb, l.from);
    return [[out, a.y + a.h], [out, y1], [side, y1], [side, y2], [into, y2], [into, rb > ra ? b.y : b.y + b.h]];
  };
  const round = (v) => Math.round(v * 2) / 2;
  return links.filter((l) => boxes[l.from] && boxes[l.to] && l.from !== l.to).map((l) => {
    const points = path(l).map((p) => p.map(round));
    return { points, d: `M${points.map((p) => p.join(' ')).join('L')}`, done: !!l.done };
  }).sort((x, y) => x.done - y.done);
}
