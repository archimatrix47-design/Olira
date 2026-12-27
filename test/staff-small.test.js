// The small findings of the staff review (SX-11 to SX-16, SX-12 was done with WO-9) and one date
// style across the staff tools. Each test names its finding; what only a browser shows (a row on
// one line, a message above the Save bar) is also looked at in the batch's pictures.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('SX-11: the jump row stays one line that can be pushed sideways; one message at a time, above the Save bar', () => {
  const css = read('src/styles/team.css');
  const jump = css.match(/^\.t-jump \{[^}]*\}/m)?.[0] || '';
  assert.match(jump, /flex-wrap: nowrap;/);
  assert.match(jump, /overflow-x: auto;/);
  assert.match(css, /\.t-jump > \.btn \{ flex: none; white-space: nowrap; min-height: 44px; \}/);
  const api = read('src/scripts/admin/api.js');
  assert.match(api, /for \(const old of \[\.\.\.box\.children\]\) old\.remove\(\);\n\s*box\.style\.bottom = aboveSaveBar\(\);\n\s*box\.append\(t\);/);
  assert.doesNotMatch(api, /innerWidth < 600 \? 1 : 3/, 'never three at once');
  assert.match(api, /\.a-savebar, \.t-ww-save/);
});
