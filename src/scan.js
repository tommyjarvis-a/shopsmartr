// v0.4.1/v0.4.2: barcode scan -> catalog row, the viewfinder state machine and Recent scans. No DOM or camera here (lock feedback takes injected globals); the camera lives in scanner.js.
// Codes are compared as GTIN-14: UPC-A (12), EAN-13 (13), EAN-8 (8) and expanded UPC-E, left-padded with zeros,
// which is how the feed stores them (`upcs`, or the older single `upc`).
import { tokenize, getItem, storeKey } from './catalog.js';
import { formatQty, MAX_QTY } from './list.js';

/** GS1 check digit is right (any GTIN length). */
export function gtinCheckOk(code) {
  if (!/^\d{8,14}$/.test(code)) return false;
  const d = [...code].map(Number);
  const body = d.slice(0, -1);
  const sum = body.reduce((a, v, i) => a + v * ((body.length - 1 - i) % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === d[d.length - 1];
}

/** GS1 check digit for a code body (without its check digit). */
export function checkDigit(body) {
  const d = [...String(body)].map(Number);
  const sum = d.reduce((a, v, i) => a + v * ((d.length - 1 - i) % 2 === 0 ? 3 : 1), 0);
  return String((10 - (sum % 10)) % 10);
}

/** UPC-E (8 digits: number system 0/1, 6 data digits, check) -> UPC-A (12), or null. */
export function expandUpcE(code) {
  const s = String(code ?? '');
  if (!/^[01]\d{7}$/.test(s)) return null;
  const ns = s[0]; const d = s.slice(1, 7); const check = s[7];
  const [d1, d2, d3, d4, d5, d6] = d;
  let body;
  if ('012'.includes(d6)) body = `${d1}${d2}${d6}0000${d3}${d4}${d5}`;
  else if (d6 === '3') body = `${d1}${d2}${d3}00000${d4}${d5}`;
  else if (d6 === '4') body = `${d1}${d2}${d3}${d4}00000${d5}`;
  else body = `${d1}${d2}${d3}${d4}${d5}0000${d6}`;
  return `${ns}${body}${check}`;
}

/**
 * A decoded barcode -> GTIN-14, or null when it isn't a valid retail code.
 * format: 'upc_e' / 'UPC_E' marks an 8-digit UPC-E (otherwise 8 digits are read as EAN-8).
 */
export function normalizeScan(text, format = '') {
  let s = String(text ?? '').replace(/\s+/g, '');
  if (!/^\d+$/.test(s)) return null;
  if (/upc_?e/i.test(format)) {
    // 8 digits = number system + 6 + check; some detectors give 6 (number system 0 implied) or 7 (no check digit).
    if (s.length === 6) s = `0${s}`;
    if (s.length === 7) { const a = expandUpcE(`${s}0`); if (!a) return null; s = `${s}${checkDigit(a.slice(0, 11))}`; }
    s = expandUpcE(s); if (!s) return null;
  }
  if (![8, 12, 13, 14].includes(s.length)) return null;
  const g = s.padStart(14, '0');
  return gtinCheckOk(g) ? g : null;
}

/**
 * Random-weight (in-store) codes: UPC-A "2 IIIII PPPPP C" or EAN-13 "2x IIIII PPPPP C". The price digits change with
 * every label, so these match on the number-system digit plus the 5-digit item number: key "2IIIII" (EAN-13 prefixes
 * 20-29 fold onto the UPC-A form, e.g. 02004011000002 and 00204011000008 both give "204011"). null for other codes.
 */
export function weightKey(gtin14) {
  const g = String(gtin14 ?? '');
  if (!/^\d{14}$/.test(g)) return null;
  if (g.startsWith('002')) return g.slice(2, 8);            // UPC-A, number system 2
  if (g.startsWith('02')) return `2${g.slice(3, 8)}`;        // EAN-13 in-store prefix 2x
  return null;
}

const memo = new WeakMap();
/** Lazy UPC index of a catalog (built on the first scan): { exact: Map gtin->row, weight: Map key->row }. */
export function upcIndex(cat) {
  let ix = memo.get(cat);
  if (ix) return ix;
  const exact = new Map(); const weight = new Map();
  const col = cat?.cols?.upc ?? [];
  for (let i = 0; i < (cat?.n ?? 0); i += 1) {
    const v = col[i];
    if (!v) continue;
    for (const g of v.split(' ')) {
      if (!exact.has(g)) exact.set(g, i);
      const w = weightKey(g);
      if (w && !weight.has(w)) weight.set(w, i);
    }
  }
  ix = { exact, weight };
  memo.set(cat, ix);
  return ix;
}

/** Scanned GTIN-14 -> { row, how: 'exact'|'weight' } in the catalog, optionally limited to one store ("wegmans:4"). */
export function lookupCode(cat, gtin, key = '') {
  if (!cat || !gtin) return null;
  const ix = upcIndex(cat);
  const ok = (row) => row !== undefined && (!key || storeKey(cat.stores[cat.cols.store[row]]) === key);
  let row = ix.exact.get(gtin);
  if (ok(row)) return { row, how: 'exact' };
  const w = weightKey(gtin);
  row = w ? ix.weight.get(w) : undefined;
  if (ok(row)) return { row, how: 'weight' };
  return null;
}

/** Scanned GTIN-14 -> catalog item (getItem shape) plus how it matched, or null. */
export function findProduct(cat, gtin, key = '') {
  const hit = lookupCode(cat, gtin, key);
  return hit ? { item: getItem(cat, hit.row), how: hit.how } : null;
}

// ---------- "is this scan the thing a list line was for?" ----------
const STOP = new Set(('a an and or of the to for with in on at by each per pack ct oz lb lbs g kg ml l fl gal qt pt pk count sold '
  + 'wegmans organic fresh large small medium new gallon gallons dozen bunch bag bags box boxes jar jars can cans bottle bottles loaf half some').split(' '));
const words = (s) => tokenize(s).filter((t) => t.length >= 3 && !STOP.has(t) && !/^\d/.test(t));
// Food nouns / flavors that, in front of the head word, make a different item (Banana Bread is not bread,
// Peanut Butter is not butter, Ice Cream is not cream, Almond Milk is not milk). Extra words that are not
// on this list (brands, "lactose free", "extra large", "vegetable", "orange") do not, by themselves, reject.
// A typed line that also contains the prefix ("banana bread", "peanut butter") still matches.
const FOOD_MOD = new Set(('banana pumpkin zucchini carrot peanut almond cashew hazelnut pistachio sunflower '
  + 'oat soy coconut rice ice cream chocolate cookie corn goat garlic popcorn').split(' '));
// Flavours that change some foods (Apple Sauce is not sauce, Popcorn Chicken is already in FOOD_MOD) but not others:
// "apple" in front of "juice" is still juice (L62), in front of "sauce" it is not (L65).
const FLAVOR_MOD = new Set('apple'.split(' '));
const FLAVOR_OK = new Set('juice'.split(' '));   // a flavour of these is still the same food
// Aisle-like department/category words: having only these does not mean the catalog category "differs".
const GENERIC_DEPT = new Set('dairy grocery bakery produce frozen household deli meat seafood pantry beverage beverages drinks snacks floral'.split(' '));
// singular/plural folding ("banana" ~ "bananas", "berry" ~ "berries")
const forms = (t) => [t, `${t}s`, `${t}es`, t.endsWith('ies') ? `${t.slice(0, -3)}y` : null, t.endsWith('y') ? `${t.slice(0, -1)}ies` : null,
  t.endsWith('es') ? t.slice(0, -2) : null, t.endsWith('s') ? t.slice(0, -1) : null].filter(Boolean);
const has = (set, t) => forms(t).some((f) => set.has(f));
const sameWord = (a, b) => forms(a).includes(b) || forms(b).includes(a);
/** A prefix that makes `head` a different food, unless the typed line also has that word. */
const isFoodMod = (prev, head) => Boolean(prev) && (FOOD_MOD.has(prev) || (FLAVOR_MOD.has(prev) && !FLAVOR_OK.has(head)));
const prefixBlocks = (nameW, head, allowed) => nameW.some((x, i) => i > 0 && sameWord(x, head) && isFoodMod(nameW[i - 1], x) && !has(allowed, nameW[i - 1]));
/** The product's own name ends in a line word (Barilla Linguine is linguine even if the category is the parent "Pasta"). */
function nameHeadsMatch(lineWords, product) {
  const name = String(product.name ?? '');
  for (const part of [name, name.split(',')[0], name.split(' - ')[0]]) {
    const w = words(part);
    if (w.length && lineWords.some((t) => sameWord(t, w[w.length - 1]))) return true;
  }
  return false;
}
/** Catalog category is a different kind of food, and the name itself does not say it is the typed food. */
function categoryDiffers(lineWords, product) {
  if (nameHeadsMatch(lineWords, product)) return false;
  const catW = words(product.category);
  const catHead = catW.length && !GENERIC_DEPT.has(catW[catW.length - 1]) ? catW[catW.length - 1] : null;
  if (!catHead) return false;
  return !lineWords.some((t) => sameWord(t, catHead));
}

/** Where a product says what it IS: the last word of its category and department, and the last word of its name (also before a comma or " - "). */
function headSpots(product) {
  const spots = [];
  // the last word of the category / department is what it is ("Bread Crumbs" are crumbs, "Shredded Cheese" is cheese)
  for (const src of [product.category, product.department]) { const w = words(src); if (w.length) spots.push({ t: w[w.length - 1], prev: w[w.length - 2] ?? null }); }
  const name = String(product.name ?? '');
  for (const part of [name, name.split(',')[0], name.split(' - ')[0]]) { const w = words(part); if (w.length) spots.push({ t: w[w.length - 1], prev: w[w.length - 2] ?? null }); }
  return spots;
}
/** The head words of a product (as a Set). */
export function headWords(product) { return new Set(headSpots(product).map((s) => s.t)); }

/**
 * A typed line without a price ("milk", "bananas") resembles a scanned product when every one of its words is in the
 * product's name/category/department AND at least one of them is a head word (what the product is) that isn't
 * turned into something else by a denylist prefix the line doesn't have, or whose catalog category is a
 * different kind of food. So "milk" matches Whole Milk, Lactose Free Milk and Horizon Organic Whole Milk, "juice"
 * matches Apple Juice, and "bread" matches Sandwich Bread, but "bread" does not match Banana Bread, "butter" not
 * Peanut Butter, "milk" not Almond Milk.
 */
export function typedLineMatches(line, product) {
  const w = words(line.name);
  if (!w.length || w.length > 4) return false;
  const mine = new Set(w);
  const all = new Set([...words(product.name), ...words(product.category), ...words(product.department)]);
  if (!w.every((t) => has(all, t))) return false;
  if (categoryDiffers(w, product)) return false;
  const spots = headSpots(product);
  const nameW = words(product.name);
  return w.some((t) => !prefixBlocks(nameW, t, mine) && spots.some((s) => sameWord(t, s.t) && (!s.prev || !isFoodMod(s.prev, s.t) || has(mine, s.prev))));
}

/**
 * A priced line for another product resembles the scan when both are in the same catalog category AND share a
 * head word ("Whole Milk" vs "1% Low Fat Milk"; not Onions vs Potatoes, both "Vegetables").
 * lineProduct is the catalog row of the line's SKU (same shape as product).
 */
export function pricedLineMatches(lineProduct, product) {
  if (!lineProduct || !product || lineProduct.sku === product.sku) return false;
  const a = String(lineProduct.category ?? '').toLowerCase(); const b = String(product.category ?? '').toLowerCase();
  if (!a || a !== b) return false;
  const ha = headWords({ ...lineProduct, category: '', department: '' }); const hb = headWords({ ...product, category: '', department: '' });
  const shared = [...ha].filter((t) => has(hb, t));
  if (!shared.length) return false;
  // Same denylist as typed lines: Sandwich Bread must not be offered as a replace for Banana Bread.
  const lineW = new Set(words(lineProduct.name));
  const prodW = new Set(words(product.name));
  const lineN = words(lineProduct.name);
  const prodN = words(product.name);
  return shared.some((h) => !prefixBlocks(lineN, h, prodW) && !prefixBlocks(prodN, h, lineW));
}

/**
 * What scanning a product already on the list does to that line: quantity + 1, and if the line was
 * checked off it is also unchecked.
 */
export function scanBump(line, name = line.name) {
  const qty = Math.min(MAX_QTY, Math.round(((line.qty ?? 1) + 1) * 1000) / 1000);
  const wasChecked = Boolean(line.checked);
  const amt = formatQty({ qty, unit: line.unit });
  return {
    qty,
    wasChecked,
    patch: wasChecked ? { qty, checked: false } : { qty },
    undo: wasChecked ? { qty: line.qty, checked: true } : null,
    toast: wasChecked ? `Unchecked ${name}, qty ${amt}` : `${name}: now ${amt} on your list`,
  };
}

/**
 * L64: after an uncheck+bump, later bumps of the same line keep an Undo that restores the original
 * checked state and quantity (not just the last bump). A bump of a different line, or Undo, clears it.
 * `prior` is the value this returned last time (or null).
 */
export function bumpUndoTarget(line, bump, prior) {
  if (bump.wasChecked) return { id: line.id, qty: line.qty, checked: true };
  if (prior && prior.id === line.id) return prior;
  return null;
}

/**
 * The list line a scanned product would replace, or null. Open lines are preferred, then a checked similar
 * line (L63: scanning Pasta with a checked typed "pasta" asks to replace it and unchecks on Replace).
 * A typed (unpriced, unflagged) line is preferred over a priced one.
 * productOfLine(line) -> catalog row of a priced line's SKU, or null.
 */
export function similarLine(items, product, productOfLine = () => null) {
  const match = (pool) => {
    const typed = pool.find((it) => !it.priced && !it.noMatch && typedLineMatches(it, product));
    if (typed) return typed;
    return pool.find((it) => it.priced && pricedLineMatches(productOfLine(it), product)) ?? null;
  };
  return match(items.filter((it) => !it.checked)) ?? match(items.filter((it) => it.checked));
}

/** The line that already IS this product (same SKU at the same store), preferring an open one. */
export function sameProductLine(items, { sku, chain, storeNo, storeKey: key }) {
  const same = (it) => (it.priced && it.priced.sku === sku && it.priced.chain === chain && String(it.priced.storeNo) === String(storeNo))
    || (!it.priced && it.noMatch && it.noMatch.sku === sku && it.noMatch.storeKey === key);
  return items.find((it) => !it.checked && same(it)) ?? items.find(same) ?? null;
}

/** "0 77890 94427 1"-style text for a GTIN-14 (UPC-A when it fits, else EAN-13). */
export function prettyCode(g) {
  const s = g.startsWith('00') ? g.slice(2) : g.slice(1);
  return s.length === 12 ? `${s[0]} ${s.slice(1, 6)} ${s.slice(6, 11)} ${s[11]}` : `${s[0]} ${s.slice(1, 7)} ${s.slice(7)}`;
}

/**
 * A small lookup kept for another store's file (only names/SKUs/categories and the UPC maps, not its prices or
 * search index), so a scan the selected store doesn't carry can still be named. find(gtin) -> { sku, name,
 * category, department, chain, storeNo, how } or null.
 */
export function compactLookup(cat) {
  const { exact, weight } = upcIndex(cat);
  const { sku, name, category, dept, store } = cat.cols;
  const deptNames = cat.deptNames ?? []; const stores = cat.stores ?? [];
  return {
    find(gtin) {
      let row = exact.get(gtin); let how = 'exact';
      if (row === undefined) { const w = weightKey(gtin); row = w ? weight.get(w) : undefined; how = 'weight'; }
      if (row === undefined) return null;
      const st = stores[store[row]] ?? {};
      return { sku: sku[row], name: name[row], category: category[row], department: deptNames[dept[row]] ?? null, chain: st.chain, storeNo: st.storeId, how };
    },
  };
}

export const SCAN_LOCKED = 'Unlock prices to scan';
export const UNKNOWN_CODE = 'Not in the online catalog';

// ---------- v0.4.2: quieter, more accurate scanner ----------
export const HOLD_HINT = 'Hold the barcode inside the box';
export const STEADY_HINT = 'Hold steady…';
export const CHECKING_HINT = 'Checking the other stores…';
export const notInCatalogHint = () => 'Not in the online catalog. Close and type a name';
export const foundHint = (name) => `Found ${name}`;
export const SCAN_TIMING = { acceptMs: 3000, lostMs: 900, hintCooldownMs: 5000 };

/**
 * The part of a camera frame to decode: the guide box (center 80% wide x 40% tall of what the user SEES), mapped
 * into frame pixels. The <video> is object-fit: cover, so when the frame's shape differs from the view's, part of the
 * frame is cut off on screen; the box is measured inside the visible part. Without view sizes the whole frame is the
 * visible part. The output is scaled down so it is at most `cap` px wide. Returns integer
 * { sx, sy, sw, sh, dw, dh } (source rect in frame pixels, destination size).
 */
export function scanRoi(vw, vh, viewW = 0, viewH = 0, { fx = 0.8, fy = 0.4, cap = 1280 } = {}) {
  let visW = vw; let visH = vh;
  if (viewW > 0 && viewH > 0 && vw > 0 && vh > 0) {
    const s = Math.max(viewW / vw, viewH / vh);   // cover scale
    visW = Math.min(vw, viewW / s); visH = Math.min(vh, viewH / s);
  }
  const sw = Math.max(1, Math.round(visW * fx)); const sh = Math.max(1, Math.round(visH * fy));
  const sx = Math.round((vw - sw) / 2); const sy = Math.round((vh - sh) / 2);
  const k = Math.min(1, cap / sw);
  return { sx, sy, sw, sh, dw: Math.max(1, Math.round(sw * k)), dh: Math.max(1, Math.round(sh * k)) };
}

/**
 * v0.5.0: the square the QR reader looks at (Share list codes): the middle `f` of the shorter side of the visible
 * picture, centered, scaled down to at most `cap` px. The retail box above is too short for a square code.
 */
export function qrRoi(vw, vh, viewW = 0, viewH = 0, { f = 0.9, cap = 720 } = {}) {
  let visW = vw; let visH = vh;
  if (viewW > 0 && viewH > 0 && vw > 0 && vh > 0) {
    const s = Math.max(viewW / vw, viewH / vh);
    visW = Math.min(vw, viewW / s); visH = Math.min(vh, viewH / s);
  }
  const side = Math.max(1, Math.round(Math.min(visW, visH) * f));
  const k = Math.min(1, cap / side);
  const d = Math.max(1, Math.round(side * k));
  return { sx: Math.round((vw - side) / 2), sy: Math.round((vh - side) / 2), sw: side, sh: side, dw: d, dh: d };
}

/**
 * The viewfinder's state machine. Feed it every decoded frame (or null for "nothing read") with frame(); it
 * reports colors/hints through onState and decides when a code is accepted.
 *  - red: nothing read (hint HOLD_HINT).
 *  - orange: something was read but isn't trusted yet: two frames disagree, or the code isn't in any store
 *    file (hint deduped with a cooldown). The camera stays open.
 *  - green: the same valid code read twice in a row AND found by resolve(gtin) (any store). onLock fires once per
 *    lock (vibrate + ding); accept() or acceptMs later calls onAccept(gtin, hit) once and the session stops.
 *    A lost code (no read for lostMs) or a different code drops it back and cancels the timer.
 * resolve(gtin) -> hit | null, or a Promise of one (another store's file may need opening); results are cached.
 * Timers and the clock are injectable for tests; stop() clears every timer.
 */
export function createScanSession({ resolve, onState = () => {}, onLock = () => {}, onAccept = () => {}, onPending = () => {},
  now = () => Date.now(), setTimer = (f, ms) => setTimeout(f, ms), clearTimer = (t) => clearTimeout(t), timing = {}, store } = {}) {
  const T = { ...SCAN_TIMING, ...timing };
  let state = 'red'; let hint = HOLD_HINT;
  let last = null; let count = 0; let lastReadAt = -Infinity;
  let green = null;        // { gtin, hit } while locked
  let acceptT = null; let lostT = null;
  let stopped = false; let accepted = false;
  const cache = new Map();   // gtin -> hit | null (resolved) or Promise (pending)
  const shown = new Map();   // orange hint text -> when it was last shown
  const emit = () => onState({ state, hint, gtin: green?.gtin ?? last, hit: green?.hit ?? null });
  const setHint = (text, { dedupe = false } = {}) => {
    if (dedupe) {
      const t = shown.get(text);
      if (t !== undefined && now() - t < T.hintCooldownMs) return;   // keep the current text: no repeat announcement
    }
    shown.set(text, now());   // record even when leaving green (L66), so later repeats can still be muted
    hint = text;
  };
  const clearAccept = () => { if (acceptT !== null) { clearTimer(acceptT); acceptT = null; } };
  const clearLost = () => { if (lostT !== null) { clearTimer(lostT); lostT = null; } };
  function toRed() {
    clearAccept(); green = null;
    if (state !== 'red' || hint !== HOLD_HINT) { state = 'red'; hint = HOLD_HINT; emit(); }
  }
  function armLost() {
    clearLost();
    lostT = setTimer(() => { lostT = null; if (!stopped) { last = null; count = 0; toRed(); } }, T.lostMs);
  }
  function toOrange(text) {
    // L66: leaving green always updates the hint (never a stale "Found <name>"). Dedupe only
    // quiets a repeat of the same orange text when coming back from red; a new orange message
    // (Hold steady → "not in the catalog") is always shown.
    const fromGreen = state === 'green';
    const fromRed = state === 'red';
    clearAccept(); green = null;
    const before = hint;
    setHint(text, { dedupe: !fromGreen && fromRed });
    if (state !== 'orange' || hint !== before) { state = 'orange'; emit(); }
  }
  function toGreen(gtin, hit) {
    if (green?.gtin === gtin) return;
    clearAccept();
    green = { gtin, hit }; state = 'green'; hint = foundHint(hit?.name ?? prettyCode(gtin));
    emit();
    onLock(gtin, hit);
    acceptT = setTimer(() => { acceptT = null; accept(); }, T.acceptMs);
  }
  function settle(gtin, hit) {
    if (stopped || last !== gtin || count < 2) return;   // the camera moved on while it was being looked up
    if (hit) toGreen(gtin, hit); else toOrange(notInCatalogHint(store));
  }
  function check(gtin) {
    if (cache.has(gtin)) {
      const v = cache.get(gtin);
      if (v && typeof v.then === 'function') return;   // still looking
      settle(gtin, v); return;
    }
    let r;
    try { r = resolve ? resolve(gtin) : null; } catch { r = null; }
    if (r && typeof r.then === 'function') {
      cache.set(gtin, r);
      onPending(gtin);
      r.then((hit) => hit ?? null, () => null).then((hit) => { cache.set(gtin, hit); settle(gtin, hit); });
    } else { cache.set(gtin, r ?? null); settle(gtin, r ?? null); }
  }
  function frame(read) {
    if (stopped) return;
    const gtin = read ? normalizeScan(read.text ?? read.rawValue ?? '', read.format ?? '') : null;
    if (!gtin) return;   // nothing (or a bad check digit): the lost timer decides when to fall back to red
    lastReadAt = now();
    armLost();
    if (gtin === last) count += 1;
    else {
      const disagree = last !== null;
      last = gtin; count = 1;
      if (green) { clearAccept(); green = null; }
      if (disagree) { toOrange(STEADY_HINT); return; }
    }
    if (count >= 2) check(gtin);
  }
  function accept() {
    if (stopped || accepted || !green) return false;
    accepted = true;
    const { gtin, hit } = green;
    stop();
    onAccept(gtin, hit);
    return true;
  }
  function stop() { stopped = true; clearAccept(); clearLost(); }
  emit();
  return {
    frame, accept, stop,
    get state() { return state; }, get hint() { return hint; }, get gtin() { return green?.gtin ?? null; },
    get stopped() { return stopped; }, get lastReadAt() { return lastReadAt; },
  };
}

// ---------- v0.4.2: recent verified scans (shopsmartr:scanHistory:v1, device-only, not in backups) ----------
export const SCAN_HISTORY_KEY = 'shopsmartr:scanHistory:v1';
export const SCAN_HISTORY_CAP = 15;
export const RECENT_SHOWN = 10;

/** Cleans a stored history: [{ gtin, at }] with valid GTIN-14s, deduped (first wins), newest first, capped. */
export function cleanHistory(x, cap = SCAN_HISTORY_CAP) {
  if (!Array.isArray(x)) return [];
  const out = []; const seen = new Set();
  for (const e of x) {
    const g = typeof e?.gtin === 'string' ? e.gtin : '';
    if (!/^\d{14}$/.test(g) || !gtinCheckOk(g) || seen.has(g)) continue;
    const at = Number.isFinite(e.at) ? e.at : 0;
    seen.add(g); out.push({ gtin: g, at });
  }
  out.sort((a, b) => b.at - a.at);
  return out.slice(0, cap);
}
export function loadHistory(storage = globalThis.localStorage) {
  try { return cleanHistory(JSON.parse(storage?.getItem(SCAN_HISTORY_KEY) ?? '[]')); } catch { return []; }
}
/** The history with `gtin` moved/added to the front. */
export function pushHistory(list, gtin, at = Date.now(), cap = SCAN_HISTORY_CAP) {
  if (!/^\d{14}$/.test(String(gtin))) return cleanHistory(list, cap);
  return cleanHistory([{ gtin, at }, ...cleanHistory(list, cap + 1).filter((e) => e.gtin !== gtin)], cap);
}
export function saveHistory(list, storage = globalThis.localStorage) {
  try { storage?.setItem(SCAN_HISTORY_KEY, JSON.stringify(cleanHistory(list))); return true; } catch { return false; }
}
/**
 * Recent scans for an empty add field: catalog items (getItem shape) from the current feed, newest first, at most
 * `limit`. A code the current store file doesn't have (gone, or another store's) is left out.
 */
export function recentItems(list, cat, key = '', limit = RECENT_SHOWN) {
  if (!cat) return [];
  const out = []; const skus = new Set();
  for (const e of cleanHistory(list)) {
    const hit = findProduct(cat, e.gtin, key);
    if (!hit || skus.has(hit.item.sku)) continue;
    skus.add(hit.item.sku); out.push(hit.item);
    if (out.length >= limit) break;
  }
  return out;
}

// ---------- v0.4.2: lock feedback (kept here so the Scan tap can prime audio before scanner.js loads) ----------
/** v0.4.2: a short buzz on a green lock, where the browser has one (Android). No iOS workaround. */
export function buzz(nav = globalThis.navigator) {
  try { if (typeof nav?.vibrate === 'function') { nav.vibrate(50); return true; } } catch { /* blocked */ }
  return false;
}

/**
 * v0.4.2: the AudioContext for the ding, created or resumed inside the Scan tap (a user gesture), so iOS and Chrome
 * allow it to play later. Plain Web Audio: on iPhone it follows the silent switch. Where Safari offers
 * navigator.audioSession, it is set to 'ambient' (mixes with music and respects the switch). Returns the context or null.
 */
export function primeAudio(prev = null, g = globalThis) {
  try {
    if (g.navigator?.audioSession && g.navigator.audioSession.type !== 'ambient') g.navigator.audioSession.type = 'ambient';
  } catch { /* not settable */ }
  try {
    const AC = g.AudioContext || g.webkitAudioContext;
    if (!AC) return null;
    const ac = prev && prev.state !== 'closed' ? prev : new AC();
    if (ac.state === 'suspended') ac.resume?.().catch?.(() => {});
    return ac;
  } catch { return null; }
}

/** v0.4.2: a soft 120 ms "ding" (sine + gain envelope). Returns true when it was scheduled. */
export function ding(ac, { freq = 880, ms = 120, peak = 0.18 } = {}) {
  if (!ac || ac.state === 'closed') return false;
  try {
    const t = ac.currentTime; const end = t + ms / 1000;
    const osc = ac.createOscillator(); const gain = ac.createGain();
    osc.type = 'sine'; osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(gain); gain.connect(ac.destination);
    osc.start(t); osc.stop(end + 0.01);
    return true;
  } catch { return false; }
}

