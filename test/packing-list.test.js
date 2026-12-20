// The quantity box of the packing list (work order WO-6): what is typed, and what is said about it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { units, numberOnly, quantityProblem } from '../src/scripts/packaging-data.js';
import { MAX_QTY, checkBundle } from '../lib/packaging-rules.js';

test('an amount over the limit is named as that, not as a missing quantity', () => {
  assert.equal(units('10,000,000'), MAX_QTY);
  for (const v of ['10000001', '999999999999999', '10 000 001']) {
    assert.equal(units(v), null);
    assert.equal(quantityProblem(v), 'Enter a number up to 10,000,000.');
  }
  for (const v of ['', '0', null, undefined, '.', '2.5']) assert.equal(quantityProblem(v), 'Enter a quantity.', String(v));
});

test('the limit the visitor reads is the limit the server keeps', () => {
  const catalogue = [{ id: 'pizza', name: 'Pizza boxes', sizes: [] }];
  assert.ok(!checkBundle([{ productId: 'pizza', qty: MAX_QTY }], catalogue).error);
  assert.ok(checkBundle([{ productId: 'pizza', qty: MAX_QTY + 1 }], catalogue).error);
});

test('letters and signs are dropped, the ways people write a number stay', () => {
  for (const [typed, kept] of [['5,000 pcs', '5,000 '], ['abc', ''], ['12 000', '12 000'], ['-500', '500'], ['5.000', '5.000'], ['1e6', '16']]) assert.equal(numberOnly(typed), kept);
});
