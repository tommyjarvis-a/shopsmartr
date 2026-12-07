// v0.5.0-alpha: the pure merge model behind list + recipe sync. No DOM, no network, no storage, no crypto.
//
// Every synced thing is a record: { k: kind, id, f: { field: [value, ts] }, rev, seq }.
//   kinds: 'i' a list line (shopsmartr:v1 items), 'u' an imported or typed recipe (My Recipes' recipe store),
//          's' a saved-recipe row (Favorites' recipes, which also holds stars on Browse recipes)
//   f._del: [true|false, ts] is the tombstone; f._c is when the record was first seen (list order on both phones)
// Merging is last-write-wins PER FIELD on a hybrid logical clock (HLC) timestamp "wall.count.node", so two phones
// editing different fields of the same line both keep their change, and the newer edit of one field wins everywhere.
// Photos are never records: the user's own recipe photos stay on the phone that took them.

export const KINDS = Object.freeze({ i: 'list line', u: 'recipe', s: 'saved recipe' });
export const TOMBSTONE_DAYS = 30;
const DAY = 86400000;

// ---------- hybrid logical clock ----------
const W = 10; const C = 4;
export function makeClock(node, wall = 0, count = 0) {
  if (!/^[0-9a-f]{16}$/.test(node)) throw new Error('node must be 16 hex characters');
  return { node, wall, count };
}
const fmt = (c) => `${c.wall.toString(36).padStart(W, '0')}.${c.count.toString(36).padStart(C, '0')}.${c.node}`;
/** A new timestamp, always greater than any this clock issued or saw. Mutates the clock. */
export function tick(clock, now = Date.now()) {
  if (now > clock.wall) { clock.wall = now; clock.count = 0; } else clock.count += 1;
  return fmt(clock);
}
export function parseTs(ts) {
  const m = /^([0-9a-z]{10})\.([0-9a-z]{4})\.([0-9a-f]{16})$/.exec(String(ts ?? ''));
  return m ? { wall: parseInt(m[1], 36), count: parseInt(m[2], 36), node: m[3] } : null;
}
/** Moves the clock past a timestamp seen from another phone (a remote clock far in the future is capped). */
export function observe(clock, ts, now = Date.now()) {
  const p = parseTs(ts);
  if (!p) return;
  const wall = Math.min(p.wall, now + DAY);   // a phone with a wildly wrong clock can't drag ours a year ahead
  if (wall > clock.wall || (wall === clock.wall && p.count > clock.count)) { clock.wall = wall; clock.count = p.count; }
}
export const wallOf = (ts) => parseTs(ts)?.wall ?? 0;
/** The wall clock observe() and merge both use: a stamp more than a day in the future is treated as now+1 day. */
export const capWall = (wall, now = Date.now()) => Math.min(Number(wall) || 0, now + DAY);
/**
 * Compare two HLC stamps. Walls are capped at now+1 day, the same cap observe() uses, then
 * count, then node. When the raw walls are more than half a day apart, one clock is skewed:
 * a later edit that observed the other stamp is capped and only ticks the count, so it can
 * sit behind the skewed wall. If this phone is nearer the ahead wall and the behind stamp
 * has the higher count (observe then tick), trust the count so that later edit wins here
 * too. Otherwise use the capped walls, so a first write from a fast clock (count reset to
 * 0, wall jumped) still beats an earlier stamp on the accurate phone.
 * Positive means `a` is newer.
 */
