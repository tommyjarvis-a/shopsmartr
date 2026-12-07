// v0.5.0-alpha: the /sync relay running for real in workerd (wrangler dev --local, i.e. Miniflare), with the
// SQLite-backed Durable Object. Wrong origin, wrong token, rate limit, size caps, compare-and-set, re-key close,
// and the relay's own storage never holding plaintext. Wrangler runs with a throwaway config home, so it never
// reads or needs any Cloudflare login. Skipped when wrangler isn't installed (set WRANGLER_BIN to point at one).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync, readdirSync, readFileSync, statSync, rmSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, resolve } from 'node:path';
import * as SC from '../src/synccrypto.js';
import { SyncList, SYNC_DEFAULTS } from '../worker/src/sync.js';
import { DatabaseSync } from 'node:sqlite';
import { createSync, memoryStore } from '../src/sync.js';
import * as L from '../src/list.js';

const REPO = resolve(import.meta.dirname, '..');
const BIN = [process.env.WRANGLER_BIN, join(homedir(), '.local/bin/wrangler'), join(REPO, 'node_modules/.bin/wrangler')].find((p) => p && existsSync(p));
const ORIGIN = 'https://tommyjarvis-a.github.io';
const skip = BIN ? false : 'wrangler not installed (set WRANGLER_BIN)';
const TMP = mkdtempSync(join(tmpdir(), 'hwh-sync-worker-'));
const servers = [];

async function startDev(name, port, vars) {
  const dir = join(TMP, name); const persist = join(dir, 'persist');
  writeFileSync(join(TMP, `${name}.toml`), [
    `name = "hwh-sync-test-${name}"`, `main = ${JSON.stringify(join(REPO, 'worker/src/index.js'))}`, 'compatibility_date = "2026-11-01"',
    '[vars]', `ALLOWED_ORIGIN = "${ORIGIN}"`, ...Object.entries(vars).map(([k, v]) => `${k} = "${v}"`),
    '[[durable_objects.bindings]]', 'name = "SYNC_LISTS"', 'class_name = "SyncList"',
    '[[migrations]]', 'tag = "v1"', 'new_sqlite_classes = ["SyncList"]', '',
  ].join('\n'));
  const env = { ...process.env, XDG_CONFIG_HOME: join(TMP, 'cfg'), WRANGLER_SEND_METRICS: 'false', CI: '1', NO_COLOR: '1' };
  for (const k of Object.keys(env)) if (/^CLOUDFLARE_|^CF_/.test(k)) delete env[k];
  const child = spawn(BIN, ['dev', '--local', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', String(port + 1000), '--persist-to', persist, '-c', join(TMP, `${name}.toml`), '--show-interactive-dev-session=false'], { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  const killAll = () => { try { process.kill(-child.pid, 'SIGTERM'); } catch { /* gone */ } };
  process.on('exit', killAll);
  servers.push(killAll);
  let log = '';
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`wrangler dev did not start:\n${log}`)), 60000);
    const on = (d) => { log += d; if (/Ready on/.test(log)) { clearTimeout(t); res(); } };
    child.stdout.on('data', on); child.stderr.on('data', on);
    child.on('exit', (c) => { clearTimeout(t); rej(new Error(`wrangler exited ${c}:\n${log}`)); });
  });
  return { base: `http://127.0.0.1:${port}`, persist };
}
let A; let R;   // A: normal limits (small list caps for the cap test); R: a tiny rate limit
before(async () => {
  if (skip) return;
  [A, R] = await Promise.all([
    startDev('main', 8790 + Math.floor(Math.random() * 50), { SYNC_RATE_LIMIT: '1000', MAX_RECORDS: '6' }),
    startDev('rate', 8850 + Math.floor(Math.random() * 50), { SYNC_RATE_LIMIT: '5' }),
  ]);
});
after(() => { for (const k of servers) k(); try { rmSync(TMP, { recursive: true, force: true }); } catch { /* still closing */ } });

const H = (tok, extra = {}) => ({ origin: ORIGIN, authorization: `Bearer ${tok}`, 'x-sync-device': 'test-device-1', ...extra });
const ct = (n = 60) => 'Q'.repeat(n);
const post = (base, id, tok, recs, extra = {}) => fetch(`${base}/sync/${id}`, { method: 'POST', headers: { ...H(tok, extra), 'content-type': 'application/json' }, body: JSON.stringify({ recs }) });
const rk = () => SC.b64uEncode(SC.randomBytes(16));

