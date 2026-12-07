// v0.4.0-alpha: barcode scan (Scan button next to Add). FAKE data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as L from '../src/list.js';
import * as C from '../src/catalog.js';
import * as S from '../src/storage.js';
import * as B from '../src/backup.js';
import * as Scan from '../src/scan.js';
import * as Z from '../src/vendor/zxing-upcean.js';
import { toGray, cameraError, nativeDetector, releaseCamera, watchPageLeave } from '../src/scanner.js';
import { render } from './helpers/barcode.mjs';
import { VERSION } from '../src/version.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const json = (f) => JSON.parse(read(f));

// GTIN-14 of a 12-digit UPC-A / 13-digit EAN-13 body + its check digit
const upcA = (b11) => `${b11}${Scan.checkDigit(b11)}`;
const MILK = upcA('07789094427');          // 077890944271
const MILK2 = upcA('07798051924');         // a second code on the same product
const EGGS = upcA('07789055474');
const BANANA_W = '00204011000008';         // random-weight code as Wegmans stores it (price digits 0)
const BANANA_W_EAN = '02004011000002';
const CHIPS = upcA('07789045794');

const row = (sku, name, o = {}) => ({ chain: 'wegmans', storeId: '90', sku, name, price: 2.99, department: 'Dairy', category: 'Milk', aisle: 'Dairy 6', size: '1 gallon', unit: 'gal', unitPriceText: '$2.99/gallon', unitPrice: 2.99, soldByWeight: false, ...o });
// three feed shapes for the same products: (1) only `upc` (feeds before 0.6.0), (2) `upcs` on every item (0.6.0),
// (3) `upcs` only when there is more than one code
const items = (variant) => {
  const u = (codes) => (variant === 1 ? { upc: `00${codes[0]}` } : variant === 2 || codes.length > 1 ? { upc: `00${codes[0]}`, upcs: codes.map((c) => `00${c}`) } : { upc: `00${codes[0]}` });
  return [
    row('94427', 'Wegmans Vitamin D Whole Milk', u([MILK, MILK2])),
    row('93992', 'Wegmans 1% Low Fat Milk', u([upcA('07789093992')])),
    row('55474', 'Wegmans Large Brown Eggs', { ...u([EGGS]), category: 'Eggs' }),
    row('92685', 'Bananas, Sold by the Each', { upc: BANANA_W, ...(variant === 1 ? {} : { upcs: [BANANA_W, BANANA_W_EAN, '00000000040112'] }), department: 'Produce', category: 'Bananas', aisle: 'Produce', price: 0.19, soldByWeight: true, approxWeightLb: 0.4, unitPrice: 0.49, unitPriceText: '$0.49/lb.', unit: 'lb' }),
    row('52232', 'Wegmans BBQ Potato Chips', { ...u([CHIPS]), department: 'Grocery', category: 'Potato Chips', aisle: 'Aisle 9' }),
    row('11111', 'Wegmans Onions, Yellow', { department: 'Produce', category: 'Vegetables' }),   // no barcode at all
  ];
};
const docOf = (variant) => ({ schema: 'shopsmartr.prices/2', asOf: '2026-12-03T00:00:00Z', stores: [{ chain: 'wegmans', storeId: '90', name: 'Fake 90' }], items: items(variant) });
const cat = C.normalizeDoc(docOf(2));

