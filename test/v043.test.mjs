// v0.4.3-alpha: Tester L63-L67 plus the orange catalog wording. FAKE data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as L from '../src/list.js';
import * as Scan from '../src/scan.js';
import { VERSION } from '../src/version.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const json = (f) => JSON.parse(read(f));
const P = (name, category, department = 'Grocery', sku = name) => ({ name, category, department, sku });

test('version 0.4.3-alpha in version.js, package.json and the CHANGELOG (alpha)', () => {
  assert.match(VERSION, /^0\.[45]\.\d+-alpha$/);   // exact version is checked in v044.test.mjs onwards
  assert.equal(json('package.json').version, VERSION);
  assert.match(read('CHANGELOG.md'), /## \[0\.4\.3-alpha\] - \d{4}-\d{2}-\d{2} \(alpha\)/);
});

// ---- L65: residual matching (still keep L61/L62 required cases) ----
const L65 = [
  // false positives from Gate 9c45606: must now reject
  ['sauce', P('Wegmans Apple Sauce', 'Sauces', 'Grocery'), false],
  ['chicken', P('Wegmans Popcorn Chicken', 'Prepared Foods', 'Deli'), false],
  // misses: must now prompt
  ['cream', P('Wegmans Sour Cream', 'Sour Cream', 'Dairy'), true],
  ['cream', P('Wegmans Whipped Cream', 'Cream', 'Dairy'), true],
  ['cheese', P('Wegmans Cottage Cheese', 'Cottage Cheese', 'Dairy'), true],
  ['butter', P('Wegmans Whipped Butter', 'Butter', 'Dairy'), true],
  // category is a parent, but the name itself is the typed food
  ['linguine', P('Barilla Classic Linguine', 'Pasta', 'Grocery'), true],
  ['cola', P('Coca-Cola Cola', 'Soda', 'Grocery'), true],
  // garlic prefix still rejects, even when the category is a parent (Seasoning) or the head (Salt)
  ['salt', P('Wegmans Garlic Salt', 'Seasoning', 'Grocery'), false],
  ['salt', P('Wegmans Garlic Salt', 'Salt', 'Grocery'), false],
  // L61 / L62 still hold
  ['juice', P('Wegmans Apple Juice', 'Juice', 'Grocery'), true],
  ['juice', P('Wegmans Orange Juice', 'Juice', 'Grocery'), true],
  ['bread', P('Wegmans Banana Bread', 'Bread', 'Bakery'), false],
  ['bread', P('Wegmans Sandwich Bread', 'Bread', 'Bakery'), true],
  ['butter', P('Wegmans Creamy Peanut Butter', 'Peanut Butter', 'Grocery'), false],
  ['cream', P('Wegmans Vanilla Ice Cream', 'Ice Cream', 'Frozen'), false],
  ['cream', P('Wegmans Heavy Cream', 'Cream', 'Dairy'), true],
  ['milk', P('Wegmans Almond Milk', 'Milk Alternatives', 'Dairy'), false],
  ['milk', P('Wegmans Vitamin D Whole Milk', 'Milk', 'Dairy'), true],
  ['cheese', P('Wegmans Cream Cheese', 'Cream Cheese', 'Dairy'), false],
  ['pasta', P('Barilla Classic Linguine', 'Pasta', 'Grocery'), true],
];

test('L65: typed-line matching (false positives closed, misses restored, L62 still holds)', () => {
  for (const [line, product, want] of L65) {
    assert.equal(Scan.typedLineMatches({ name: line }, product), want, `${line} ${want ? '~' : '!~'} ${product.name} (${product.category})`);
  }
});

// ---- L63: similarLine also considers a checked similar line; open lines still win ----
test('L63: a checked similar line is offered when no open similar line exists; an open one still wins', () => {
  const pasta = P('Pasta penne', 'Pasta', 'Grocery', '70001');
  const items = [
    { id: 'open-milk', name: 'milk', qty: 1, unit: '', notes: '', storeId: '', checked: false },
    { id: 'done-pasta', name: 'pasta', qty: 3, unit: '', notes: 'penne', storeId: '', checked: true },
  ];
  assert.equal(Scan.similarLine(items, pasta)?.id, 'done-pasta', 'checked typed "pasta" is offered for Pasta penne');
  const both = [...items, { id: 'open-pasta', name: 'pasta', qty: 1, unit: '', notes: '', storeId: '', checked: false }];
  assert.equal(Scan.similarLine(both, pasta)?.id, 'open-pasta', 'an open similar line is still preferred');
  const pricedOpen = P('Wegmans Italian Bread', 'Bread', 'Bakery', 'b1');
  const pricedScan = P('Wegmans Sandwich Bread', 'Bread', 'Bakery', 'b2');
  const pricedDone = [
    { id: 'done-bread', name: 'Wegmans Italian Bread', qty: 1, unit: '', notes: '', storeId: 's', checked: true, priced: { sku: 'b1' } },
  ];
  const of = (ln) => (ln.priced?.sku === 'b1' ? pricedOpen : null);
  assert.equal(Scan.similarLine(pricedDone, pricedScan, of)?.id, 'done-bread', 'a checked priced similar line is offered too');
});

// ---- L64: later bumps of the same line keep Undo back to the original checked qty ----
test('L64: after an uncheck bump, later bumps of the same line keep Undo to the original checked quantity', () => {
  const line = { id: 'm', name: 'Whole Milk', qty: 2, unit: '', checked: true };
  const b1 = Scan.scanBump(line, 'Whole Milk');
  let target = Scan.bumpUndoTarget(line, b1, null);
  assert.deepEqual(target, { id: 'm', qty: 2, checked: true });
  assert.equal(b1.toast, 'Unchecked Whole Milk, qty 3');

  const mid = { ...line, qty: 3, checked: false };
  const b2 = Scan.scanBump(mid, 'Whole Milk');
  target = Scan.bumpUndoTarget(mid, b2, target);
  assert.equal(b2.wasChecked, false);
  assert.equal(b2.undo, null, 'the per-bump undo is still only on the uncheck itself');
  assert.equal(b2.toast, 'Whole Milk: now 4 on your list');
  assert.deepEqual(target, { id: 'm', qty: 2, checked: true }, 'Undo still restores checked qty 2');

  const four = { ...mid, qty: 4 };
  const b3 = Scan.scanBump(four, 'Whole Milk');
  target = Scan.bumpUndoTarget(four, b3, target);
  assert.deepEqual(target, { id: 'm', qty: 2, checked: true });

  // applying the chain on a real list, then Undo
  let st = L.emptyState();
  st = { ...st, items: [{ ...line, storeId: 'wegmans-90' }] };
  st = L.updateItem(st, 'm', b1.patch);
  st = L.updateItem(st, 'm', b2.patch);
  st = L.updateItem(st, 'm', b3.patch);
  assert.equal(st.items[0].qty, 5);
  assert.equal(st.items[0].checked, false);
  st = L.updateItem(st, 'm', { qty: target.qty, checked: target.checked });
  assert.equal(st.items[0].qty, 2);
  assert.equal(st.items[0].checked, true);

  // a bump of a different line clears the target
  const other = { id: 'e', name: 'Eggs', qty: 1, unit: '', checked: false };
  const bo = Scan.scanBump(other);
  assert.equal(Scan.bumpUndoTarget(other, bo, target), null);
});

// ---- L66: leaving green always updates the (aria-live) hint ----
function clock() {
  let t = 0; let id = 0; const timers = new Map();
  return {
    now: () => t,
    advance(ms) {
      t += ms;
      for (const [k, x] of [...timers]) {
        if (x.at <= t) { timers.delete(k); x.fn(); }
      }
    },
    setTimer(fn, ms) { id += 1; timers.set(id, { fn, at: t + ms }); return id; },
    clearTimer(k) { timers.delete(k); },
    get pending() { return timers.size; },
  };
}
const MILK = '077890944271';
const UNKNOWN = '012345678905';
const G = (u) => `00${u}`;
const rd = (text, format = 'upc_a') => ({ text, format });
const catalog = { [G(MILK)]: { name: 'Whole Milk' } };
function session(extra = {}) {
  const c = clock();
  const states = [];
  const s = Scan.createScanSession({
    resolve: (g) => catalog[g] ?? null,
    onState: (st) => { states.push({ ...st }); },
    now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer, ...extra,
  });
  return { s, c, states };
}

test('L66: leaving green for an unknown or changed code always updates the hint (no stale "Found <name>")', () => {
  const { s, c, states } = session();
  s.frame(rd(MILK)); s.frame(rd(MILK));
  assert.equal(s.state, 'green'); assert.equal(s.hint, 'Found Whole Milk');
  s.frame(rd(UNKNOWN)); s.frame(rd(UNKNOWN));
  assert.equal(s.state, 'orange');
  assert.equal(s.hint, Scan.notInCatalogHint(), 'hint is the orange text, not "Found Whole Milk"');
  assert.ok(!s.hint.startsWith('Found'), 'aria-live text must not still name the previous item');
  // even within the 5 s cooldown, a later leave-green must update again
  s.frame(rd(MILK)); s.frame(rd(MILK));
  assert.equal(s.state, 'green'); assert.equal(s.hint, 'Found Whole Milk');
  c.advance(200);
  s.frame(rd(UNKNOWN)); s.frame(rd(UNKNOWN));
  assert.equal(s.state, 'orange');
  assert.equal(s.hint, Scan.notInCatalogHint(), 'leaving green always sets the hint, even inside the cooldown');
  // dedupe of the same orange text still holds when we were already orange (not leaving green)
  c.advance(1000);
  assert.equal(s.state, 'red');
  s.frame(rd(UNKNOWN)); s.frame(rd(UNKNOWN));
  assert.equal(s.state, 'orange');
  assert.equal(s.hint, Scan.HOLD_HINT, 'same orange text within the cooldown is still not re-announced from red');
  assert.ok(states.some((st) => st.state === 'green' && st.hint === 'Found Whole Milk'));
});

test('orange wording: unknown codes do not name a store and point the user to type a name, not "try again"', () => {
  assert.equal(Scan.notInCatalogHint(), 'Not in the online catalog. Close and type a name');
  assert.equal(Scan.UNKNOWN_CODE, 'Not in the online catalog');
  assert.doesNotMatch(Scan.notInCatalogHint(), /Wegmans|try again/i);
  assert.doesNotMatch(Scan.UNKNOWN_CODE, /Wegmans|try again/i);
});

// ---- L67: Enter/Space on the open sheet while green accepts; Close is not activated ----
test('L67: the scan sheet handles Enter and Space while green; no new buttons or inputs', () => {
  const app = read('src/app.js');
  const html = read('index.html');
  assert.match(app, /keydown[\s\S]{0,400}Enter[\s\S]{0,80}['"] ['"][\s\S]{0,200}scanSession\?\.state !== 'green'[\s\S]{0,200}scanSession\.accept\(\)/);
  assert.match(app, /addEventListener\('keydown',[\s\S]{0,400}true\)/, 'capture so Close does not take Enter while green');
  const sheet = html.slice(html.indexOf('id="scan-sheet"'), html.indexOf('</dialog>', html.indexOf('id="scan-sheet"')));
  assert.doesNotMatch(sheet, /<input/, 'no typed barcode field');
  assert.equal((html.match(/id="scan-btn"/g) || []).length, 1);
  assert.equal((html.match(/id="scan-fab"/g) || []).length, 1);
  assert.doesNotMatch(html, /id="scan-accept"/);
});

test('L63/L64 wiring: replaceLine unchecks; bumpLine keeps bumpUndo across later scans of the same line', () => {
  const app = read('src/app.js');
  assert.match(app, /checked: false/);
  assert.match(app, /bumpUndoTarget/);
  assert.match(app, /let bumpUndo = null/);
});

test('CSP is unchanged; shopsmartr:v1 has no new fields', () => {
  const html = read('index.html');
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.equal(csp, "default-src 'self'; script-src 'self' 'sha256-06qbX/Zv2aDkgWBGgndVEBg8q/SCqI4HwrUdFMgq1Ls=' 'sha256-9qxW81StKZumPLf9BKkJyJlwEvDhbYnIcHb+1j26bk8=' 'sha256-jb5raWqqftkHAjFDFUk/eOuRPpS0k0z+XJycEzKW+qQ='; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://images.wegmans.com https:; font-src 'self'; connect-src 'self' https://recipe-link-fetch.tommyjarvis.workers.dev; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'");
  const storage = read('src/storage.js');
  assert.match(storage, /shopsmartr:v1/);
  assert.doesNotMatch(read('src/scan.js'), /STORAGE_KEY|'shopsmartr:v1'/);
});
