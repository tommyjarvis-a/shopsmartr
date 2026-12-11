// v0.5.1-alpha: a fourth Wegmans store, Sheridan Dr. (#83), 5275 Sheridan Drive, Williamsville NY 14221 (town of Amherst).
// All data here is FAKE; no price file, passphrase or key is read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import * as L from '../src/list.js';
import * as C from '../src/catalog.js';
import * as P from '../src/prices.js';
import * as S from '../src/storage.js';
import * as SW from '../src/storeswitch.js';
import * as St from '../src/stores.js';
import { VERSION } from '../src/version.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const json = (f) => JSON.parse(read(f));
const dir = json('data/stores.json');
const byId = Object.fromEntries(dir.stores.map((s) => [s.id, s]));

test('version 0.5.1-alpha (or its 0.5.2 menu fix) in version.js, package.json and the CHANGELOG', () => {
  assert.match(VERSION, /^0\.5\.[1-9]\d*-alpha$/);   // v0.5.3: the number moves on; the 0.5.1 section stays in the changelog
  assert.equal(json('package.json').version, VERSION);
  assert.match(read('CHANGELOG.md'), /## \[0\.5\.1-alpha\] - 2026-12-10/);
  assert.match(read('style.css'), /\.shopat-menu \.mi \{[^}]*height: auto; min-height: 48px/, '0.5.2: menu rows grow to fit a wrapped hint');
});

test('stores.json lists Wegmans Sheridan Dr. #83 with the address from wegmans.com; validate passes; the other stores are untouched', () => {
  assert.deepEqual(St.validateStoresDoc(dir), []);
  const s = byId['wegmans-83'];
  assert.deepEqual([s.chain, s.storeId, s.name, s.address, s.city, s.state, s.zip, s.url],
    ['wegmans', '83', 'Wegmans Sheridan Dr.', '5275 Sheridan Drive', 'Williamsville', 'NY', '14221', 'https://www.wegmans.com/stores/sheridan-dr-ny']);
  assert.equal(s.verified, true);
  assert.deepEqual([byId['wegmans-90'].address, byId['wegmans-4'].address, byId['wegmans-25'].address], ['8270 Transit Road', '851 Fairport Rd.', '3195 Monroe Avenue']);
});

// ---- the live manifest in this repo ----
const live = json('data/prices.json');
const env = { v: 1, kdf: 'PBKDF2-SHA256', iter: 600000, salt: 'AAAAAAAAAAAAAAAAAAAAAA==', iv: 'AAAAAAAAAAAAAAAA', ct: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' };
const fetcher = (map, log = []) => async (u) => { log.push(u); return u in map ? { ok: true, json: async () => map[u] } : { ok: false }; };

test('the manifest lists four stores in order; #90 stays the primary file; a pending #83 has no file yet', async () => {
  assert.deepEqual(live.stores.map((s) => s.key).slice(0, 4), ['wegmans:90', 'wegmans:4', 'wegmans:25', 'wegmans:83']);   // v0.5.3: #80 follows
  assert.equal(live.file, 'prices.enc');
  const s83 = live.stores[3];
  assert.equal(s83.file, 'prices-83.enc');
  if (s83.pending) assert.ok(!existsSync(new URL('../data/prices-83.enc', import.meta.url)), 'a pending store must not have a file (it is replaced by the first publish)');
  else assert.ok(s83.itemCount > 0 && s83.complete === true);
  const set = await P.loadFeedSet(fetcher({ 'data/prices.json': live, 'data/prices.enc': env }));
  assert.equal(set.primaryKey, 'wegmans:90');
  assert.deepEqual(set.stores.map((s) => s.key).slice(0, 4), ['wegmans:90', 'wegmans:4', 'wegmans:25', 'wegmans:83']);
});

test('the Shop at menu lists the 4th store with its name and address (pending: "prices coming soon")', async () => {
  const set = await P.loadFeedSet(fetcher({ 'data/prices.json': live, 'data/prices.enc': env }));
  const offered = SW.offeredStores(set, byId);
  assert.ok(offered.length >= 4);   // v0.5.3 adds a 5th
  const o = offered[3];
  assert.deepEqual([o.key, o.name, o.short], ['wegmans:83', 'Wegmans Sheridan Dr.', 'Sheridan Dr.']);
  assert.match(o.hint, /^5275 Sheridan Drive, Williamsville/);
  assert.equal(o.pending, live.stores[3].pending === true);
  assert.equal(/prices coming soon/.test(o.hint), o.pending);
  // a published store has no pending hint
  const pub = { ...set, stores: set.stores.map((s) => ({ ...s, pending: undefined })) };
  assert.equal(SW.offeredStores(pub, byId)[3].hint, '5275 Sheridan Drive, Williamsville');
  assert.ok(SW.offeredStores(pub, byId).every((x) => x.pending === false));
});

test('pending: no request for its file, not a start store, cleaned strictly, and the toast says what to expect', async () => {
  const man = { schema: 'shopsmartr.pricefeed/1', available: true, file: 'prices.enc', updated: 'u', stores: [
    { key: 'wegmans:90', file: 'prices.enc', complete: true }, { key: 'wegmans:83', file: 'prices-83.enc', itemCount: 0, complete: false, pending: true },
    { key: 'wegmans:4', file: 'prices-4.enc', pending: 'yes' }, { key: 'wegmans:25', file: 'prices-25.enc', pending: false }] };
  const log = [];
  const set = await P.loadFeedSet(fetcher({ 'data/prices.json': man, 'data/prices.enc': env }, log));
  assert.deepEqual(set.stores.map((s) => [s.key, s.pending === true]), [['wegmans:90', false], ['wegmans:83', true], ['wegmans:4', false], ['wegmans:25', false]], 'only a real true counts');
  log.length = 0;
  assert.equal(await P.loadStoreEnvelope(set, 'wegmans:83', fetcher({ 'data/prices-83.enc': env }, log)), null);
  assert.deepEqual(log, [], 'nothing is fetched for a pending store');
  assert.notEqual(await P.loadStoreEnvelope(set, 'wegmans:25', fetcher({ 'data/prices-25.enc': env }, log)), null);
  assert.deepEqual(log, ['data/prices-25.enc']);
  assert.equal(SW.startKey(set, 'wegmans:83'), 'wegmans:90', 'a remembered pending store falls back to the primary');
  assert.equal(SW.startKey(set, 'wegmans:25'), 'wegmans:25');
  assert.equal(SW.pendingText('Wegmans Sheridan Dr.'), "Wegmans Sheridan Dr. prices aren't published yet. They arrive after the next price refresh. Your list is unchanged.");
  const app = read('src/app.js');
  assert.match(app, /class PendingStoreError/); assert.match(app, /err instanceof PendingStoreError \? SW\.pendingText/);
  assert.match(app, /op\.disabled = o\.pending/);
});

test('a published store whose file is missing (404) degrades to "can\'t open", never a crash', async () => {
  const man = { ...live, stores: live.stores.map((s) => ({ ...s, pending: undefined })) };
  const set = await P.loadFeedSet(fetcher({ 'data/prices.json': man, 'data/prices.enc': env }));
  assert.equal(await P.loadStoreEnvelope(set, 'wegmans:83', fetcher({})), null, 'missing file -> null');
  assert.equal(await P.loadStoreEnvelope(set, 'wegmans:83', async () => { throw new Error('offline'); }), null, 'network error -> null');
  assert.match(read('src/app.js'), /Couldn't open the prices for \$\{SW\.storeName\(key, data\.byId\)\}\. Your list is unchanged\./);
});

// ---- fake catalogs: #90 has aisles and a walk order; #83 has neither ----
const row = (store, sku, name, o = {}) => ({ chain: 'wegmans', storeId: store, sku, name, price: 2.99, department: 'Dairy', size: '1 gallon', unit: 'gal', unitPriceText: null, ...o });
const doc = (store, items, aisleOrder) => ({ schema: 'shopsmartr.prices/2', asOf: '2026-12-01T00:00:00Z', stores: [{ chain: 'wegmans', storeId: store, name: `Fake ${store}`, ...(aisleOrder ? { aisleOrder } : {}) }], items });
const cat90 = C.normalizeDoc(doc('90', [row('90', '94427', 'Whole Milk', { aisle: 'Dairy 6' }), row('90', '31111', 'Orange juice', { aisle: 'Dairy 5', price: 3.49 }), row('90', '55555', 'Brie wedge', { aisle: 'Cheese Shop', price: 6.49 })], { 'Dairy 6': 5000, 'Dairy 5': 4400, 'Cheese Shop': 1300 }));
const cat83 = C.normalizeDoc(doc('83', [row('83', '94427', 'Whole Milk', { price: 3.19 }), row('83', '31111', 'Orange juice', { aisle: 'Dairy 6', price: 3.59 })]));   // no aisleOrder; milk has no aisle at all
const line90 = (id, sku) => { const f = C.storeLookup(cat90, 'wegmans:90', byId).find(sku); return { id, name: id, qty: 1, unit: '', notes: '', storeId: f.storeId, priced: f.priced, checked: false }; };

test('switching to Sheridan Dr.: re-priced by SKU, saved as the Shop store, flagged when not sold, nothing dropped', () => {
  const look = { ...C.storeLookup(cat83, 'wegmans:83', byId), name: SW.storeName('wegmans:83', byId) };
  assert.equal(look.name, 'Wegmans Sheridan Dr.');
  const st = { ...L.emptyState(), items: [line90('milk', '94427'), line90('oj', '31111'), line90('brie', '55555')] };
  const r = L.switchStore(st, look);
  assert.deepEqual(r.counts, { repriced: 2, noMatch: 1, merged: 0, untouched: 0 });
  const by = Object.fromEntries(r.state.items.map((i) => [i.id, i]));
  assert.deepEqual([by.milk.priced.each, by.milk.priced.storeNo, by.milk.storeId], [3.19, '83', 'wegmans-83']);
  assert.equal(L.noMatchText(by.brie), 'Not sold at Wegmans Sheridan Dr.');
  assert.equal(r.state.items.length, 3);
  // the choice is remembered, with an undo copy of the list
  const m = S.memoryStorage();
  S.saveState(st, m);
  assert.equal(SW.saveBeforeSwitch(m, { from: 'wegmans:90', to: 'wegmans:83' }), true);
  SW.writeStoreChoice(m, { shopStore: 'wegmans:83', rxStore: 'wegmans:83' });
  assert.deepEqual(SW.readStoreChoice(m), { shopStore: 'wegmans:83', rxStore: 'wegmans:83' });
  assert.equal(JSON.parse(m.getItem(SW.BEFORE_SWITCH_KEY)).to, 'wegmans:83');
  assert.equal(SW.dirIdOf('wegmans:83'), 'wegmans-83');
});

test('no aisle data for #83: lines show no aisle (not #90\'s), have no walk-order number, and Aisle sort stays a total order', () => {
  const look = { ...C.storeLookup(cat83, 'wegmans:83', byId), name: 'Wegmans Sheridan Dr.' };
  const st = { ...L.emptyState(), items: [line90('milk', '94427'), line90('oj', '31111')] };
  assert.equal(st.items[0].priced.aisle, 'Dairy 6'); assert.equal(st.items[0].priced.pos, 5000);
  const r = L.switchStore(st, look);
  const by = Object.fromEntries(r.state.items.map((i) => [i.id, i]));
  assert.ok(!by.milk.priced.aisle, 'milk has no aisle at #83 -> none, not "Dairy 6"');
  assert.equal(by.milk.priced.pos, undefined, 'and no #90 walk-order number');
  assert.equal(by.oj.priced.aisle, 'Dairy 6'); assert.equal(by.oj.priced.pos, undefined, 'a row aisle without a store walk order has no position');
  // the walk-order lookup for a catalog store without aisleOrder says "unknown", even for an aisle name #90 knows
  const both = { stores: [...cat90.stores, ...cat83.stores] };
  const posOf = SW.aislePosFn(both);
  assert.equal(posOf(by.oj), undefined);
  assert.equal(posOf(line90('oj', '31111')), 4400, '#90 still has its own order');
  // Aisle sort does not throw and keeps every line (name order without positions)
  const sorted = L.sortItems(r.state.items, { by: 'aisle' }, posOf);
  assert.equal(sorted.length, 2);
  assert.deepEqual(L.sortItems(r.state.items, { by: 'aisle' }, posOf).map((i) => i.id), L.sortItems([...r.state.items].reverse(), { by: 'aisle' }, posOf).map((i) => i.id), 'total order');
  // a store with a catalog row but no aisleOrder key at all
  assert.equal(cat83.stores[0].aisleOrder ?? null, null);
});
