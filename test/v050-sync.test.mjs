// v0.5.0-alpha: list + recipe sync. Crypto round trip, pairing links, the merge model, and two (three) simulated
// phones syncing through an in-memory relay with the same rules as the Worker (test/helpers/fakerelay.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as SC from '../src/synccrypto.js';
import * as M from '../src/syncmodel.js';
import { createSync, memoryStore, MSG } from '../src/sync.js';
import { convergeImports, myRecipes, twinMoves } from '../src/myrecipes.js';
import * as L from '../src/list.js';
import * as Imp from '../src/importer.js';
import { cleanSavedRecipe } from '../src/favorites.js';
import { fakeRelay } from './helpers/fakerelay.mjs';

const APP = 'https://tommyjarvis-a.github.io/shopsmartr/';
const ORIGIN = 'https://relay.test';

// ---------- crypto ----------
test('crypto: AES-GCM round trip, a fresh IV per write, wrong key / moved record / tampering all fail', async () => {
  const p = SC.newPairing();
  assert.match(p.listId, /^[A-Za-z0-9_-]{22}$/); assert.match(p.key, /^[A-Za-z0-9_-]{43}$/); assert.match(p.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(SC.b64uDecode(p.key).length, 32, '256-bit key');
  assert.notEqual(p.key, p.token, 'the write token is separate from the key');
  const keys = await SC.deriveKeys(p.key);
  assert.equal(keys.enc.extractable, false); assert.equal(keys.id.extractable, false);
  assert.equal(keys.enc.algorithm.name, 'AES-GCM'); assert.equal(keys.enc.algorithm.length, 256);
  const k = await SC.recordKey(keys, 'i', 'i-milk');
  assert.match(k, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(await SC.recordKey(keys, 'i', 'i-milk'), k, 'stable');
  assert.notEqual(await SC.recordKey(keys, 'u', 'i-milk'), k, 'kind is part of it');
  assert.ok(!k.includes('milk'));
  const body = { k: 'i', id: 'i-milk', f: { name: ['Whole milk', '0000000001.0000.0123456789abcdef'] } };
  const a = await SC.encryptRecord(keys, p.listId, k, body);
  const b = await SC.encryptRecord(keys, p.listId, k, body);
  assert.notEqual(a, b, 'same record twice -> different ciphertext');
  const ivs = new Set();
  for (let i = 0; i < 200; i += 1) ivs.add((await SC.encryptRecord(keys, p.listId, k, body)).slice(0, 16));
  assert.equal(ivs.size, 200, '96-bit IVs never repeat');
  assert.equal(SC.b64uDecode(a).length, 12 + new TextEncoder().encode(JSON.stringify(body)).length + 16, 'iv + ct + 128-bit tag');
  assert.deepEqual(await SC.decryptRecord(keys, p.listId, k, a), body);
  assert.ok(!a.includes('milk') && !Buffer.from(SC.b64uDecode(a)).toString('latin1').includes('milk'), 'no plaintext');
  const other = await SC.deriveKeys(SC.newPairing().key);
  await assert.rejects(SC.decryptRecord(other, p.listId, k, a), 'wrong key');
  await assert.rejects(SC.decryptRecord(keys, p.listId, await SC.recordKey(keys, 'i', 'x'), a), 'moved to another record');
  await assert.rejects(SC.decryptRecord(keys, SC.newPairing().listId, k, a), 'moved to another list');
  const raw = SC.b64uDecode(a); raw[20] ^= 1;
  await assert.rejects(SC.decryptRecord(keys, p.listId, k, SC.b64uEncode(raw)), 'tampered');
});

test('pairing link: everything secret is in the #fragment; only this app\'s links are accepted', () => {
  const p = SC.newPairing();
  const url = SC.pairingUrl(APP, p);
  const u = new URL(url);
  assert.equal(`${u.origin}${u.pathname}`, APP);
  assert.equal(u.search, '');
  assert.ok(u.hash.includes(p.key) && u.hash.includes(p.token) && u.hash.includes(p.listId), 'all three in the fragment');
  assert.ok(!`${u.origin}${u.pathname}${u.search}`.includes(p.key), 'nothing secret before the #');
  assert.deepEqual(SC.parsePairing(url, [APP]), p);
  assert.deepEqual(SC.parsePairing(url.replace(APP, `${APP}index.html`), [APP]), p);
  assert.equal(SC.parsePairing(url.replace('tommyjarvis-a.github.io', 'evil.example'), [APP]), null, 'another site');
  assert.equal(SC.parsePairing(url, []), null);
  assert.equal(SC.parsePairing(url.replace('pair=1', 'pair=2'), [APP]), null);
  assert.equal(SC.parsePairing(url.slice(0, -1), [APP]), null, 'short token');
  assert.equal(SC.parsePairing('012345678905', [APP]), null, 'a barcode');
  assert.equal(SC.parsePairing(42, [APP]), null);
  assert.ok(SC.isPairHash('#pair=1.x')); assert.ok(!SC.isPairHash('#recipes'));
});

// ---------- model ----------
test('HLC: monotonic, survives a stuck clock, follows a newer remote, caps a far-future one', () => {
  const c = M.makeClock('0123456789abcdef');
  const a = M.tick(c, 1000); const b = M.tick(c, 1000); const d = M.tick(c, 900);
  assert.ok(a < b && b < d, 'same/older wall time still moves forward');
  M.observe(c, M.tick(M.makeClock('fedcba9876543210', 5000), 5000), 2000);
  assert.ok(M.tick(c, 2000) > '00000003uw', 'jumps past the remote stamp');
  const e = M.makeClock('0123456789abcdef');
  M.observe(e, M.tick(M.makeClock('fedcba9876543210'), 1e13), 1000);
  assert.ok(e.wall <= 1000 + 86400000, 'a remote clock a year ahead is capped at a day');
  assert.throws(() => M.makeClock('nothex'));
});

function phoneModel(node) { return { doc: new Map(), clock: M.makeClock(node), base: null }; }
const note = (p, local, now) => { const snap = M.snapshot(local); const ch = M.diffLocal(p.doc, snap, p.clock, now, p.base); p.base = snap; return ch; };
const exchange = (from, to) => { for (const [k, r] of from.doc) { const { rec } = M.mergeRecord(to.doc.get(k), M.cleanRemote(M.bodyOf(r))); to.doc.set(k, rec); } };

test('merge: concurrent edits to different fields both survive; the same field goes to the newer edit', () => {
  const A = phoneModel('aaaaaaaaaaaaaaaa'); const B = phoneModel('bbbbbbbbbbbbbbbb');
  const milk = { id: 'i1', name: 'milk', qty: 1, unit: '', notes: '', storeId: '', checked: false };
  note(A, { items: [milk] }, 100); exchange(A, B);
  note(B, { items: [milk] }, 101);
  note(A, { items: [{ ...milk, name: 'whole milk' }] }, 200);       // A renames
  note(B, { items: [{ ...milk, checked: true, qty: 2 }] }, 201);   // B checks and bumps (concurrently)
  exchange(A, B); exchange(B, A);
  const va = M.materialize(A.doc).items[0]; const vb = M.materialize(B.doc).items[0];
  assert.deepEqual(va, vb, 'both phones agree');
  assert.equal(va.name, 'whole milk'); assert.equal(va.checked, true); assert.equal(va.qty, 2);
  note(A, { items: [{ ...va, notes: 'A' }] }, 300); note(B, { items: [{ ...vb, notes: 'B' }] }, 301);
  exchange(A, B); exchange(B, A);
  assert.equal(M.materialize(A.doc).items[0].notes, 'B', 'later edit of one field wins');
  assert.equal(M.materialize(B.doc).items[0].notes, 'B');
});

test('merge: tombstones beat older edits, a later Undo brings a line back, an edit made after seeing a delete stays deleted', () => {
  const A = phoneModel('aaaaaaaaaaaaaaaa'); const B = phoneModel('bbbbbbbbbbbbbbbb');
  const egg = { id: 'i2', name: 'eggs', qty: 12, unit: '', notes: '', storeId: '', checked: false };
  note(A, { items: [egg] }, 100); exchange(A, B); note(B, { items: [egg] }, 101);
  note(B, { items: [{ ...egg, qty: 18 }] }, 150);   // B edits...
  note(A, { items: [] }, 200);                       // ...A deletes later
  exchange(A, B); exchange(B, A);
  assert.equal(M.materialize(A.doc).items.length, 0); assert.equal(M.materialize(B.doc).items.length, 0);
  const t = A.doc.get('i:i2').f._del;
  assert.equal(t[0], true, 'a tombstone, not a missing row');
  note(A, { items: [egg] }, 300);   // Undo on A
  exchange(A, B);
  assert.equal(M.materialize(B.doc).items.length, 1, 'undo travels too');
  // compaction: only acknowledged tombstones past the window go
  note(A, { items: [] }, 400);
  A.doc.get('i:i2').rev = 0;
  assert.deepEqual(M.compactTombstones(A.doc, 400 + 31 * 86400000), [], 'not yet on the relay: kept');
  A.doc.get('i:i2').rev = 3;
  assert.deepEqual(M.compactTombstones(A.doc, 400 + 29 * 86400000), [], 'inside the window: kept');
  assert.deepEqual(M.compactTombstones(A.doc, 400 + 31 * 86400000), ['i:i2']);
});

test('L77: mergeRecord compares stamps with the same now+1 day cap as observe(), so a later edit still wins', () => {
  const DAY = 86400000;
  const row = { id: 'i-d1', name: 'Dill', qty: 1, unit: '', notes: '', storeId: '', checked: false };
  const T0 = 1_000_000_000_000;
  const pull = (from, to, now) => {
    for (const [, r] of from.doc) {
      for (const [, t] of Object.values(r.f)) M.observe(to.clock, t, now);
      const body = M.cleanRemote(M.bodyOf(r));
      const { rec } = M.mergeRecord(to.doc.get(M.docKey(r.k, r.id)), body, now);
      to.doc.set(M.docKey(r.k, r.id), rec);
    }
  };
  // E is 2 days slow. D writes, E sees it, E writes later (on its clock), both should keep E's note.
  const D = phoneModel('dddddddddddddddd'); const E = phoneModel('eeeeeeeeeeeeeeee');
  note(D, { items: [row] }, T0);
  pull(D, E, T0 - 2 * DAY);
  E.base = M.snapshot({ items: [row] });
  note(D, { items: [{ ...row, notes: 'D now' }] }, T0 + 60_000);
  pull(D, E, T0 - 2 * DAY + 120_000);
  E.base = M.snapshot({ items: M.materialize(E.doc).items });
  const seen = M.materialize(E.doc).items[0];
  note(E, { items: [{ ...seen, notes: 'slow E after seeing D' }] }, T0 - 2 * DAY + 120_000);
  pull(E, D, T0 + 180_000);
  pull(D, E, T0 - 2 * DAY + 180_000);
  assert.equal(M.materialize(D.doc).items[0].notes, 'slow E after seeing D');
  assert.equal(M.materialize(E.doc).items[0].notes, 'slow E after seeing D');

  // B is 3 days fast. B writes qty 3, A sees it and then writes qty 5: A's later edit wins.
  const A = phoneModel('aaaaaaaaaaaaaaaa'); const B = phoneModel('bbbbbbbbbbbbbbbb');
  note(A, { items: [row] }, T0); pull(A, B, T0 + 3 * DAY);
  B.base = M.snapshot({ items: [row] }); A.base = M.snapshot({ items: [row] });
  note(B, { items: [{ ...row, qty: 3 }] }, T0 + 3 * DAY + 60_000);
  pull(B, A, T0 + 120_000);
  A.base = M.snapshot({ items: M.materialize(A.doc).items });
  const after = M.materialize(A.doc).items[0];
  assert.equal(after.qty, 3, 'A sees B\'s first write before editing');
  note(A, { items: [{ ...after, qty: 5 }] }, T0 + 120_000);
  pull(A, B, T0 + 3 * DAY + 180_000);
  pull(B, A, T0 + 180_000);
  assert.equal(M.materialize(A.doc).items[0].qty, 5, 'A\'s later qty wins despite B\'s clock being 3 days fast');
  assert.equal(M.materialize(B.doc).items[0].qty, 5);
});


test('L77: cmpTs caps walls like observe and a later observe-then-tick still wins under skew', () => {
  const DAY = 86400000;
  const now = 1_700_000_000_000;
  const fmt = (wall, count, node) => `${wall.toString(36).padStart(10, '0')}.${count.toString(36).padStart(4, '0')}.${node}`;
  const A = 'aaaaaaaaaaaaaaaa';
  const B = 'bbbbbbbbbbbbbbbb';
  const orig = fmt(now, 3, A);
  const fastFirst = fmt(now + 3 * DAY, 0, B);
  assert.ok(M.cmpTs(fastFirst, orig, now) > 0, 'accurate phone takes the fast phone\'s first write');
  assert.ok(M.cmpTs(fastFirst, orig, now + 3 * DAY) > 0, 'fast phone keeps its first write over the earlier stamp');
  const later = fmt(now + DAY, 1, A);
  assert.ok(M.cmpTs(later, fastFirst, now) > 0, 'accurate phone: later edit wins');
  assert.ok(M.cmpTs(later, fastFirst, now + 3 * DAY) > 0, 'fast phone: later edit still wins (count after observe)');
  const accurate = fmt(now, 0, A);
  const slowLater = fmt(now - DAY, 1, B);
  assert.ok(M.cmpTs(slowLater, accurate, now) > 0, 'accurate phone takes the slow phone\'s later edit');
  assert.ok(M.cmpTs(slowLater, accurate, now - 2 * DAY) > 0, 'slow phone keeps its later edit');
});

test('merge: incoming records are validated; malformed fields and kinds are dropped', () => {
  assert.equal(M.cleanRemote(null), null);
  assert.equal(M.cleanRemote({ k: 'x', id: 'a', f: {} }), null);
  assert.equal(M.cleanRemote({ k: 'i', id: '', f: {} }), null);
  const c = M.cleanRemote({ k: 'i', id: 'a', f: { name: ['x', '0000000001.0000.0123456789abcdef'], bad: ['x', 'nope'], 'a b': ['x', '0000000001.0000.0123456789abcdef'], __proto__x: 1 } });
  assert.deepEqual(Object.keys(c.f), ['name']);
});

// ---------- engine: simulated phones ----------
let T = Date.UTC(2026, 11, 7, 14, 0, 0);
const clock = () => T;
const later = (ms = 1000) => { T += ms; };
const clean = { item: (r) => ({ id: r.id, ...L.cleanItemInput(r), checked: Boolean(r.checked) }), user: (r) => Imp.cleanUserRecipe(r), saved: (r) => cleanSavedRecipe(r) };

function phone(relay, name, seed = {}) {
  const ph = { name, items: seed.items ?? [], userRows: seed.userRows ?? [], savedRows: seed.savedRows ?? [], moves: [], applied: 0, store: seed.store ?? memoryStore(), statuses: [], skew: seed.skew ?? 0 };
  ph.sync = createSync({
    origin: ORIGIN, store: ph.store, fetchFn: relay.fetch, now: () => T + ph.skew, clean, converge: convergeImports, twins: twinMoves,
    getLocal: () => ({ items: ph.items, userRows: ph.userRows, savedRows: ph.savedRows }),
    applyLocal: (v) => { ph.applied += 1; ph.items = v.items; ph.userRows = v.userRows; ph.savedRows = v.savedRows; ph.moves.push(...v.moves); },
    onStatus: (s) => ph.statuses.push(s),
  });
  return ph;
}
const item = (id, name, extra = {}) => ({ id, name, qty: null, unit: '', notes: '', storeId: '', checked: false, ...extra });
const recipe = (id, title, url, extra = {}) => Imp.cleanUserRecipe({ id, title, url, image: 'https://images.example.com/dish.jpg', lines: ['1 cup rice', '2 eggs'], steps: ['Cook.'], importedAt: new Date(T).toISOString(), ...extra });
const names = (ph) => ph.items.map((i) => i.name).sort();
async function round(...phones) { for (let i = 0; i < 2; i += 1) for (const p of phones) { later(50); await p.sync.syncNow(); } }

test('two phones: pairing merges both lists; add, check and delete travel in both directions', async () => {
  const relay = fakeRelay({ clock });
  const A = phone(relay, 'A', { items: [item('i-a1', 'milk'), item('i-a2', 'bread')] });
  const B = phone(relay, 'B', { items: [item('i-b1', 'limes')] });
  const p = await A.sync.share();
  assert.ok(p && p.key && p.token);
  await A.sync.syncNow();
  assert.equal(await B.sync.join(SC.parsePairing(SC.pairingUrl(APP, p), [APP])), 'joined');
  await round(A, B);
  assert.deepEqual(names(A), ['bread', 'limes', 'milk']); assert.deepEqual(names(B), ['bread', 'limes', 'milk']);
  assert.deepEqual(A.items.map((i) => i.id), B.items.map((i) => i.id), 'same order on both phones');
  assert.equal(A.sync.status().devices, 2); assert.equal(B.sync.status().state, 'ok');
  // add on B -> A
  B.items = [...B.items, item('i-b2', 'coffee')]; await round(B, A);
  assert.ok(names(A).includes('coffee'));
  // check on A -> B
  A.items = A.items.map((i) => (i.name === 'coffee' ? { ...i, checked: true } : i)); await round(A, B);
  assert.equal(B.items.find((i) => i.name === 'coffee').checked, true);
  // delete on B -> A
  B.items = B.items.filter((i) => i.name !== 'milk'); await round(B, A);
  assert.deepEqual(names(A), ['bread', 'coffee', 'limes']);
  // delete on A -> B
  A.items = A.items.filter((i) => i.name !== 'bread'); await round(A, B);
  assert.deepEqual(names(B), ['coffee', 'limes']);
  assert.equal(await B.sync.join(p), 'same', 'scanning the same code again changes nothing');
});

test('offline: edits queue in the outbox (kept across a reload) and go out when back online, both directions', async () => {
  const relay = fakeRelay({ clock });
  const A = phone(relay, 'A', { items: [item('i1', 'apples')] });
  const B = phone(relay, 'B');
  const p = await A.sync.share(); await A.sync.syncNow(); await B.sync.join(p); await round(A, B);
  relay.offline = true;
  A.items = [...A.items, item('i2', 'pears')];
  A.items = A.items.map((i) => (i.id === 'i1' ? { ...i, checked: true } : i));
  await A.sync.syncNow();
  assert.equal(A.sync.status().state, 'offline'); assert.equal(A.sync.status().message, MSG.offline);
  assert.equal(A.sync.status().pending, 2, 'two records waiting');
  B.items = B.items.filter((i) => i.id !== 'i1'); await B.sync.syncNow();   // B deletes apples while also offline
  // A "reloads" (a new engine on the same IndexedDB contents) while still offline
  const A2 = phone(relay, 'A2', { items: A.items, store: A.store }); await A2.sync.ready;
  assert.equal(A2.sync.status().pending, 2, 'outbox survived the reload');
  relay.offline = false;
  await round(A2, B);
  assert.deepEqual(names(A2), ['pears']); assert.deepEqual(names(B), ['pears']);
  assert.equal(A2.sync.status().pending, 0);
});

test('concurrent edits on two phones through the relay (compare-and-set conflicts merge per field)', async () => {
  const relay = fakeRelay({ clock });
  const A = phone(relay, 'A', { items: [item('i1', 'pasta', { qty: 1 })] });
  const B = phone(relay, 'B');
  const p = await A.sync.share(); await A.sync.syncNow(); await B.sync.join(p); await round(A, B);
  A.items = A.items.map((i) => ({ ...i, name: 'penne' })); later();
  B.items = B.items.map((i) => ({ ...i, qty: 3, checked: true }));
  await A.sync.syncNow(); await B.sync.syncNow();   // B's write hits a newer revision -> conflict -> merge -> resend
  await round(A, B);
  assert.deepEqual(A.items, B.items);
  assert.equal(A.items[0].name, 'penne'); assert.equal(A.items[0].qty, 3); assert.equal(A.items[0].checked, true);
});

test('L77: through the relay, a 2-day-slow later edit and a 3-day-fast earlier edit resolve to the later edit', async () => {
  const DAY = 86400000;
  const relay = fakeRelay({ clock });
  const D = phone(relay, 'D', { items: [item('i-d1', 'Dill')] });
  const E = phone(relay, 'E', { skew: -2 * DAY });
  const p = await D.sync.share(); await D.sync.syncNow(); await E.sync.join(p);
  await D.sync.syncNow(); await E.sync.syncNow(); await D.sync.syncNow();
  later(60_000); D.items = D.items.map((i) => ({ ...i, notes: 'D now' })); await D.sync.syncNow();
  later(60_000); await E.sync.syncNow();
  E.items = E.items.map((i) => ({ ...i, notes: 'slow E after seeing D' })); await E.sync.syncNow();
  await D.sync.syncNow(); await E.sync.syncNow();
  assert.equal(D.items[0].notes, 'slow E after seeing D');
  assert.equal(E.items[0].notes, 'slow E after seeing D');

  const A = phone(relay, 'A2', { items: [item('i-a2', 'Basil')] });
  const B = phone(relay, 'B2', { skew: 3 * DAY });
  const p2 = await A.sync.share(); await A.sync.syncNow(); await B.sync.join(p2);
  await A.sync.syncNow(); await B.sync.syncNow(); await A.sync.syncNow();
  later(60_000); B.items = B.items.map((i) => ({ ...i, qty: 3 })); await B.sync.syncNow();
  later(60_000); await A.sync.syncNow();
  assert.equal(A.items[0].qty, 3, 'A sees B\'s first write before editing');
  A.items = A.items.map((i) => ({ ...i, qty: 5 })); await A.sync.syncNow();
  await B.sync.syncNow(); await A.sync.syncNow(); await B.sync.syncNow();
  assert.equal(A.items[0].qty, 5);
  assert.equal(B.items[0].qty, 5);
});

test('recipes: imported and typed recipes sync both ways, with edits, deletes (tombstones) and saved rows; photos never', async () => {
  const relay = fakeRelay({ clock });
  const r1 = recipe('u-aaaaaaaa', 'Fried rice', 'https://cooking.example.com/fried-rice');
  const typed = recipe('u-typed001', 'Grandma\'s soup', '', { image: null });
  const A = phone(relay, 'A', { userRows: [r1, typed], savedRows: [cleanSavedRecipe({ id: r1.id, title: r1.title, source: 'import', savedAt: new Date(T).toISOString() })] });
  const B = phone(relay, 'B', { userRows: [], savedRows: [cleanSavedRecipe({ id: 'wegmans-123', title: 'Chili', source: 'wegmans', image: null, savedAt: new Date(T).toISOString() })] });
  const p = await A.sync.share(); await A.sync.syncNow(); await B.sync.join(p); await round(A, B);
  assert.deepEqual(B.userRows.map((r) => r.title).sort(), ['Fried rice', 'Grandma\'s soup']);
  assert.equal(B.userRows.find((r) => r.id === r1.id).image, 'https://images.example.com/dish.jpg', 'the imported image URL syncs');
  assert.deepEqual(A.savedRows.map((r) => r.id).sort(), ['u-aaaaaaaa', 'wegmans-123'].sort(), 'a star on a Browse recipe travels too');
  // edit on B -> A
  B.userRows = B.userRows.map((r) => (r.id === typed.id ? { ...r, title: 'Grandma\'s chicken soup', steps: ['Simmer.', 'Serve.'] } : r));
  await round(B, A);
  const ta = A.userRows.find((r) => r.id === typed.id);
  assert.equal(ta.title, 'Grandma\'s chicken soup'); assert.deepEqual(ta.steps, ['Simmer.', 'Serve.']);
  // concurrent: A changes servings while B changes the title
  A.userRows = A.userRows.map((r) => (r.id === r1.id ? { ...r, servings: 4 } : r)); later();
  B.userRows = B.userRows.map((r) => (r.id === r1.id ? { ...r, title: 'Egg fried rice' } : r));
  await round(A, B);
  for (const ph of [A, B]) { const r = ph.userRows.find((x) => x.id === r1.id); assert.equal(r.servings, 4); assert.equal(r.title, 'Egg fried rice'); }
  // delete on A (recipe + its saved row) -> B, as a tombstone
  A.userRows = A.userRows.filter((r) => r.id !== r1.id); A.savedRows = A.savedRows.filter((r) => r.id !== r1.id);
  await round(A, B);
  assert.ok(!B.userRows.some((r) => r.id === r1.id)); assert.ok(!B.savedRows.some((r) => r.id === r1.id));
  assert.equal(A.sync._debug().doc.get(`u:${r1.id}`).f._del[0], true);
  // unsaving on B -> A
  B.savedRows = B.savedRows.filter((r) => r.id !== 'wegmans-123'); await round(B, A);
  assert.equal(A.savedRows.length, 0);
  for (const r of [...A.userRows, ...B.userRows]) assert.ok(!Object.keys(r).some((k) => /photo|blob/i.test(k)), 'no photo fields in synced recipes');
});

test('recipes: the same page imported on both phones converges to ONE recipe (L76 URL rules) on both', async () => {
  const relay = fakeRelay({ clock });
  const ra = recipe('u-zzzzzzzz', 'Banana bread', 'https://www.Bake.example.com/banana-bread/?utm_source=fb&b=2&a=1#comments');
  const rb = recipe('u-bbbbbbbb', 'Banana Bread', 'https://bake.example.com/banana-bread?a=1&b=2&fbclid=xyz');
  const other = recipe('u-cccccccc', 'Banana bread (ver. 2)', 'https://bake.example.com/banana-bread?a=1&b=3');
  const A = phone(relay, 'A', { userRows: [ra], savedRows: [cleanSavedRecipe({ id: ra.id, title: ra.title, source: 'import', savedAt: new Date(T).toISOString() })] });
  const B = phone(relay, 'B', { userRows: [rb, other], savedRows: [cleanSavedRecipe({ id: rb.id, title: rb.title, source: 'import', savedAt: new Date(T).toISOString() })] });
  const p = await A.sync.share(); await A.sync.syncNow(); await B.sync.join(p); await round(A, B, A, B);
  assert.deepEqual(A.userRows.map((r) => r.id).sort(), ['u-bbbbbbbb', 'u-cccccccc'], 'the lower id wins a tie; a different query stays separate');
  assert.deepEqual(B.userRows.map((r) => r.id).sort(), ['u-bbbbbbbb', 'u-cccccccc']);
  assert.deepEqual(A.savedRows.map((r) => r.id), ['u-bbbbbbbb'], 'the star follows the winner, once');
  assert.deepEqual(B.savedRows.map((r) => r.id), ['u-bbbbbbbb']);
  assert.ok(A.moves.some((m) => m.from === 'u-zzzzzzzz' && m.to === 'u-bbbbbbbb'), 'A moves its own photo to the winner');
  assert.ok(!B.moves.some((m) => m.from === 'u-bbbbbbbb'), 'B keeps its photo where it is');
  assert.equal(myRecipes({ saved: A.savedRows, user: A.userRows }).length, 2, 'one card for the page');
  // deleting the survivor on B removes it on A too (no twin comes back)
  B.userRows = B.userRows.filter((r) => r.id !== 'u-bbbbbbbb'); B.savedRows = [];
  await round(B, A, B);
  assert.deepEqual(A.userRows.map((r) => r.id), ['u-cccccccc']);
});

test('convergeImports: richer twin wins, ties to the lower id, stars re-pointed without duplicates', () => {
  const a = recipe('u-aaaaaaa1', 'X', 'https://s.example.com/x');
  const b = recipe('u-bbbbbbb1', 'X', 'https://s.example.com/x?utm_medium=e', { lines: ['1 a', '2 b', '3 c'] });
  const c = convergeImports([a, b], [{ id: a.id, title: 'X', source: 'import' }, { id: b.id, title: 'X', source: 'import' }]);
  assert.deepEqual(c.userRows.map((r) => r.id), [b.id], 'more ingredients wins over the lower id');
  assert.deepEqual(c.savedRows.map((r) => r.id), [b.id]);
  assert.deepEqual(c.moves, [{ from: a.id, to: b.id }]);
  assert.equal(convergeImports([a], []).changed, false);
  const typed = [recipe('u-t1aaaaaa', 'Soup', ''), recipe('u-t2aaaaaa', 'Soup', '')];
  assert.equal(convergeImports(typed, []).userRows.length, 2, 'typed recipes (no URL) are never merged');
});

test('re-key ("New QR code"): new id/key/token, everything moves to the new list, the old one is closed for the other phone', async () => {
  const relay = fakeRelay({ clock });
  const A = phone(relay, 'A', { items: [item('i1', 'flour')], userRows: [recipe('u-rrrrrrrr', 'Pizza', 'https://p.example.com/pizza')] });
  const B = phone(relay, 'B');
  const p1 = await A.sync.share(); await A.sync.syncNow(); await B.sync.join(p1); await round(A, B);
  A.items = [...A.items, item('i-del', 'gone soon')]; await round(A, B);
  A.items = A.items.filter((i) => i.id !== 'i-del'); await round(A, B);
  const p2 = await A.sync.rekey();
  assert.notEqual(p2.listId, p1.listId); assert.notEqual(p2.key, p1.key); assert.notEqual(p2.token, p1.token);
  assert.equal(relay.lists.get(p1.listId).closed, true, 'old list closed and emptied');
  assert.equal(relay.lists.get(p1.listId).recs.size, 0);
  assert.ok(relay.lists.get(p2.listId).recs.size >= 3, 'records (incl. the tombstone) re-sent under the new key');
  B.items = [...B.items, item('i-b', 'after rekey')];
  await B.sync.syncNow();
  assert.equal(B.sync.status().state, 'closed'); assert.equal(B.sync.status().message, MSG.closed);
  assert.equal(B.sync.pairing(), null, 'the old pairing is dead');
  assert.ok(B.items.some((i) => i.name === 'after rekey'), 'B keeps its own list');
  const C = phone(relay, 'C', { items: [item('i-del', 'gone soon')] });   // a stale copy of the deleted line
  await C.sync.join(p2); await round(A, C);
  assert.deepEqual(names(C), ['flour'], 'the tombstone came along: the deleted line stays deleted');
  assert.equal(C.userRows.length, 1);
  // B can re-pair with the new code
  await B.sync.join(p2); await round(B, A);
  assert.ok(names(A).includes('after rekey'));
  // stop syncing on B: B keeps its data, A keeps syncing with C
  await B.sync.stop();
  assert.equal(B.sync.status().state, 'off'); assert.equal(B.sync.pairing(), null);
  assert.ok(B.items.length > 0);
  assert.equal(B.sync._debug().doc.size, 0); assert.equal(B.sync._debug().outbox.size, 0);
});

test('the relay never sees plaintext: no names, titles, ids, URLs or keys in anything sent', async () => {
  const relay = fakeRelay({ clock });
  const secret = ['Zucchini-ribbon', 'Saffron-risotto-unique', 'i-secret-id', 'u-scrtscrt', 'https://secret.example.com/risotto'];
  const A = phone(relay, 'A', { items: [item('i-secret-id', 'Zucchini-ribbon', { notes: 'organic-only' })], userRows: [recipe('u-scrtscrt', 'Saffron-risotto-unique', 'https://secret.example.com/risotto')] });
  const p = await A.sync.share(); await A.sync.syncNow();
  const B = phone(relay, 'B'); await B.sync.join(p); await round(A, B);
  assert.ok(names(B).includes('Zucchini-ribbon'), 'it did sync');
  const wire = [...relay.bodies, ...[...relay.lists.values()].flatMap((l) => [...l.recs].map(([k, r]) => `${k} ${r.ct}`))].join('\n');
  for (const s of [...secret, 'organic-only', p.key]) assert.ok(!wire.includes(s), `relay saw ${s}`);
  assert.ok(!relay.calls.some((c) => c.includes(p.key)));
});

test('a full list gives a clear error and keeps the changes queued', async () => {
  const relay = fakeRelay({ clock, maxRecords: 3 });
  const A = phone(relay, 'A', { items: [item('i1', 'a'), item('i2', 'b')] });
  await A.sync.share(); await A.sync.syncNow();
  assert.equal(A.sync.status().state, 'ok');
  A.items = [...A.items, item('i3', 'c'), item('i4', 'd')]; await A.sync.syncNow();
  assert.equal(A.sync.status().state, 'full'); assert.equal(A.sync.status().message, MSG.full);
  assert.match(MSG.full, /2,000/);
  assert.equal(A.sync.status().pending, 2);
});

test('tombstones are purged after 30 days; a phone that missed the purge resyncs without bringing deleted lines back', async () => {
  const relay = fakeRelay({ clock });
  const A = phone(relay, 'A', { items: [item('i1', 'keep'), item('i2', 'drop')] });
  const B = phone(relay, 'B');
  const p = await A.sync.share(); await A.sync.syncNow(); await B.sync.join(p); await round(A, B);
  A.items = A.items.filter((i) => i.id !== 'i2'); await A.sync.syncNow();   // B never hears about this delete...
  later(31 * 86400000);
  A.items = [...A.items, item('i3', 'new')]; await A.sync.syncNow();       // ...and the next write purges the tombstone
  const L0 = relay.lists.get(p.listId);
  assert.equal([...L0.recs.values()].filter((r) => r.tomb).length, 0, 'relay purged it');
  await round(B, A);
  assert.deepEqual(names(B), ['keep', 'new'], 'B resynced and dropped the deleted line');
  assert.deepEqual(names(A), ['keep', 'new']);
});
