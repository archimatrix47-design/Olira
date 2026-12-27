// The style files hold no rules for things that are gone (work order WO-20: 20 kB of them had piled up,
// some from the first home page). A rule nobody uses looks harmless, but every visitor downloads it, and
// whoever changes a page has to read it and wonder what it is for.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
const walk = (dir, kind) => fs.readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && kind.test(e.name)).map((e) => path.join(e.parentPath || e.path, e.name));
const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const STYLES = walk('src/styles', /\.css$/).map((f) => [path.basename(f), noComments(fs.readFileSync(f, 'utf8'))]);
// what puts classes on a page: the pages, their scripts, and what the server writes into one
const CODE = ['src', 'lib'].flatMap((d) => walk(d, /\.(astro|js|ts)$/)).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
const WORDS = new Set(CODE.match(/-?[A-Za-z_][\w-]*/g));

// Class names put together while the page runs, by what they begin with. The second half says how the code
// writes it, so an entry goes when that code goes.
const PUT_TOGETHER = { 'v-': 'v-', 'is-': 'is-', 'stage-': 'stage-', 't-line-': 't-line-', 't-cell-': 't-cell-' };
const classesOf = (css) => new Set([...css.replace(/\{[^{}]*\}/g, '{}').matchAll(/\.(-?[A-Za-z_][\w-]*)/g)].map((m) => m[1]));
/** The classes of a style sheet that no code writes. */
const leftovers = (css) => [...classesOf(css)].filter((c) => !WORDS.has(c) && !Object.keys(PUT_TOGETHER).some((k) => c.startsWith(k)));

test('every class in the styles is written somewhere in the code', () => {
  for (const [file, css] of STYLES) assert.deepEqual(leftovers(css), [], `${file}: rules for classes nothing on the website has`);
  for (const [k, written] of Object.entries(PUT_TOGETHER)) assert.ok(CODE.includes(`${written}\${`), `${k}: nothing puts such a name together any more`);
});

test('the check itself sees a leftover, also inside a media query', () => {
  assert.deepEqual(leftovers('.pg-card { color: red } @media (max-width: 9px) { .pg-card .old-hero-peek:hover { top: .5em } }'), ['old-hero-peek']);
});

test('every animation in the styles is played by something', () => {
  const all = STYLES.map((s) => s[1]).join('\n');
  for (const [file, css] of STYLES) {
    for (const [, name] of css.matchAll(/@keyframes\s+([\w-]+)/g)) {
      const said = all.split(name).length - 1;
      assert.ok(said > 1 || WORDS.has(name), `${file}: @keyframes ${name}`);
    }
  }
});
