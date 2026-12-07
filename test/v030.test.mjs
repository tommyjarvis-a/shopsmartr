// v0.3.0-alpha: three stores (#90, #4 Fairport Rd., #25 Monroe Ave.) and the list's "Shop at" switch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as L from '../src/list.js';
import * as C from '../src/catalog.js';
import * as P from '../src/prices.js';
import * as S from '../src/storage.js';
import * as B from '../src/backup.js';
import * as K from '../src/keys.js';
import * as SW from '../src/storeswitch.js';
import * as St from '../src/stores.js';
import { VERSION } from '../src/version.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const json = (f) => JSON.parse(read(f));
const byId = { 'wegmans-90': { name: 'Wegmans Transit Rd.', address: '8270 Transit Road', city: 'Williamsville' },
  'wegmans-4': { name: 'Wegmans Fairport Rd.', address: '851 Fairport Rd.', city: 'East Rochester' },
  'wegmans-25': { name: 'Wegmans Monroe Ave.', address: '3195 Monroe Avenue', city: 'Rochester' } };

// ---- fake per-store catalogs (FAKE data; same SKUs, different aisles/prices/coverage) ----
const row = (store, sku, name, o = {}) => ({ chain: 'wegmans', storeId: store, sku, name, price: 2.99, department: 'Dairy', aisle: 'Dairy 6', size: '1 gallon', unit: 'gal', unitPriceText: '$2.99/gallon', unitPrice: 2.99, soldByWeight: false, ...o });
const AISLES = {
  90: { Produce: 500, 'Cheese Shop': 1300, 'Dairy 5': 4400, 'Dairy 6': 5000 },
  4: { Floral: 500, 'Aisle A': 700, Produce: 2000, 'Dairy 2': 3200, 'Dairy 3': 3800 },
  25: { Produce: 500, 'Produce - Bananas': 551, 'Cheese Shop': 700, 'Dairy 6': 5000, 'Dairy 5': 4400 },
};
const doc = (store, items) => ({ schema: 'shopsmartr.prices/2', asOf: '2026-12-01T00:00:00Z', stores: [{ chain: 'wegmans', storeId: store, name: `Fake ${store}`, aisleOrder: AISLES[store] }], items });
const cat90 = C.normalizeDoc(doc('90', [
  row('90', '94427', 'Wegmans Vitamin D Whole Milk'),
  row('90', '92685', 'Bananas, Sold by the Each', { price: 0.19, aisle: 'Produce', department: 'Produce', soldByWeight: true, unitPrice: 0.49, unitPriceText: '$0.49/lb.', unit: 'lb', size: null }),
  row('90', '55555', 'Brie wedge', { price: 6.49, aisle: 'Cheese Shop', department: 'Cheese', size: '8 oz', unitPriceText: '$12.98/lb.', unitPrice: 12.98, unit: 'lb' }),
  row('90', '31111', 'Orange juice', { price: 3.49, aisle: 'Dairy 5', size: '52 oz', unitPriceText: null, unitPrice: null, unit: '' }),
]));
const cat4 = C.normalizeDoc(doc('4', [
  row('4', '94427', 'Wegmans Vitamin D Whole Milk', { aisle: 'Dairy 2', price: 3.09 }),
  row('4', '92685', 'Bananas, Sold by the Each', { price: 0.19, aisle: 'Produce', department: 'Produce', soldByWeight: true, unitPrice: 0.49, unitPriceText: '$0.49/lb.', unit: 'lb', size: null }),
  row('4', '31111', 'Orange juice', { price: 3.49, aisle: 'Dairy 3', size: '52 oz', unitPriceText: null, unitPrice: null, unit: '' }),   // no Brie at #4
]));
const look = (cat, key) => ({ ...C.storeLookup(cat, key, byId), name: SW.storeName(key, byId) });
const pricedAt90 = (sku) => { const l = C.storeLookup(cat90, 'wegmans:90', byId); return l.find(sku); };
const line = (id, sku, o = {}) => { const f = pricedAt90(sku); return { id, name: C.getItem(cat90, C.skuIndex(cat90, 'wegmans:90').get(sku)).name, qty: 1, unit: '', notes: '', storeId: f.storeId, priced: f.priced, checked: false, ...o }; };

