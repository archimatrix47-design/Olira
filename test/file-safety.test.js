// Files from outside made safe to keep (lib/file-safety.js) and text cleaned at the door
// (cleanDeep in lib/site-basics.js). White-hat round, 23 Nov 2026.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import sharp from 'sharp';
import { stripImageMetadata, pdfActiveContent, SHARP_SAFE } from '../lib/file-safety.js';
import { cleanDeep } from '../lib/site-basics.js';

const picture = () => sharp({ create: { width: 40, height: 30, channels: 3, background: '#186078' } });
const pixels = (buf) => sharp(buf).raw().toBuffer();

test('JPEG, PNG and WebP lose their metadata and hidden tails, and keep every pixel', async () => {
  const cases = [
    ['jpg', Buffer.concat([await picture().jpeg().withExif({ IFD0: { Artist: 'Secret Person' } }).toBuffer(), Buffer.from('PK\u0003\u0004hidden payload')])],
    ['png', Buffer.concat([await picture().png().withExif({ IFD0: { Artist: 'Secret Person' } }).toBuffer(), Buffer.from('hidden payload')])],
    ['webp', await picture().webp().withExif({ IFD0: { Artist: 'Secret Person' } }).toBuffer()],
  ];
  for (const [ext, buf] of cases) {
    assert.ok(buf.includes('Secret Person'), `${ext}: the sample carries metadata`);
    const out = stripImageMetadata(buf, ext);
    assert.ok(!out.includes('Secret Person'), `${ext}: metadata gone`);
    assert.ok(!out.includes('hidden payload'), `${ext}: nothing after the image's end`);
    assert.ok((await pixels(out)).equals(await pixels(buf)), `${ext}: the same pixels`);
    assert.equal((await sharp(out).metadata()).exif, undefined);
  }
  // other kinds, and damaged files, are kept as sent
  const pdf = Buffer.from('%PDF-1.7\n%%EOF');
  assert.equal(stripImageMetadata(pdf, 'pdf'), pdf);
  const broken = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff]);
  assert.equal(stripImageMetadata(broken, 'jpg'), broken);
});

test('a PDF that could run something is found, however it is written; a plain one passes', () => {
  const pdf = (body) => Buffer.from(`%PDF-1.7\n1 0 obj\n<< /Type /Catalog ${body} >>\nendobj\n%%EOF\n`, 'latin1');
  assert.equal(pdfActiveContent(pdf('/Pages 2 0 R /PageMode /UseNone')), null);
  assert.equal(pdfActiveContent(pdf('/OpenAction << /S /JavaScript /JS (app.alert(1)) >>')), 'JavaScript');
  assert.equal(pdfActiveContent(pdf('/OpenAction << /S /J#61vaScript >>')), 'JavaScript', 'a #xx-escaped name');
  assert.equal(pdfActiveContent(pdf('/OpenAction << /S /Launch /F (cmd.exe) >>')), 'Launch');
  assert.equal(pdfActiveContent(pdf('/Names << /EmbeddedFiles 3 0 R >>')), 'EmbeddedFiles');
  const z = zlib.deflateSync(Buffer.from('<< /S /JavaScript /JS (x) >>'));
  const hidden = Buffer.concat([Buffer.from(`%PDF-1.7\n5 0 obj\n<< /Type /ObjStm /Filter /FlateDecode /Length ${z.length} >>\nstream\n`, 'latin1'), z, Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1')]);
  assert.equal(pdfActiveContent(hidden), 'JavaScript', 'inside a compressed object stream');
});

test('a small file claiming an enormous picture is refused before it is decoded', async () => {
  const bomb = await sharp({ create: { width: 9000, height: 9000, channels: 3, background: '#fff' } }).png({ compressionLevel: 9 }).toBuffer();
  assert.ok(bomb.length < 2_000_000, 'small on disk');
  await assert.rejects(() => sharp(bomb, SHARP_SAFE).resize(10).toBuffer(), /pixel limit/i);
});

/** The places in a file that open a picture (sharp(...)) without the 50-megapixel ceiling, as line numbers. */
function opensWithoutCeiling(source) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
  const out = [];
  for (const m of code.matchAll(/\bsharp\(/g)) {
    // the arguments, split at the commas of the call itself
    let depth = 1, i = m.index + m[0].length, from = i;
    const args = [];
    for (; i < code.length && depth; i++) {
      if ('([{'.includes(code[i])) depth++;
      else if (')]}'.includes(code[i])) depth--;
      if (!depth || (depth === 1 && code[i] === ',')) { args.push(code.slice(from, i).trim()); from = i + 1; }
    }
    const opts = args[1] || '';
    // written there, or a const of the same file that spreads it in every branch
    const set = /^\w+$/.test(opts) ? (new RegExp(`const ${opts} = ([^;]+);`).exec(code)?.[1] || opts) : opts;
    const branches = /^\w+ \? /.test(set) ? set.split(' : ') : [set];
    if (!branches.every((b) => b.includes('SHARP_SAFE'))) out.push(code.slice(0, m.index).split('\n').length);
  }
  return out;
}

test('every picture the server opens has the same 50-megapixel ceiling', () => {
  // the reader first: it finds the faults it is for
  assert.deepEqual(opensWithoutCeiling('await sharp(a, SHARP_SAFE).toBuffer();\nsharp(f(a, SHARP_SAFE)).metadata();\nsharp(b);'), [2, 3]);
  assert.deepEqual(opensWithoutCeiling('const o = big ? {} : { ...SHARP_SAFE };\nsharp(a, o); sharp(b, { ...SHARP_SAFE, density: 300 }); // sharp(c)'), [2]);
  assert.deepEqual(opensWithoutCeiling('sharp(a, { limitInputPixels: false })'), [1]);

  const files = ['server.js', ...fs.readdirSync('lib', { recursive: true }).map((f) => path.join('lib', String(f))).filter((f) => f.endsWith('.js'))];
  let opened = 0;
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const line of opensWithoutCeiling(src)) assert.fail(`${f}:${line} opens a picture without SHARP_SAFE (lib/file-safety.js)`);
    const uses = /from 'sharp'|import\('sharp'\)/.test(src);
    if (uses) { opened++; assert.match(src, /import sharp from 'sharp'/, `${f}: under its own name, so that this test sees it`); }
    if (f !== path.join('lib', 'file-safety.js')) assert.doesNotMatch(src, /limitInputPixels/, `${f}: the ceiling is set in one place`);
  }
  assert.ok(opened >= 5, 'the picture code was read');
});

test('text is cleaned at the door: control and direction marks out, prototype keys dropped, passwords untouched', () => {
  const body = JSON.parse('{"name":"Ab\\u202eebe\\u0000\\u0007 Sample","message":"line 1\\r\\nline 2\\ttab","__proto__":{"admin":true},"nested":{"constructor":{"x":1},"title":"Cafe\\u0301"},"newPassword":"keep\\u0007this\\r\\n","list":["a\\u2066b"]}');
  const out = cleanDeep(body);
  assert.equal(out.name, 'Abebe Sample');
  assert.equal(out.message, 'line 1\nline 2\ttab', 'line ends normalised, tabs kept');
  assert.equal(out.nested.title, 'Café', 'one Unicode form');
  assert.ok(!Object.hasOwn(out, '__proto__') && !Object.hasOwn(out.nested, 'constructor'));
  assert.equal(({}).admin, undefined, 'nothing reached the shared prototype');
  assert.equal(out.newPassword, 'keep\u0007this\r\n', 'a password is compared exactly as typed');
  assert.deepEqual(out.list, ['ab']);
});
