// The papers in the repository say what is true (work order WO-20). The repository is public: a
// security page that speaks of a setup nobody has, or a setting that is written down nowhere,
// is worse than no page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const under = (dir, end = /\.(m?js|ts|astro)$/) => fs.readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile() && end.test(e.name)).map((e) => path.relative(ROOT, path.join(e.parentPath || e.path, e.name)).replaceAll('\\', '/'));
const LOCAL = new Set(['CLAUDE.md', 'BACKLOG.md', 'BACKLOG_DONE.md', 'RESEARCH.md', 'TODO.md']); // on the work computer only (.gitignore)

/** What is wrong with the security page: a setup that does not exist, an exact limit, a file or setting that is not there. */
function faults(page, { files = (f) => fs.existsSync(path.join(ROOT, f)), settings = read('.env.example'), contact = read('public/.well-known/security.txt') } = {}) {
  const out = [];
  for (const m of page.matchAll(/nginx|docker|JWT-based|GDPR|auto-?delet\w*|unlimited|100 ?%/gi)) out.push(`speaks of ${m[0]}`);
  for (const m of page.matchAll(/\b(\d+|three|five|six|ten)\s+(failed |wrong |login |sign-in )*(attempts?|tries|requests?|passwords?|sign-ins?|times)\b/gi)) out.push(`gives an exact limit: ${m[0]}`);
  for (const [, name] of page.matchAll(/`([^`\n]+)`/g)) {
    if (/^[A-Z][A-Z_]+$/.test(name)) { if (!new RegExp(`^#? ?${name}=`, 'm').test(settings)) out.push(`names the setting ${name}, which .env.example does not have`); }
    else if (/^[.\w-]+(\/[.\w-]+)*\.\w+$/.test(name) && name !== 'llms.txt' && !files(name)) out.push(`names the file ${name}, which is not there`);
  }
  for (const [mail] of page.matchAll(/[\w.]+@[\w.]+\w/g)) if (!contact.includes(mail)) out.push(`gives ${mail}, and security.txt does not`);
  return out;
}

test('SECURITY.md describes this website and nothing else', () => {
  assert.deepEqual(faults(read('SECURITY.md')), []);
  // and the check sees each kind of fault
  const bad = faults('nginx, Docker, auto-delete after processing. 3 failed login attempts. `lib/gone.js` `NO_SUCH_LIMIT` other@example.com');
  assert.equal(bad.length, 7, bad.join('\n'));
});