test('version 0.3.0-alpha (or later) in version.js, package.json and the CHANGELOG', () => {
  assert.match(VERSION, /^0\.[345]\.\d+-alpha(\.\d+)?$/);   // v0.4.1: exact version is checked in v041.test.mjs
  assert.equal(json('package.json').version, VERSION);
  assert.match(read('CHANGELOG.md'), /## \[0\.3\.0-alpha\]/);
});

test('stores.json has the two Rochester stores with the verified numbers and addresses; validate passes', () => {
  const doc = json('data/stores.json');
  assert.deepEqual(St.validateStoresDoc(doc), []);
  const f = doc.stores.find((s) => s.id === 'wegmans-4');
  const m = doc.stores.find((s) => s.id === 'wegmans-25');
  assert.deepEqual([f.storeId, f.address, f.city, f.zip, f.name], ['4', '851 Fairport Rd.', 'East Rochester', '14445', 'Wegmans Fairport Rd.']);
  assert.deepEqual([m.storeId, m.address, m.city, m.zip, m.name], ['25', '3195 Monroe Avenue', 'Rochester', '14618', 'Wegmans Monroe Ave.']);
  assert.ok(doc.stores.some((s) => s.id === 'wegmans-90' && s.address === '8270 Transit Road'), 'the existing store is untouched');
});

test('catalog keeps each store aisleOrder; lines get priced.pos only when the feed has one', () => {
  assert.equal(cat4.stores[0].aisleOrder.Floral, 500);
  const f = pricedAt90('94427');
  assert.equal(f.priced.pos, 5000); assert.equal(f.priced.aisle, 'Dairy 6'); assert.equal(f.storeId, 'wegmans-90');
  const noOrder = C.normalizeDoc({ ...doc('90', [row('90', '1', 'X')]), stores: [{ chain: 'wegmans', storeId: '90' }] });
  const g = C.pricedFields(noOrder, C.getItem(noOrder, 0), byId);
  assert.ok(!('pos' in g.priced), 'a feed without aisleOrder adds no pos key (older shape stays identical)');
  assert.equal(C.cleanAisleOrder({ a: 1, '': 2, b: 'x', c: -1 }) && Object.keys(C.cleanAisleOrder({ a: 1, '': 2, b: 'x', c: -1 })).join(), 'a');
  assert.equal(C.cleanAisleOrder([]), null);
});

test('frozen v0.2.6 save: loads, saves back identical, and gains no new fields', () => {
  const raw = read('test/fixtures/save-v026.json').trim();
  const st = S.deserialize(raw);
  assert.equal(st.items.length, 7);
  assert.deepEqual(JSON.parse(S.serialize(st)), JSON.parse(raw), 'lossless round trip');
  for (const it of st.items) { assert.ok(!('noMatch' in it)); if (it.priced) assert.ok(!('pos' in it.priced)); }
  const brie = st.items.find((i) => i.id === 'i-brie');
  assert.deepEqual([brie.recipe.id, brie.covers, brie.priced.onSale], ['77', 'cheese', true]);
  assert.equal(S.deserialize(raw).items.find((i) => i.id === 'i-oj').checked, true);
});

test('frozen v0.2.6 backup file loads, and backs up again losslessly', () => {
  const text = read('test/fixtures/backup-v026.json');
  const r = B.parseBackup(text);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.backup.state.items.length, 7);
  assert.equal(r.backup.shopStore, 'wegmans:90');
  const again = B.makeBackup({ state: r.backup.state, favs: r.backup.favs, shopStore: r.backup.shopStore, appVersion: VERSION, now: new Date('2026-12-02T00:00:00Z'), saveId: 'x' });
  assert.deepEqual(again.list.items, JSON.parse(text).list.items);
});

