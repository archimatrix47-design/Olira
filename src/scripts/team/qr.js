// The QR code of a link, drawn in the page itself: no outside service hears of the link. The
// modules come from uqr (MIT, 27 kB before it is made small), loaded only when the first code is asked for.
import { encode } from 'uqr';

const QUIET = 4; // the white edge a reader needs around the code, in modules

/** Rows of true (dark) and false, white edge included. */
export const qrRows = (text) => encode(text, { ecc: 'M', border: QUIET }).data;

/** Draws it on a canvas at most `most` pixels wide, every module the same whole number of pixels, black on white in both themes. */
export function drawQr(canvas, text, most) {
  const rows = qrRows(text), unit = Math.max(1, Math.floor(most / rows.length));
  canvas.width = canvas.height = rows.length * unit;
  const c = canvas.getContext('2d');
  c.fillStyle = '#ffffff'; c.fillRect(0, 0, canvas.width, canvas.height);
  c.fillStyle = '#000000';
  rows.forEach((row, y) => row.forEach((dark, x) => { if (dark) c.fillRect(x * unit, y * unit, unit, unit); }));
  return canvas;
}
