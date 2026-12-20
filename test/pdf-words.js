// Reads a PDF made by pdfkit back: the words as they stand on the paper, from left to right and
// from top to bottom, with their place. Used by test/quote-pdf.test.js; holds no test itself.
import zlib from 'node:zlib';

/** [{ page, y, text }] from top to bottom: each line of the paper with the pieces on it from left to right. */
export function pdfLines(pdf) {
  const raw = pdf.toString('latin1'), objects = new Map();
  for (const m of raw.matchAll(/(?:^|\n)(\d+) 0 obj\n([\s\S]*?)\nendobj/g)) objects.set(Number(m[1]), m[2]);
  const stream = (n) => {
    const o = objects.get(n), at = o.indexOf('stream\n') + 7, data = Buffer.from(o.slice(at, o.lastIndexOf('\nendstream')), 'latin1');
    return (/FlateDecode/.test(o.slice(0, at)) ? zlib.inflateSync(data) : data).toString('latin1');
  };
  const ref = (text, name) => Number((text.match(new RegExp(`/${name} (\\d+) 0 R`)) || [])[1]);
  // the letters behind the numbers a font is written with
  const letters = (font) => {
    const map = new Map(), utf16 = (h) => Buffer.from(h, 'hex').swap16().toString('utf16le');
    for (const m of stream(ref(objects.get(font), 'ToUnicode')).matchAll(/<([0-9a-f]+)> <([0-9a-f]+)> \[([^\]]*)\]/gi)) [...m[3].matchAll(/<([0-9a-f ]*)>/gi)].forEach((x, i) => map.set(parseInt(m[1], 16) + i, utf16(x[1].replace(/ /g, ''))));
    return map;
  };
  const pages = [...objects].filter(([, o]) => /\/Type \/Page\n/.test(o)).map(([, o]) => o), out = [], cache = new Map();
  pages.forEach((page, p) => {
    const res = objects.get(ref(page, 'Resources')) ?? page, fonts = new Map([...((res.match(/\/Font <<([\s\S]*?)>>/) || [])[1] || '').matchAll(/\/(F\d+) (\d+) 0 R/g)].map((m) => [m[1], Number(m[2])]));
    for (const m of stream(ref(page, 'Contents')).matchAll(/BT\n([\s\S]*?)ET/g)) {
      const t = m[1].match(/1 0 0 1 ([-\d.]+) ([-\d.]+) Tm/), f = m[1].match(/\/(F\d+) ([\d.]+) Tf/), font = fonts.get(f[1]);
      if (!cache.has(font)) cache.set(font, letters(font));
      const text = [...m[1].matchAll(/<([0-9a-f]+)>/gi)].map((x) => x[1].match(/.{4}/g).map((g) => cache.get(font).get(parseInt(g, 16)) ?? '\uFFFD').join('')).join('');
      out.push({ page: p + 1, x: Number(t[1]), y: Number(t[2]), size: Number(f[2]), text });
    }
  });
  const lines = [];
  for (const w of out) { const l = lines.find((k) => k.page === w.page && Math.abs(k.y - w.y) < 1.5); if (l) l.words.push(w); else lines.push({ page: w.page, y: w.y, words: [w] }); }
  return lines.sort((a, b) => a.page - b.page || b.y - a.y).map((l) => ({ page: l.page, y: l.y, text: l.words.sort((a, b) => a.x - b.x).map((w) => w.text).join(' '), words: l.words }));
}
/** Everything on the paper in one string. */
export const pdfText = (pdf) => pdfLines(pdf).map((l) => l.text).join('\n');
