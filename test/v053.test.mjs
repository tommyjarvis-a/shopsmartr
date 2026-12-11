// v0.5.3-alpha: a fifth Wegmans store, Dick Rd. (#80), 651 Dick Road, Depew NY 14043, phone 716-685-8100.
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

test('version 0.5.3-alpha in version.js, package.json and the CHANGELOG; the menu rows still grow to fit a wrapped hint', () => {
  assert.equal(VERSION, '0.5.3-alpha');
  assert.equal(json('package.json').version, VERSION);
  assert.match(read('CHANGELOG.md'), /## \[0\.5\.3-alpha\] - 2026-12-10/);
  assert.match(read('style.css'), /\.shopat-menu \.mi \{[^}]*height: auto; min-height: 48px/, 'the 0.5.2 overlap fix is still in place');
});

test('stores.json lists Wegmans Dick Rd. #80 with the address and phone from wegmans.com; validate passes; the other stores are untouched', () => {
  assert.deepEqual(St.validateStoresDoc(dir), []);
  const s = byId['wegmans-80'];
  assert.deepEqual([s.chain, s.storeId, s.name, s.address, s.city, s.state, s.zip, s.phone, s.url],
    ['wegmans', '80', 'Wegmans Dick Rd.', '651 Dick Road', 'Depew', 'NY', '14043', '716-685-8100', 'https://www.wegmans.com/stores/dick-rd-ny']);
  assert.equal(s.verified, true);
  assert.deepEqual([byId['wegmans-90'].address, byId['wegmans-4'].address, byId['wegmans-25'].address, byId['wegmans-83'].address], ['8270 Transit Road', '851 Fairport Rd.', '3195 Monroe Avenue', '5275 Sheridan Drive']);
});

// ---- the manifest in this repo ----
const live = json('data/prices.json');
const env = { v: 1, kdf: 'PBKDF2-SHA256', iter: 600000, salt: 'AAAAAAAAAAAAAAAAAAAAAA==', iv: 'AAAAAAAAAAAAAAAA', ct: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' };
const fetcher = (map, log = []) => async (u) => { log.push(u); return u in map ? { ok: true, json: async () => map[u] } : { ok: false }; };

test('the manifest lists five stores; #90 stays the primary file; a pending #80 has no file yet', async () => {
  const keys = live.stores.map((s) => s.key);
  assert.equal(keys.length, 5);
  assert.deepEqual(keys.slice(0, 4), ['wegmans:90', 'wegmans:4', 'wegmans:25', 'wegmans:83']);
  assert.equal(keys[4], 'wegmans:80');
  assert.equal(live.file, 'prices.enc');
  const s80 = live.stores[4];
  assert.equal(s80.file, 'prices-80.enc');
  if (s80.pending) assert.ok(!existsSync(new URL('../data/prices-80.enc', import.meta.url)), 'a pending store must not have a file (it is replaced by the first publish)');
  else assert.ok(s80.itemCount > 0 && s80.complete === true);
  const set = await P.loadFeedSet(fetcher({ 'data/prices.json': live, 'data/prices.enc': env }));
  assert.equal(set.primaryKey, 'wegmans:90');
  assert.deepEqual(set.stores.map((s) => s.key), keys);
});

test('the Shop at menu lists the 5th store, Dick Rd., with its name and address (pending: "prices coming soon")', async () => {
  const set = await P.loadFeedSet(fetcher({ 'data/prices.json': live, 'data/prices.enc': env }));
  const offered = SW.offeredStores(set, byId);
  assert.equal(offered.length, 5);
  const o = offered[4];
  assert.deepEqual([o.key, o.name, o.short], ['wegmans:80', 'Wegmans Dick Rd.', 'Dick Rd.']);
  assert.match(o.hint, /^651 Dick Road, Depew/);
  assert.equal(o.pending, live.stores[4].pending === true);
  assert.equal(/prices coming soon/.test(o.hint), o.pending);
  // a published store has no pending hint
  const pub = { ...set, stores: set.stores.map((s) => ({ ...s, pending: undefined })) };
  assert.equal(SW.offeredStores(pub, byId)[4].hint, '651 Dick Road, Depew');
  assert.ok(SW.offeredStores(pub, byId).every((x) => x.pending === false));
  // the four older stores are unchanged in the menu
  assert.deepEqual(offered.slice(0, 4).map((x) => x.short), ['Transit Rd.', 'Fairport Rd.', 'Monroe Ave.', 'Sheridan Dr.']);
});

test('pending #80: no request for its file, not a start store, and the toast names the store', async () => {
  const man = { schema: 'shopsmartr.pricefeed/1', available: true, file: 'prices.enc', updated: 'u', stores: [
    { key: 'wegmans:90', file: 'prices.enc', complete: true }, { key: 'wegmans:83', file: 'prices-83.enc', complete: true },
    { key: 'wegmans:80', file: 'prices-80.enc', itemCount: 0, complete: false, pending: true }] };
  const log = [];
  const set = await P.loadFeedSet(fetcher({ 'data/prices.json': man, 'data/prices.enc': env }, log));
  log.length = 0;
  assert.equal(await P.loadStoreEnvelope(set, 'wegmans:80', fetcher({ 'data/prices-80.enc': env }, log)), null);
  assert.deepEqual(log, [], 'nothing is fetched for a pending store');
  assert.notEqual(await P.loadStoreEnvelope(set, 'wegmans:83', fetcher({ 'data/prices-83.enc': env }, log)), null);
  assert.deepEqual(log, ['data/prices-83.enc']);
  assert.equal(SW.startKey(set, 'wegmans:80'), 'wegmans:90', 'a remembered pending store falls back to the primary');
  assert.equal(SW.startKey(set, 'wegmans:83'), 'wegmans:83');
  assert.equal(SW.pendingText('Wegmans Dick Rd.'), "Wegmans Dick Rd. prices aren't published yet. They arrive after the next price refresh. Your list is unchanged.");
});

test('a published #80 whose file is missing (404) or unreachable degrades to "can\'t open", never a crash', async () => {
  const man = { ...live, stores: live.stores.map((s) => ({ ...s, pending: undefined })) };
  const set = await P.loadFeedSet(fetcher({ 'data/prices.json': man, 'data/prices.enc': env }));
  assert.equal(await P.loadStoreEnvelope(set, 'wegmans:80', fetcher({})), null, 'missing file -> null');
  assert.equal(await P.loadStoreEnvelope(set, 'wegmans:80', async () => { throw new Error('offline'); }), null, 'network error -> null');
  assert.match(read('src/app.js'), /Couldn't open the prices for \$\{SW\.storeName\(key, data\.byId\)\}\. Your list is unchanged\./);
});

// ---- fake catalogs: #90 and #83 have aisles and a walk order; #80 has neither ----
const row = (store, sku, name, o = {}) => ({ chain: 'wegmans', storeId: store, sku, name, price: 2.99, department: 'Dairy', size: '1 gallon', unit: 'gal', unitPriceText: null, ...o });
const doc = (store, items, aisleOrder) => ({ schema: 'shopsmartr.prices/2', asOf: '2026-12-01T00:00:00Z', stores: [{ chain: 'wegmans', storeId: store, name: `Fake ${store}`, ...(aisleOrder ? { aisleOrder } : {}) }], items });
const cat90 = C.normalizeDoc(doc('90', [row('90', '94427', 'Whole Milk', { aisle: 'Dairy 6' }), row('90', '31111', 'Orange juice', { aisle: 'Dairy 5', price: 3.49 }), row('90', '55555', 'Brie wedge', { aisle: 'Cheese Shop', price: 6.49 })], { 'Dairy 6': 5000, 'Dairy 5': 4400, 'Cheese Shop': 1300 }));
const cat83 = C.normalizeDoc(doc('83', [row('83', '94427', 'Whole Milk', { aisle: 'Dairy 5', price: 3.19 }), row('83', '31111', 'Orange juice', { aisle: 'Dairy 5', price: 3.59 })], { 'Dairy 5': 3000 }));
const cat80 = C.normalizeDoc(doc('80', [row('80', '94427', 'Whole Milk', { price: 3.29 }), row('80', '31111', 'Orange juice', { aisle: 'Dairy 6', price: 3.69 })]));   // no aisleOrder; milk has no aisle at all
const line90 = (id, sku) => { const f = C.storeLookup(cat90, 'wegmans:90', byId).find(sku); return { id, name: id, qty: 1, unit: '', notes: '', storeId: f.storeId, priced: f.priced, checked: false }; };

test('switching to Dick Rd.: re-priced by SKU, saved as the Shop store, flagged when not sold, nothing dropped', () => {
  const look = { ...C.storeLookup(cat80, 'wegmans:80', byId), name: SW.storeName('wegmans:80', byId) };
  assert.equal(look.name, 'Wegmans Dick Rd.');
  const st = { ...L.emptyState(), items: [line90('milk', '94427'), line90('oj', '31111'), line90('brie', '55555')] };
  const r = L.switchStore(st, look);
  assert.deepEqual(r.counts, { repriced: 2, noMatch: 1, merged: 0, untouched: 0 });
  const by = Object.fromEntries(r.state.items.map((i) => [i.id, i]));
  assert.deepEqual([by.milk.priced.each, by.milk.priced.storeNo, by.milk.storeId], [3.29, '80', 'wegmans-80']);
  assert.equal(L.noMatchText(by.brie), 'Not sold at Wegmans Dick Rd.');
  assert.equal(r.state.items.length, 3);
  const m = S.memoryStorage();
  S.saveState(st, m);
  assert.equal(SW.saveBeforeSwitch(m, { from: 'wegmans:90', to: 'wegmans:80' }), true);
  SW.writeStoreChoice(m, { shopStore: 'wegmans:80', rxStore: 'wegmans:80' });
  assert.deepEqual(SW.readStoreChoice(m), { shopStore: 'wegmans:80', rxStore: 'wegmans:80' });
  assert.equal(JSON.parse(m.getItem(SW.BEFORE_SWITCH_KEY)).to, 'wegmans:80');
  assert.equal(SW.dirIdOf('wegmans:80'), 'wegmans-80');
});

test('no aisle data for #80: lines show no aisle (not #90\'s or #83\'s), have no walk-order number, and Aisle sort stays a total order', () => {
  const look = { ...C.storeLookup(cat80, 'wegmans:80', byId), name: 'Wegmans Dick Rd.' };
  const st = { ...L.emptyState(), items: [line90('milk', '94427'), line90('oj', '31111')] };
  assert.equal(st.items[0].priced.aisle, 'Dairy 6'); assert.equal(st.items[0].priced.pos, 5000);
  const r = L.switchStore(st, look);
  const by = Object.fromEntries(r.state.items.map((i) => [i.id, i]));
  assert.ok(!by.milk.priced.aisle, 'milk has no aisle at #80 -> none, not "Dairy 6"');
  assert.equal(by.milk.priced.pos, undefined, 'and no #90 walk-order number');
  assert.equal(by.oj.priced.aisle, 'Dairy 6'); assert.equal(by.oj.priced.pos, undefined, 'a row aisle without a store walk order has no position');
  // the walk-order lookup for a catalog store without aisleOrder says "unknown", even for an aisle name #90 and #83 know
  const all = { stores: [...cat90.stores, ...cat83.stores, ...cat80.stores] };
  const posOf = SW.aislePosFn(all);
  assert.equal(posOf(by.oj), undefined);
  assert.equal(posOf(line90('oj', '31111')), 4400, '#90 still has its own order');
  const sorted = L.sortItems(r.state.items, { by: 'aisle' }, posOf);
  assert.equal(sorted.length, 2);
  assert.deepEqual(L.sortItems(r.state.items, { by: 'aisle' }, posOf).map((i) => i.id), L.sortItems([...r.state.items].reverse(), { by: 'aisle' }, posOf).map((i) => i.id), 'total order');
  assert.equal(cat80.stores[0].aisleOrder ?? null, null);
});

test('switching from #83 Sheridan Dr. to #80: #80 gets no aisle from #83 either', () => {
  const f83 = C.storeLookup(cat83, 'wegmans:83', byId).find('94427');
  const st = { ...L.emptyState(), items: [{ id: 'milk', name: 'milk', qty: 1, unit: '', notes: '', storeId: f83.storeId, priced: f83.priced, checked: false }] };
  assert.equal(st.items[0].priced.aisle, 'Dairy 5');
  const look = { ...C.storeLookup(cat80, 'wegmans:80', byId), name: 'Wegmans Dick Rd.' };
  const r = L.switchStore(st, look);
  assert.ok(!r.state.items[0].priced.aisle);
  assert.equal(r.state.items[0].priced.pos, undefined);
});
