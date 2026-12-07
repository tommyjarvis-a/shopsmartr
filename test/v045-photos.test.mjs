// v0.4.5: your own photo for an imported recipe: resize, privacy (EXIF/GPS), storage, deletion, merge, backup round trip.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as P from '../src/photos.js';
import * as B from '../src/backup.js';
import * as I from '../src/importer.js';
import * as L from '../src/list.js';
import { myRecipes } from '../src/myrecipes.js';
import { emptyFavorites } from '../src/favorites.js';

const FIXTURE = new Uint8Array(readFileSync(new URL('./fixtures/photo-gps-orient6.jpg', import.meta.url)));   // 240x120, orientation 6, fake GPS tags
const asStr = (u8) => Buffer.from(u8).toString('latin1');
const file = (size, type = 'image/jpeg', name = 'p.jpg') => ({ size, type, name });
const recipe = (title, url = '') => I.makeUserRecipe({ title, url, image: '', lines: ['1 cup flour'], steps: ['Bake.'] });
const fakeUrlApi = () => { let n = 0; const live = new Set(); return { live, createObjectURL: () => { const u = `blob:fake/${++n}`; live.add(u); return u; }, revokeObjectURL: (u) => live.delete(u) }; };
const jpeg = (bytes = FIXTURE) => new Blob([bytes], { type: 'image/jpeg' });
const clean = P.stripJpegMetadata(FIXTURE);
const newLib = () => { const urls = fakeUrlApi(); return { urls, lib: P.createLibrary({ store: P.memoryPhotoStore(), urls: P.urlCache(urls) }) }; };

test('photo resize: long edge at most 1200, aspect kept, never enlarged', () => {
  assert.deepEqual(P.fitSize(4032, 3024), { width: 1200, height: 900 });
  assert.deepEqual(P.fitSize(3024, 4032), { width: 900, height: 1200 });
  assert.deepEqual(P.fitSize(1200, 800), { width: 1200, height: 800 }, 'exactly 1200 stays');
  assert.deepEqual(P.fitSize(640, 480), { width: 640, height: 480 }, 'small stays small');
  assert.deepEqual(P.fitSize(12000, 10), { width: 1200, height: 1 }, 'a panorama keeps at least 1 pixel');
  assert.deepEqual(P.fitSize(1201, 1201), { width: 1200, height: 1200 });
  assert.deepEqual(P.fitSize(0, 0), { width: 1, height: 1 });
  for (const [w, h] of [[5000, 3333], [3999, 2001], [1700, 1700]]) { const r = P.fitSize(w, h); assert.ok(Math.max(r.width, r.height) <= 1200); assert.ok(Math.abs(r.width / r.height - w / h) < 0.01); }
  assert.equal(P.MAX_EDGE, 1200); assert.equal(P.QUALITY, 0.8);
});

test('photo input: non-images and anything over 25 MB are refused before decoding, with friendly text', async () => {
  assert.equal(P.checkSource(file(1000)), null);
  assert.equal(P.checkSource(file(1000, 'image/heic', 'IMG.HEIC')), null, 'HEIC is tried (iOS usually converts it first)');
  assert.equal(P.checkSource(file(1000, '', 'photo.heif')), null, 'a missing type is judged by the extension');
  for (const bad of [file(1000, 'application/pdf', 'a.pdf'), file(1000, 'text/plain', 'a.txt'), file(1000, '', 'a.zip'), file(1000, 'video/mp4', 'a.mp4'), null]) assert.equal(P.checkSource(bad), P.NOT_AN_IMAGE);
  assert.equal(P.checkSource(file(P.MAX_SOURCE_BYTES + 1)), P.TOO_BIG);
  assert.equal(P.checkSource(file(P.MAX_SOURCE_BYTES)), null);
  assert.equal(P.MAX_SOURCE_BYTES, 25 * 1024 * 1024);
  let decoded = 0; const env = { decode: async () => { decoded++; throw new Error('no'); }, encode: async () => null };
  await assert.rejects(P.processPhoto(file(P.MAX_SOURCE_BYTES + 5), env), { message: P.TOO_BIG });
  await assert.rejects(P.processPhoto(file(10, 'text/plain', 'x.txt'), env), { message: P.NOT_AN_IMAGE });
  assert.equal(decoded, 0, 'never decoded');
  await assert.rejects(P.processPhoto(file(1000), env), { message: P.CANT_READ }, 'an undecodable file is an error message, not a crash');
  assert.equal(decoded, 1);
  assert.match(P.NOT_AN_IMAGE + P.TOO_BIG + P.CANT_READ, /^[^<>{}]+$/);
});

