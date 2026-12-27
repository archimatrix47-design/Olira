// What buyers are told about how soon we answer: "within one working day" (owner, 26 Dec 2026). The
// office is closed on Sundays and holidays, so "within 24 hours" was not always true. The staff
// screens may still measure hours; this is about pages, the forms, search data, llms.txt and email.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const walk = (dir) => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const files = [
  ...walk('src/pages').filter((f) => !/\/(team|admin)[/.]/.test(f)),
  ...walk('src/components').filter((f) => !/^src\/components\/(team|admin)\//.test(f)),
  ...walk('src/lib'),
  ...fs.readdirSync(path.join(root, 'src/scripts')).filter((f) => f.endsWith('.js')).map((f) => `src/scripts/${f}`),
  ...fs.readdirSync(path.join(root, 'lib')).filter((f) => /^enquir/.test(f)).map((f) => `lib/${f}`),
];
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const HOURS = /\b(24|twenty[- ]four)[ -]?(hours?|hrs?|h)\b/i;

test('no page, form, search text or buyer email promises an answer in 24 hours', () => {
  assert.ok(HOURS.test('We answer within 24 hours.') && !HOURS.test('We answer within one working day.'), 'the pattern works');
  assert.ok(files.length > 30, `only ${files.length} files read`);
  for (const f of files) {
    const at = read(f).split('\n').findIndex((l) => HOURS.test(l) && /repl|answer|get back|respon/i.test(l));
    assert.equal(at, -1, `${f}:${at + 1} promises hours`);
  }
});

test('both forms, both FAQs, llms.txt, the message after sending and the email say one working day', () => {
  const count = (f) => (read(f).match(/within one working day/g) || []).length;
  assert.equal(count('src/pages/agriculture.astro'), 1);
  assert.equal(count('src/pages/packaging.astro'), 1);
  assert.equal(count('src/lib/seo.ts'), 2);
  assert.equal(count('src/lib/llms.ts'), 2);
  assert.equal(count('src/scripts/common.js'), 2);
  assert.ok(files.filter((f) => f.startsWith('lib/')).some((f) => count(f) > 0), 'the thank-you email');
});