test('version 0.4.x-alpha in version.js, package.json and a 0.4.0-alpha CHANGELOG section (or later)', () => {
  assert.match(VERSION, /^0\.[45]\.\d+-alpha(\.\d+)?$/);
  assert.equal(json('package.json').version, VERSION);
  assert.match(read('CHANGELOG.md'), /## \[0\.4\.0-alpha\]/);   // exact version is checked in v041.test.mjs
});

test('scan codes normalize to GTIN-14: UPC-A, EAN-13, EAN-8, UPC-E (8/7/6 digits); bad codes are refused', () => {
  assert.equal(Scan.normalizeScan('077890944271'), '00077890944271');
  assert.equal(Scan.normalizeScan('4006381333931'), '04006381333931');
  assert.equal(Scan.normalizeScan('96385074'), '00000096385074');
  for (const v of ['04252614', '0425261', '425261']) assert.equal(Scan.normalizeScan(v, 'upc_e'), '00042100005264', v);
  assert.equal(Scan.normalizeScan('04252614', 'UPC_E'), '00042100005264');
  assert.equal(Scan.normalizeScan('077890944272'), null, 'wrong check digit');
  assert.equal(Scan.normalizeScan('https://example.com'), null);
  assert.equal(Scan.normalizeScan('12345'), null);
  assert.equal(Scan.normalizeScan(' 0778 9094 4271 '), '00077890944271', 'spaces ignored');
});

test('UPC-E expansion covers all five layouts', () => {
  assert.equal(Scan.expandUpcE('01234505'), '012000003455'.slice(0, 11) + '5');   // d6 0-2: 12 0 0000 345
  assert.equal(Scan.expandUpcE('01234531').slice(0, 11), '01230000045');           // d6 3
  assert.equal(Scan.expandUpcE('01234547').slice(0, 11), '01234000005');           // d6 4
  assert.equal(Scan.expandUpcE('01234558').slice(0, 11), '01234500005');           // d6 5-9
  assert.equal(Scan.expandUpcE('21234558'), null, 'number system must be 0 or 1');
});

test('random-weight labels fold to the 2+item-number key (UPC-A and EAN-13 forms alike)', () => {
  assert.equal(Scan.weightKey(BANANA_W), '204011');
  assert.equal(Scan.weightKey(BANANA_W_EAN), '204011');
  assert.equal(Scan.weightKey('00294011000009'), '294011');
  assert.equal(Scan.weightKey(`00${MILK}`), null);
  const label = Scan.normalizeScan(upcA('20401100123'));   // the same item number with a price in the label
  assert.equal(Scan.weightKey(label), '204011');
});

test('feeds with only upc, with upcs on every item, and with upcs only when >1 all scan the same', () => {
  for (const v of [1, 2, 3]) {
    const c = C.normalizeDoc(docOf(v));
    assert.equal(c.n, 6);
    const f = (g) => Scan.findProduct(c, g, 'wegmans:90')?.item.sku ?? null;
    assert.equal(f(`00${MILK}`), '94427', `variant ${v}: milk`);
    assert.equal(f(`00${MILK2}`), v === 1 ? null : '94427', `variant ${v}: second code (absent from a upc-only feed)`);
    assert.equal(f(`00${EGGS}`), '55474');
    assert.equal(f(`00${CHIPS}`), '52232');
    assert.equal(f(Scan.normalizeScan(upcA('20401100123'))), '92685', `variant ${v}: weighted label by prefix`);
    assert.equal(f('00012345678905'), null);
  }
  assert.deepEqual(C.upcsOf({ upc: '077890944271' }), ['00077890944271']);
  assert.deepEqual(C.upcsOf({ upc: '00077890944271', upcs: [] }), ['00077890944271'], 'empty upcs falls back to upc');
  assert.deepEqual(C.upcsOf({ upcs: ['00077890944271', '077890944271', 'x', 12, '96385074'] }), ['00077890944271', '00000096385074']);
  assert.deepEqual(C.upcsOf({}), []);
  assert.equal(cat.cols.upc[5], null, 'a row without codes');
  assert.equal(Scan.findProduct(cat, `00${MILK}`, 'wegmans:4'), null, 'another store key never matches');
});

test('the UPC index is built lazily, once per catalog', () => {
  const c = C.normalizeDoc(docOf(2));
  const a = Scan.upcIndex(c); const b = Scan.upcIndex(c);
  assert.equal(a, b);
  assert.ok(a.exact.size >= 7 && a.weight.has('204011'));
});

test('vendored ZXing (UPC-A, UPC-E, EAN-13, EAN-8) decodes drawn barcodes; scanner helpers', () => {
  const reader = new Z.MultiFormatUPCEANReader(new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E, Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8]]]));
  for (const [code, type, want] of [[MILK, 'upca', `00${MILK}`], ['4006381333931', 'ean13', '04006381333931'], ['96385074', 'ean8', '00000096385074'], ['04252614', 'upce', '00042100005264']]) {
    const im = render(code, { type });
    const r = reader.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.RGBLuminanceSource(im.gray, im.width, im.height))));
    assert.equal(Scan.normalizeScan(r.getText(), Z.BarcodeFormat[r.getBarcodeFormat()]), want, type);
  }
  assert.deepEqual([...toGray(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]), 2)], [255, 0]);
  assert.equal(cameraError({ name: 'NotAllowedError' }), 'Allow camera access to scan');
  assert.equal(cameraError({ name: 'NotFoundError' }), 'No camera found');
  const vendor = read('src/vendor/zxing-upcean.js');
  assert.doesNotMatch(vendor, /\beval\(|new Function|WebAssembly|new Worker|importScripts|fetch\(/, 'plain JS only');
  assert.match(read('src/vendor/LICENSE-zxing.txt'), /Apache License/);
  assert.ok(vendor.length < 80000, `vendor is ${vendor.length} bytes`);
});

