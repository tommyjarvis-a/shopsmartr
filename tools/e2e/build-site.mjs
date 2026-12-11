// Dev-only (not part of npm test, not part of the app). Builds a scratch copy of the app plus a FAKE five-store
// encrypted price feed, for the browser smoke test (smoke.mjs). Only made-up items and a throwaway passphrase
// generated for each run are used: no real feed, no real passphrase, nothing is written inside the repo.
//   E2E_SITE   output folder (default: <os tmp>/shopsmartr-e2e/site; it is emptied first)
import { cpSync, rmSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { webcrypto, randomBytes } from 'node:crypto';
import { checkDigit, expandUpcE } from '../../src/scan.js';

export const REPO = fileURLToPath(new URL('../../', import.meta.url));

// Same envelope v1 as the app reads (AES-GCM-256, PBKDF2-SHA256 600k, AAD shopsmartr.prices.enc/v1).
async function encryptV1(obj, passphrase) {
  const te = new TextEncoder(); const iter = 600000; const aad = 'shopsmartr.prices.enc/v1';
  const salt = webcrypto.getRandomValues(new Uint8Array(16)); const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const base = await webcrypto.subtle.importKey('raw', te.encode(passphrase.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  const key = await webcrypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const ct = new Uint8Array(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(aad), tagLength: 128 }, key, te.encode(JSON.stringify(obj))));
  const b64 = (u) => Buffer.from(u).toString('base64');
  return { v: 1, kdf: 'PBKDF2-SHA256', iter, alg: 'AES-GCM-256', aad, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}

// Made-up barcodes (valid check digits). Each store file uses a different feed shape, as the app must read all three:
// #90 has `upcs` on every item (shopsmartr-data 0.6.0), #4 only `upc` (feeds before 0.6.0), #25 `upcs` only when >1.
const A = (b11) => `00${b11}${checkDigit(b11)}`;
export const CODES = {
  milk: A('07789094427'), milk2: A('07789094428'), bananas: '00204011000008', brie: A('07789055555'),
  oj: `00${expandUpcE('04252614')}`, pasta: A('07789070001'), roses: A('07789070002'), unknown: A('01234567890'),
};
const CODES_OF = { 94427: [CODES.milk, CODES.milk2], 92685: [CODES.bananas], 55555: [CODES.brie], 31111: [CODES.oj], 70001: [CODES.pasta], 70002: [CODES.roses] };
const CATEGORY = { 94427: 'Milk', 92685: 'Bananas', 55555: 'Brie', 31111: 'Orange Juice', 70001: 'Pasta', 70002: 'Roses' };
const codesFor = (store, sku) => { const c = CODES_OF[sku]; if (!c) return {}; if (store === 4) return { upc: c[0] }; if (store === 90 || c.length > 1) return { upc: c[0], upcs: c }; return { upc: c[0] }; };

// v0.4.5: `repo` builds another checkout (before/after screenshots), `extra` adds made-up catalog rows (long names).
export async function buildSite({ site = process.env.E2E_SITE || join(tmpdir(), 'shopsmartr-e2e', 'site'), repo = REPO, extra = [] } = {}) {
const SITE = resolve(site);
if (!SITE.includes('shopsmartr-e2e') && !process.env.E2E_SITE) throw new Error('refusing to clean an unexpected folder');
rmSync(SITE, { recursive: true, force: true });
mkdirSync(SITE, { recursive: true });
for (const f of ['index.html', 'style.css', 'tokens.css', 'manifest.webmanifest', 'favicon.ico', 'src', 'fonts', 'icons']) if (existsSync(join(repo, f))) cpSync(join(repo, f), join(SITE, f), { recursive: true });
mkdirSync(join(SITE, 'data'), { recursive: true });
for (const f of ['stores.json', 'zips.json']) cpSync(join(repo, 'data', f), join(SITE, 'data', f));   // static directories only; the real encrypted feeds are never copied
const PASS = `throwaway-${randomBytes(9).toString('hex')}`;
const AIS = {
  90: { Produce: 500, 'Cheese Shop': 1300, 'Dairy 5': 4400, 'Dairy 6': 5000, 'Aisle 9': 8000 },
  4: { Floral: 500, 'Aisle A': 700, Produce: 2000, 'Dairy 2': 3200, 'Dairy 3': 3800, 'Aisle 9': 7000 },
  25: { Produce: 500, 'Cheese Shop': 700, 'Dairy 5': 4400, 'Dairy 6': 5000, 'Aisle 9': 9000 },
};
const base = [...extra,
  ['94427', 'Whole Milk', 2.99, { 90: 'Dairy 6', 4: 'Dairy 2', 25: 'Dairy 6' }, 'Dairy', 'gallon'],
  ['92685', 'Bananas', 0.19, { 90: 'Produce', 4: 'Produce', 25: 'Produce' }, 'Produce', 'lb'],
  ['55555', 'Brie wedge', 6.49, { 90: 'Cheese Shop', 25: 'Cheese Shop' }, 'Cheese', '8 oz'],   // not at #4
  ['31111', 'Orange juice', 3.49, { 90: 'Dairy 5', 4: 'Dairy 3', 25: 'Dairy 5' }, 'Dairy', '52 oz'],
  ['70001', 'Pasta penne', 1.79, { 90: 'Aisle 9', 4: 'Aisle 9', 25: 'Aisle 9' }, 'Grocery', '16 oz'],
  ['70002', 'Roses', 9.99, { 4: 'Floral' }, 'Produce & Floral', 'bunch'],
];
const mk = (store) => ({ schema: 'shopsmartr.prices/2', asOf: '2026-12-01T12:00:00Z',
  stores: [{ chain: 'wegmans', storeId: String(store), name: `Wegmans #${store}`, aisleOrder: AIS[store] }],
  items: base.filter((b) => b[3][store]).map(([sku, name, price, aisles, department, size]) => ({ chain: 'wegmans', storeId: String(store), sku, name: `${name}`, price: store === 4 && sku === '94427' ? 3.09 : price, aisle: aisles[store], department, size, unit: 'ea', unitPriceText: null, soldByWeight: false, onSale: false, category: CATEGORY[sku], ...codesFor(store, sku) })) });
for (const [store, file] of [[90, 'prices.enc'], [4, 'prices-4.enc'], [25, 'prices-25.enc']]) {
  writeFileSync(`${SITE}/data/${file}`, JSON.stringify(await encryptV1(mk(store), PASS)));
}
// v0.5.1: #83 Sheridan Dr. A FAKE file with NO aisle data at all (no aisleOrder, no aisle on the rows: the state before its first
// crawl's aisles are known). The default manifest lists #83 as pending (no file requested); prices-83live.json lists it as published.
const mk83 = { schema: 'shopsmartr.prices/2', asOf: '2026-12-01T12:00:00Z', stores: [{ chain: 'wegmans', storeId: '83', name: 'Wegmans #83' }],
  items: [['94427', 'Whole Milk', 3.19, 'Dairy', 'gallon'], ['92685', 'Bananas', 0.19, 'Produce', 'lb'], ['31111', 'Orange juice', 3.59, 'Dairy', '52 oz']]
    .map(([sku, name, price, department, size]) => ({ chain: 'wegmans', storeId: '83', sku, name, price, department, size, unit: 'ea', unitPriceText: null, soldByWeight: false, onSale: false, category: CATEGORY[sku], ...codesFor(83, sku) })) };
writeFileSync(`${SITE}/data/prices-83.enc`, JSON.stringify(await encryptV1(mk83, PASS)));
const entry = (id, file) => ({ key: `wegmans:${id}`, storeId: String(id), file, updated: '2026-12-01T12:00Z', itemCount: 5, complete: true, envelope: 1 });
writeFileSync(`${SITE}/data/prices.json`, JSON.stringify({ schema: 'shopsmartr.pricefeed/1', available: true, file: 'prices.enc', updated: '2026-12-01T12:00Z', dataSchema: 'shopsmartr.prices/2', envelope: 1, itemCount: 5, complete: true, stores: [entry(90, 'prices.enc'), entry(4, 'prices-4.enc'), entry(25, 'prices-25.enc'), { ...entry(83, 'prices-83.enc'), updated: null, itemCount: 0, complete: false, pending: true }] }));
writeFileSync(`${SITE}/data/prices-83live.json`, JSON.stringify({ schema: 'shopsmartr.pricefeed/1', available: true, file: 'prices.enc', updated: '2026-12-01T12:00Z', dataSchema: 'shopsmartr.prices/2', envelope: 1, itemCount: 5, complete: true, stores: [entry(90, 'prices.enc'), entry(4, 'prices-4.enc'), entry(25, 'prices-25.enc'), entry(83, 'prices-83.enc')] }));
// v0.5.3: #80 Dick Rd., the same way: a FAKE file with NO aisle data. prices-80pending.json = the real situation today (#83 published, #80 pending);
// prices-80live.json = #80 published too.
const mk80 = { ...mk83, stores: [{ chain: 'wegmans', storeId: '80', name: 'Wegmans #80' }], items: mk83.items.map((it) => ({ ...it, storeId: '80', price: it.price + 0.1 })) };
writeFileSync(`${SITE}/data/prices-80.enc`, JSON.stringify(await encryptV1(mk80, PASS)));
const man80 = (live80) => JSON.stringify({ schema: 'shopsmartr.pricefeed/1', available: true, file: 'prices.enc', updated: '2026-12-01T12:00Z', dataSchema: 'shopsmartr.prices/2', envelope: 1, itemCount: 5, complete: true, stores: [entry(90, 'prices.enc'), entry(4, 'prices-4.enc'), entry(25, 'prices-25.enc'), entry(83, 'prices-83.enc'), live80 ? entry(80, 'prices-80.enc') : { ...entry(80, 'prices-80.enc'), updated: null, itemCount: 0, complete: false, pending: true }] });
writeFileSync(`${SITE}/data/prices-80pending.json`, man80(false));
writeFileSync(`${SITE}/data/prices-80live.json`, man80(true));
writeFileSync(`${SITE}/data/prices-single.json`, JSON.stringify({ schema: 'shopsmartr.pricefeed/1', available: true, file: 'prices.enc', updated: '2026-12-01T12:00Z', dataSchema: 'shopsmartr.prices/2', envelope: 1, itemCount: 5, complete: true }));
writeFileSync(`${SITE}/data/recipes.json`, JSON.stringify({ schema: 'shopsmartr.recipefeed/1', available: false }));
return { site: SITE, pass: PASS };
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) { const r = await buildSite(); console.log(`fake site ready in ${r.site}`); }