test('photo pipeline: decodes with the right orientation, resizes to <=1200, re-encodes as JPEG 0.8 from the pixels', async () => {
  const calls = [];
  const env = { async decode() { return { width: 4032, height: 3024, source: 'SRC', close: () => calls.push('close') }; }, async encode(src, w, h, q) { calls.push(['encode', src, w, h, q]); return new Blob([new Uint8Array(1000)], { type: 'image/jpeg' }); } };
  const r = await P.processPhoto(file(5_000_000), env);
  assert.deepEqual([r.width, r.height], [1200, 900]); assert.equal(r.blob.type, 'image/jpeg');
  assert.deepEqual(calls[0], ['encode', 'SRC', 1200, 900, 0.8]); assert.ok(calls.includes('close'), 'the bitmap is released');
  // too heavy at 0.8 -> one retry at a lower quality; still too heavy -> an error
  let q = []; const big = { decode: async () => ({ width: 100, height: 100, source: 1 }), encode: async (s, w, h, quality) => { q.push(quality); return new Blob([new Uint8Array(P.MAX_PHOTO_BYTES + 1)]); } };
  await assert.rejects(P.processPhoto(file(1000), big), { message: P.CANT_READ }); assert.deepEqual(q, [0.8, 0.6]);
  const src = readFileSync(new URL('../src/photos.js', import.meta.url), 'utf8');
  assert.match(src, /createImageBitmap\(file, \{ imageOrientation: 'from-image' \}\)/, 'EXIF orientation applied at decode');
  assert.match(src, /createImageBitmap\(file\); \} catch/, 'fallback for older WebKit');
  assert.match(src, /img\.decode\(\)/, 'and a last <img> fallback');
  assert.match(src, /toBlob\(res, PHOTO_TYPE, quality\)/, 'saved through a canvas as JPEG');
  assert.ok(!/arrayBuffer\(\)[^;]*file|file\.arrayBuffer/.test(src.slice(src.indexOf('export async function processPhoto'), src.indexOf('// ---------- IndexedDB'))), 'the original file bytes are never copied into the stored photo');
});

test('privacy: the fixture carries EXIF with GPS and an orientation; stripping removes all of it and keeps the picture', () => {
  const m = P.jpegMeta(FIXTURE);
  assert.equal(m.exif, true); assert.equal(m.gps, true, 'the fixture really has GPS tags'); assert.equal(m.orientation, 6);
  assert.ok(asStr(FIXTURE).includes('FakeCam'));
  const s = P.jpegMeta(clean);
  assert.deepEqual([s.exif, s.gps, s.orientation, s.comment], [false, false, null, false]);
  assert.ok(s.app.every((a) => a === 0), 'only JFIF (APP0) may remain');
  assert.ok(!asStr(clean).includes('FakeCam') && !asStr(clean).includes('Exif'));
  assert.ok(clean.length < FIXTURE.length);
  assert.deepEqual([clean[0], clean[1]], [0xff, 0xd8]); assert.deepEqual([clean.at(-2), clean.at(-1)], [0xff, 0xd9]);
  const sos = (u) => asStr(u).indexOf('\xff\xda');
  assert.equal(asStr(clean).slice(sos(clean)), asStr(FIXTURE).slice(sos(FIXTURE)), 'the compressed picture itself is untouched');
  assert.throws(() => P.stripJpegMetadata(new Uint8Array([1, 2, 3, 4, 5])));
  assert.throws(() => P.jpegMeta(new TextEncoder().encode('GIF89a......')));
});

test('storage: photos are Blobs in IndexedDB database shopsmartr-photos / recipePhotos, never localStorage', () => {
  assert.equal(P.PHOTO_DB, 'shopsmartr-photos'); assert.equal(P.PHOTO_STORE, 'recipePhotos');
  const src = readFileSync(new URL('../src/photos.js', import.meta.url), 'utf8');
  assert.ok(!/localStorage|sessionStorage/.test(src.replace(/\/\/.*$/gm, '')), 'photos.js never touches localStorage');
  assert.match(src, /createObjectStore\(PHOTO_STORE\)/);
});

