// v0.3.0: helpers for the multi-store price feed and the list's "Shop at" switch. No DOM.
import { STORAGE_KEY } from './storage.js';
import { RX_STORE_KEY } from './rx-keys.js';

export const BEFORE_SWITCH_KEY = 'shopsmartr:beforeSwitch:v1.bak';
export const UNLOCK_TO_SWITCH = 'Unlock prices to switch';

/** "wegmans:4" -> stores.json id "wegmans-4". */
export const dirIdOf = (key) => String(key).replace(':', '-');
const cap = (c) => (c === 'traderjoes' ? "Trader Joe's" : c === 'aldi' ? 'ALDI' : c.charAt(0).toUpperCase() + c.slice(1));

/** Display name for a store key: the stores.json name ("Wegmans Fairport Rd."), else "Wegmans #4". */
export function storeName(key, byId = {}) {
  const [chain, no] = String(key).split(':');
  return byId[dirIdOf(key)]?.name ?? `${cap(chain || 'store')} #${no ?? ''}`;
}
/** "Wegmans Fairport Rd." -> "Fairport Rd." (for tight spots). */
export const shortName = (name) => String(name).replace(/^Wegmans\s+/, '');

/** The stores the "Shop at" menu offers: [{ key, name, short, hint }]; [] unless the manifest lists 2 or more. */
export function offeredStores(set, byId = {}) {
  if (!set || !Array.isArray(set.stores) || set.stores.length < 2) return [];
  return set.stores.map((s) => {
    const d = byId[dirIdOf(s.key)];
    const name = storeName(s.key, byId);
    return { key: s.key, name, short: shortName(name), hint: d ? [d.address, d.city].filter(Boolean).join(', ') : '' };
  });
}

/** The store to open first: the one remembered on this device if the feed has it, else the primary file's store. */
export function startKey(set, remembered) {
  if (set?.stores?.some((s) => s.key === remembered)) return remembered;
  return set?.primaryKey ?? '';
}

/** Local copy of the list taken just before a store switch (like beforeClear), so nothing can be lost. */
export function saveBeforeSwitch(storage, { from, to, now = new Date() }) {
  try {
    storage.setItem(BEFORE_SWITCH_KEY, JSON.stringify({ savedAt: now.toISOString(), from, to, list: storage.getItem(STORAGE_KEY) }));
    return true;
  } catch { return false; }
}

/** What a switch changes on this device besides the list: the Shop store and the recipe store. */
export function readStoreChoice(storage) {
  const get = (k) => { try { return storage.getItem(k); } catch { return null; } };
  return { shopStore: get('shopsmartr:shopStore:v1'), rxStore: get(RX_STORE_KEY) };
}
export function writeStoreChoice(storage, { shopStore, rxStore }) {
  for (const [k, v] of [['shopsmartr:shopStore:v1', shopStore], [RX_STORE_KEY, rxStore]]) {
    try { if (v == null || v === '') storage.removeItem(k); else storage.setItem(k, v); } catch { /* device-only */ }
  }
}

/** (line) -> walk-order number of its aisle at its own store, from a loaded catalog; undefined when unknown. */
export function aislePosFn(cat) {
  const maps = new Map();
  for (const s of cat?.stores ?? []) if (s.aisleOrder) maps.set(`${s.chain}:${s.storeId}`, s.aisleOrder);
  return (it) => {
    const p = it.priced;
    return p?.aisle ? maps.get(`${p.chain}:${p.storeNo}`)?.[p.aisle] : undefined;
  };
}
