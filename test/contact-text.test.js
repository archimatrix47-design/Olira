// What a WhatsApp chat started from the website begins with (work order WO-6), and the rule that
// goes with it: the number and the text meet only in the visitor's browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { firstLine, withText } from '../src/scripts/whatsapp-text.js';

test('the first line says what the buyer is looking at: a list, then a product, then the business', () => {
  const list = '- Pizza boxes, Large, 2 colours: 5,000';
  assert.equal(firstLine({ path: '/packaging/', product: 'Pizza boxes', list }), `Hello Olira, I would like a quote for:\n${list}`);
  assert.equal(firstLine({ path: '/packaging/pizza-boxes/', product: 'Pizza boxes' }), 'Hello Olira, I am looking at Pizza boxes.');
  assert.equal(firstLine({ path: '/packaging/' }), 'Hello Olira, I have a question about packaging.');
  assert.equal(firstLine({ path: '/agriculture/' }), 'Hello Olira, I have a question about your exports.');
  assert.equal(firstLine({ path: '/' }), 'Hello Olira, I have a question.');
});

test('the text goes into the link whole: new lines, commas and an ampersand', () => {
  const text = 'Hello Olira, I would like a quote for:\n- Pulses & Legumes: 5,000';
  const url = withText('https://wa.me/10000000000?text=old', text);
  assert.match(url, /^https:\/\/wa\.me\/10000000000\?text=Hello%20Olira%2C/);
  assert.equal(new URL(url).searchParams.get('text'), text);
});

test('PRIVACY: the link with the text is made after the number was asked for, never in a component', () => {
  const reach = fs.readFileSync(new URL('../src/scripts/reach.js', import.meta.url), 'utf8');
  assert.ok(reach.indexOf('await reveal()') < reach.indexOf('withText(data.whatsapp.href'), 'only with the answer of /api/contact/reveal');
  const dir = new URL('../src/components/site/', import.meta.url);
  for (const f of fs.readdirSync(dir)) assert.doesNotMatch(fs.readFileSync(new URL(f, dir), 'utf8'), /wa\.me\/|href="tel:/, f);
});