test('library: add, change, remove; object URLs are made and revoked; a failing store reports an error', async () => {
  const { lib, urls } = newLib();
  const env = () => ({ decode: async () => ({ width: 2400, height: 1600, source: 1 }), encode: async (s, w, h) => new Blob([new Uint8Array(w + h)], { type: 'image/jpeg' }) });
  assert.deepEqual(await lib.add('u-a', file(2000), env()), { ok: true, width: 1200, height: 800 });
  const u1 = lib.url('u-a'); assert.match(u1, /^blob:/); assert.equal(lib.blob('u-a').type, 'image/jpeg');
  await lib.add('u-a', file(2000), env());                    // Change
  assert.notEqual(lib.url('u-a'), u1); assert.ok(!urls.live.has(u1), 'the old object URL was revoked'); assert.equal(urls.live.size, 1);
  assert.equal((await lib.add('u-b', file(10, 'text/plain', 'a.txt'), env())).error, P.NOT_AN_IMAGE); assert.equal(lib.has('u-b'), false);
  await lib.remove('u-a'); assert.equal(lib.url('u-a'), null); assert.equal(urls.live.size, 0, 'removing revokes'); assert.equal(lib.has('u-a'), false);
  const bad = P.createLibrary({ store: { all: async () => [], put: async () => false, delete: async () => true, clear: async () => true }, urls: P.urlCache(fakeUrlApi()) });
  assert.equal((await bad.add('u-z', file(2000), env())).error, P.CANT_SAVE); assert.equal(bad.has('u-z'), false);
  await lib.set('u-x', jpeg()); await lib.set('u-y', jpeg()); assert.equal(urls.live.size, 2);
  // reload from the store: URLs are created again for what was saved
  const store = P.memoryPhotoStore(); await store.put('u-q', jpeg());
  const l2 = P.createLibrary({ store, urls: P.urlCache(fakeUrlApi()) }); assert.equal(l2.url('u-q'), null); await l2.load(); assert.match(l2.url('u-q'), /^blob:/);
});

