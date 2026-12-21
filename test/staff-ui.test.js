// What every staff screen shares (box staff-ui): touch areas on a phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../src/styles/admin.css', import.meta.url), 'utf8');

test('the back button above an enquiry or a buyer is 44 px to touch on a phone, and its word stays where it was', () => {
  // the rule that shows it (phones only); the one outside the media query hides it
  const shown = css.match(/\.md-back\s*\{[^}]*display:\s*inline-flex[^}]*\}/);
  assert.ok(shown, 'the phone rule for .md-back');
  const px = (prop) => Number((shown[0].match(new RegExp(`${prop}:\\s*(\\d+)px`)) || [])[1]);
  assert.ok(px('min-height') >= 44, `min-height ${px('min-height')} px`);
  assert.ok(px('min-width') >= 44, `min-width ${px('min-width')} px`);
  // 24 px high with margins -4 and 8 took 28 px of the column, its word centred 8 px down: the same now
  const [top, , bottom] = (shown[0].match(/margin:\s*(-?\d+)px\s+(-?\d+)\s+(-?\d+)px/) || []).slice(1).map(Number);
  assert.equal(px('min-height') + top + bottom, 28, 'the space it takes in the column');
  assert.equal(px('min-height') / 2 + top, 8, 'where its word sits');
});