test('origin lock: other or missing Origin is refused with no CORS headers; the app origin gets a /sync preflight', { skip }, async () => {
  const p = SC.newPairing();
  for (const origin of ['https://evil.example', 'null', '']) {
    const r = await fetch(`${A.base}/sync/${p.listId}`, { headers: { ...(origin ? { origin } : {}), authorization: `Bearer ${p.token}` } });
    assert.equal(r.status, 403, origin); assert.equal((await r.json()).error, 'origin_not_allowed');
    assert.equal(r.headers.get('access-control-allow-origin'), null);
    const w = await post(A.base, p.listId, p.token, [{ k: rk(), base: 0, ct: ct() }], { origin: origin || 'https://x.example' });
    assert.equal(w.status, 403, 'a write from another origin is refused too');
  }
  const pre = await fetch(`${A.base}/sync/${p.listId}`, { method: 'OPTIONS', headers: { origin: ORIGIN, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization, content-type, x-sync-device' } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), ORIGIN);
  assert.match(pre.headers.get('access-control-allow-methods'), /POST/);
  assert.match(pre.headers.get('access-control-allow-headers'), /authorization/);
  const r = await fetch(`${A.base}/sync/${p.listId}`, { headers: H(p.token) });
  assert.equal(r.status, 404, 'unknown list'); assert.equal(r.headers.get('access-control-allow-origin'), ORIGIN);
  assert.equal((await fetch(`${A.base}/sync/not-a-list-id`, { headers: H(p.token) })).status, 404);
  assert.equal((await fetch(`${A.base}/sync/${p.listId}`, { method: 'PUT', headers: H(p.token) })).status, 405);
});

test('write token: the first write claims the list; a missing, malformed or wrong token is refused for reads and writes', { skip }, async () => {
  const p = SC.newPairing();
  const k = rk();
  let r = await post(A.base, p.listId, p.token, [{ k, base: 0, ct: ct() }]);
  assert.equal(r.status, 200); const j = await r.json();
  assert.equal(j.results[0].ok, true); assert.equal(j.results[0].rev, 1);
  const wrong = SC.newPairing().token;
  r = await post(A.base, p.listId, wrong, [{ k: rk(), base: 0, ct: ct() }]);
  assert.equal(r.status, 403); assert.equal((await r.json()).error, 'bad_token');
  r = await fetch(`${A.base}/sync/${p.listId}`, { headers: H(wrong) });
  assert.equal(r.status, 403, 'reading needs the token too');
  r = await fetch(`${A.base}/sync/${p.listId}`, { headers: { origin: ORIGIN } });
  assert.equal(r.status, 401);
  r = await fetch(`${A.base}/sync/${p.listId}`, { headers: H('short') });
  assert.equal(r.status, 401);
  r = await fetch(`${A.base}/sync/${p.listId}`, { method: 'DELETE', headers: H(wrong) });
  assert.equal(r.status, 403, 'a wrong token can\'t close the list');
  r = await fetch(`${A.base}/sync/${p.listId}`, { headers: H(p.token) });
  const g = await r.json();
  assert.equal(r.status, 200); assert.equal(g.recs.length, 1); assert.equal(g.recs[0].k, k);
});

test('compare-and-set: a write against an old revision is refused with the current ciphertext', { skip }, async () => {
  const p = SC.newPairing(); const k = rk();
  await post(A.base, p.listId, p.token, [{ k, base: 0, ct: ct(61) }]);
  let j = await (await post(A.base, p.listId, p.token, [{ k, base: 1, ct: ct(62) }])).json();
  assert.equal(j.results[0].ok, true); assert.equal(j.results[0].rev, 2);
  j = await (await post(A.base, p.listId, p.token, [{ k, base: 1, ct: ct(63) }])).json();
  assert.equal(j.results[0].ok, false); assert.equal(j.results[0].rev, 2); assert.equal(j.results[0].ct, ct(62));
  const g = await (await fetch(`${A.base}/sync/${p.listId}?after=0`, { headers: H(p.token) })).json();
  assert.equal(g.recs[0].ct, ct(62)); assert.equal(g.head, 2);
  const g2 = await (await fetch(`${A.base}/sync/${p.listId}?after=2`, { headers: H(p.token) })).json();
  assert.equal(g2.recs.length, 0, 'nothing new after the cursor');
});

test('size caps: request body, single record, and the per-list record cap (clear list_full error)', { skip }, async () => {
  const p = SC.newPairing();
  let r = await post(A.base, p.listId, p.token, [{ k: rk(), base: 0, ct: ct(97 * 1024) }]);
  assert.equal(r.status, 413); assert.equal((await r.json()).error, 'record_too_large');
  r = await post(A.base, p.listId, p.token, Array.from({ length: 6 }, () => ({ k: rk(), base: 0, ct: ct(90 * 1024) })));
  assert.equal(r.status, 413); assert.equal((await r.json()).error, 'too_large', 'over 512 KB per request');
  r = await post(A.base, p.listId, p.token, Array.from({ length: 65 }, () => ({ k: rk(), base: 0, ct: ct() })));
  assert.equal(r.status, 400, 'over 64 records per request');
  r = await post(A.base, p.listId, p.token, [{ k: 'bad key!', base: 0, ct: ct() }]);
  assert.equal(r.status, 400);
  r = await post(A.base, p.listId, p.token, Array.from({ length: 6 }, () => ({ k: rk(), base: 0, ct: ct() })));
  assert.equal(r.status, 200, 'six records fit (MAX_RECORDS=6 here)');
  r = await post(A.base, p.listId, p.token, [{ k: rk(), base: 0, ct: ct() }]);
  assert.equal(r.status, 413); const j = await r.json();
  assert.equal(j.error, 'list_full'); assert.equal(j.count, 6); assert.equal(j.limits.records, 6);
});

test('re-key close: DELETE erases the list and every later call gets 410 list_closed', { skip }, async () => {
  const p = SC.newPairing();
  await post(A.base, p.listId, p.token, [{ k: rk(), base: 0, ct: ct() }]);
  assert.equal((await fetch(`${A.base}/sync/${p.listId}`, { method: 'DELETE', headers: H(p.token) })).status, 200);
  const r = await fetch(`${A.base}/sync/${p.listId}`, { headers: H(p.token) });
  assert.equal(r.status, 410); assert.equal((await r.json()).error, 'list_closed');
  assert.equal((await post(A.base, p.listId, p.token, [{ k: rk(), base: 0, ct: ct() }])).status, 410, 'can\'t be re-claimed');
});

test('per-IP rate limit holds on /sync (429 with Retry-After) and the link reader is unaffected by it', { skip }, async () => {
  const p = SC.newPairing();
  const codes = [];
  for (let i = 0; i < 8; i += 1) codes.push((await fetch(`${R.base}/sync/${p.listId}`, { headers: H(p.token) })).status);
  assert.deepEqual(codes.slice(0, 5), [404, 404, 404, 404, 404]);
  assert.deepEqual(codes.slice(5), [429, 429, 429]);
  const r = await fetch(`${R.base}/sync/${p.listId}`, { headers: H(p.token) });
  assert.equal(r.headers.get('retry-after'), '60'); assert.equal(r.headers.get('access-control-allow-origin'), ORIGIN);
  const f = await fetch(`${R.base}/fetch?url=${encodeURIComponent('http://insecure.example/')}`, { headers: { origin: ORIGIN } });
  assert.equal(f.status, 400, '/fetch keeps its own limiter (and its own checks)');
});

test('two phones sync through the real relay; its storage holds ciphertext only (no names, titles, ids or key)', { skip }, async () => {
  const fetchFn = (url, init) => fetch(url, { ...init, headers: { ...init.headers, origin: ORIGIN } });
  const mk = (seed) => {
    const ph = { items: seed, userRows: [], savedRows: [] };
    ph.sync = createSync({ origin: A.base, store: memoryStore(), fetchFn, clean: { item: (r) => ({ id: r.id, ...L.cleanItemInput(r), checked: Boolean(r.checked) }) },
      getLocal: () => ph, applyLocal: (v) => { ph.items = v.items; ph.userRows = v.userRows; ph.savedRows = v.savedRows; } });
    return ph;
  };
  const P1 = mk([{ id: 'i-plain-1', name: 'Pomegranate-molasses', qty: 2, unit: 'jar', notes: 'Cortas-brand', storeId: '', checked: false }]);
  const P2 = mk([{ id: 'i-plain-2', name: 'Halloumi-cheese', qty: null, unit: '', notes: '', storeId: '', checked: false }]);
  const p = await P1.sync.share(); await P1.sync.syncNow();
  await P2.sync.join(p); await P1.sync.syncNow(); await P2.sync.syncNow();
  assert.deepEqual(P1.items.map((i) => i.name).sort(), ['Halloumi-cheese', 'Pomegranate-molasses']);
  assert.deepEqual(P2.items.map((i) => i.name).sort(), ['Halloumi-cheese', 'Pomegranate-molasses']);
  P2.items = P2.items.map((i) => ({ ...i, checked: i.name === 'Pomegranate-molasses' })); await P2.sync.syncNow(); await P1.sync.syncNow();
  assert.equal(P1.items.find((i) => i.name === 'Pomegranate-molasses').checked, true);
  assert.equal(P1.sync.status().devices, 2, 'the relay counts both phones');
  // Everything the relay stored on disk (SQLite files of the Durable Object) is ciphertext.
  const files = [];
  const walk = (d) => { for (const f of readdirSync(d)) { const p2 = join(d, f); if (statSync(p2).isDirectory()) walk(p2); else files.push(p2); } };
  walk(A.persist);
  const blob = files.filter((f) => f.includes('/do/')).map((f) => readFileSync(f).toString('latin1')).join('\n');
  assert.ok(blob.length > 1000, 'found the Durable Object storage');
  for (const s of ['Pomegranate', 'molasses', 'Halloumi', 'Cortas', 'i-plain-1', 'i-plain-2', p.key, p.token, 'jar']) assert.ok(!blob.includes(s), `relay storage contains ${s.slice(0, 12)}`);
});

// L78: after the 90-day idle erase, the same live Durable Object must look empty (404 no_list), not 500.
test('after the 90-day idle erase, the same live object answers 404 no_list and can be claimed again (L78)', async () => {
  const db = new DatabaseSync(':memory:');
  const ctx = {
    storage: {
      sql: {
        exec(q, ...b) {
          const st = db.prepare(q);
          const rows = /^\s*(SELECT|PRAGMA)/i.test(q) ? st.all(...b) : (st.run(...b), []);
          return { toArray: () => rows };
        },
      },
      async setAlarm() {},
      async deleteAll() {
        for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()) db.exec(`DROP TABLE IF EXISTS "${name}"`);
      },
    },
    blockConcurrencyWhile(fn) { return fn(); },
  };
  const env = { ALLOWED_ORIGIN: ORIGIN };
  const list = new SyncList(ctx, env);
  const p = SC.newPairing();
  const hdr = { authorization: `Bearer ${p.token}`, 'x-sync-device': 'dev-idle', origin: ORIGIN };
  const url = `https://recipe-link-fetch.tommyjarvis.workers.dev/sync/${p.listId}`;
  const postOne = () => list.fetch(new Request(url, { method: 'POST', headers: { ...hdr, 'content-type': 'application/json' }, body: JSON.stringify({ recs: [{ k: SC.b64uEncode(SC.randomBytes(16)), base: 0, ct: 'Q'.repeat(60) }] }) }));
  const getOne = () => list.fetch(new Request(url, { headers: hdr }));
  const wrote = await postOne();
  assert.equal(wrote.status, 200, 'first write claims the list');
  // Idle 90 days: fire the alarm as the runtime would.
  const now = Date.now();
  // Force last activity 90 days ago.
  list.setMeta('active', String(now - SYNC_DEFAULTS.IDLE_DAYS * 86400000));
  list.setMeta('created', String(now - SYNC_DEFAULTS.IDLE_DAYS * 86400000));
  await list.alarm();
  const after = await getOne();
  assert.notEqual(after.status, 500, 'the erased live object must not 500');
  assert.equal(after.status, 404);
  assert.equal((await after.json()).error, 'no_list');
  const reclaim = await postOne();
  assert.equal(reclaim.status, 200, 'a fresh write can claim the empty object again');
  const got = await getOne();
  assert.equal(got.status, 200);
  assert.equal((await got.json()).recs.length, 1);
});