test('native BarcodeDetector is used only when it reads EAN/UPC', async () => {
  assert.equal(await nativeDetector({}), null);
  const mk = (formats) => ({ BarcodeDetector: class { static async getSupportedFormats() { return formats; } constructor(o) { this.o = o; } } });
  assert.equal(await nativeDetector(mk(['qr_code'])), null);
  const d = await nativeDetector(mk(['qr_code', 'ean_13', 'upc_a', 'upc_e']));
  assert.deepEqual(d.o.formats, ['ean_13', 'upc_a', 'upc_e']);
});

// ---- the list side ----
const P = (name, category, department = 'Dairy', sku = name) => ({ name, category, department, sku });
test('replace prompt: typed lines match what they name, and unrelated items never do', () => {
  const yes = [['milk', P('Wegmans Vitamin D Whole Milk', 'Milk')], ['bananas', P('Bananas, Sold by the Each', 'Bananas', 'Produce')],
    ['banana', P('Bananas, Sold by the Each', 'Bananas', 'Produce')], ['cheddar cheese', P('Wegmans Sharp Cheddar Shredded Cheese', 'Shredded Cheese')],
    ['peanut butter', P('Wegmans Creamy Peanut Butter', 'Peanut Butter', 'Grocery')], ['gallon milk', P('Wegmans 1% Low Fat Milk', 'Milk')],
    ['eggs', P('Wegmans Large Brown Eggs', 'Eggs')], ['chips', P('Wegmans BBQ Potato Chips', 'Potato Chips', 'Grocery')], ['berries', P('Wegmans Mixed Berry Medley', 'Berries', 'Produce')],
    ['bread', P('Wegmans Sandwich Bread', 'Bread', 'Bakery')], ['bread', P('Wegmans Italian Bread', 'Bread', 'Bakery')],
    ['cream', P('Wegmans Heavy Cream', 'Cream')], ['banana bread', P('Wegmans Banana Bread', 'Bread', 'Bakery')]];
  for (const [l, p] of yes) assert.equal(Scan.typedLineMatches({ name: l }, p), true, `${l} ~ ${p.name}`);
  const no = [['apple', P('Wegmans Apple Juice', 'Juice', 'Grocery')], ['chips', P('Wegmans Chocolate Chip Cookies', 'Cookies', 'Bakery')],
    ['butter', P('Wegmans Creamy Peanut Butter', 'Peanut Butter', 'Grocery')], ['milk', P('Milk Chocolate Bar', 'Candy', 'Grocery')],
    ['eggs', P('Wegmans Egg Noodles', 'Pasta', 'Grocery')], ['cream', P('Wegmans Vanilla Ice Cream', 'Ice Cream', 'Frozen')],
    ['milk', P('Wegmans Almond Milk', 'Milk Alternatives')], ['birthday candles', P('Wegmans Vitamin D Whole Milk', 'Milk')],
    ['bread', P('Wegmans Italian Bread Crumbs', 'Bread Crumbs', 'Grocery')], ['bread', P('Wegmans Banana Bread', 'Bread', 'Bakery')],
    ['bread', P('Wegmans Pumpkin Bread', 'Bread', 'Bakery')], ['cake', P('Wegmans Carrot Cake', 'Cakes', 'Bakery')],
    ['cheese', P('Wegmans Cream Cheese', 'Cream Cheese')],
    ['paper plates', P('Wegmans Paper Towels', 'Paper Towels', 'Household')], ['milk', P('Wegmans Large Brown Eggs', 'Eggs')],
    ['orange juice', P('Wegmans Orange Marmalade', 'Jams', 'Grocery')], ['', P('Milk', 'Milk')], ['2', P('Milk', 'Milk')]];
  for (const [l, p] of no) assert.equal(Scan.typedLineMatches({ name: l }, p), false, `${l} !~ ${p.name}`);
});