test('switching to Fairport Rd.: re-priced and re-aisled by SKU, flagged when not sold, nothing dropped', () => {
  const items = [line('milk', '94427', { qty: 2 }), line('ban', '92685', { qty: 6 }), line('brie', '55555'), line('oj', '31111', { checked: true }),
    { id: 'manual', name: 'candles', qty: 1, unit: '', notes: '', storeId: 'wegmans-90', checked: false },
    { id: 'any', name: 'plates', qty: 1, unit: 'pack', notes: '', storeId: '', checked: false },
    { id: 'tops', name: 'Tops bread', qty: 1, unit: '', notes: '', storeId: 'tops-1', checked: false }];
  const st = { ...L.emptyState(), items };
  const r = L.switchStore(st, look(cat4, 'wegmans:4'));
  assert.deepEqual(r.counts, { repriced: 3, noMatch: 1, merged: 0, untouched: 3 });
  assert.equal(r.state.items.length, items.length, 'no line is dropped');
  const by = Object.fromEntries(r.state.items.map((i) => [i.id, i]));
  assert.deepEqual([by.milk.priced.each, by.milk.priced.aisle, by.milk.priced.pos, by.milk.storeId, by.milk.priced.storeNo], [3.09, 'Dairy 2', 3200, 'wegmans-4', '4']);
  assert.equal(by.milk.qty, 2); assert.equal(L.lineTotal(by.milk), 6.18);
  assert.equal(by.oj.checked, true, 'checked state is kept'); assert.equal(by.oj.priced.aisle, 'Dairy 3');
  // flagged: no price, old price remembered, still on the list, in the new store's section
  assert.equal(by.brie.priced, undefined);
  assert.equal(by.brie.storeId, 'wegmans-4');
  assert.deepEqual([by.brie.noMatch.storeKey, by.brie.noMatch.store, by.brie.noMatch.sku, by.brie.noMatch.was.each, by.brie.noMatch.was.aisle], ['wegmans:4', 'Wegmans Fairport Rd.', '55555', 6.49, 'Cheese Shop']);
  assert.equal(L.noMatchText(by.brie), 'Not sold at Wegmans Fairport Rd.');
  assert.equal(L.lineTotal(by.brie), null);
  // left alone
  for (const id of ['manual', 'any', 'tops']) assert.equal(by[id], items.find((i) => i.id === id), `${id} untouched (same object)`);
  // totals leave the flagged line out and count it separately
  const t = L.totals(r.state.items);
  assert.equal(t.noMatch, 1); assert.equal(t.unpriced, 3 /* manual, any, tops */);
  assert.equal(t.all, Math.round((6.18 + 1.14 + 3.49) * 100) / 100);
  // the sections: Fairport section holds the flagged line and the re-priced ones
  const secs = L.storeSections(r.state.items, byId, null, []);
  const f4 = secs.find((s) => s.key === 'wegmans-4');
  assert.deepEqual(f4.items.map((i) => i.id).sort(), ['ban', 'brie', 'milk', 'oj']);
  assert.equal(f4.total.noMatch, 1);
});

test('switching back re-prices a flagged line when the store carries it; switching is repeatable', () => {
  const st0 = { ...L.emptyState(), items: [line('brie', '55555'), line('milk', '94427')] };
  const at4 = L.switchStore(st0, look(cat4, 'wegmans:4')).state;
  assert.ok(at4.items[0].noMatch);
  const back = L.switchStore(at4, look(cat90, 'wegmans:90'));
  assert.deepEqual(back.counts, { repriced: 2, noMatch: 0, merged: 0, untouched: 0 });
  const b = back.state.items[0];
  assert.equal(b.noMatch, undefined); assert.equal(b.priced.each, 6.49); assert.equal(b.priced.aisle, 'Cheese Shop'); assert.equal(b.priced.pos, 1300);
  assert.deepEqual(back.state.items[1].priced, st0.items[1].priced, 'milk is back to its Transit Rd. snapshot');
  // a flagged line flagged again keeps the ORIGINAL old price (was), not nothing
  const again = L.switchStore(at4, look(cat4, 'wegmans:4'));
  assert.equal(again.state.items[0].noMatch.was.each, 6.49);
});

