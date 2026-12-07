// v0.5.0-alpha: list + recipe sync between two (or more) phones. The engine: local bookkeeping in IndexedDB, the
// relay calls, and when to sync. The merge rules are in syncmodel.js, the crypto in synccrypto.js.
//
// - What syncs: list lines, imported/typed recipes (My Recipes) and saved-recipe rows. Photos never do.
// - Every record is encrypted on the phone (AES-GCM-256, fresh IV per write) before it leaves; the relay
//   (/sync/<listId> on the link Worker) stores and returns ciphertext only.
// - Offline: edits wait in an outbox in IndexedDB and go out on the next successful sync.
// - When: on open, on focus / becoming visible / back online, ~every 5 s while visible, and shortly after a local
//   change. No background sync (iOS home-screen apps can't run in the background).
// - IndexedDB 'shopsmartr-sync' holds the pairing secret, so it is excluded from backups (src/keys.js).
import { deriveKeys, recordKey, encryptRecord, decryptRecord, newPairing, b64uEncode, randomBytes } from './synccrypto.js';
import * as M from './syncmodel.js';

export const SYNC_DB = 'shopsmartr-sync';
const DB = 'shopsmartr-sync';
const STORES = ['kv', 'recs', 'out'];
export const TICK_MS = 5000;
const BATCH = 32;
const MAX_CT = 96 * 1024;

export const MSG = Object.freeze({
  full: 'Sync is full: the shared list holds up to 2,000 list items and recipes. Clear checked items or delete recipes you don\'t need, then it catches up.',
  tooBig: 'One recipe is too large to sync. It stays on this phone.',
  closed: 'Syncing stopped: the other phone made a new QR code. To sync again, scan its new code with this phone.',
  badToken: 'Syncing stopped: this phone\'s share code is no longer valid. Scan a new Share list code to sync again.',
  unavailable: 'Sync isn\'t available right now. Your changes stay on this phone and go out when it is.',
  offline: 'Offline. Changes are saved on this phone and sync when you\'re back online.',
  busy: 'Sync is busy. Trying again in a minute.',
});

// ---------- storage ----------
/** IndexedDB with three stores: kv (pairing, device, clock, cursor), recs (records by doc key), out (outbox keys). */
export function idbStore(idb = globalThis.indexedDB) {
  let dbp = null;
  const open = () => (dbp ||= new Promise((res, rej) => {
    const rq = idb.open(DB, 1);
    rq.onupgradeneeded = () => { for (const s of STORES) if (!rq.result.objectStoreNames.contains(s)) rq.result.createObjectStore(s); };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  }));
  const tx = async (names, mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(names, mode);
      let out;
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
      out = fn((n) => t.objectStore(n));
    });
  };
  const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return {
    async all(name) {
      const db = await open();
      const t = db.transaction(name, 'readonly'); const s = t.objectStore(name);
      const [keys, vals] = await Promise.all([req(s.getAllKeys()), req(s.getAll())]);
      return keys.map((k, i) => [k, vals[i]]);
    },
    async write(ops) {   // [{ store, key, value } | { store, key, del: true } | { store, clear: true }]
      if (!ops.length) return;
      await tx(STORES, 'readwrite', (st) => { for (const o of ops) { const s = st(o.store); if (o.clear) s.clear(); else if (o.del) s.delete(o.key); else s.put(o.value, o.key); } });
    },
  };
}
export function memoryStore() {
  const m = Object.fromEntries(STORES.map((s) => [s, new Map()]));
  const clone = (v) => (v === undefined ? v : structuredClone(v));
  return {
    async all(name) { return [...m[name]].map(([k, v]) => [k, clone(v)]); },
    async write(ops) { for (const o of ops) { if (o.clear) m[o.store].clear(); else if (o.del) m[o.store].delete(o.key); else m[o.store].set(o.key, clone(o.value)); } },
    dump: () => m,
  };
}

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
class Stop extends Error { constructor(state, msg) { super(state); this.state = state; this.msg = msg; } }

/**
 * createSync({ origin, getLocal, applyLocal, onStatus, store, fetchFn, now, clean })
 *   getLocal() -> { items, userRows, savedRows } as the app holds them now
 *   applyLocal({ items, userRows, savedRows, moves }) writes a merged view back (only when something differs)
 *   clean: { item, user, saved } validators for incoming rows (the app's own clean functions)
 * Returns { ready, status(), share(), join(p), rekey(), stop(), syncNow(), kick(), start(win), pairing() }.
 */