test('replace prompt: priced lines match only the same category with a shared head word', () => {
  assert.equal(Scan.pricedLineMatches(P('Wegmans 1% Low Fat Milk', 'Milk', 'Dairy', '93992'), P('Wegmans Vitamin D Whole Milk', 'Milk', 'Dairy', '94427')), true);
  assert.equal(Scan.pricedLineMatches(P('Wegmans Onions, Yellow', 'Vegetables', 'Produce', '1'), P('Wegmans Russet Potatoes', 'Vegetables', 'Produce', '2')), false);
  assert.equal(Scan.pricedLineMatches(P('Wegmans Whole Milk', 'Milk', 'Dairy', '1'), P('Wegmans Large Brown Eggs', 'Eggs', 'Dairy', '2')), false);
  assert.equal(Scan.pricedLineMatches(P('Wegmans Whole Milk', 'Milk', 'Dairy', '1'), P('Wegmans Whole Milk', 'Milk', 'Dairy', '1')), false, 'same SKU is a bump, not a replace');
  assert.equal(Scan.pricedLineMatches(null, P('x', 'Milk')), false);
});

const priced = (sku) => { const i = C.skuIndex(cat, 'wegmans:90').get(sku); return C.pricedFields(cat, C.getItem(cat, i), { 'wegmans-90': {} }); };
test('similarLine / sameProductLine pick the right line (open lines; typed before priced)', () => {
  const milkP = priced('93992');
  const items2 = [
    { id: 'a', name: 'birthday candles', qty: 1, unit: '', notes: '', storeId: '', checked: false },
    { id: 'b', name: 'Wegmans 1% Low Fat Milk', qty: 2, unit: '', notes: '', storeId: milkP.storeId, priced: milkP.priced, checked: false },
    { id: 'c', name: 'milk', qty: 1, unit: 'gal', notes: '', storeId: '', checked: false },
    { id: 'd', name: 'eggs', qty: 1, unit: '', notes: '', storeId: '', checked: true },
  ];
  const whole = C.getItem(cat, C.skuIndex(cat, 'wegmans:90').get('94427'));
  const productOf = (ln) => C.getItem(cat, C.skuIndex(cat, 'wegmans:90').get(ln.priced.sku));
  assert.equal(Scan.similarLine(items2, whole, productOf)?.id, 'c', 'typed "milk" first');
  assert.equal(Scan.similarLine(items2.filter((x) => x.id !== 'c'), whole, productOf)?.id, 'b', 'then the other milk');
  const eggs = C.getItem(cat, C.skuIndex(cat, 'wegmans:90').get('55474'));
  assert.equal(Scan.similarLine(items2, eggs, productOf)?.id, 'd', 'L63: a checked typed line is offered when no open similar line exists');
  const chips = C.getItem(cat, C.skuIndex(cat, 'wegmans:90').get('52232'));
  assert.equal(Scan.similarLine(items2, chips, productOf), null, 'nothing like chips');
  assert.equal(Scan.sameProductLine(items2, { sku: '93992', chain: 'wegmans', storeNo: '90', storeKey: 'wegmans:90' })?.id, 'b');
  assert.equal(Scan.sameProductLine(items2, { sku: '93992', chain: 'wegmans', storeNo: '4', storeKey: 'wegmans:4' }), null, 'other store');
  const flagged = [{ id: 'n', name: 'Brie', qty: 1, unit: '', notes: '', storeId: 'wegmans-4', checked: false, noMatch: { storeKey: 'wegmans:4', sku: '555', chain: 'wegmans', storeNo: '4' } }];
  assert.equal(Scan.sameProductLine(flagged, { sku: '555', chain: 'wegmans', storeNo: '4', storeKey: 'wegmans:4' })?.id, 'n', 'a flagged line is bumped too');
});