test('lines for the same SKU and unit that land on one store are merged; checked lines are not', () => {
  const a = line('a', '94427', { qty: 1, notes: 'whole' });
  const b = { ...line('b', '94427', { qty: 2, notes: '2%?' }), storeId: 'wegmans-25', priced: { ...pricedAt90('94427').priced, storeNo: '25', store: 'Wegmans #25' } };
  const c = line('c', '94427', { qty: 5, checked: true });
  const r = L.switchStore({ ...L.emptyState(), items: [a, b, c] }, look(cat4, 'wegmans:4'));
  assert.equal(r.counts.merged, 1);
  assert.equal(r.state.items.length, 2);
  const m = r.state.items[0];
  assert.deepEqual([m.id, m.qty, m.notes], ['a', 3, 'whole; 2%?']);
  assert.equal(r.state.items[1].id, 'c');
  assert.ok(L.switchedText('Fairport Rd.', r.counts).includes('1 combined'));
});

test('cleaners keep the additive fields and drop bad ones; older lines are untouched', () => {
  const nm = { storeKey: 'wegmans:4', storeNo: '4', chain: 'wegmans', store: 'Wegmans Fairport Rd.', sku: '1', was: { each: 2.5, store: 'Wegmans #90', aisle: 'Dairy 6', asOf: 'x' } };
  const it = L.cleanItemInput({ name: 'Brie', noMatch: nm });
  assert.deepEqual(it.noMatch, nm);
  assert.equal(L.cleanItemInput({ name: 'Brie', noMatch: { ...nm, storeKey: '../../x' } }).noMatch, undefined);
  assert.equal(L.cleanItemInput({ name: 'Brie', noMatch: { ...nm, was: { each: 'abc' } } }).noMatch.was, null);
  const p = pricedAt90('94427').priced;
  assert.equal(L.cleanItemInput({ name: 'm', priced: p, noMatch: nm }).noMatch, undefined, 'a priced line is never flagged');
  assert.equal(L.cleanPriced({ ...p, pos: 3200.4 }).pos, 3200);
  assert.ok(!('pos' in L.cleanPriced({ ...p, pos: undefined })));
  assert.ok(!('pos' in L.cleanPriced({ ...p, pos: 'x' })));
  // save + backup round trips keep them
  const st = { ...L.emptyState(), items: [{ id: 'x', ...L.cleanItemInput({ name: 'Brie', noMatch: nm }), checked: false }, { id: 'y', ...L.cleanItemInput({ name: 'Milk', priced: p }), checked: false }] };
  const back = S.deserialize(S.serialize(st));
  assert.deepEqual(back.items, st.items);
  const bk = B.parseBackup(B.backupJSON(B.makeBackup({ state: st, appVersion: VERSION })));
  assert.equal(bk.ok, true);
  assert.deepEqual(bk.backup.state.items, st.items);
  assert.equal(bk.backup.state.items[1].priced.pos, 5000);
});

test('Aisle sort follows the store walk order (pos), keeps the name order without it, and stays a total order', () => {
  const mk = (id, aisle, pos) => ({ id, name: id, qty: 1, unit: '', notes: '', storeId: 'wegmans-4', checked: false, priced: { each: 1, aisle, ...(pos != null ? { pos } : {}) } });
  const fair = [mk('milk', 'Dairy 2', 3200), mk('flowers', 'Floral', 500), mk('prod', 'Produce', 2000), mk('aisleA', 'Aisle A', 700)];
  assert.deepEqual(L.sortItems(fair, { by: 'aisle' }).map((i) => i.id), ['flowers', 'aisleA', 'prod', 'milk'], 'Floral first at Fairport Rd., not Produce');
  const legacy = [mk('d10', 'Dairy 10'), mk('d2', 'Dairy 2'), mk('prod', 'Produce')];
  assert.deepEqual(L.sortItems(legacy, { by: 'aisle' }).map((i) => i.id), ['prod', 'd2', 'd10'], 'no pos: the existing Produce-first natural order');
  const mixed = [...legacy, ...fair, { id: 'none', name: 'none', priced: { each: 1 }, checked: false }];
  const out = L.sortItems(mixed, { by: 'aisle' }).map((i) => i.id);
  assert.deepEqual(out.filter((id) => ['flowers', 'aisleA', 'milk'].includes(id)), ['flowers', 'aisleA', 'milk'], 'walk-order lines keep their relative order in a mixed list');
  assert.equal(out.at(-1), 'none', 'no aisle goes last');
  assert.deepEqual(L.sortItems(mixed, { by: 'aisle' }).map((i) => i.id), L.sortItems([...mixed].reverse(), { by: 'aisle' }).map((i) => i.id), 'order does not depend on input order');
  // flagged (no priced) lines sort last
  const flagged = { id: 'nm', name: 'nm', qty: 1, unit: '', notes: '', storeId: 'wegmans-4', checked: false, noMatch: { storeKey: 'wegmans:4' } };
  assert.equal(L.sortItems([flagged, ...fair], { by: 'aisle' }).at(-1).id, 'nm');
  // an open feed supplies the walk order for lines saved before pos existed
  const posOf = SW.aislePosFn(cat4);
  const old = [{ ...mk('milk', 'Dairy 2'), priced: { each: 1, aisle: 'Dairy 2', chain: 'wegmans', storeNo: '4' } }, { ...mk('fl', 'Floral'), priced: { each: 1, aisle: 'Floral', chain: 'wegmans', storeNo: '4' } }];
  assert.deepEqual(L.sortItems(old, { by: 'aisle' }, (it) => it.priced?.pos ?? posOf(it)).map((i) => i.id), ['fl', 'milk']);
});

