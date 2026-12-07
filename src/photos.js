// v0.4.5: your own photo for an imported or typed recipe ("Mom's bread").
// Everything happens on this device: the picture is decoded, shrunk to at most 1200 px on its long edge and re-encoded as a
// JPEG on a canvas (which drops all EXIF, including GPS), then kept as a Blob in IndexedDB (database shopsmartr-photos,
// object store recipePhotos, keyed by recipe id), never in localStorage. Screens show it through an object URL.
// A full backup carries the photos as base64 (section `photos`); they are NOT part of the 0.5.0 sync.
// TODO(0.5.0 sync): photos are deliberately left out of sync. Decide the size budget (each is roughly 100-300 KB) before adding them.

export const PHOTO_DB = 'shopsmartr-photos';
export const PHOTO_STORE = 'recipePhotos';
export const MAX_SOURCE_BYTES = 25 * 1024 * 1024;   // refuse bigger files before decoding them
export const MAX_EDGE = 1200;
export const QUALITY = 0.8;
export const MAX_PHOTO_BYTES = 1.5 * 1024 * 1024;   // a stored (or restored) photo above this is refused
export const MAX_PHOTOS = 200;                      // matches the imported-recipe cap
export const PHOTO_TYPE = 'image/jpeg';

export const NOT_AN_IMAGE = "That file isn't a picture. Choose a photo from your library or take a new one.";
export const TOO_BIG = 'That photo is too large (over 25 MB). Choose a smaller one.';
export const CANT_READ = "Couldn't read that photo. If it came from another app, try taking a new one or choosing a different picture.";
export const CANT_SAVE = "Couldn't save the photo on this device. Free up some space and try again.";

/** Long edge capped at max, aspect kept, never enlarged, whole pixels (at least 1). */
export function fitSize(width, height, max = MAX_EDGE) {
  const w = Math.max(1, Math.round(Number(width) || 0)), h = Math.max(1, Math.round(Number(height) || 0));
  const long = Math.max(w, h);
  if (long <= max) return { width: w, height: h };
  const k = max / long;
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

/** null when the file may be tried, else the friendly message. */
export function checkSource(file) {
  if (!file || typeof file.size !== 'number') return NOT_AN_IMAGE;
  const type = String(file.type || '').toLowerCase();
  const ext = /\.([a-z0-9]+)$/i.exec(String(file.name || ''))?.[1]?.toLowerCase() ?? '';
  const imageExt = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'avif', 'bmp'].includes(ext);
  if (!(type.startsWith('image/') || (!type && imageExt))) return NOT_AN_IMAGE;
  if (file.size > MAX_SOURCE_BYTES) return TOO_BIG;
  if (file.size === 0) return CANT_READ;
  return null;
}

