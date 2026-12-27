// The Google Ads number (work order WO-17, point 5): 8 to 12 digits, with or without "AW-", kept
// as digits, and the page really loads Google's tag with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import express from 'express';
import { adsNumber } from '../lib/ads-number.js';
import { registerIntegrations } from '../lib/integrations.js';
import { googleSentence } from '../lib/privacy.js';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r/g, '');
const GOOD = [['AW-123456789', '123456789'], ['aw-12345678901', '12345678901'], [' 12345678 ', '12345678'], ['123456789012', '123456789012'], ['1234567890', '1234567890'], ['AW123456789', '123456789']];
const BAD = ['1234567', '1234567890123', 'AW-', 'G-ABC123DEF4', 'AW-123456789/abc', '12345678x', '1234 5678 9', "AW-123456789');alert(1)//"];

test('8 to 12 digits, with or without AW- in front', () => {
  for (const [typed, digits] of GOOD) assert.equal(adsNumber(typed), digits, typed);
  for (const typed of [...BAD, '', null, undefined, {}]) assert.equal(adsNumber(typed), '', String(typed));
});

test('saved by the admin as digits; anything else is refused with the field named', async (t) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'olira-ads-')), 'integrations-config.json'), app = express();
  app.use(express.json());
  const next = (req, res, go) => go();
  registerIntegrations(app, { settingsPath: () => file, rateLimit: next, adminAuth: (req, res, go) => (req.headers.authorization === 'admin' ? go() : res.status(401).json({})), audit() {} });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`, save = (conversionId, who = 'admin') => fetch(`${base}/api/integrations/ads`, { method: 'POST', headers: { 'Content-Type': 'application/json', authorization: who }, body: JSON.stringify({ conversionId, conversionLabel: 'AbC-D_efG', conversionValue: 10 }) });
  const kept = async () => (await (await fetch(`${base}/api/integrations`)).json()).ads.conversionId;
  for (const [typed, digits] of GOOD) { assert.equal((await save(typed)).status, 200, typed); assert.equal(await kept(), digits); }
  for (const typed of BAD) { const r = await save(typed); assert.equal(r.status, 400, typed); assert.equal((await r.json()).field, 'conversionId'); }
  assert.equal((await save('AW-123456789', 'nobody')).status, 401);
  assert.equal(await kept(), '123456789', 'a refused one changes nothing');
  assert.equal((await save('')).status, 200); assert.equal(await kept(), '', 'blank turns it off');
});

/** The layout's own script, run with the settings the server would answer. */
async function pageWith(config) {
  const layout = read('src/layouts/SiteLayout.astro'), from = layout.indexOf('  window.gtag = window.gtag'), code = layout.slice(from, layout.indexOf('}).catch(function () {});', from) + 26);
  const loaded = [], window = {};
  const context = { window, fetch: async () => ({ ok: true, json: async () => config }), document: { createElement: () => ({}), head: { appendChild: (s) => loaded.push(s.src) } }, Date, Number, encodeURIComponent };
  context.gtag = (...a) => window.gtag(...a);
  vm.runInNewContext(code, context);
  await new Promise((r) => setTimeout(r, 10));
  window.trackConversion();
  return { loaded, sent: (window.dataLayer || []).map((a) => Array.from(a)) };
}

test('the page uses it: Google\'s tag is loaded with that number and a conversion goes to it', async () => {
  for (const [typed, digits] of GOOD) {
    const { loaded, sent } = await pageWith({ ads: { conversionId: adsNumber(typed), conversionLabel: 'AbC-D_efG', conversionValue: 25 } });
    assert.deepEqual(loaded, [`https://www.googletagmanager.com/gtag/js?id=AW-${digits}`]);
    assert.ok(sent.some((a) => a[0] === 'config' && a[1] === `AW-${digits}`));
    const conversion = sent.find((a) => a[1] === 'conversion')[2];
    assert.equal(conversion.send_to, `AW-${digits}/AbC-D_efG`); assert.equal(conversion.value, 25);
  }
  // the page, the Privacy page and the server agree on what is a number
  for (const typed of [...GOOD.map((g) => g[0].trim()), ...BAD, '']) {
    const on = (await pageWith({ ads: { conversionId: typed } })).loaded.length === 1;
    assert.equal(on, !!adsNumber(typed), typed);
    assert.equal(googleSentence({ ads: { conversionId: typed } }).includes('Google Ads'), on, `the Privacy page says so: ${typed}`);
  }
  assert.deepEqual((await pageWith({})).loaded, [], 'nothing from Google while nothing is saved');
});

test('the admin\'s form asks for it as Google writes it', () => {
  const form = read('src/components/admin/views/Marketing.astro'), script = read('src/scripts/admin/marketing.js');
  assert.match(form, /id="adsId" name="conversionId" placeholder="AW-123456789"/); assert.doesNotMatch(form, /10 digits/);
  assert.match(script, /if \(id && !adsNumber\(id\)\) return invalid\(f\.elements\.conversionId, 'A Conversion ID is 8 to 12 digits, with or without AW- in front\.'\);/);
});
