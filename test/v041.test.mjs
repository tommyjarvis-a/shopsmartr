// v0.4.1-alpha: uncheck + bump a checked line on an exact scan; L62 replace-prompt matching. FAKE data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as L from '../src/list.js';
import * as S from '../src/storage.js';
import * as Scan from '../src/scan.js';
import { VERSION } from '../src/version.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const json = (f) => JSON.parse(read(f));
const P = (name, category, department = 'Dairy', sku = name) => ({ name, category, department, sku });

test('version 0.4.x-alpha in version.js, package.json and a 0.4.1-alpha CHANGELOG section (or later)', () => {
  assert.match(VERSION, /^0\.[45]\.\d+-alpha(\.\d+)?$/);   // exact version is checked in v042.test.mjs
  assert.equal(json('package.json').version, VERSION);
  assert.match(read('CHANGELOG.md'), /## \[0\.4\.1-alpha\]/);
  assert.match(read('CHANGELOG.md'), /\(alpha\)/);
});

// ---- L62: table-driven typed-line and priced-line matching (both directions) ----
const TYPED = [
  // must match (prompt to replace)
  ['juice', P('Wegmans Apple Juice', 'Juice', 'Grocery'), true],
  ['juice', P('Wegmans Orange Juice', 'Juice', 'Grocery'), true],
  ['oil', P('Wegmans Vegetable Oil', 'Oil', 'Grocery'), true],
  ['eggs', P('Wegmans Extra Large Eggs', 'Eggs'), true],
  ['milk', P('Wegmans Lactose Free Milk', 'Milk'), true],
  ['milk', P('Horizon Organic Whole Milk', 'Milk'), true],
  ['juice', P('Tropicana Orange Juice', 'Juice', 'Grocery'), true],
  ['milk', P('Wegmans Vitamin D Whole Milk', 'Milk'), true],
  ['bread', P('Wegmans Sandwich Bread', 'Bread', 'Bakery'), true],
  ['bread', P('Wegmans Italian Bread', 'Bread', 'Bakery'), true],
  ['cream', P('Wegmans Heavy Cream', 'Cream'), true],
  ['banana bread', P('Wegmans Banana Bread', 'Bread', 'Bakery'), true],
  ['peanut butter', P('Wegmans Creamy Peanut Butter', 'Peanut Butter', 'Grocery'), true],
  // must still reject
  ['bread', P('Wegmans Banana Bread', 'Bread', 'Bakery'), false],
  ['bread', P('Wegmans Pumpkin Bread', 'Bread', 'Bakery'), false],
  ['cake', P('Wegmans Carrot Cake', 'Cakes', 'Bakery'), false],
  ['butter', P('Wegmans Creamy Peanut Butter', 'Peanut Butter', 'Grocery'), false],
  ['cream', P('Wegmans Vanilla Ice Cream', 'Ice Cream', 'Frozen'), false],
  ['milk', P('Wegmans Almond Milk', 'Milk Alternatives'), false],
  ['milk', P('Milk Chocolate Bar', 'Candy', 'Grocery'), false],
  ['bread', P('Wegmans Italian Bread Crumbs', 'Bread Crumbs', 'Grocery'), false],
  ['chips', P('Wegmans Chocolate Chip Cookies', 'Cookies', 'Bakery'), false],
  ['apple', P('Wegmans Apple Juice', 'Juice', 'Grocery'), false],
  ['cheese', P('Wegmans Cream Cheese', 'Cream Cheese'), false],
];

test('L62: typed lines, table-driven, both directions (match and reject)', () => {
  for (const [line, product, want] of TYPED) {
    assert.equal(Scan.typedLineMatches({ name: line }, product), want, `${line} ${want ? '~' : '!~'} ${product.name} (${product.category})`);
  }
});

const PRICED = [
  [P('Wegmans 1% Low Fat Milk', 'Milk', 'Dairy', '93992'), P('Wegmans Vitamin D Whole Milk', 'Milk', 'Dairy', '94427'), true],
  [P('Wegmans Sandwich Bread', 'Bread', 'Bakery', 's1'), P('Wegmans Italian Bread', 'Bread', 'Bakery', 's2'), true],
  [P('Wegmans Apple Juice', 'Juice', 'Grocery', 'j1'), P('Wegmans Orange Juice', 'Juice', 'Grocery', 'j2'), true],
  [P('Wegmans Sandwich Bread', 'Bread', 'Bakery', 's1'), P('Wegmans Banana Bread', 'Bread', 'Bakery', 's3'), false],
  [P('Wegmans Italian Bread', 'Bread', 'Bakery', 's2'), P('Wegmans Pumpkin Bread', 'Bread', 'Bakery', 's4'), false],
  [P('Wegmans Banana Bread', 'Bread', 'Bakery', 's3'), P('Wegmans Pumpkin Bread', 'Bread', 'Bakery', 's4'), false],
  [P('Wegmans Onions, Yellow', 'Vegetables', 'Produce', '1'), P('Wegmans Russet Potatoes', 'Vegetables', 'Produce', '2'), false],
  [P('Wegmans Whole Milk', 'Milk', 'Dairy', '1'), P('Wegmans Large Brown Eggs', 'Eggs', 'Dairy', '2'), false],
  [P('Wegmans Whole Milk', 'Milk', 'Dairy', '1'), P('Wegmans Whole Milk', 'Milk', 'Dairy', '1'), false],
];

test('L62: priced lines, table-driven, both directions (including Sandwich Bread vs Banana Bread)', () => {
  for (const [a, b, want] of PRICED) {
    assert.equal(Scan.pricedLineMatches(a, b), want, `${a.name} vs ${b.name} (forward)`);
    if (a.sku !== b.sku) assert.equal(Scan.pricedLineMatches(b, a), want, `${b.name} vs ${a.name} (reverse)`);
  }
  assert.equal(Scan.pricedLineMatches(null, P('x', 'Milk')), false);
});

test('exact-product scan of a checked line unchecks it and bumps qty; Undo restores both; open lines only bump', () => {
  const open = { id: 'a', name: 'Wegmans Vitamin D Whole Milk', qty: 2, unit: 'gal', checked: false };
  const b1 = Scan.scanBump(open);
  assert.deepEqual(b1.patch, { qty: 3 });
  assert.equal(b1.wasChecked, false);
  assert.equal(b1.undo, null);
  assert.equal(b1.toast, 'Wegmans Vitamin D Whole Milk: now 3 gal on your list');

  const done = { id: 'b', name: 'Wegmans Vitamin D Whole Milk', qty: 2, unit: '', checked: true, priced: { sku: '94427' } };
  const b2 = Scan.scanBump(done, 'Whole Milk');
  assert.deepEqual(b2.patch, { qty: 3, checked: false });
  assert.equal(b2.wasChecked, true);
  assert.deepEqual(b2.undo, { qty: 2, checked: true });
  assert.equal(b2.toast, 'Unchecked Whole Milk, qty 3');

  // apply + undo against a real list state (same path bumpLine uses)
  let st = L.emptyState();
  st = { ...st, items: [{ ...done, storeId: 'wegmans-90' }] };
  st = L.updateItem(st, 'b', b2.patch);
  assert.equal(st.items[0].qty, 3);
  assert.equal(st.items[0].checked, false);
  st = L.updateItem(st, 'b', b2.undo);
  assert.equal(st.items[0].qty, 2);
  assert.equal(st.items[0].checked, true);
  assert.equal(S.STORAGE_KEY, 'shopsmartr:v1');
});