test('what SECURITY.md says about the code is still in the code', () => {
  const page = read('SECURITY.md'), says = (words, file, re) => { assert.ok(page.replace(/\s+/g, ' ').includes(words), `the page says: ${words}`); assert.match(read(file), re, `${file} does it`); };
  says('(scrypt)', 'lib/staff-accounts.js', /scryptSync/);
  says('(scrypt)', 'lib/admin-auth.js', /scryptSync/);
  says('PDFs with scripts or files inside are refused', 'lib/workspace.js', /pdfActiveContent\(buffer\)\) return \{ error/);
  says('hidden camera and location data is taken out of pictures', 'lib/workspace.js', /stripImageMetadata\(/);
  says('inline scripts by their hash', 'lib/web-guards.js', /builtScriptHashes/);
  says('Nothing is deleted by itself', 'lib/privacy.js', /KEEP_YEARS/);
});

test('every paper named in the repository exists', () => {
  const papers = [...under('lib'), ...under('src'), ...under('scripts', /\.(m?js|sh|html)$/), 'server.js', '.github/workflows/ci.yml', '.cpanel.yml', '.env.example', 'SECURITY.md', 'CPANEL_DEPLOY.md', 'PHOTO_CREDITS.md', 'boxes/README.md'];
  const gone = [];
  for (const f of papers) for (const [name] of read(f).matchAll(/\b[A-Z][A-Z_]+\.md\b/g)) if (!LOCAL.has(name) && !fs.existsSync(path.join(ROOT, name)) && !fs.existsSync(path.join(ROOT, 'boxes', name))) gone.push(`${f}: ${name}`);
  assert.deepEqual(gone, []);
});

test('every setting the site reads is written down, with the default it really has', () => {
  const own = new Set(['NODE_TEST_CONTEXT', 'PLAYWRIGHT', 'AI_WORKER_KEY', 'REMINDERS_AT']); // set by the test runner, or by hand for one run of a script that says so itself
  const guide = `${read('.env.example')}\n${read('CPANEL_DEPLOY.md')}`, example = read('.env.example');
  const silent = [], wrong = [];
  for (const f of ['server.js', 'astro.config.mjs', ...under('lib'), ...under('scripts')]) {
    const code = read(f);
    for (const [, k] of code.matchAll(/\benv\.([A-Z][A-Z_0-9]+)/g)) if (!own.has(k) && !new RegExp(`\\b${k}\\b`).test(guide)) silent.push(`${f}: ${k}`);
    for (const [, k, n] of code.matchAll(/Number\(process\.env\.([A-Z_0-9]+)\) \|\| (\d+)/g)) if (!new RegExp(`^(# )?${k}=${n}$`, 'm').test(example)) wrong.push(`${f}: ${k} is ${n}`);
  }
  assert.deepEqual([...new Set(silent)], [], 'named in .env.example or CPANEL_DEPLOY.md');
  assert.deepEqual([...new Set(wrong)], [], '.env.example gives the default of the code');
});

/** Pictures in public/ that nothing names, by their whole name or put together from pieces. */
function unnamed(files, words, { stills = [], masters = [] } = {}) {
  return files.filter((f) => {
    const name = path.basename(f), base = name.replace(/\.\w+$/, '');
    if (f.startsWith('public/images/lineup/')) return !stills.some((id) => base === `${id}-olira` || base === `${id}-brand`); // PackLineup.astro puts the name together
    if (/^public\/products\/photos\/.+\.jpg$/.test(f)) return !masters.includes(`${base}.webp`);                              // what the .webp beside it is made from
    return !words.includes(name);
  });
}
const pictures = under('public', /\.(webp|avif|png|jpe?g|svg|gif)$/i).filter((f) => !f.startsWith('public/uploads/')); // uploads belong to the data, not to the code
const sources = [...under('src'), ...under('src', /\.(json|css)$/), ...under('lib'), ...under('scripts'), ...under('data', /^(products|packaging-products|branding|certifications|partners)\.json$/)].map(read).join('\n');

test('every picture in public/ is used by a page, a script or the catalogue', () => {
  const stills = Object.keys(JSON.parse(read('src/lib/lineup-renders.json')).items), masters = pictures.filter((f) => /photos\/.+\.webp$/.test(f)).map((f) => path.basename(f));
  assert.ok(pictures.length > 30 && stills.length === 4, 'the pictures and the line-up were read');
  assert.deepEqual(unnamed(pictures, sources, { stills, masters }), []);
  assert.deepEqual(unnamed(['public/images/packaging/packaging-hero-720.webp', 'public/images/lineup/pk_gone-olira.webp', 'public/logo.png'], sources, { stills, masters }).length, 2, 'the check sees a picture nobody names');
});

test('every picture the catalogue and the pages name is there', () => {
  const missing = [...new Set(sources.replace(/"imageWas":\s*\[[^\]]*\]/g, '').match(/\/(?:images\/packaging\/(?:products|cutouts)|products\/photos)\/[\w-]+\.\w+/g))].filter((f) => !fs.existsSync(path.join(ROOT, 'public', f)));
  assert.deepEqual(missing, []);
});

test('PHOTO_CREDITS.md names the packaging photos that are there, and no others', () => {
  const page = read('PHOTO_CREDITS.md'), have = new Set(pictures.filter((f) => f.startsWith('public/images/packaging/')).map((f) => path.basename(f)));
  assert.deepEqual([...page.matchAll(/^\| `([\w-]+\.webp)`/gm)].map((m) => m[1]).filter((f) => !have.has(f)), [], 'named, but gone');
  assert.deepEqual([...have].filter((f) => !page.includes(f)), [], 'there, but not named');
});

test('every package that is installed is used, and every command can run', () => {
  const pkg = JSON.parse(read('package.json')), names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  const code = [...under('src'), ...under('src', /\.css$/), ...under('lib'), ...under('scripts'), 'server.js', 'astro.config.mjs'].map(read).join('\n'), commands = Object.values(pkg.scripts).join('\n');
  const used = (n) => new RegExp(`(from|import\\(|import|require\\(|@import|url\\()\\s*['"]${n}(/[^'"]*)?['"]`).test(code) || new RegExp(`(^|\\s)${n}(\\s|$)`, 'm').test(commands);
  // the editor's types for Node: nothing imports them
  assert.deepEqual(names.filter((n) => n !== '@types/node' && !used(n)), []);
  assert.equal(used('terser'), false, 'the check sees a package nobody uses');
  // "astro check" stops and asks to install a package of its own
  assert.ok(!/astro check/.test(commands) || names.includes('@astrojs/check'), 'npm run check has what it needs');
});
