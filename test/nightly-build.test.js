// scripts/nightly-build.sh (WO-33): the nightly refresh of the pages. It runs on a pretend
// app in a temporary home: a stand-in for Astro writes the pages from the data (or fails when
// told to), and stand-ins for the compression and IndexNow note that they ran. Checked: it
// builds only when the data changed, one run at a time, and a failed build keeps the old pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const SCRIPT = path.resolve('scripts/nightly-build.sh');
const SH = process.platform === 'win32' ? ['C:/Program Files/Git/bin/sh.exe', 'C:/Program Files/Git/usr/bin/sh.exe'].find((p) => fs.existsSync(p)) : '/bin/sh';
const skip = !SH && 'no sh here';

// the pretend Astro: the home page says what products.json held; "fail" in the data folder breaks it half-way
const ASTRO = `
const fs = require('fs'), path = require('path');
const out = process.env.ASTRO_OUT_DIR, data = process.env.DATA_DIR;
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'index.html'), 'half');
if (fs.existsSync(path.join(data, 'fail'))) { console.error('pretend build error'); process.exit(1); }
fs.writeFileSync(path.join(out, 'index.html'), 'built from ' + fs.readFileSync(path.join(data, 'products.json'), 'utf8') + ' for ' + process.env.SITE_ENV);
fs.writeFileSync(path.join(out, 'sitemap.xml'), '<urlset/>');
fs.writeFileSync(path.join(out, '404.html'), 'not found');
if (!fs.existsSync(path.join(data, 'no-styles'))) { fs.mkdirSync(path.join(out, '_astro')); fs.writeFileSync(path.join(out, '_astro/site.css'), 'x'); }
fs.appendFileSync(path.join(data, '..', 'builds.txt'), 'x');
`;

function app(name = 'olira') {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-nightly-'));
  const dir = path.join(home, name), data = path.join(home, `${name}-data`);
  for (const d of ['node_modules/astro', 'scripts', 'dist']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(dir, 'server.js'), '');
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  fs.writeFileSync(path.join(dir, 'node_modules/astro/astro.js'), ASTRO);
  fs.writeFileSync(path.join(dir, 'scripts/precompress.mjs'), "import fs from 'node:fs'; fs.writeFileSync(process.argv[2] + '/index.html.br', 'br');");
  fs.writeFileSync(path.join(dir, 'scripts/indexnow.mjs'), "import fs from 'node:fs'; fs.appendFileSync('../indexnow.txt', 'x');");
  fs.writeFileSync(path.join(dir, 'dist/index.html'), 'the pages of the last deploy');
  fs.writeFileSync(path.join(data, 'products.json'), '["sesame"]');
  const run = (extra = {}) => spawnSync(SH, [SCRIPT], { encoding: 'utf8', env: { ...process.env, NIGHTLY_HOME: home, NODEVER: '22', ...extra } });
  const page = () => fs.readFileSync(path.join(dir, 'dist/index.html'), 'utf8');
  const count = (f) => (fs.existsSync(path.join(home, f)) ? fs.readFileSync(path.join(home, f), 'utf8').length : 0);
  return { home, dir, data, run: name === 'olira' ? run : (extra) => spawnSync(SH, [SCRIPT, dir], { encoding: 'utf8', env: { ...process.env, NIGHTLY_HOME: home, NODEVER: '22', ...extra } }), page, count };
}

test('the nightly build rebuilds the live pages when the data changed, and only then', { skip }, () => {
  const a = app();
  try {
    const first = a.run();
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /nightly: rebuilt the pages from \S+olira-data \(production\)/);
    assert.equal(a.page(), 'built from ["sesame"] for production');
    assert.ok(fs.existsSync(path.join(a.dir, 'dist/index.html.br')), 'compressed like a deploy');
    assert.equal(a.count('indexnow.txt'), 1, 'search engines are told');
    for (const left of ['dist-next', 'dist-old', 'tmp/pages-build.lock']) assert.equal(fs.existsSync(path.join(a.dir, left)), false, `no ${left} left behind`);

    const again = a.run();
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /nothing changed since the last build/);
    assert.equal(a.count('builds.txt'), 1, 'no build when nothing changed');
    fs.writeFileSync(path.join(a.data, 'analytics.json'), '{"visits":1}');
    assert.match(a.run().stdout, /nothing changed/, 'visits are not what the pages are made of');
    assert.equal(a.count('indexnow.txt'), 1);

    fs.writeFileSync(path.join(a.data, 'products.json'), '["sesame","coffee"]');
    assert.match(a.run().stdout, /rebuilt/);
    assert.equal(a.page(), 'built from ["sesame","coffee"] for production', 'a product saved today is on the pages tomorrow');
    assert.equal(a.count('indexnow.txt'), 2);

    // a week without a change: built again all the same (a certificate can expire without a save)
    const week = new Date(Date.now() - 8 * 86400000);
    fs.utimesSync(path.join(a.dir, 'tmp/nightly-build.stamp'), week, week);
    assert.match(a.run().stdout, /rebuilt/);
    assert.match(a.run({ NIGHTLY_FORCE: '1' }).stdout, /rebuilt/, 'and on request');
  } finally { fs.rmSync(a.home, { recursive: true, force: true }); }
});