test('manifest: stores list is additive; an old manifest is a single-store feed; files and keys are validated', async () => {
  const live = { schema: 'shopsmartr.pricefeed/1', available: true, file: 'prices.enc', updated: '2026-11-15T02:57Z', itemCount: 33319 };
  const multi = { ...live, stores: [
    { key: 'wegmans:90', file: 'prices.enc', updated: 'u', itemCount: 33400, complete: true },
    { key: 'wegmans:4', file: 'prices-4.enc', updated: 'u', itemCount: 33000, complete: true },
    { key: 'wegmans:25', file: 'prices-25.enc', updated: 'u', itemCount: 41000, complete: true },
    { key: 'wegmans:99', file: '../evil.js' }, { key: 'bad key', file: 'x.enc' }, { key: 'wegmans:4', file: 'dupe.enc' }] };
  const ff = (map) => async (u) => (u in map ? { ok: true, json: async () => map[u] } : { ok: false });
  const env = { v: 1, kdf: 'PBKDF2-SHA256', iter: 600000, salt: 'AAAAAAAAAAAAAAAAAAAAAA==', iv: 'AAAAAAAAAAAAAAAA', ct: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' };
  const old = await P.loadFeedSet(ff({ 'data/prices.json': live, 'data/prices.enc': env }));
  assert.deepEqual([old.stores, old.primaryKey, SW.offeredStores(old, byId)], [[], '', []], 'old manifest: single-store feed, no switch');
  assert.equal(await P.loadFeed(ff({ 'data/prices.json': live, 'data/prices.enc': env })), (await P.loadFeedSet(ff({ 'data/prices.json': live, 'data/prices.enc': env }))).env);
  const set = await P.loadFeedSet(ff({ 'data/prices.json': multi, 'data/prices.enc': env, 'data/prices-4.enc': { ...env, salt: 'BBBBBBBBBBBBBBBBBBBBBB==' } }));
  assert.deepEqual(set.stores.map((s) => s.key), ['wegmans:90', 'wegmans:4', 'wegmans:25']);
  assert.equal(set.primaryKey, 'wegmans:90'); assert.equal(set.env, set.env);
  assert.deepEqual([P.slotFor(set, 'wegmans:90'), P.slotFor(set, 'wegmans:4'), P.slotFor(null, '')], ['aes', 'aes:wegmans:4', 'aes']);
  const f4 = await P.loadStoreEnvelope(set, 'wegmans:4', ff({ 'data/prices-4.enc': { ...env, salt: 'BBBBBBBBBBBBBBBBBBBBBB==' } }));
  assert.equal(f4.salt, 'BBBBBBBBBBBBBBBBBBBBBB==');
  assert.equal(await P.loadStoreEnvelope(set, 'wegmans:25', ff({})), null, 'a listed store whose file is missing -> null');
  assert.equal(await P.loadStoreEnvelope(set, 'wegmans:7', ff({})), null);
  // primary file down -> no feed at all, exactly as before
  assert.equal(await P.loadFeedSet(ff({ 'data/prices.json': multi })), null);
  const offered = SW.offeredStores(set, byId);
  assert.deepEqual(offered.map((o) => [o.key, o.short, o.hint]), [['wegmans:90', 'Transit Rd.', '8270 Transit Road, Williamsville'], ['wegmans:4', 'Fairport Rd.', '851 Fairport Rd., East Rochester'], ['wegmans:25', 'Monroe Ave.', '3195 Monroe Avenue, Rochester']]);
  assert.equal(SW.startKey(set, 'wegmans:4'), 'wegmans:4');
  assert.equal(SW.startKey(set, 'wegmans:77'), 'wegmans:90', 'unknown remembered store -> the primary file');
  assert.equal(SW.startKey(old, 'wegmans:4'), '');
});

test('Undo support: beforeSwitch copy is written and registered; store choice restores exactly', () => {
  assert.equal(SW.BEFORE_SWITCH_KEY, 'shopsmartr:beforeSwitch:v1.bak');
  assert.equal(K.classifyKey(SW.BEFORE_SWITCH_KEY), 'exclude');
  const m = S.memoryStorage();
  const st = { ...L.emptyState(), items: [line('milk', '94427')] };
  S.saveState(st, m);
  assert.equal(SW.saveBeforeSwitch(m, { from: 'wegmans:90', to: 'wegmans:4', now: new Date('2026-12-02T12:00:00Z') }), true);
  const bak = JSON.parse(m.getItem(SW.BEFORE_SWITCH_KEY));
  assert.deepEqual([bak.from, bak.to, bak.savedAt], ['wegmans:90', 'wegmans:4', '2026-12-02T12:00:00.000Z']);
  assert.deepEqual(S.deserialize(bak.list).items, st.items, 'the copy is the pre-switch list');
  // the choice (shop store + recipe store) round trips, including "was unset"
  m.setItem('shopsmartr:shopStore:v1', 'wegmans:90');
  const prev = SW.readStoreChoice(m);
  assert.deepEqual(prev, { shopStore: 'wegmans:90', rxStore: null });
  SW.writeStoreChoice(m, { shopStore: 'wegmans:4', rxStore: 'wegmans:4' });
  assert.deepEqual(SW.readStoreChoice(m), { shopStore: 'wegmans:4', rxStore: 'wegmans:4' });
  SW.writeStoreChoice(m, prev);
  assert.deepEqual(SW.readStoreChoice(m), prev);
  assert.equal(m.getItem('shopsmartr:rxStore:v1'), null);
  // a failing storage never throws
  assert.equal(SW.saveBeforeSwitch({ getItem: () => null, setItem: () => { throw new Error('full'); } }, { from: 'a', to: 'b' }), false);
});

test('copy: "Unlock prices to switch", toast text, and the app wires the switch (source checks)', () => {
  assert.equal(SW.UNLOCK_TO_SWITCH, 'Unlock prices to switch');
  assert.equal(L.switchedText('Fairport Rd.', { repriced: 5, noMatch: 2, merged: 0, untouched: 1 }), 'Now shopping at Fairport Rd.: 5 re-priced, 2 not sold here');
  assert.match(L.switchedText('Fairport Rd.', { repriced: 0, noMatch: 0, merged: 0, untouched: 3 }), /Nothing on your list needed re-pricing/);
  const app = read('src/app.js');
  assert.match(app, /if \(!feed\) \{ blockedSwitch\(\); return false; \}/, 'locked prices block the switch');
  assert.match(app, /SW\.UNLOCK_TO_SWITCH/);
  assert.match(app, /localStorage\.setItem\(RX_STORE_KEY, key\)/, 'recipes move with the store');
  assert.match(app, /saveShopStore\(key\)/);
  assert.match(app, /aisleHeads: listSort\.by === 'aisle'/, 'aisle headings only with the Aisle sort');
  assert.match(read('index.html'), /id="shopat-btn"[^>]*aria-haspopup="menu"/);
  assert.match(read('.gitignore'), /data\/prices-\*\.enc/);
});
