// v0.4.2-alpha: quieter, more accurate scanner. Viewfinder states, accept timer, ROI, lock feedback, Recent scans. FAKE data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../src/catalog.js';
import * as K from '../src/keys.js';
import * as Scan from '../src/scan.js';
import { VERSION } from '../src/version.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const A = (b11) => `${b11}${Scan.checkDigit(b11)}`;
const MILK = A('07789094427'); const EGGS = A('07789055474'); const UNKNOWN = A('01234567890');
const G = (u) => `00${u}`;

test('version 0.4.x-alpha in version.js, package.json and a 0.4.2-alpha CHANGELOG section (or later)', () => {
  assert.match(VERSION, /^0\.[45]\.\d+-alpha(\.\d+)?$/);   // exact version is checked in v043.test.mjs
  assert.equal(JSON.parse(read('package.json')).version, VERSION);
  assert.match(read('CHANGELOG.md'), /## \[0\.4\.2-alpha\] - \d{4}-\d{2}-\d{2} \(alpha\)/);
});

// ---- a fake clock + timers ----
function clock() {
  let t = 0; let id = 0; const timers = new Map();
  return {
    now: () => t,
    setTimer: (f, ms) => { id += 1; timers.set(id, { f, at: t + ms }); return id; },
    clearTimer: (i) => { timers.delete(i); },
    advance(ms) {
      const end = t + ms;
      for (;;) {
        let next = null;
        for (const [i, x] of timers) if (x.at <= end && (!next || x.at < next[1].at)) next = [i, x];
        if (!next) break;
        timers.delete(next[0]); t = next[1].at; next[1].f();
      }
      t = end;
    },
    get pending() { return timers.size; },
  };
}
const rd = (u, format = 'upc_a') => ({ text: u, format });
function session(opts = {}) {
  const c = clock(); const states = []; const locks = []; const accepts = [];
  const known = opts.known ?? { [G(MILK)]: { name: 'Whole Milk' }, [G(EGGS)]: { name: 'Brown Eggs' } };
  const s = Scan.createScanSession({
    resolve: opts.resolve ?? ((g) => known[g] ?? null),
    onState: (x) => states.push(x), onLock: (g) => locks.push(g), onAccept: (g, hit) => accepts.push([g, hit]),
    now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer, store: 'Wegmans', timing: opts.timing,
  });
  return { s, c, states, locks, accepts };
}

test('states: red at start; one read stays red; the same code twice + found -> green with "Found <name>"', () => {
  const { s, states, locks } = session();
  assert.equal(s.state, 'red'); assert.equal(states[0].hint, Scan.HOLD_HINT);
  s.frame(rd(MILK));
  assert.equal(s.state, 'red', 'a single read is not trusted');
  s.frame(null);
  s.frame(rd(MILK));
  assert.equal(s.state, 'green'); assert.equal(s.hint, 'Found Whole Milk'); assert.equal(s.gtin, G(MILK));
  assert.deepEqual(locks, [G(MILK)]);
  s.frame(rd(MILK)); s.frame(rd(MILK));
  assert.deepEqual(locks, [G(MILK)], 'lock feedback once per lock');
});

test('states: frames that disagree -> orange "Hold steady"; unknown code -> orange catalog hint; stays open', () => {
  const { s, accepts, c } = session();
  s.frame(rd(MILK)); s.frame(rd(EGGS));
  assert.equal(s.state, 'orange'); assert.equal(s.hint, Scan.STEADY_HINT);
  s.frame(rd(UNKNOWN)); s.frame(rd(UNKNOWN));
  assert.equal(s.state, 'orange'); assert.equal(s.hint, Scan.notInCatalogHint());
  for (let i = 0; i < 40; i += 1) { s.frame(rd(UNKNOWN)); c.advance(110); }
  assert.equal(s.state, 'orange'); assert.equal(accepts.length, 0, 'never accepted'); assert.equal(s.stopped, false);
});

test('states: a bad check digit is ignored; EAN-8 / UPC-E not in the catalog go orange', () => {
  const { s } = session();
  s.frame(rd('077890944272')); s.frame(rd('077890944272'));
  assert.equal(s.state, 'red');
  s.frame(rd('96385074', 'ean_8')); s.frame(rd('96385074', 'ean_8'));
  assert.equal(s.state, 'orange');
  const b = session();
  b.s.frame(rd('04252614', 'upc_e')); b.s.frame(rd('04252614', 'upc_e'));
  assert.equal(b.s.state, 'orange');
});

test('orange hint is deduped with a cooldown (no repeat announcement)', () => {
  const { s, c, states } = session();
  const notIn = (x) => x.hint.startsWith('Not in');
  s.frame(rd(UNKNOWN)); s.frame(rd(UNKNOWN));
  c.advance(1000);   // lost -> red
  assert.equal(s.state, 'red'); assert.equal(s.hint, Scan.HOLD_HINT);
  s.frame(rd(UNKNOWN)); s.frame(rd(UNKNOWN));
  assert.equal(s.state, 'orange'); assert.equal(s.hint, Scan.HOLD_HINT, 'same text within the cooldown is not shown again');
  assert.equal(states.filter(notIn).length, 1);
  c.advance(6000);
  s.frame(rd(UNKNOWN)); s.frame(rd(UNKNOWN));
  assert.equal(s.hint, Scan.notInCatalogHint(), 'after the cooldown it may show again');
});

test('accept: auto after ~3 s exactly once; tap accepts now; the session stops and clears its timers', () => {
  const a = session();
  a.s.frame(rd(MILK)); a.s.frame(rd(MILK));
  for (let i = 0; i < 25; i += 1) { a.c.advance(110); a.s.frame(rd(MILK)); }   // ~2.75 s, still holding
  assert.equal(a.accepts.length, 0, 'not before 3 s');
  a.c.advance(300); a.s.frame(rd(MILK));
  assert.deepEqual(a.accepts, [[G(MILK), { name: 'Whole Milk' }]]);
  assert.equal(a.s.stopped, true); assert.equal(a.c.pending, 0, 'no timers left');
  a.c.advance(10000); assert.equal(a.accepts.length, 1);
  assert.equal(a.s.accept(), false, 'accept after stop does nothing');

  const b = session();
  assert.equal(b.s.accept(), false, 'tap on red does nothing');
  b.s.frame(rd(EGGS)); b.s.frame(rd(EGGS));
  assert.equal(b.s.accept(), true);
  assert.deepEqual(b.accepts, [[G(EGGS), { name: 'Brown Eggs' }]]);
  b.c.advance(5000); assert.equal(b.accepts.length, 1, 'the auto timer was cancelled');
});

test('a lost or changed code drops back from green and cancels the timer; re-lock fires feedback again', () => {
  const a = session();
  a.s.frame(rd(MILK)); a.s.frame(rd(MILK));
  a.c.advance(950);   // no reads -> lost
  assert.equal(a.s.state, 'red'); assert.equal(a.s.hint, Scan.HOLD_HINT);
  a.c.advance(5000); assert.equal(a.accepts.length, 0, 'lost green never auto-accepts');
  a.s.frame(rd(MILK)); a.s.frame(rd(MILK));
  assert.equal(a.s.state, 'green'); assert.equal(a.locks.length, 2, 'a new lock buzzes again');

  const b = session();
  b.s.frame(rd(MILK)); b.s.frame(rd(MILK));
  b.c.advance(1500);   // no reads for 1.5 s: lost, back to red (the next read starts over)
  b.s.frame(rd(MILK));
  b.s.frame(rd(EGGS));
  assert.equal(b.s.state, 'orange', 'changed code drops back');
  b.c.advance(5000); assert.equal(b.accepts.length, 0);
  b.s.frame(rd(EGGS)); b.s.frame(rd(EGGS));
  assert.equal(b.s.state, 'green'); assert.equal(b.s.gtin, G(EGGS));
});

test('stop() (Close / M12) clears every timer: a green lock never adds after the sheet is gone', () => {
  const { s, c, accepts } = session();
  s.frame(rd(MILK)); s.frame(rd(MILK));
  assert.equal(s.state, 'green');
  s.stop();
  assert.equal(c.pending, 0);
  c.advance(10000); s.frame(rd(MILK));
  assert.equal(accepts.length, 0);
});

test('another store file (async resolve) counts; the result is cached; a code that moved on is not locked', async () => {
  let calls = 0; let release;
  const resolve = () => { calls += 1; return new Promise((r) => { release = r; }); };
  const { s } = session({ resolve });
  s.frame(rd(MILK)); s.frame(rd(MILK)); s.frame(rd(MILK));
  assert.equal(calls, 1, 'looked up once while pending');
  release({ name: 'Brie wedge', where: 'elsewhere' });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(s.state, 'green'); assert.equal(s.hint, 'Found Brie wedge');
  const b = session({ resolve: () => new Promise((r) => { release = r; }) });
  b.s.frame(rd(MILK)); b.s.frame(rd(MILK)); b.s.frame(rd(EGGS));
  release({ name: 'x' });
  await new Promise((r) => setTimeout(r, 0));
  assert.notEqual(b.s.state, 'green', 'a late answer for an old code is ignored');
});

test('ROI: center 80% x 40% of the visible picture (object-fit: cover), capped at 1280 px wide', () => {
  assert.deepEqual(Scan.scanRoi(640, 480, 400, 300), { sx: 64, sy: 144, sw: 512, sh: 192, dw: 512, dh: 192 });
  // 16:9 frame in a 4:3 view: the sides are cut off on screen, so the box is 80% of the visible 960 px
  assert.deepEqual(Scan.scanRoi(1280, 720, 400, 300), { sx: 256, sy: 216, sw: 768, sh: 288, dw: 768, dh: 288 });
  // portrait phone frame in a 4:3 view: top and bottom are cut off
  const p = Scan.scanRoi(720, 1280, 400, 300);
  assert.equal(p.sw, 576); assert.equal(p.sh, Math.round(540 * 0.4)); assert.equal(p.sx, 72); assert.equal(p.sy, Math.round((1280 - p.sh) / 2));
  // no view size: 80% x 40% of the frame, scaled to <= 1280 wide
  assert.deepEqual(Scan.scanRoi(1920, 1080), { sx: 192, sy: 324, sw: 1536, sh: 432, dw: 1280, dh: 360 });
  // the CSS guide box is the same 80% x 40%
  assert.match(read('style.css'), /\.scan-guide \{ position: absolute; left: 10%; right: 10%; top: 30%; bottom: 30%;/);
});

test('both decode paths use the ROI and the native path needs 2 identical reads (shared session); the old crop comment is gone', () => {
  const src = read('src/scanner.js');
  assert.match(src, /scanRoi\(vw, vh/);
  assert.match(src, /native\.detect\(canvas\)/, 'BarcodeDetector reads the ROI canvas, not the whole video');
  assert.doesNotMatch(src, /middle band/);
  assert.doesNotMatch(src, /lastCount|onCode/, 'no per-path counting in scanner.js; the session decides');
  const app = read('src/app.js');
  assert.doesNotMatch(app, /onCode: \(g\) => \{ dlg\.close\(\)/, 'no close on first read');
  assert.doesNotMatch(app, /title: Scan\.UNKNOWN_CODE/, 'no not-found dialog in the scan flow');
  assert.match(app, /scanAudio = Scan\.primeAudio\(scanAudio\);/);
  assert.ok(app.indexOf('scanAudio = Scan.primeAudio') < app.indexOf("await import('./scanner.js')", app.indexOf('async function openScan')), 'audio primed before any await');
});

test('lock feedback: vibrate(50) when available; Web Audio ding 100-150 ms with a gain envelope; audio primed in the tap', () => {
  const calls = [];
  assert.equal(Scan.buzz({ vibrate: (ms) => calls.push(ms) }), true);
  assert.deepEqual(calls, [50]);
  assert.equal(Scan.buzz({}), false, 'no vibrate (iPhone): nothing, no workaround');
  assert.equal(Scan.buzz(undefined), false);
  const log = [];
  const param = (name) => ({ setValueAtTime: (v, t) => log.push([name, 'set', v, t]), exponentialRampToValueAtTime: (v, t) => log.push([name, 'ramp', v, t]) });
  const ac = { state: 'running', currentTime: 1, destination: {},
    createOscillator: () => ({ type: '', frequency: param('freq'), connect: () => {}, start: (t) => log.push(['start', t]), stop: (t) => log.push(['stop', t]) }),
    createGain: () => ({ gain: param('gain'), connect: () => {} }) };
  assert.equal(Scan.ding(ac), true);
  const start = log.find((x) => x[0] === 'start')[1]; const stop = log.find((x) => x[0] === 'stop')[1];
  const dur = (stop - start) * 1000;
  assert.ok(dur >= 100 && dur <= 150, `ding lasts ${dur} ms`);
  assert.ok(log.some((x) => x[0] === 'gain' && x[1] === 'ramp'), 'gain envelope');
  assert.equal(Scan.ding(null), false); assert.equal(Scan.ding({ state: 'closed' }), false);
  let made = 0; let resumed = 0;
  class AC { constructor() { made += 1; this.state = 'suspended'; } resume() { resumed += 1; return Promise.resolve(); } }
  const g = { AudioContext: AC, navigator: { audioSession: { type: 'auto' } } };
  const a1 = Scan.primeAudio(null, g);
  assert.ok(a1 instanceof AC); assert.equal(resumed, 1); assert.equal(g.navigator.audioSession.type, 'ambient', 'respects the silent switch, mixes with music');
  assert.equal(Scan.primeAudio(a1, g), a1, 'reused'); assert.equal(made, 1);
  assert.equal(Scan.primeAudio(null, {}), null, 'no Web Audio: silent');
  assert.doesNotMatch(read('src/scan.js') + read('src/scanner.js'), /new Audio\(|<audio|HTMLAudioElement/, 'no media-element tricks');
});

// ---- Recent scans ----
const row = (sku, name, upc) => ({ chain: 'wegmans', storeId: '90', sku, name, price: 2.99, department: 'Dairy', aisle: 'Dairy 6', size: '1 gal', unit: 'gal', unitPriceText: null, soldByWeight: false, upc });
const cat = C.normalizeDoc({ schema: 'shopsmartr.prices/2', asOf: '2026-12-04T00:00:00Z', stores: [{ chain: 'wegmans', storeId: '90', name: 'Fake 90' }],
  items: [row('94427', 'Whole Milk', G(MILK)), row('55474', 'Brown Eggs', G(EGGS))] });

test('history: [{gtin, at}] deduped by GTIN, newest first, capped; bad entries dropped; key excluded from backups', () => {
  let h = [];
  h = Scan.pushHistory(h, G(MILK), 1); h = Scan.pushHistory(h, G(EGGS), 2); h = Scan.pushHistory(h, G(MILK), 3);
  assert.deepEqual(h, [{ gtin: G(MILK), at: 3 }, { gtin: G(EGGS), at: 2 }]);
  for (let i = 0; i < 30; i += 1) h = Scan.pushHistory(h, `00${A(String(10000000000 + i))}`, 10 + i);
  assert.equal(h.length, Scan.SCAN_HISTORY_CAP); assert.ok(Scan.SCAN_HISTORY_CAP >= 10 && Scan.SCAN_HISTORY_CAP <= 20);
  assert.equal(h[0].at, 39);
  assert.deepEqual(Scan.cleanHistory([{ gtin: 'x' }, { gtin: G(MILK).slice(0, -1) + '9', at: 1 }, null, { gtin: G(MILK), at: 'no' }]), [{ gtin: G(MILK), at: 0 }]);
  const mem = new Map(); const st = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  assert.deepEqual(Scan.loadHistory(st), []);
  mem.set(Scan.SCAN_HISTORY_KEY, '{oops'); assert.deepEqual(Scan.loadHistory(st), []);
  assert.equal(Scan.saveHistory([{ gtin: G(EGGS), at: 5 }], st), true);
  assert.deepEqual(JSON.parse(mem.get('shopsmartr:scanHistory:v1')), [{ gtin: G(EGGS), at: 5 }]);
  assert.equal(Scan.saveHistory([], { setItem: () => { throw new Error('full'); } }), false);
  assert.equal(K.classifyKey('shopsmartr:scanHistory:v1'), 'settings', 'v0.4.5: recent scans (GTINs and times, no prices) ride in a backup (prefs)');
});

test('recent items for an empty field: resolved via findProduct against the current feed, gone codes left out, max 10', () => {
  const h = [{ gtin: G(UNKNOWN), at: 9 }, { gtin: G(EGGS), at: 8 }, { gtin: G(MILK), at: 7 }];
  const items = Scan.recentItems(h, cat, 'wegmans:90');
  assert.deepEqual(items.map((i) => i.name), ['Brown Eggs', 'Whole Milk']);
  assert.equal(items[0].sku, '55474'); assert.ok('price' in items[0] && 'aisle' in items[0], 'same shape as typed suggestions');
  assert.deepEqual(Scan.recentItems(h, cat, 'wegmans:4'), [], 'another store key: nothing');
  assert.deepEqual(Scan.recentItems(h, null), []);
  assert.ok(Scan.RECENT_SHOWN <= 10);
});

test('app wiring: recents only on #quick-name / #f-name (not Shop search), picked with the same onPick/addPriced; no new UI or CSP change', () => {
  const app = read('src/app.js');
  assert.equal([...app.matchAll(/recent: recentScans/g)].length, 2);
  const shop = app.slice(app.indexOf('function bindShop()'), app.indexOf("bindSuggest(el('quick-name')"));
  assert.doesNotMatch(shop, /recent/, 'Shop search has no recents');
  assert.match(app, /if \(recent && !input\.value\.trim\(\)\)/);
  assert.match(app, /Scan\.saveHistory\(Scan\.pushHistory\(Scan\.loadHistory\(\), gtin\)\)/, 'only accepted (verified) scans are remembered');
  const html = read('index.html');
  const sheet = html.slice(html.indexOf('id="scan-sheet"'), html.indexOf('</dialog>', html.indexOf('id="scan-sheet"')));
  assert.equal((sheet.match(/<button/g) || []).length, 2, 'scan sheet still has only Close and the torch button');
  assert.doesNotMatch(sheet, /<input/);
  assert.doesNotMatch(read('src/storage.js'), /scanHistory/, 'shopsmartr:v1 has no new fields');
});