test('a certificate that has ended changes the pages the night after, without a save (WO-15)', { skip }, () => {
  const a = app();
  const on = (day) => a.run({ NIGHTLY_TODAY: day });
  const certs = (list, space) => fs.writeFileSync(path.join(a.data, 'certifications.json'), JSON.stringify(list, null, space));
  try {
    for (const space of [2, 0]) { // as the server writes it, and all on one line
      certs([{ name: 'ISO 22000', validFrom: '2020-01-01', validUntil: '2026-12-26' }, { name: 'GMP', validUntil: null }, { name: 'HACCP', validUntil: '2028-01-01' }], space);
      assert.match(on('2026-12-25').stdout, /rebuilt/);
      assert.match(on('2026-12-26').stdout, /nothing changed/, 'its last day still counts');
      assert.match(on('2026-12-27').stdout, /rebuilt/, 'the next night its name leaves the pages');
      assert.match(on('2026-12-28').stdout, /nothing changed/, 'once is enough');
    }
  } finally { fs.rmSync(a.home, { recursive: true, force: true }); }
});

test('every good run says when, for the product screens; a failed one leaves the last note', { skip }, () => {
  const a = app();
  const note = path.join(a.data, 'nightly-status.json'), at = () => Date.parse(JSON.parse(fs.readFileSync(note, 'utf8')).at);
  try {
    assert.equal(a.run().status, 0);
    assert.ok(Math.abs(Date.now() - at()) < 60000, 'after a build');
    fs.rmSync(note);
    assert.match(a.run().stdout, /nothing changed/);
    assert.ok(Math.abs(Date.now() - at()) < 60000, 'and on a night without news');
    assert.deepEqual(fs.readdirSync(a.data).filter((f) => f.startsWith('.nightly')), []);
    fs.writeFileSync(note, '{"at":"2026-01-01T00:00:00Z"}');
    fs.writeFileSync(path.join(a.data, 'products.json'), '["pulses"]');
    fs.writeFileSync(path.join(a.data, 'fail'), '');
    assert.notEqual(a.run().status, 0);
    assert.equal(at(), Date.parse('2026-01-01T00:00:00Z'), 'the pages did not follow, so the note does not say so');
  } finally { fs.rmSync(a.home, { recursive: true, force: true }); }
});

test('a build that fails keeps the old pages, says why, and the next night tries again', { skip }, () => {
  const a = app();
  try {
    assert.equal(a.run().status, 0);
    fs.writeFileSync(path.join(a.data, 'products.json'), '["pulses"]');
    fs.writeFileSync(path.join(a.data, 'fail'), '');
    const r = a.run();
    assert.notEqual(r.status, 0, 'cron mails it');
    assert.match(r.stderr, /pretend build error/);
    assert.match(r.stderr, /the build failed .* The pages were not changed\./);
    assert.equal(a.page(), 'built from ["sesame"] for production', 'the old pages stay, not the half-built ones');
    assert.equal(fs.existsSync(path.join(a.dir, 'dist-next')), false);
    assert.equal(a.count('indexnow.txt'), 1, 'nothing is announced');
    fs.rmSync(path.join(a.data, 'fail'));
    assert.match(a.run().stdout, /rebuilt/, 'the change was not forgotten');
    assert.equal(a.page(), 'built from ["pulses"] for production');
  } finally { fs.rmSync(a.home, { recursive: true, force: true }); }
});

test('one at a time: a second run stops, a lock from a run cut off hours ago is cleared', { skip }, () => {
  const a = app();
  try {
    const lock = path.join(a.dir, 'tmp/pages-build.lock');
    fs.mkdirSync(lock, { recursive: true });
    const busy = a.run();
    assert.notEqual(busy.status, 0);
    assert.match(busy.stderr, /another nightly build or a deploy is still running; this one stops/);
    assert.equal(a.page(), 'the pages of the last deploy');
    assert.ok(fs.existsSync(lock), "the other run's lock is left alone");
    const old = new Date(Date.now() - 4 * 3600000);
    fs.utimesSync(lock, old, old);
    const r = a.run();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /cleared a lock left by a run that was cut off/);
    assert.match(r.stdout, /rebuilt/);
    assert.equal(fs.existsSync(lock), false);
  } finally { fs.rmSync(a.home, { recursive: true, force: true }); }
});

test('staging builds from its own data and tells no search engine; anything else stops', { skip }, () => {
  const s = app('olira-staging');
  try {
    const r = s.run();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /olira-staging-data \(staging\)/);
    assert.equal(s.page(), 'built from ["sesame"] for staging');
    assert.equal(s.count('indexnow.txt'), 0);
    const other = spawnSync(SH, [SCRIPT, s.home], { encoding: 'utf8', env: { ...process.env, NIGHTLY_HOME: s.home } });
    assert.notEqual(other.status, 0);
    assert.match(other.stderr, /is not the Olira app/);
  } finally { fs.rmSync(s.home, { recursive: true, force: true }); }
});

test('the files it watches are the files the pages are built from', () => {
  const script = fs.readFileSync(SCRIPT, 'utf8');
  const watched = (/^DATA_FILES="([^"]+)"/m.exec(script)?.[1] || '').split(' ').sort();
  const read = [...fs.readFileSync(path.resolve('src/lib/site-data.ts'), 'utf8').matchAll(/\bread<.*?>\('([^']+)'/g)].map((m) => m[1]).sort();
  assert.ok(read.length >= 7, read.join(', '));
  assert.deepEqual(watched, read, 'a data file the build reads must be watched, or its changes wait for a deploy');
});