test('deleting a recipe deletes its photo; photos of recipes that are gone are pruned; Undo restores', async () => {
  const { lib, urls } = newLib();
  await lib.set('u-keep', jpeg()); await lib.set('u-gone', jpeg()); await lib.set('u-also', jpeg());
  const pruned = await lib.prune(new Set(['u-keep', 'u-also']));
  assert.deepEqual(pruned, ['u-gone']); assert.equal(lib.has('u-gone'), false); assert.equal(urls.live.size, 2);
  const kept = lib.blob('u-keep'); await lib.remove('u-keep'); assert.equal(lib.has('u-keep'), false);
  assert.ok(await lib.set('u-keep', kept), 'Undo puts the same photo back'); assert.ok(lib.url('u-keep'));
  const snap = lib.snapshot(); await lib.remove('u-also'); await lib.set('u-new', jpeg());
  await lib.reset(snap); assert.deepEqual(lib.ids().sort(), ['u-also', 'u-keep']); assert.equal(urls.live.size, 2, 'URLs follow');
  // the app wires deletion and the prune
  const rx = readFileSync(new URL('../src/rx.js', import.meta.url), 'utf8');
  const del = rx.slice(rx.indexOf('function deleteImported'), rx.indexOf('function deleteImported') + 1200);
  assert.match(del, /lib\.remove\(r\.id\)/); assert.match(del, /lib\.set\(row\.id, keptPhoto\)/);
  assert.match(rx, /lib\.prune\(new Set\(rx\.userRows\.map/); assert.match(rx, /getItem\(Imp\.USER_RECIPES_KEY\) != null/, 'prune only when the recipe store was readable');
});

test('My Recipes merge: a duplicate that has a photo gives it to the surviving recipe (no photo is lost)', async () => {
  const a = { ...recipe('Mom\'s bread', 'https://example.org/bread?utm_source=x'), id: 'u-aaaaaaa1' };
  const b = { ...recipe('Mom\'s bread', 'https://www.example.org/bread/'), id: 'u-bbbbbbb2', importedAt: '2026-12-01T00:00:00.000Z' };
  const entries = myRecipes({ saved: [], user: [a, b], byId: new Map() });
  assert.equal(entries.length, 1); const win = entries[0].recipe.id; const lose = win === a.id ? b.id : a.id;
  const { lib } = newLib(); await lib.set(lose, jpeg());
  assert.deepEqual(P.adoptions(entries, lib.has), [{ from: lose, to: win }]);
  assert.equal((await lib.adopt(entries)).length, 1); assert.ok(lib.url(win), 'the survivor has the photo');
  assert.deepEqual(P.adoptions(entries, lib.has), [], 'idempotent');
  await lib.adopt(entries); assert.equal(lib.ids().length, 2);
  await lib.set(win, jpeg(clean)); const before = lib.blob(win); await lib.adopt(entries); assert.equal(lib.blob(win), before, 'a winner that has its own photo keeps it');
});

test('backup: photos round trip as base64 (replace and merge), size shown, and the backup stays valid', async () => {
  const a = recipe('Mom\'s bread'), b = recipe('Chili');
  const { lib } = newLib(); await lib.set(a.id, jpeg(clean)); await lib.set('u-orphan01', jpeg(clean));
  const exported = await lib.exportAll(new Set([a.id, b.id]));
  assert.deepEqual(exported.map((x) => x.id), [a.id], 'only photos of recipes in the backup');
  const doc = B.makeBackup({ state: L.emptyState(), favs: emptyFavorites(), appVersion: '0.4.5-alpha', userRecipes: [a, b], photos: exported, now: new Date('2026-12-06T12:00:00Z'), saveId: '11111111-2222-4333-8444-555555555555' });
  assert.deepEqual(doc.photos.map((x) => [x.id, x.type]), [[a.id, 'image/jpeg']]);
  const text = B.backupJSON(doc);
  const r = B.parseBackup(text); assert.ok(r.ok, r.error);
  assert.equal(r.summary.photos, 1); assert.equal(r.backup.hasPhotos, true);
  // replace on a device with other photos
  const dev = newLib().lib; await dev.set('u-other001', jpeg()); await dev.set(a.id, jpeg());
  const base = { state: L.emptyState(), favs: emptyFavorites(), shopStore: '', userRecipes: [b], prefs: {} };
  const rep = B.applyBackup(base, r.backup, 'replace'); assert.equal(rep.photoMode, 'replace');
  assert.equal(await dev.importAll(rep.photos, rep.photoMode), 1); assert.deepEqual(dev.ids(), [a.id]);
  const back = new Uint8Array(await dev.blob(a.id).arrayBuffer()); assert.deepEqual([...back], [...clean], 'the photo comes back byte for byte');
  // merge keeps this device's photo for an id it has, adds the missing
  const c = recipe('Cake'); const dev2 = newLib().lib; const mine = jpeg(); await dev2.set(a.id, mine);
  const mer = B.applyBackup({ ...base, userRecipes: [a, c] }, r.backup, 'merge'); assert.equal(mer.photoMode, 'merge');
  assert.equal(await dev2.importAll(mer.photos, 'merge'), 0); assert.equal(dev2.blob(a.id), mine, 'this device wins');
  const dev3 = newLib().lib; assert.equal(await dev3.importAll(mer.photos, 'merge'), 1);
  // the size shown tracks the real size
  const noPhotos = B.backupJSON({ ...doc, photos: undefined }).length;
  const est = noPhotos + P.photoBackupBytes([lib.blob(a.id).size]);
  assert.ok(Math.abs(est - text.length) / text.length < 0.05, `estimate ${est} vs real ${text.length}`);
  assert.match(P.formatBytes(1536), /^2 KB$|^1 KB$|^2 KB/); assert.equal(P.formatBytes(1024 * 1024 * 2.5), '2.5 MB');
});

test('backup: a restored photo is stripped of metadata even if the file carried EXIF/GPS', async () => {
  const a = recipe('Bread');
  const doc = { ...B.makeBackup({ state: L.emptyState(), appVersion: '0.4.5', userRecipes: [a] }), photos: [{ id: a.id, type: 'image/jpeg', b64: P.bytesToB64(FIXTURE) }] };
  const r = B.parseBackup(JSON.stringify(doc)); assert.ok(r.ok);
  const { lib } = newLib(); await lib.importAll(r.backup.photos, 'replace');
  const m = P.jpegMeta(new Uint8Array(await lib.blob(a.id).arrayBuffer()));
  assert.deepEqual([m.exif, m.gps], [false, false]);
});

test('backup: old files with no photos still restore and leave this device\'s photos alone; hostile photo entries are dropped', async () => {
  const a = recipe('Bread');
  const old = JSON.parse(B.backupJSON(B.makeBackup({ state: L.emptyState(), appVersion: '0.4.4', userRecipes: [a] })));
  assert.ok(!('photos' in old)); old.schema = 'shopsmartr.backup/2';
  const r = B.parseBackup(JSON.stringify(old)); assert.ok(r.ok); assert.equal(r.backup.hasPhotos, false);
  assert.equal(B.applyBackup({ state: L.emptyState(), favs: emptyFavorites(), userRecipes: [], prefs: {} }, r.backup, 'replace').photoMode, 'keep');
  assert.equal(B.applyBackup({ state: L.emptyState(), favs: emptyFavorites(), userRecipes: [], prefs: {} }, r.backup, 'merge').photoMode, 'keep');
  const good = P.bytesToB64(clean);
  const bad = [{ id: a.id, b64: 'not base64!!' }, { id: a.id, b64: 'AAAA' }, { id: 'u-nothere', b64: good }, { id: '__proto__', b64: good }, { id: '../../x', b64: good }, { id: a.id, b64: 'A'.repeat(4 * Math.ceil(P.MAX_PHOTO_BYTES / 3) + 4) }, null, 5, { id: 7, b64: good }, { id: a.id, b64: good }, { id: a.id, b64: good }];
  const hostile = { ...old, photos: bad };
  const r2 = B.parseBackup(JSON.stringify(hostile)); assert.ok(r2.ok, r2.error);
  assert.deepEqual(r2.backup.photos.map((x) => x.id), [a.id], 'only the one valid, known, first copy survives'); assert.equal({}.polluted, undefined);
  assert.equal(B.parseBackup(JSON.stringify({ ...old, photos: {} })).ok, false);
  assert.equal(B.parseBackup(JSON.stringify({ ...old, photos: 'x' })).ok, false);
});

test('backup size: with photos the file may exceed 5 MB, the rest of it may not, and 96 MB is the hard cap', () => {
  const a = recipe('Bread');
  const base = B.makeBackup({ state: L.emptyState(), appVersion: '0.4.5', userRecipes: [a] });
  const photoB64 = `/9j/${'A'.repeat(1_000_000 - 4)}`;
  const withPhotos = { ...base, photos: [{ id: a.id, type: 'image/jpeg', b64: photoB64 }] };
  assert.ok(B.parseBackup(JSON.stringify(withPhotos)).ok);
  const fat = { ...withPhotos, pad: 'x'.repeat(B.MAX_LOAD_BYTES) };   // 5 MB of non-photo content in a file that has photos
  assert.equal(B.parseBackup(JSON.stringify(fat)).error, B.TOO_LARGE);
  const noPhotos = { ...base, pad: 'x'.repeat(B.MAX_LOAD_BYTES) };
  assert.equal(B.parseBackup(JSON.stringify(noPhotos)).error, B.TOO_LARGE, 'unchanged for a file without photos');
  assert.equal(B.MAX_LOAD_BYTES, 5 * 1024 * 1024);
  assert.equal(B.parseBackup(`{"photos":[],"x":"${'y'.repeat(B.MAX_BACKUP_BYTES)}"}`).error, B.TOO_LARGE_PHOTOS);
});

test('backup: the file never carries the photo database name, secrets or keys; the sections are a fixed set (now with photos)', async () => {
  const a = recipe('Bread');
  const doc = B.makeBackup({ state: L.emptyState(), appVersion: '0.4.5', userRecipes: [a], photos: [{ id: a.id, b64: P.bytesToB64(clean) }], prefs: { theme: 'tomato-parmesan' } });
  assert.deepEqual(Object.keys(doc).sort(), ['appVersion', 'createdAt', 'favorites', 'list', 'photos', 'prefs', 'saveId', 'schema', 'settings', 'stores', 'userRecipes']);
  assert.deepEqual(Object.keys(doc.photos[0]).sort(), ['b64', 'id', 'type']);
  const text = JSON.stringify(doc).toLowerCase();
  for (const bad of ['passphrase', 'derived', 'sync', 'shopsmartr-photos', 'shopsmartr-keys', 'recipephotos', 'blob:', 'gps']) assert.ok(!text.includes(bad), bad);
});