export function cmpTs(a, b, now = Date.now()) {
  const pa = parseTs(a); const pb = parseTs(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;
  const wa = capWall(pa.wall, now); const wb = capWall(pb.wall, now);
  if (Math.abs(pa.wall - pb.wall) > DAY / 2) {
    const higher = pa.wall >= pb.wall ? pa : pb;
    const lower = pa.wall >= pb.wall ? pb : pa;
    const nearerHigher = Math.abs(now - higher.wall) <= Math.abs(now - lower.wall);
    // A later observe-then-tick sits at the other phone's cap (their now + 1 day), so it is
    // less than 3 days behind a clock up to ~4 days fast. An original stamp from that phone
    // is a full 3 days behind the 3-day-fast clock and must not win on count alone (it can
    // carry a higher count from stamping several fields at once).
    if (nearerHigher && lower.count > higher.count && now - lower.wall < 3 * DAY) {
      return pa.count < pb.count ? -1 : 1;
    }
  }
  if (wa !== wb) return wa < wb ? -1 : 1;
  if (pa.count !== pb.count) return pa.count < pb.count ? -1 : 1;
  if (pa.node === pb.node) return 0;
  return pa.node < pb.node ? -1 : 1;
}

// ---------- values ----------
/** Stable JSON (sorted keys, undefined dropped) for equality and for what is encrypted. */
export function stable(v) {
  if (v === undefined) return 'null';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
}
const same = (a, b) => stable(a) === stable(b);
const norm = (v) => (v === undefined ? null : JSON.parse(stable(v)));

export const docKey = (k, id) => `${k}:${id}`;
export const alive = (rec) => !(rec?.f?._del?.[0] === true);
const maxTs = (rec) => Object.values(rec.f).reduce((m, [, t]) => (t > m ? t : m), '');

// ---------- local state <-> records ----------
/** What this phone holds now, as Map(docKey -> { k, id, obj }) (obj without id; photos are never part of it). */
export function snapshot({ items = [], userRows = [], savedRows = [] } = {}) {
  const m = new Map();
  const put = (k, row) => { if (row && typeof row.id === 'string' && row.id) { const { id, ...obj } = row; m.set(docKey(k, id), { k, id, obj }); } };
  for (const it of items) put('i', it);
  for (const r of userRows) put('u', r);
  for (const r of savedRows) put('s', r);
  return m;
}

/**
 * Records this phone's own edits in the doc (Map docKey -> record). `base` is what this phone held at the last
 * look (a snapshot() Map), so only what the user changed since then is stamped: changes that came in from the other
 * phone meanwhile are never overwritten with older local values. Without a base (first look after a reload) the doc
 * itself is the reference, which is the same thing at rest. New rows become records, rows that disappeared get a
 * tombstone, and a row that came back (Undo) is un-deleted. Returns the doc keys that changed (for the outbox).
 */
export function diffLocal(doc, local, clock, now = Date.now(), base = null) {
  const changed = [];
  const valOf = (rec, field) => (rec?.f?.[field] ? rec.f[field][0] : null);
  for (const [key, { k, id, obj }] of local) {
    const prev = base?.get(key) ?? null;
    if (prev && stable(prev.obj) === stable(obj)) continue;   // untouched here since the last look
    let rec = doc.get(key);
    let dirty = false;
    if (!rec) { rec = { k, id, f: {}, rev: 0, seq: 0 }; doc.set(key, rec); rec.f._c = [true, tick(clock, now)]; dirty = true; }
    if (!alive(rec) && (!base || !prev)) { rec.f._del = [false, tick(clock, now)]; dirty = true; }
    if (!alive(rec)) { if (dirty) changed.push(key); continue; }   // deleted on the other phone while edited here: the delete stands
    const was = prev ? prev.obj : null;
    for (const [field, v] of Object.entries(obj)) {
      if (field.startsWith('_')) continue;
      const nv = norm(v);
      const ref = was ? norm(was[field]) : valOf(rec, field);
      if (!same(ref, nv) || !rec.f[field]) {
        if (!rec.f[field] || !same(rec.f[field][0], nv)) { rec.f[field] = [nv, tick(clock, now)]; dirty = true; }
      }
    }
    const gone = was ? Object.keys(was) : Object.keys(rec.f);
    for (const field of gone) {
      if (field.startsWith('_') || field === 'id' || field in obj) continue;
      if (rec.f[field] && rec.f[field][0] !== null) { rec.f[field] = [null, tick(clock, now)]; dirty = true; }
    }
    if (dirty) changed.push(key);
  }
  const before = base ? [...base.keys()] : [...doc.keys()];
  for (const key of before) {
    const rec = doc.get(key);
    if (local.has(key) || !rec || !alive(rec)) continue;
    rec.f._del = [true, tick(clock, now)];
    changed.push(key);
  }
  return changed;
}

/** Live records the app no longer shows after a merge (a deduped recipe twin, or a row the app's validator refused). */
export function dropUnshown(doc, local, clock, now = Date.now()) {
  const changed = [];
  for (const [key, rec] of doc) if (alive(rec) && !local.has(key)) { rec.f._del = [true, tick(clock, now)]; changed.push(key); }
  return changed;
}

/**
 * Merges a record from the other phone into ours, field by field (newer timestamp wins; an exact tie can't happen
 * across phones because the node id is part of the timestamp). Returns { rec, changed, ahead }:
 * changed = our view changed; ahead = we hold a field newer than theirs (so ours still needs to be sent).
 */
export function mergeRecord(mine, theirs, now = Date.now()) {
  if (!mine) return { rec: { k: theirs.k, id: theirs.id, f: { ...theirs.f }, rev: 0, seq: 0 }, changed: true, ahead: false };
  const f = { ...mine.f };
  let changed = false; let ahead = false;
  const keys = new Set([...Object.keys(mine.f), ...Object.keys(theirs.f ?? {})]);
  for (const field of keys) {
    const a = mine.f[field]; const b = theirs.f?.[field];
    if (!b) { ahead = true; continue; }
    if (!a || cmpTs(b[1], a[1], now) > 0) { f[field] = b; changed = true; } else if (cmpTs(a[1], b[1], now) > 0) ahead = true;
  }
  return { rec: { ...mine, f }, changed, ahead };
}

/** A decrypted record body is untrusted input: only well-formed fields survive. */
export function cleanRemote(body) {
  if (!body || typeof body !== 'object' || !(body.k in KINDS) || typeof body.id !== 'string' || !body.id || body.id.length > 80) return null;
  if (!body.f || typeof body.f !== 'object' || Array.isArray(body.f)) return null;
  const f = {};
  for (const [field, pair] of Object.entries(body.f)) {
    if (!/^[_a-zA-Z][\w]{0,39}$/.test(field) || !Array.isArray(pair) || pair.length !== 2 || !parseTs(pair[1])) continue;
    f[field] = [pair[0], pair[1]];
  }
  return { k: body.k, id: body.id, f };
}
/** The part of a record that is encrypted (rev/seq are relay bookkeeping, sent in the clear). */
export const bodyOf = (rec) => ({ k: rec.k, id: rec.id, f: rec.f });

const rowOf = (rec) => {
  const o = { id: rec.id };
  for (const [field, [v]] of Object.entries(rec.f)) if (!field.startsWith('_') && v !== null && v !== undefined) o[field] = v;
  return o;
};

/**
 * The doc -> what the app shows: { items, userRows, savedRows } (live records only). List lines keep the order they
 * were first seen (the same on both phones); `clean` functions (the app's own validators) drop anything malformed.
 */
export function materialize(doc, clean = {}) {
  const pick = (k) => [...doc.values()].filter((r) => r.k === k && alive(r));
  const byC = (a, b) => ((a.f._c?.[1] ?? '') < (b.f._c?.[1] ?? '') ? -1 : (a.f._c?.[1] ?? '') > (b.f._c?.[1] ?? '') ? 1 : a.id < b.id ? -1 : 1);
  const run = (rows, fn) => (fn ? rows.map((r) => { try { return fn(r); } catch { return null; } }).filter(Boolean) : rows);
  return {
    items: run(pick('i').sort(byC).map(rowOf), clean.item),
    userRows: run(pick('u').sort(byC).map(rowOf), clean.user),
    savedRows: run(pick('s').sort(byC).map(rowOf), clean.saved),
  };
}

/** Drops tombstones older than the retention window that the relay already has (rev > 0). Returns removed keys. */
export function compactTombstones(doc, now = Date.now(), days = TOMBSTONE_DAYS) {
  const cut = now - days * DAY;
  const gone = [];
  for (const [key, rec] of doc) if (!alive(rec) && rec.rev > 0 && wallOf(rec.f._del[1]) < cut) { doc.delete(key); gone.push(key); }
  return gone;
}

/** True when every field of a record is older than the retention window (a purged tombstone's twin). */
export const olderThan = (rec, now, days = TOMBSTONE_DAYS) => wallOf(maxTs(rec)) < now - days * DAY;