export function createSync({ origin, getLocal, applyLocal = () => {}, onStatus = () => {}, store = idbStore(), fetchFn = (...a) => globalThis.fetch(...a), now = () => Date.now(), clean = {}, converge = null, twins = null } = {}) {
  const doc = new Map();
  const outbox = new Set();
  let meta = { pair: null, device: '', node: '', clock: null, cursor: 0, pendingClose: null };
  let keys = null; let keysFor = '';
  let st = { state: 'off', devices: 0, lastSync: 0, pending: 0, message: '', count: 0, bytes: 0 };
  let running = null; let again = false; let pausedUntil = 0;
  const dirty = new Set(); const removed = new Set();
  const rk = new Map();   // docKey -> record key (for the current pairing)

  const setStatus = (patch) => { st = { ...st, ...patch, pending: outbox.size, paired: !!meta.pair, closed: !!meta.pair?.closed, role: meta.pair?.role ?? '' }; try { onStatus(st); } catch { /* UI */ } };

  async function persist(extra = []) {
    const ops = [...extra, { store: 'kv', key: 'meta', value: { ...meta, clock: meta.clock ? { ...meta.clock } : null } }];
    for (const k of dirty) { const r = doc.get(k); if (r) ops.push({ store: 'recs', key: k, value: r }); }
    for (const k of removed) ops.push({ store: 'recs', key: k, del: true });
    const outNow = await store.all('out').catch(() => []);
    const had = new Set(outNow.map(([k]) => k));
    for (const k of outbox) if (!had.has(k)) ops.push({ store: 'out', key: k, value: 1 });
    for (const k of had) if (!outbox.has(k)) ops.push({ store: 'out', key: k, del: true });
    dirty.clear(); removed.clear();
    try { await store.write(ops); } catch { /* storage blocked: still syncs this session */ }
  }

  const ready = (async () => {
    try {
      const kv = new Map(await store.all('kv'));
      if (kv.get('meta')) meta = { ...meta, ...kv.get('meta') };
      for (const [k, v] of await store.all('recs')) doc.set(k, v);
      for (const [k] of await store.all('out')) outbox.add(k);
    } catch { /* fresh */ }
    if (!meta.device) meta.device = b64uEncode(randomBytes(16));
    if (!meta.node) meta.node = hex(randomBytes(8));
    meta.clock = M.makeClock(meta.node, meta.clock?.wall ?? 0, meta.clock?.count ?? 0);
    setStatus({ state: meta.pair ? (meta.pair.closed ? 'closed' : 'idle') : 'off', message: meta.pair?.closed ? (meta.pair.closed === 'bad_token' ? MSG.badToken : MSG.closed) : '' });
  })();

  async function getKeys() {
    if (!keys || keysFor !== meta.pair.key) { keys = await deriveKeys(meta.pair.key); keysFor = meta.pair.key; rk.clear(); }
    return keys;
  }
  async function recKeyOf(rec) {
    const dk = M.docKey(rec.k, rec.id);
    if (!rk.has(dk)) rk.set(dk, await recordKey(await getKeys(), rec.k, rec.id));
    return rk.get(dk);
  }

  /** This phone's edits -> doc + outbox. Synchronous, so nothing can slip in between it and an apply. */
  let base = null;   // what the app held at the last look (in memory; after a reload the doc is the reference)
  function noteLocal() {
    const local = M.snapshot(getLocal());
    const changed = M.diffLocal(doc, local, meta.clock, now(), base);
    base = local;
    for (const k of changed) { outbox.add(k); dirty.add(k); }
    return changed.length;
  }
  /** doc -> app (with the recipe dedupe), then any changes that made (deduped twins) -> outbox. Synchronous. */
  function applyView() {
    noteLocal();
    const prevRows = getLocal().userRows ?? [];
    let view = M.materialize(doc, clean);
    let moves = [];
    if (converge) { const c = converge(view.userRows, view.savedRows); if (c.changed) { view = { ...view, userRows: c.userRows, savedRows: c.savedRows }; moves = c.moves; } }
    if (twins) for (const m of twins(prevRows, view.userRows)) if (!moves.some((x) => x.from === m.from)) moves.push(m);
    try { applyLocal({ ...view, moves }); } catch { /* app */ }
    base = M.snapshot(getLocal());
    for (const k of M.dropUnshown(doc, base, meta.clock, now())) { outbox.add(k); dirty.add(k); }
  }

  async function call(pair, method, query = '', body = undefined) {
    let res;
    try {
      res = await fetchFn(`${origin}/sync/${pair.listId}${query}`, {
        method, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
        headers: { authorization: `Bearer ${pair.token}`, 'x-sync-device': meta.device, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch { throw new Stop('offline', MSG.offline); }
    let j = null;
    try { j = await res.json(); } catch { j = null; }
    return { status: res.status, j: j ?? {} };
  }
  function failOn(r) {
    if (r.status === 410) throw new Stop('closed', MSG.closed);
    if (r.status === 401 || r.status === 403) throw new Stop(r.j.error === 'origin_not_allowed' ? 'unavailable' : 'bad_token', r.j.error === 'origin_not_allowed' ? MSG.unavailable : MSG.badToken);
    if (r.status === 429) { pausedUntil = now() + 60000; throw new Stop('busy', MSG.busy); }
    if (r.status === 413 && r.j.error === 'list_full') throw new Stop('full', MSG.full);
    if (r.status === 404 && r.j.error === 'not_found') throw new Stop('unavailable', MSG.unavailable);
    if (r.status >= 500 || r.status === 404) throw new Stop('unavailable', MSG.unavailable);
    throw new Stop('error', MSG.unavailable);
  }

  async function absorb(x, pair) {
    let body;
    try { body = M.cleanRemote(await decryptRecord(await getKeys(), pair.listId, x.k, x.ct)); } catch { return false; }   // not ours / tampered
    if (!body) return false;
    if (await recordKey(await getKeys(), body.k, body.id) !== x.k) return false;   // a record filed under another key
    const dk = M.docKey(body.k, body.id);
    for (const [, t] of Object.values(body.f)) M.observe(meta.clock, t, now());
    const { rec, ahead } = M.mergeRecord(doc.get(dk), body, now());
    rec.rev = x.rev; rec.seq = x.seq ?? rec.seq;
    doc.set(dk, rec); dirty.add(dk); rk.set(dk, x.k);
    if (ahead) outbox.add(dk);
    return true;
  }

  async function pull(pair) {
    let after = meta.cursor || 0; let more = true; let resync = false; const seen = new Set(); let missing = false;
    while (more) {
      const r = await call(pair, 'GET', `?after=${after}`);
      if (r.status === 404 && r.j.error === 'no_list') { missing = true; break; }
      if (r.status !== 200) failOn(r);
      if (r.j.resync && !resync) { resync = true; }
      for (const x of Array.isArray(r.j.recs) ? r.j.recs : []) { seen.add(x.k); await absorb(x, pair); }
      after = Number(r.j.next) || after; more = !!r.j.more;
      setStatus({ devices: Number(r.j.devices) || 0, count: Number(r.j.count) || 0, bytes: Number(r.j.bytes) || 0 });
    }
    if (resync) {
      // Tombstones this phone never saw were purged on the relay: anything it had sent before (rev > 0) that the
      // relay no longer has was deleted long ago, so it goes here too instead of coming back to life.
      for (const [dk, rec] of doc) if (rec.rev > 0 && !seen.has(rk.get(dk) ?? await recKeyOf(rec))) { doc.delete(dk); removed.add(dk); outbox.delete(dk); }
    }
    if (missing) { for (const rec of doc.values()) rec.rev = 0; for (const k of doc.keys()) outbox.add(k); }   // a new (or erased) list: send everything
    meta.cursor = missing ? 0 : after;
  }

  async function push(pair) {
    let merged = false;
    for (let round = 0; round < 4 && outbox.size; round += 1) {
      const todo = [...outbox];
      for (let i = 0; i < todo.length; i += BATCH) {
        const recs = []; const map = new Map();
        for (const dk of todo.slice(i, i + BATCH)) {
          const rec = doc.get(dk);
          if (!rec) { outbox.delete(dk); continue; }
          const k = await recKeyOf(rec);
          const ct = await encryptRecord(await getKeys(), pair.listId, k, M.bodyOf(rec));
          if (ct.length > MAX_CT) { outbox.delete(dk); setStatus({ message: MSG.tooBig }); continue; }
          recs.push({ k, base: rec.rev || 0, ct, tomb: !M.alive(rec) }); map.set(k, dk);
        }
        if (!recs.length) continue;
        const r = await call(pair, 'POST', '', { recs });
        if (r.status !== 200) failOn(r);
        for (const res of r.j.results ?? []) {
          const dk = map.get(res.k); const rec = doc.get(dk);
          if (!rec) continue;
          if (res.ok) { rec.rev = res.rev; rec.seq = res.seq; outbox.delete(dk); dirty.add(dk); continue; }
          // Someone wrote this record first: take theirs, merge field by field, and send the result next round.
          if (res.ct) { if (await absorb({ k: res.k, rev: res.rev, seq: res.seq, ct: res.ct }, pair)) merged = true; else rec.rev = res.rev; }
          else rec.rev = res.rev;
          outbox.add(dk); dirty.add(dk);
        }
        setStatus({ devices: Number(r.j.devices) || st.devices, count: Number(r.j.count) || st.count, bytes: Number(r.j.bytes) || st.bytes });
      }
    }
    return merged;
  }

  async function cycle() {
    await ready;
    const pair = meta.pair;
    if (!pair || pair.closed) return;
    if (now() < pausedUntil) return;
    setStatus({ state: st.state === 'idle' || st.state === 'off' ? 'syncing' : st.state });
    try {
      if (meta.pendingClose) {
        try { const r = await call(meta.pendingClose, 'DELETE'); if ([200, 401, 403, 404, 410].includes(r.status)) meta.pendingClose = null; } catch { /* next time */ }
      }
      noteLocal();
      await pull(pair);
      if (meta.pair !== pair) return;   // stopped or re-paired meanwhile
      applyView();
      if (await push(pair)) applyView();
      for (const k of M.compactTombstones(doc, now())) removed.add(k);
      setStatus({ state: 'ok', lastSync: now(), message: '' });
    } catch (e) {
      if (!(e instanceof Stop)) { setStatus({ state: 'error', message: MSG.unavailable }); return; }
      if ((e.state === 'closed' || e.state === 'bad_token') && meta.pair === pair) { meta.pair = { ...pair, closed: e.state }; setStatus({ state: 'closed', message: e.msg }); }
      else setStatus({ state: e.state, message: e.msg });
      if (meta.pair === pair && st.state !== 'closed') applyView();   // keep local edits in the doc/outbox
    } finally {
      await persist();
    }
  }

  function syncNow() {
    if (running) { again = true; return running; }
    running = (async () => {
      try { do { again = false; await cycle(); } while (again); } finally { running = null; }
    })();
    return running;
  }
  let kickT = null;
  function kick(ms = 600) { clearTimeout(kickT); kickT = setTimeout(() => { kickT = null; if (meta.pair && !meta.pair.closed) syncNow(); }, ms); }

  async function reset(pair) {
    doc.clear(); outbox.clear(); rk.clear(); keys = null; keysFor = ''; base = null;
    meta = { ...meta, pair, cursor: 0 };
    pausedUntil = 0;
    await persist([{ store: 'recs', clear: true }, { store: 'out', clear: true }]);
  }

  return {
    ready,
    status: () => st,
    pairing: () => (meta.pair && !meta.pair.closed ? { listId: meta.pair.listId, key: meta.pair.key, token: meta.pair.token } : null),
    /** Starts sharing (a new list id, key and token) unless this phone already has a pairing (a stopped one included,
     *  so the sheet can say why it stopped); resolves the live pairing for the QR code, or null. */
    async share() {
      await ready; if (running) await running;
      if (!meta.pair) { await reset({ ...newPairing(), role: 'owner', since: now() }); setStatus({ state: 'syncing', devices: 0, message: '' }); syncNow(); }
      return this.pairing();
    },
    /** Joins a scanned pairing: this phone's list and recipes are merged into the shared ones. */
    async join(p) {
      await ready; if (running) await running;
      if (meta.pair && !meta.pair.closed && meta.pair.listId === p.listId && meta.pair.key === p.key) return 'same';
      await reset({ listId: p.listId, key: p.key, token: p.token, role: 'joined', since: now() });
      setStatus({ state: 'syncing', devices: 0, message: '' });
      await syncNow();
      return 'joined';
    },
    /** "New QR code": a new list id, key and token; everything is sent to the new list and the old one is closed. */
    async rekey() {
      await ready; if (running) await running;
      const old = meta.pair;
      if (!old) return this.share();
      noteLocal();
      const fresh = { ...newPairing(), role: 'owner', since: now() };
      meta.pendingClose = old.closed ? null : { listId: old.listId, token: old.token };
      meta.pair = fresh; meta.cursor = 0; keys = null; keysFor = ''; rk.clear();
      for (const [dk, rec] of doc) { rec.rev = 0; rec.seq = 0; outbox.add(dk); dirty.add(dk); }
      setStatus({ state: 'syncing', devices: 0, message: '' });
      await persist();
      await syncNow();
      return this.pairing();
    },
    /** Stop syncing on this phone: forget the pairing and the sync bookkeeping; the list and recipes stay. */
    async stop() {
      await ready; if (running) await running;
      meta.pendingClose = null;
      await reset(null);
      setStatus({ state: 'off', devices: 0, lastSync: 0, message: '' });
    },
    syncNow,
    kick,
    /** Wires the triggers: now, focus, visible again, back online, and every TICK_MS while visible. */
    start(win = globalThis) {
      const d = win.document;
      const go = () => { if (meta.pair && !meta.pair.closed && (!d || d.visibilityState !== 'hidden')) syncNow(); };
      ready.then(go);
      win.addEventListener?.('focus', go);
      win.addEventListener?.('online', go);
      win.addEventListener?.('pageshow', go);
      d?.addEventListener?.('visibilitychange', go);
      const t = setInterval(go, TICK_MS);
      return () => { clearInterval(t); win.removeEventListener?.('focus', go); win.removeEventListener?.('online', go); win.removeEventListener?.('pageshow', go); d?.removeEventListener?.('visibilitychange', go); };
    },
    /** Test hook: the doc and outbox sizes. */
    _debug: () => ({ doc, outbox, meta }),
  };
}
