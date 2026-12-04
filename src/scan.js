// v0.4.0: barcode scan -> catalog row. Pure functions (no DOM, no camera); the camera lives in scanner.js.
// Codes are compared as GTIN-14: UPC-A (12), EAN-13 (13), EAN-8 (8) and expanded UPC-E, left-padded with zeros,
// which is how the feed stores them (`upcs`, or the older single `upc`).
import { tokenize, getItem, storeKey } from './catalog.js';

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
// Variety words: they describe the same food (Whole Milk is milk, Sandwich Bread is bread, Brown Eggs are eggs).
// Any other word in front of the head is a modifier and means a different item (Banana Bread is not bread,
// Peanut Butter is not butter, Ice Cream is not cream), unless the typed line also has that word.
const VARIETY = new Set('vitamin original unsalted salted creamy crunchy smooth reduced jumbo mixed'.split(' '));
const PLAIN = {
  milk: new Set('whole skim reduced vitamin fat low original'.split(' ')),
  bread: new Set('sandwich white wheat sliced italian french rye sourdough'.split(' ')),
  cream: new Set('heavy whipping'.split(' ')),
  eggs: new Set('brown white jumbo'.split(' ')),
  cheese: new Set('sharp mild shredded sliced grated aged cheddar swiss american mozzarella parmesan'.split(' ')),
  chips: new Set('bbq barbecue potato kettle ridged salted'.split(' ')),
  berries: new Set('mixed'.split(' ')),
  butter: new Set('creamy crunchy smooth unsalted salted whipped'.split(' ')),
};
// singular/plural folding ("banana" ~ "bananas", "berry" ~ "berries")
const forms = (t) => [t, `${t}s`, `${t}es`, t.endsWith('ies') ? `${t.slice(0, -3)}y` : null, t.endsWith('y') ? `${t.slice(0, -1)}ies` : null,
  t.endsWith('es') ? t.slice(0, -2) : null, t.endsWith('s') ? t.slice(0, -1) : null].filter(Boolean);
const has = (set, t) => forms(t).some((f) => set.has(f));
const plainOf = (head) => { for (const f of forms(head)) if (PLAIN[f]) return PLAIN[f]; return null; };
/** A word in front of `head` that the line doesn't also use turns it into a different product. Variety/plain words don't. */
const isModifier = (prev, head) => Boolean(prev) && !VARIETY.has(prev) && !plainOf(head)?.has(prev);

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
 * turned into something else by a word the line doesn't have. So "milk" matches Whole Milk and "bread" matches
 * Sandwich Bread, but "bread" does not match Banana Bread, "apple" not Apple Juice, "butter" not Peanut Butter.
 */
export function typedLineMatches(line, product) {
  const w = words(line.name);
  if (!w.length || w.length > 4) return false;
  const mine = new Set(w);
  const all = new Set([...words(product.name), ...words(product.category), ...words(product.department)]);
  if (!w.every((t) => has(all, t))) return false;
  const spots = headSpots(product);
  const nameW = words(product.name);
  // "bread" in "Banana Bread", "milk" in "Almond Milk": the name itself says it's another product, whatever the category says
  const renamed = (t) => nameW.some((x, i) => i > 0 && forms(t).includes(x) && isModifier(nameW[i - 1], x) && !has(mine, nameW[i - 1]));
  return w.some((t) => !renamed(t) && spots.some((s) => forms(t).includes(s.t) && (!s.prev || !isModifier(s.prev, s.t) || has(mine, s.prev))));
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
  return [...ha].some((t) => has(hb, t));
}

/**
 * The list line a scanned product would replace, or null. Open lines only. A typed (unpriced, unflagged) line is
 * preferred over a priced one. productOfLine(line) -> catalog row of a priced line's SKU, or null.
 */
export function similarLine(items, product, productOfLine = () => null) {
  const open = items.filter((it) => !it.checked);
  const typed = open.find((it) => !it.priced && !it.noMatch && typedLineMatches(it, product));
  if (typed) return typed;
  return open.find((it) => it.priced && pricedLineMatches(productOfLine(it), product)) ?? null;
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
export const UNKNOWN_CODE = 'Not in Wegmans\' online catalog';