test('compact lookup for another store names a product without keeping its prices', () => {
  const look = Scan.compactLookup(C.normalizeDoc(docOf(3)));
  assert.deepEqual(look.find(`00${MILK2}`), { sku: '94427', name: 'Wegmans Vitamin D Whole Milk', category: 'Milk', department: 'Dairy', chain: 'wegmans', storeNo: '90', how: 'exact' });
  assert.equal(look.find(Scan.normalizeScan(upcA('20401100123'))).how, 'weight');
  assert.equal(look.find('00012345678905'), null);
  assert.equal(Scan.prettyCode(`00${MILK}`), '0 77890 94427 1');
});

test('storage stays shopsmartr:v1; old saves load unchanged; scanned lines survive save + backup', () => {
  const old = read('test/fixtures/save-v026.json');
  const st = S.deserialize(old);
  assert.equal(JSON.stringify(JSON.parse(S.serialize(st)).items), JSON.stringify(JSON.parse(old).items), 'byte-identical items');
  const f = priced('94427');
  let s2 = L.addItem(st, { name: 'Wegmans Vitamin D Whole Milk', qty: 1, storeId: f.storeId, priced: f.priced });
  s2 = L.addItem(s2, { name: 'Brie wedge', qty: 1, storeId: 'wegmans-4', noMatch: { storeKey: 'wegmans:4', storeNo: '4', chain: 'wegmans', store: 'Wegmans Fairport Rd.', sku: '55555', was: null } });
  const back = S.deserialize(S.serialize(s2));
  assert.deepEqual(back.items, s2.items);
  const bk = B.parseBackup(B.backupJSON(B.makeBackup({ state: s2, appVersion: VERSION })));
  assert.equal(bk.ok, true); assert.deepEqual(bk.backup.state.items, s2.items);
  assert.equal(S.STORAGE_KEY, 'shopsmartr:v1');
});

test('Scan UI: one Scan button by Add (desktop) and one beside Add item (phone); no manual code entry; torch only in the camera view', () => {
  const html = read('index.html');
  assert.match(html, /<button type="submit" class="btn btn-primary btn-sm">Add<\/button>\s*<button type="button" class="btn btn-secondary btn-sm scan-btn" id="scan-btn" data-needs-feed hidden>Scan<\/button>/);
  assert.match(html, /id="fab"[^>]*>.*Add item<\/button>\s*<button type="button" class="fab fab-scan" id="scan-fab" data-needs-feed hidden>Scan<\/button>/);
  const sheet = html.slice(html.indexOf('id="scan-sheet"'), html.indexOf('</dialog>', html.indexOf('id="scan-sheet"')));
  assert.doesNotMatch(sheet, /<input/, 'no typed barcode field');
  assert.match(sheet, /id="scan-torch"[^>]*hidden/);
  assert.doesNotMatch(html.replace(sheet, ''), /scan-torch/);
  assert.equal(Scan.SCAN_LOCKED, 'Unlock prices to scan');
  assert.equal(Scan.UNKNOWN_CODE, 'Not in the online catalog');
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /script-src 'self' /); assert.match(csp, /worker-src 'self';/);
  assert.doesNotMatch(csp, /wasm-unsafe-eval|unsafe-eval/, 'CSP: no wasm, no eval');
  assert.match(csp, /worker-src 'self'; manifest-src/, 'CSP: no blob workers');
  assert.equal(csp, "default-src 'self'; script-src 'self' 'sha256-06qbX/Zv2aDkgWBGgndVEBg8q/SCqI4HwrUdFMgq1Ls=' 'sha256-9qxW81StKZumPLf9BKkJyJlwEvDhbYnIcHb+1j26bk8=' 'sha256-jb5raWqqftkHAjFDFUk/eOuRPpS0k0z+XJycEzKW+qQ='; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://images.wegmans.com https:; font-src 'self'; connect-src 'self' https://recipe-link-fetch.tommyjarvis.workers.dev; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'", 'CSP exactly as in 0.3.0');
});