// ---------- JPEG metadata (inspection and a belt-and-braces strip) ----------
const u16 = (b, i) => (b[i] << 8) | b[i + 1];
/** Walks the JPEG segments: [{ marker, start, length }] up to the start of the scan. Throws on a non-JPEG. */
function segments(bytes) {
  if (!(bytes?.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8)) throw new Error('not a JPEG');
  const out = []; let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) throw new Error('bad marker');
    const m = bytes[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xda || m === 0xd9) { out.push({ marker: m, start: i, length: bytes.length - i }); break; }
    const len = u16(bytes, i + 2);
    out.push({ marker: m, start: i, length: len + 2 });
    i += len + 2;
  }
  return out;
}
/** What metadata a JPEG carries: { exif, gps, orientation, app, comment } (no pixel decoding). */
export function jpegMeta(bytes) {
  const segs = segments(bytes);
  const meta = { exif: false, gps: false, orientation: null, app: [], comment: false };
  for (const s of segs) {
    if (s.marker >= 0xe0 && s.marker <= 0xef) meta.app.push(s.marker - 0xe0);
    if (s.marker === 0xfe) meta.comment = true;
    if (s.marker !== 0xe1) continue;
    const d = s.start + 4;
    if (String.fromCharCode(...bytes.slice(d, d + 6)) !== 'Exif\0\0') continue;
    meta.exif = true;
    const t = d + 6, le = bytes[t] === 0x49;
    const r16 = (o) => (le ? bytes[t + o] | (bytes[t + o + 1] << 8) : (bytes[t + o] << 8) | bytes[t + o + 1]);
    const r32 = (o) => (le ? (bytes[t + o] | (bytes[t + o + 1] << 8) | (bytes[t + o + 2] << 16) | (bytes[t + o + 3] << 24)) >>> 0 : ((bytes[t + o] << 24) | (bytes[t + o + 1] << 16) | (bytes[t + o + 2] << 8) | bytes[t + o + 3]) >>> 0);
    const ifd = r32(4), n = r16(ifd);
    for (let k = 0; k < n && k < 64; k++) {
      const e = ifd + 2 + k * 12, tag = r16(e);
      if (tag === 0x8825) meta.gps = true;
      if (tag === 0x0112) meta.orientation = r16(e + 8);
    }
  }
  return meta;
}
/** The same JPEG with every APP1..APP15 (EXIF, XMP, GPS, maker notes) and comment segment removed. APP0 (JFIF) stays. */
export function stripJpegMetadata(bytes) {
  const segs = segments(bytes);
  const parts = [bytes.subarray(0, 2)];
  for (const s of segs) {
    if ((s.marker >= 0xe1 && s.marker <= 0xef) || s.marker === 0xfe) continue;
    parts.push(bytes.subarray(s.start, s.start + s.length));
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// ---------- base64 (for the backup file) ----------
export function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function b64ToBytes(b64) {
  const bin = atob(b64); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const PHOTO_ID = /^[A-Za-z0-9_-]{1,64}$/;
/**
 * Cleans the photos of a backup file: [{ id, b64 }] with a plain id, JPEG base64 within the size cap, one per id, only for ids
 * in `ids` (a Set; the recipes the file carries). Anything else is dropped, and a dropped count is returned.
 */
export function cleanPhotos(list, ids = null) {
  const out = []; const seen = new Set(); let dropped = 0;
  for (const p of Array.isArray(list) ? list : []) {
    const id = p && typeof p === 'object' && typeof p.id === 'string' ? p.id : '';
    const b64 = p && typeof p === 'object' && typeof p.b64 === 'string' ? p.b64 : '';
    const ok = PHOTO_ID.test(id) && !seen.has(id) && (!ids || ids.has(id)) && B64.test(b64) && b64.startsWith('/9j/') && b64.length % 4 === 0
      && (b64.length * 3) / 4 <= MAX_PHOTO_BYTES && out.length < MAX_PHOTOS;
    if (!ok) { dropped++; continue; }
    seen.add(id); out.push({ id, b64 });
  }
  return { photos: out, dropped };
}
/** Approximate size of the photo part of a backup, from the stored blob sizes. */
export const photoBackupBytes = (sizes) => sizes.reduce((n, s) => n + Math.ceil((s * 4) / 3) + 40, 0);
export const formatBytes = (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`);

/** Which duplicate's photo a merged recipe should take: [{ from, to }] for entries (myRecipes output) whose winner has none. */
export function adoptions(entries, has) {
  const out = [];
  for (const e of entries) {
    const id = e.recipe?.id;
    if (!id || has(id)) continue;
    const from = (e.also ?? []).find((x) => has(x));
    if (from) out.push({ from, to: id });
  }
  return out;
}

// ---------- decode + resize + encode (browser) ----------
async function decodeBitmap(file) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* older WebKit: no options */ }
    try { return await createImageBitmap(file); } catch { /* fall through to <img> */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async'; img.src = url;
    await img.decode();   // modern browsers apply the EXIF orientation to an <img> by default
    return Object.assign(img, { width: img.naturalWidth, height: img.naturalHeight, close() {} });
  } finally { URL.revokeObjectURL(url); }
}
/** The browser pieces, replaceable in tests: decode(file) -> { width, height, source, close() }, encode(source, w, h, quality) -> Blob. */
export function browserEnv(doc = globalThis.document) {
  return {
    async decode(file) { const b = await decodeBitmap(file); return { width: b.width, height: b.height, source: b, close: () => b.close?.() }; },
    async encode(source, width, height, quality) {
      const c = doc.createElement('canvas'); c.width = width; c.height = height;
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, width, height);   // JPEG has no transparency
      g.imageSmoothingQuality = 'high';
      g.drawImage(source, 0, 0, width, height);
      return new Promise((res) => c.toBlob(res, PHOTO_TYPE, quality));
    },
  };
}
/**
 * File -> { blob, width, height }: checked, decoded with the right orientation, shrunk to 1200 px, re-encoded as JPEG.
 * Throws an Error whose message is already friendly.
 */
export async function processPhoto(file, env = browserEnv()) {
  const bad = checkSource(file);
  if (bad) throw new Error(bad);
  let dec;
  try { dec = await env.decode(file); } catch { throw new Error(CANT_READ); }
  try {
    if (!(dec.width > 0 && dec.height > 0)) throw new Error(CANT_READ);
    const { width, height } = fitSize(dec.width, dec.height);
    let blob = await env.encode(dec.source, width, height, QUALITY).catch(() => null);
    if (blob && blob.size > MAX_PHOTO_BYTES) blob = await env.encode(dec.source, width, height, 0.6).catch(() => null);
    if (!blob || !blob.size || blob.size > MAX_PHOTO_BYTES) throw new Error(CANT_READ);
    return { blob, width, height };
  } finally { dec.close?.(); }
}

// ---------- IndexedDB store ----------
/** Blobs by recipe id. Reads fail soft (empty); put/delete/clear resolve true/false. Pass memoryPhotoStore() in tests. */
export function photoStore(idb = globalThis.indexedDB) {
  const run = (mode, fn, soft) => new Promise((resolve) => {
    if (!idb) { resolve(soft); return; }
    let open;
    try { open = idb.open(PHOTO_DB, 1); } catch { resolve(soft); return; }
    open.onupgradeneeded = () => open.result.createObjectStore(PHOTO_STORE);
    open.onerror = () => resolve(soft);
    open.onsuccess = () => {
      const db = open.result; let out = soft;
      try {
        const tx = db.transaction(PHOTO_STORE, mode);
        fn(tx.objectStore(PHOTO_STORE), (v) => { out = v; });
        tx.oncomplete = () => { db.close(); resolve(out); };
        tx.onerror = tx.onabort = () => { db.close(); resolve(soft); };
      } catch { db.close(); resolve(soft); }
    };
  });
  return {
    async all() {
      return run('readonly', (s, set) => {
        const ks = s.getAllKeys(), vs = s.getAll();
        vs.onsuccess = () => set(ks.result.map((id, i) => ({ id: String(id), blob: vs.result[i] })).filter((x) => x.blob && typeof x.blob.size === 'number'));
      }, []);
    },
    put: (id, blob) => run('readwrite', (s, set) => { s.put(blob, id); set(true); }, false),
    delete: (id) => run('readwrite', (s, set) => { s.delete(id); set(true); }, false),
    clear: () => run('readwrite', (s, set) => { s.clear(); set(true); }, false),
  };
}
export function memoryPhotoStore() {
  const m = new Map();
  return {
    async all() { return [...m].map(([id, blob]) => ({ id, blob })); },
    async put(id, blob) { m.set(id, blob); return true; },
    async delete(id) { m.delete(id); return true; },
    async clear() { m.clear(); return true; },
  };
}

// ---------- object URLs ----------
/** One object URL per photo, revoked when it is replaced, removed or no longer used. */
export function urlCache(api = globalThis.URL) {
  const m = new Map();
  return {
    set(id, blob) { this.revoke(id); m.set(id, api.createObjectURL(blob)); return m.get(id); },
    get: (id) => m.get(id) ?? null,
    revoke(id) { const u = m.get(id); if (u) { api.revokeObjectURL(u); m.delete(id); } },
    clear() { for (const u of m.values()) api.revokeObjectURL(u); m.clear(); },
    ids: () => [...m.keys()],
  };
}

// ---------- the library the screens use ----------
/** Keeps the blobs (small) and their object URLs in step with the IndexedDB store. */
export function createLibrary({ store = photoStore(), urls = urlCache(), env = browserEnv } = {}) {
  const blobs = new Map();
  let loaded = null;
  const lib = {
    load() { return (loaded ||= store.all().then((rows) => { for (const r of rows) { blobs.set(r.id, r.blob); urls.set(r.id, r.blob); } return lib; })); },
    get loaded() { return !!loaded; },
    url: (id) => urls.get(id),
    has: (id) => blobs.has(id),
    blob: (id) => blobs.get(id) ?? null,
    ids: () => [...blobs.keys()],
    sizes: () => [...blobs.values()].map((b) => b.size),
    /** Stores a ready blob (also used by restore and Undo). Resolves false when the device refuses it. */
    async set(id, blob) {
      if (!(await store.put(id, blob))) return false;
      blobs.set(id, blob); urls.set(id, blob); return true;
    },
    /** From a picked file: process, then store. Resolves { ok, error }. */
    async add(id, file, e) {
      let p;
      try { p = await processPhoto(file, e ?? env()); } catch (err) { return { ok: false, error: err.message }; }
      if (!(await lib.set(id, p.blob))) return { ok: false, error: CANT_SAVE };
      return { ok: true, width: p.width, height: p.height };
    },
    async remove(id) { await store.delete(id); blobs.delete(id); urls.revoke(id); },
    /** Removes photos for recipes that no longer exist. */
    async prune(valid) { const gone = [...blobs.keys()].filter((id) => !valid.has(id)); for (const id of gone) await lib.remove(id); return gone; },
    async adopt(entries) { const done = []; for (const a of adoptions(entries, lib.has)) if (await lib.set(a.to, blobs.get(a.from))) done.push(a); return done; },
    snapshot: () => [...blobs].map(([id, blob]) => ({ id, blob })),
    /** Puts the library back exactly as the snapshot was (Undo). */
    async reset(rows) { await store.clear(); blobs.clear(); urls.clear(); for (const r of rows) await lib.set(r.id, r.blob); },
    async exportAll(ids = null) {
      const out = [];
      for (const [id, blob] of blobs) if (!ids || ids.has(id)) out.push({ id, type: PHOTO_TYPE, b64: bytesToB64(new Uint8Array(await blob.arrayBuffer())) });
      return out;
    },
    /** Restores backup photos ([{ id, b64 }], already cleaned): 'replace' swaps the library, 'merge' only adds ids this device lacks. */
    async importAll(items, mode) {
      if (mode === 'replace') { await store.clear(); blobs.clear(); urls.clear(); }
      let n = 0;
      for (const p of items) {
        if (mode === 'merge' && blobs.has(p.id)) continue;
        let bytes; try { bytes = stripJpegMetadata(b64ToBytes(p.b64)); } catch { continue; }
        if (await lib.set(p.id, new Blob([bytes], { type: PHOTO_TYPE }))) n++;
      }
      return n;
    },
  };
  return lib;
}
let shared = null;
/** The one library for the running app (created on first use so tests and Node never touch IndexedDB). */
export const getLibrary = () => (shared ||= createLibrary());
