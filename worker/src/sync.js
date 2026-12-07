// Happy Wife Helper list + recipe sync relay (v0.5.0-alpha). Routes /sync/<listId> on the same Worker as /fetch.
//
// The relay only ever sees ciphertext. Each phone encrypts every record (one list line, one imported recipe, one
// saved-recipe row) with AES-GCM-256 under a key that lives only on the paired phones (it travels in the Share list
// QR code's #fragment and never reaches this Worker). Record keys are opaque HMACs chosen by the phones, so the
// relay can't tell a list line from a recipe or link a record to an item id.
//
// One SQLite-backed Durable Object per list id. It stores:
//   meta: the SHA-256 of the write token (never the token), a sequence counter, closed/purge bookkeeping
//   recs: one row per record: opaque key, revision, sequence, ciphertext, a tombstone flag and a timestamp
//   devs: a hash of each phone's random device id and when it last synced (so a phone can show "paired")
// Every request needs the list's write token (Authorization: Bearer). The first write claims an unused list id.
//
// Limits: 64 records and 512 KB per request, 96 KB per record, 2000 records and 8 MB per list (409/413 with a clear
// error code), tombstones purged 30 days after the delete, and a list nobody has touched for 90 days is erased.
// Logs nothing.

export const SYNC_DEFAULTS = Object.freeze({
  MAX_BODY: 512 * 1024,
  MAX_BATCH: 64,
  MAX_RECORD: 96 * 1024,       // base64url characters of one record's iv+ciphertext
  MAX_RECORDS: 2000,
  MAX_LIST_BYTES: 8 * 1024 * 1024,
  PAGE: 400,
  TOMB_DAYS: 30,
  IDLE_DAYS: 90,
  DEVICE_DAYS: 60,
});

export const LIST_ID_RE = /^[A-Za-z0-9_-]{22}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const REC_KEY_RE = /^[A-Za-z0-9_-]{22}$/;
const DEVICE_RE = /^[A-Za-z0-9_-]{8,43}$/;
const CT_RE = /^[A-Za-z0-9_-]+$/;
const DAY = 86400000;

const n = (env, k) => { const v = Number(env?.[k]); return Number.isFinite(v) && v > 0 ? v : SYNC_DEFAULTS[k]; };

export async function sha256hex(s) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** Compares two equal-length hex strings without an early exit. */
export function sameHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i += 1) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

class SyncError extends Error { constructor(status, code, extra = {}) { super(code); this.status = status; this.code = code; this.extra = extra; } }
const out = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

/** Reads a JSON body with a hard byte cap (Content-Length first, then while streaming). */
async function readJson(request, max) {
  const len = Number(request.headers.get('content-length'));
  if (Number.isFinite(len) && len > max) throw new SyncError(413, 'too_large');
  const reader = request.body?.getReader();
  if (!reader) throw new SyncError(400, 'bad_body');
  const parts = []; let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) { reader.cancel().catch(() => {}); throw new SyncError(413, 'too_large'); }
    parts.push(value);
  }
  const buf = new Uint8Array(total); let at = 0;
  for (const p of parts) { buf.set(p, at); at += p.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(buf)); } catch { throw new SyncError(400, 'bad_body'); }
}