test('M12: releaseCamera turns the torch off and ends every track', async () => {
  const states = [];
  const track = {
    getCapabilities: () => ({ torch: true }),
    applyConstraints: async (c) => { states.push(['torch', c.advanced[0].torch]); },
    stop: () => { states.push(['stop']); },
  };
  const stream = { getTracks: () => [track] };
  const video = { srcObject: stream };
  releaseCamera(stream, video);
  await Promise.resolve();   // allow the fire-and-forget applyConstraints to run
  assert.deepEqual(states[0], ['torch', false], 'torch off first');
  assert.deepEqual(states[1], ['stop']);
  assert.equal(video.srcObject, null);
  releaseCamera(stream, video);   // a second call must not throw
  const quiet = [];
  const noTorch = { getCapabilities: () => ({}), applyConstraints: async () => { quiet.push('called'); }, stop: () => {} };
  releaseCamera({ getTracks: () => [noTorch] }, {});
  await Promise.resolve();
  assert.deepEqual(quiet, [], 'no applyConstraints when the camera has no torch (avoids OverconstrainedError)');
});

test('M12: watchPageLeave stops on hidden / pagehide, not when visible, and unsubscribe does not leak', () => {
  const vis = []; const hide = [];
  const listeners = { document: {}, window: {} };
  const target = {
    document: {
      hidden: false,
      addEventListener: (t, fn) => { listeners.document[t] = fn; vis.push('add'); },
      removeEventListener: (t, fn) => { if (listeners.document[t] === fn) delete listeners.document[t]; vis.push('remove'); },
    },
    window: {
      addEventListener: (t, fn) => { listeners.window[t] = fn; hide.push('add'); },
      removeEventListener: (t, fn) => { if (listeners.window[t] === fn) delete listeners.window[t]; hide.push('remove'); },
    },
  };
  let n = 0;
  const un = watchPageLeave(() => { n += 1; }, target);
  target.document.hidden = false; listeners.document.visibilitychange();
  assert.equal(n, 0, 'visible does not stop');
  target.document.hidden = true; listeners.document.visibilitychange();
  assert.equal(n, 1, 'hidden stops');
  listeners.window.pagehide();
  assert.equal(n, 2, 'pagehide stops');
  un();
  assert.deepEqual(vis, ['add', 'remove']);
  assert.deepEqual(hide, ['add', 'remove']);
  target.document.hidden = true; listeners.document.visibilitychange?.();
  listeners.window.pagehide?.();
  assert.equal(n, 2, 'after unsubscribe, events do not stop again');
});

test('M12: the app closes the scan sheet on visibilitychange, pagehide and hash change; listeners are bound once', () => {
  const app = read('src/app.js');
  assert.match(app, /function abandonScan\(/);
  assert.match(app, /abandonScan\(\);\s+\/\/ M12/);
  assert.match(app, /document\.addEventListener\('visibilitychange', \(\) => \{ if \(document\.hidden\) abandonScan\(\); \}\);/);
  assert.match(app, /window\.addEventListener\('pagehide', abandonScan\);/);
  assert.equal([...app.matchAll(/addEventListener\('visibilitychange'/g)].length, 1, 'visibility listener bound once in the app');
  assert.equal([...app.matchAll(/addEventListener\('pagehide'/g)].length, 1, 'pagehide listener bound once in the app');
  const scan = read('src/scanner.js');
  assert.match(scan, /releaseCamera\(stream, video\)/);
  assert.match(scan, /unwatch = watchPageLeave\(stop\)/);
  assert.match(scan, /unwatch\?\.\(\); unwatch = null/);
});
