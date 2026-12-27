// SX-6: search finds clients who are there. A number is found however it is typed (by the client
// on the form, or by us when they read it out); the inbox looks in the other tabs too and says
// where ("1 in All open, 1 in Closed"); Buyers also searches the products on packing lists.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { finder } from '../lib/lead-rules.js';
import { summarise } from '../src/scripts/team/buyer-groups.js';
import { foundElsewhere } from '../src/scripts/team/find.js';

test('a phone number is found however it was typed, on either side', () => {
  const stored = ['0911000107', '+251911000107', '+251 911 000 107', '251-911-000-107', '0911 000 107'];
  const typed = ['+251 911 000 107', '0911 000 107', '0911000107', '911 000 107', '+251911000107', '00251 911 000 107', '0911', '+251 91', '000 107'];
  for (const s of stored) for (const t of typed) assert.ok(finder(t)([], [s]), `"${t}" finds "${s}"`);
  for (const t of ['0922 000 107', '+251 92', '0912 345 678']) assert.ok(!finder(t)([], ['0911000107']), `"${t}" is someone else`);
  // with the country code typed, the number begins so: "+251 10" is not the 10 in the middle
  assert.ok(!finder('+251 10')([], ['0911000107']));
  // words with a few digits are words: "room 911" is not a phone number
  assert.ok(!finder('room 911')([], ['0911000107']));
  // another country, written the local way or with its code
  assert.ok(finder('020 7946 0000')([], ['+44 20 7946 0000']));
  // words are found as before, in any text; an empty search finds everyone
  assert.ok(finder('abebe')(['Abebe Kebede', 'Pizza boxes'], []));
  assert.ok(finder('pizza')(['Abebe Kebede', 'Pizza boxes'], []));
  assert.ok(!finder('burger')(['Abebe Kebede', 'Pizza boxes'], ['0911000107']));
  assert.ok(finder('')([], []));
  // digits in a message are text, not a phone: "10000 bags" is not a number to dial
  assert.ok(!finder('0911 000 107')(['We need 0911 bags and 000 107 boxes'], []));
});

test('Buyers names the products on a packing list, so "Pizza boxes" finds them', () => {
  const lead = { id: 'a', createdAt: '2026-12-01T09:00:00Z', name: 'Abebe', company: 'Cafe Abebe', email: 'abebe@example.com', line: 'pack', product: 'Packaging', status: 'new', bundle: [{ productId: 'pk_pizza', name: 'Pizza boxes', qty: 1000 }, { productId: 'pk_burger', name: 'Burger boxes', qty: 500 }] };
  const b = summarise({ key: 'k', leads: [lead] });
  assert.deepEqual(b.products, ['Pizza boxes', 'Burger boxes']);
  const screen = fs.readFileSync(new URL('../src/scripts/team/buyers.js', import.meta.url), 'utf8');
  assert.match(screen, /const find = finder\(q\);/);
  assert.match(screen, /\.\.\.b\.products, \.\.\.\(b\.before \|\| \[\]\)\.map\(\(x\) => x\.buys\)\], b\.people\.map\(\(p\) => p\.phone\)\)/);
});

test('the inbox says where else the search found someone, with a button for each tab', () => {
  const open = { id: 'o', status: 'contacted' }, closed = { id: 'c', status: 'lost' }, mine = { id: 'm', status: 'quoted' }, other = { id: 'x', status: 'new' };
  const hit = (l) => l !== other;
  const tabs = [['unassigned', [other]], ['mine', [mine]], ['open', [other, open, mine]], ['closed', [closed]], ['all', [other, open, mine, closed]]];
  // in To accept, nothing found there: All open and Closed are named, Mine is inside All open
  assert.deepEqual(foundElsewhere(tabs, 'unassigned', [], hit), [['open', 2], ['closed', 1]]);
  // in All open, with two shown: only Closed has more
  assert.deepEqual(foundElsewhere(tabs, 'open', [open, mine], hit), [['closed', 1]]);
  // in Closed: Mine has one more, and All open the same one plus another
  assert.deepEqual(foundElsewhere(tabs, 'closed', [closed], hit), [['open', 2]]);
  assert.deepEqual(foundElsewhere([['mine', [mine]], ['closed', [closed]]], 'closed', [closed], hit), [['mine', 1]]);
  assert.deepEqual(foundElsewhere(tabs, 'all', [open, mine, closed], hit), [], 'Everything already has them all');
  const inbox = fs.readFileSync(new URL('../src/scripts/team/inbox.js', import.meta.url), 'utf8');
  assert.match(inbox, /elsewhere = q && !\(named && named\.length\) \? foundElsewhere\(tabs, f, list, hit\) : \[\];/);
  assert.match(inbox, /`Nothing here for "\$\{\$\('#inboxSearch'\)\.value\.trim\(\)\}"\. Found:`/);
  assert.match(inbox, /if \(!list\.length && also\) \{ ul\.replaceChildren\(also\); return; \}/, 'an empty tab says where they are');
  assert.match(inbox, /\}\), \.\.\.\(also \? \[also\] : \[\]\)\);/, 'under a list, "Also found"');
  assert.match(inbox, /hit = \(l\) => find\(\[l\.name, l\.company, l\.email, l\.product, l\.message, l\.assignee\?\.name, referenceOf\(l\), \.\.\.productsAsked\(l\)\], \[l\.phone\]\)/);
});