export class SyncList {
  constructor(ctx, env) {
    this.ctx = ctx; this.env = env;
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(() => this.ensureSchema());
  }
  /** Recreate empty tables if this live object was erased (idle 90 days) or is new. */
  ensureSchema() {
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS recs (k TEXT PRIMARY KEY, rev INTEGER NOT NULL, seq INTEGER NOT NULL, ct TEXT NOT NULL, tomb INTEGER NOT NULL, at INTEGER NOT NULL, size INTEGER NOT NULL)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS recs_seq ON recs (seq)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS devs (d TEXT PRIMARY KEY, at INTEGER NOT NULL)');
  }
  meta(k) { const r = this.sql.exec('SELECT v FROM meta WHERE k = ?', k).toArray()[0]; return r ? r.v : null; }
  setMeta(k, v) { this.sql.exec('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, String(v)); }
  num(k) { return Number(this.meta(k) ?? 0); }

  async auth(request, { claim = false } = {}) {
    const m = /^Bearer ([A-Za-z0-9_-]+)$/.exec(request.headers.get('authorization') ?? '');
    if (!m || !TOKEN_RE.test(m[1])) throw new SyncError(401, 'bad_token');
    const h = await sha256hex(`hwh-sync-token/v1:${m[1]}`);
    const have = this.meta('token');
    if (!have) {
      if (!claim) throw new SyncError(404, 'no_list');
      this.setMeta('token', h); this.setMeta('created', Date.now()); this.setMeta('seq', 0);
      return;
    }
    if (!sameHex(h, have)) throw new SyncError(403, 'bad_token');
    if (this.meta('closed') === '1') throw new SyncError(410, 'list_closed');
  }
  async touch(request, now) {
    const d = request.headers.get('x-sync-device') ?? '';
    if (DEVICE_RE.test(d)) {
      const h = (await sha256hex(`hwh-sync-device/v1:${d}`)).slice(0, 32);
      this.sql.exec('INSERT INTO devs (d, at) VALUES (?, ?) ON CONFLICT(d) DO UPDATE SET at = excluded.at', h, now);
    }
    this.sql.exec('DELETE FROM devs WHERE at < ?', now - n(this.env, 'DEVICE_DAYS') * DAY);
    this.setMeta('active', now);
    // Erase the whole list if nobody syncs for IDLE_DAYS (the alarm re-checks the last activity).
    await this.ctx.storage.setAlarm(now + n(this.env, 'IDLE_DAYS') * DAY);
  }
  devices() { return Number(this.sql.exec('SELECT COUNT(*) AS c FROM devs').toArray()[0].c); }
  purgeTombs(now) {
    const cut = now - n(this.env, 'TOMB_DAYS') * DAY;
    const r = this.sql.exec('SELECT MAX(seq) AS m FROM recs WHERE tomb = 1 AND at < ?', cut).toArray()[0];
    if (r && r.m != null) {
      this.sql.exec('DELETE FROM recs WHERE tomb = 1 AND at < ?', cut);
      this.setMeta('purged', Math.max(this.num('purged'), Number(r.m)));
    }
  }
  usage() {
    const r = this.sql.exec('SELECT COUNT(*) AS c, COALESCE(SUM(size), 0) AS b FROM recs').toArray()[0];
    return { count: Number(r.c), bytes: Number(r.b) };
  }

  async fetch(request) {
    try { return await this.route(request); } catch (e) {
      if (e instanceof SyncError) return out(e.status, { error: e.code, ...e.extra });
      return out(500, { error: 'server_error' });
    }
  }
  async route(request) {
    this.ensureSchema();
    const now = Date.now();
    const url = new URL(request.url);
    if (request.method === 'GET') {
      await this.auth(request);
      await this.touch(request, now);
      const after = Math.max(0, Math.floor(Number(url.searchParams.get('after')) || 0));
      const page = n(this.env, 'PAGE');
      const purged = this.num('purged');
      const resync = after > 0 && after < purged;   // tombstones this phone never saw were purged: start over
      const from = resync ? 0 : after;
      const rows = this.sql.exec('SELECT k, rev, seq, ct, tomb FROM recs WHERE seq > ? ORDER BY seq LIMIT ?', from, page + 1).toArray();
      const more = rows.length > page;
      const recs = rows.slice(0, page).map((r) => ({ k: r.k, rev: Number(r.rev), seq: Number(r.seq), ct: r.ct, tomb: Number(r.tomb) === 1 }));
      const head = this.num('seq');
      return out(200, { head, recs, next: recs.length ? recs[recs.length - 1].seq : from, more, resync, devices: this.devices(), ...this.usage(), limits: { records: n(this.env, 'MAX_RECORDS'), bytes: n(this.env, 'MAX_LIST_BYTES') } });
    }
    if (request.method === 'POST') {
      const body = await readJson(request, n(this.env, 'MAX_BODY'));
      const list = Array.isArray(body?.recs) ? body.recs : null;
      if (!list || list.length > n(this.env, 'MAX_BATCH')) throw new SyncError(400, 'bad_body');
      const seen = new Set();
      for (const r of list) {
        if (!r || !REC_KEY_RE.test(r.k) || seen.has(r.k)) throw new SyncError(400, 'bad_record');
        if (typeof r.ct !== 'string' || r.ct.length < 40 || !CT_RE.test(r.ct)) throw new SyncError(400, 'bad_record');
        if (r.ct.length > n(this.env, 'MAX_RECORD')) throw new SyncError(413, 'record_too_large');
        if (!Number.isInteger(r.base) || r.base < 0) throw new SyncError(400, 'bad_record');
        seen.add(r.k);
      }
      await this.auth(request, { claim: true });
      this.purgeTombs(now);
      // Caps are checked for the whole batch before anything is written.
      const cur = new Map();
      for (const r of list) { const row = this.sql.exec('SELECT rev, seq, ct, size FROM recs WHERE k = ?', r.k).toArray()[0]; cur.set(r.k, row ?? null); }
      const use = this.usage();
      let addCount = 0; let addBytes = 0;
      for (const r of list) { const row = cur.get(r.k); if (!row) addCount += 1; addBytes += r.ct.length - (row ? Number(row.size) : 0); }
      const limits = { records: n(this.env, 'MAX_RECORDS'), bytes: n(this.env, 'MAX_LIST_BYTES') };
      if (use.count + addCount > limits.records || use.bytes + addBytes > limits.bytes) {
        throw new SyncError(413, 'list_full', { count: use.count, bytes: use.bytes, limits });
      }
      let seq = this.num('seq');
      const results = [];
      for (const r of list) {
        const row = cur.get(r.k);
        const rev = row ? Number(row.rev) : 0;
        if (rev !== r.base) { results.push({ k: r.k, ok: false, rev, seq: Number(row?.seq ?? 0), ct: row?.ct ?? null }); continue; }
        seq += 1;
        this.sql.exec('INSERT INTO recs (k, rev, seq, ct, tomb, at, size) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(k) DO UPDATE SET rev = excluded.rev, seq = excluded.seq, ct = excluded.ct, tomb = excluded.tomb, at = excluded.at, size = excluded.size',
          r.k, rev + 1, seq, r.ct, r.tomb ? 1 : 0, now, r.ct.length);
        results.push({ k: r.k, ok: true, rev: rev + 1, seq });
      }
      this.setMeta('seq', seq);
      await this.touch(request, now);
      return out(200, { head: seq, results, devices: this.devices(), ...this.usage(), limits });
    }
    if (request.method === 'DELETE') {
      // Re-key ("New QR code") closes the old list: every record is erased, and phones still holding the old key
      // get 410 list_closed from now on. The token hash stays so the id can't be claimed again.
      await this.auth(request);
      this.sql.exec('DELETE FROM recs');
      this.sql.exec('DELETE FROM devs');
      this.setMeta('closed', '1');
      await this.ctx.storage.setAlarm(now + n(this.env, 'IDLE_DAYS') * DAY);
      return out(200, { closed: true });
    }
    throw new SyncError(405, 'method_not_allowed');
  }
  async alarm() {
    this.ensureSchema();
    const last = Math.max(this.num('active'), this.num('created'));
    if (Date.now() - last >= n(this.env, 'IDLE_DAYS') * DAY - 60000) await this.ctx.storage.deleteAll();
    else await this.ctx.storage.setAlarm(last + n(this.env, 'IDLE_DAYS') * DAY);
  }
}
