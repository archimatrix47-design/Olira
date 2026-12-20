// The thank-you email goes to whatever address a visitor typed, so how many may go out is
// limited three ways (work order WO-5; white-hat SEC-1). The enquiry itself is never held back:
// test/enquiry-emails.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerConfirmationLimits, LIMITS } from '../lib/confirmation-limits.js';

const HOUR = 3600000, NOW = Date.parse('2026-12-20T09:00:00Z');
const readJsonFile = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJsonFile = (f, v) => { fs.writeFileSync(f, JSON.stringify(v)); return true; };
function setUp(over = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'olira-limits-')), log = [], errors = [];
  const start = (more = {}) => registerConfirmationLimits(null, { dataDir: dir, readJsonFile, writeJsonFile, tokenSecret: 'a-secret-of-the-server', audit: (event, _req, extra) => log.push([event, extra]), logError: (what) => errors.push(what), ...over, ...more });
  return { ...start(), start, log, errors, file: path.join(dir, 'confirmations.json') };
}

test('one address gets three confirmations in 24 hours, and the next one a day after the first', () => {
  const { mayConfirm } = setUp();
  for (const h of [0, 1, 2]) assert.equal(mayConfirm('buyer@example.com', `ip${h}`, NOW + h * HOUR), true);
  assert.equal(mayConfirm('buyer@example.com', 'ip9', NOW + 3 * HOUR), false, 'the fourth');
  assert.equal(mayConfirm(' Buyer@Example.com ', 'ip9', NOW + 3 * HOUR), false, 'the same address, written differently');
  assert.equal(mayConfirm('other@example.com', 'ip9', NOW + 3 * HOUR), true, 'another buyer is not affected');
  assert.equal(mayConfirm('buyer@example.com', 'ip9', NOW + 24 * HOUR + 1), true);
  assert.equal(mayConfirm('buyer@example.com', 'ip9', NOW + 24 * HOUR + 2), false);
});

test('one internet address reaches three different email addresses; a repeat does not count again', () => {
  const { mayConfirm } = setUp();
  for (const who of ['a', 'b', 'a', 'c', 'b']) assert.equal(mayConfirm(`${who}@example.com`, '192.0.2.1', NOW), true, who);
  assert.equal(mayConfirm('d@example.com', '192.0.2.1', NOW), false, 'a fourth stranger');
  assert.equal(mayConfirm('c@example.com', '192.0.2.1', NOW), true, 'one already written to still may');
  assert.equal(mayConfirm('d@example.com', '192.0.2.2', NOW), true, 'from another connection');
  assert.equal(mayConfirm('d@example.com', '192.0.2.1', NOW + 24 * HOUR + 1), true, 'a day later');
});

test('the whole site stops at 100 in 24 hours and says so once in the admin\'s Activity', async () => {
  const { mayConfirm, log } = setUp();
  assert.equal(LIMITS.site, 100);
  for (let i = 1; i <= 100; i++) {
    assert.equal(log.length, 0, `nothing said before the limit (${i})`);
    assert.equal(mayConfirm(`b${i}@example.com`, `ip${i}`, NOW + i * 1000), true, `number ${i}`);
  }
  for (let i = 101; i <= 105; i++) assert.equal(mayConfirm(`b${i}@example.com`, `ip${i}`, NOW + i * 1000), false, `number ${i}`);
  // the oldest ones run out one by one: room for one more each time, and no second line
  assert.equal(mayConfirm('late@example.com', 'late', NOW + 24 * HOUR + 1500), true);
  assert.equal(mayConfirm('later@example.com', 'later', NOW + 24 * HOUR + 1600), false);
  assert.deepEqual(log, [['confirmations_full', { limit: 100 }]]);
  const { describeEvent } = await import('../lib/admin-tools.js');
  const said = describeEvent({ event: 'confirmations_full', limit: 100, t: 'now', ip: 'server' });
  assert.equal(said.kind, 'problem');
  assert.match(said.text, /100 confirmation emails.*Enquiries still arrive/);
});

test('a restart keeps the counts, as codes that name nobody; a code goes after a day, with or without a new enquiry', () => {
  const s = setUp();
  for (let i = 0; i < 3; i++) s.mayConfirm('buyer@example.com', '192.0.2.77', Date.now() - 30 * 60000);
  const again = s.start();
  assert.equal(again.mayConfirm('buyer@example.com', '198.51.100.1'), false, 'still counted after a restart');
  const text = fs.readFileSync(s.file, 'utf8');
  for (const word of ['buyer', 'example.com', '192.0.2.77', 'a-secret']) assert.ok(!text.includes(word), `"${word}" is not in the file`);
  // keyed: without the server's secret the codes cannot be made from an address
  assert.notDeepEqual(JSON.parse(text).sent.map((x) => x.to), (() => { const o = setUp({ tokenSecret: 'another-secret' }); for (let i = 0; i < 3; i++) o.mayConfirm('buyer@example.com', '192.0.2.77'); return JSON.parse(fs.readFileSync(o.file, 'utf8')).sent.map((x) => x.to); })());
  s.clearOldConfirmations(Date.now() + 25 * HOUR);
  assert.deepEqual(JSON.parse(fs.readFileSync(s.file, 'utf8')).sent, []);
});

test('the file stays small, whatever was in it', () => {
  const s = setUp();
  fs.writeFileSync(s.file, JSON.stringify({ sent: Array.from({ length: 5000 }, (_, i) => ({ t: NOW, to: `t${i}`, by: `b${i}` })) }));
  assert.equal(s.mayConfirm('buyer@example.com', 'ip', NOW + 1), false);
  s.clearOldConfirmations(NOW + 1);
  assert.equal(JSON.parse(fs.readFileSync(s.file, 'utf8')).sent.length, LIMITS.site);
  fs.writeFileSync(s.file, '"damaged"');
  assert.equal(s.mayConfirm('buyer@example.com', 'ip', NOW + 2), true, 'a damaged file starts again');
});

test('when the file cannot be written the limits still hold; a fault in the counting says no and never throws', () => {
  const s = setUp({ writeJsonFile: () => false });
  const got = [1, 2, 3, 4].map(() => s.mayConfirm('buyer@example.com', 'ip', NOW));
  assert.deepEqual(got, [true, true, true, false]);
  const broken = setUp({ readJsonFile: () => { throw new Error('disk'); } });
  assert.equal(broken.mayConfirm('buyer@example.com', 'ip', NOW), false);
  assert.ok(broken.errors.length, 'and it is in the error log');
});
