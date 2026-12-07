// v0.4.5: one "Backup & restore": a full backup of everything in the app, validated whole before anything is applied;
// never secrets or plaintext prices; every storage key is either carried or excluded with a reason; old files restore.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as K from '../src/keys.js';
import * as B from '../src/backup.js';
import * as F from '../src/favorites.js';
import * as I from '../src/importer.js';
import * as L from '../src/list.js';
import * as P from '../src/appprefs.js';
import * as N from '../src/lovenotes.js';
import { memoryStorage } from '../src/storage.js';
import { VERSION } from '../src/version.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const NOW = new Date('2026-12-06T20:00:00Z');
const ID = '11111111-2222-4333-8444-555555555555';

/** A device with a value under every key the registry carries, plus secrets under keys it must never carry. */
function device() {
  const st = memoryStorage();
  let state = L.emptyState();
  state = L.addItem(state, { name: 'Milk', qty: 2, unit: 'gal' });
  state = L.addItem(state, { name: 'Brie', qty: 1, unit: '' });
  state = { ...state, items: state.items.map((i, n) => (n ? { ...i, checked: true } : i)), selectedStoreIds: ['wegmans-90', 'tops-12'], zip: '14221', radiusMi: 10, chains: ['wegmans'] };
  st.setItem('shopsmartr:v1', JSON.stringify(JSON.parse(L.serialize ? L.serialize(state) : '{}')));
  const cycle = N.advance(null, 12, () => 0.3).cycle;
  st.setItem(N.NOTES_KEY, JSON.stringify(cycle));
  st.setItem('shopsmartr:listSort:v1', JSON.stringify({ by: 'price', dir: 'desc' }));
  st.setItem('shopsmartr:household:v1', '4');
  st.setItem('shopsmartr:appIcon:v1', 'love-basket');
  st.setItem('shopsmartr:rxStore:v1', 'wegmans:90');
  st.setItem('shopsmartr:rxSort:browse:v1', JSON.stringify({ by: 'rating', dir: 'asc' }));
  st.setItem('shopsmartr:theme:v1', 'blueberry-lemon');
  st.setItem('shopsmartr:mode:v1', 'dark');
  st.setItem(P.APP_PREFS_KEY, JSON.stringify({ loveNotes: true }));
  st.setItem('shopsmartr:scanHistory:v1', JSON.stringify([{ gtin: '00041220576463', at: 5 }]));
  // secrets, derived data and bookkeeping that must never travel
  st.setItem('shopsmartr:passphrase', 'SECRET-HOUSEHOLD-PASSPHRASE');
  st.setItem('shopsmartr:key:derived', 'SECRET-DERIVED-KEY');
  st.setItem('shopsmartr:sync:v1', JSON.stringify({ pairing: 'SECRET-SYNC-PAIRING', deviceKey: 'SECRET-SYNC-KEY' }));
  st.setItem('shopsmartr:sync:relay', 'SECRET-RELAY-TOKEN');
  st.setItem('shopsmartr:beforeLoad:v1.bak', '{"list":"SECRET-OLD-COPY"}');
  st.setItem('shopsmartr:spriteCache:v1', 'SPRITE-DATA');
  st.setItem('shopsmartr:prices:decrypted', '{"each":4.79,"sku":"1"}');
  return { st, state };
}
const docFor = (st, state) => {
  let favs = F.emptyFavorites();
  favs = F.addFavorite(favs, { name: 'Eggs', qty: 1, unit: '', notes: '' }, 'f-eggs');
  favs = F.saveRecipe(favs, { id: 'wf-1', title: 'Saved Soup', image: null, source: 'wegmans' });
  const u = I.makeUserRecipe({ title: 'Imported Stew', url: 'https://example.org/stew', image: '', lines: ['1 cup rice', '2 eggs'], steps: ['Cook.'] });
  return { doc: B.makeBackup({ state, favs, shopStore: 'wegmans:90', appVersion: VERSION, prefs: K.collectPrefs(st), userRecipes: [u], now: NOW, saveId: ID }), favs, u };
};

test('backup: every key is carried or excluded with a reason, localStorage and IndexedDB', () => {
  const found = new Set();
  for (const f of readdirSync(new URL('../src/', import.meta.url))) {
    if (!f.endsWith('.js')) continue;
    for (const m of read(`src/${f}`).matchAll(/['"`](shopsmartr:[^'"`$]*)/g)) found.add(m[1]);
  }
  const bad = [...found].filter((k) => !K.classifyKey(k));
  assert.deepEqual(bad, [], `a storage key the code uses is neither in the backup nor excluded with a reason: ${bad.join(', ')}`);
  for (const e of K.KEY_REGISTRY) {
    assert.ok(['backup', 'settings', 'exclude'].includes(e.cls), e.key ?? e.prefix);
    assert.ok(typeof e.what === 'string' && e.what.trim().length >= 3, `${e.key ?? e.prefix} is described`);
    if (e.cls === 'exclude') assert.ok(e.what.trim().length >= 12, `${e.key ?? e.prefix} is excluded with a stated reason`);
    assert.ok(Boolean(e.key) !== Boolean(e.prefix));
  }
  // IndexedDB: every database name the code opens is declared as excluded (with why)
  const dbs = new Set();
  for (const f of readdirSync(new URL('../src/', import.meta.url))) if (f.endsWith('.js')) for (const m of read(`src/${f}`).matchAll(/\bconst DB\s*=\s*'([^']+)'|indexedDB\.open\(\s*'([^']+)'/g)) dbs.add(m[1] ?? m[2]);
  assert.ok(dbs.size >= 1);
  for (const f of readdirSync(new URL('../src/', import.meta.url))) if (f.endsWith('.js')) for (const m of read(`src/${f}`).matchAll(/export const PHOTO_DB\s*=\s*'([^']+)'/g)) dbs.add(m[1]);
  for (const d of dbs) assert.ok(K.EXCLUDED_STORES.some((s) => s.indexedDB === d && s.what.length > 8) || K.BACKED_UP_STORES.some((s) => s.indexedDB === d && s.section && s.what.length > 8), `IndexedDB "${d}" is neither carried (BACKED_UP_STORES) nor excluded with a reason (EXCLUDED_STORES)`);
  assert.ok(dbs.has('shopsmartr-photos') && dbs.has('shopsmartr-keys'));
  assert.ok(!K.EXCLUDED_STORES.some((s) => s.indexedDB === 'shopsmartr-photos'), 'the photo store is carried, not excluded');
  // classification the owner asked for
  for (const k of ['shopsmartr:prefs:v1', 'shopsmartr:notes:v1', 'shopsmartr:scanHistory:v1', 'shopsmartr:theme:v1', 'shopsmartr:appIcon:v1', 'shopsmartr:household:v1', 'shopsmartr:listSort:v1']) assert.equal(K.classifyKey(k), 'settings', k);
  for (const k of ['shopsmartr:v1', 'shopsmartr:favorites:v1', 'shopsmartr:userRecipes:v1', 'shopsmartr:shopStore:v1']) assert.equal(K.classifyKey(k), 'backup', k);
  for (const k of ['shopsmartr:sync:v1', 'shopsmartr:sync:anything', 'shopsmartr:key:x', 'shopsmartr:passphrase']) assert.equal(K.classifyKey(k), 'exclude', `${k} is excluded`);
});

test('backup: round trip. Back up, wipe, restore, and the data is deep-equal', () => {
  const { st, state } = device();
  const { doc, favs, u } = docFor(st, state);
  const text = B.backupJSON(doc);
  const wiped = memoryStorage();
  const r = B.parseBackup(text);
  assert.ok(r.ok, r.error);
  const applied = B.applyBackup({ state: L.emptyState(), favs: F.emptyFavorites(), shopStore: '', userRecipes: [], prefs: {} }, r.backup, 'replace');
  assert.deepEqual(applied.state.items.map(({ id, ...x }) => x), state.items.map(({ id, ...x }) => x), 'every list item and its checked state');
  assert.deepEqual(applied.state.selectedStoreIds, state.selectedStoreIds);
  assert.deepEqual([applied.state.zip, applied.state.radiusMi, applied.state.chains], [state.zip, state.radiusMi, state.chains]);
  assert.deepEqual(applied.favs.items.map((x) => x.name), ['Eggs']);
  assert.deepEqual(applied.favs.recipes.map((x) => x.id), ['wf-1']);
  assert.equal(applied.shopStore, 'wegmans:90');
  assert.deepEqual(applied.userRecipes, [u]);
  assert.deepEqual(favs.recipes.length, 1);
  const written = K.writePrefs(applied.prefs, wiped);
  for (const e of K.PREF_ENTRIES) {
    const want = st.getItem(e.key);
    if (want == null) continue;
    assert.ok(written.includes(e.pref), `${e.pref} restored`);
    assert.deepEqual(e.read(wiped.getItem(e.key)), e.read(want), `${e.key} deep-equal after restore`);   // read() = the cleaned value, as the app sees it
  }
  // the settings the owner named
  assert.equal(JSON.parse(wiped.getItem(P.APP_PREFS_KEY)).loveNotes, true, "Steve's Wife? setting");
  assert.deepEqual(JSON.parse(wiped.getItem(N.NOTES_KEY)), JSON.parse(st.getItem(N.NOTES_KEY)), 'love-note cycle state');
  assert.deepEqual(JSON.parse(wiped.getItem('shopsmartr:scanHistory:v1')), [{ gtin: '00041220576463', at: 5 }], 'recent scans');
  assert.equal(wiped.getItem('shopsmartr:household:v1'), '4'); assert.equal(wiped.getItem('shopsmartr:theme:v1'), 'blueberry-lemon');
});

test('backup: never contains secrets, derived keys, sync keys or plaintext price data', () => {
  const { st, state } = device();
  const { doc } = docFor(st, state);
  const text = B.backupJSON(doc);
  for (const bad of ['SECRET-', 'passphrase', 'derived', 'sync', 'relay', 'SPRITE-DATA', 'shopsmartr-keys', 'beforeLoad', '"salt"', '"iv"', '"ct"', '"each"', 'regular', 'unitPrice']) assert.ok(!text.toLowerCase().includes(bad.toLowerCase()), `the backup must not contain "${bad}"`);
  assert.deepEqual(Object.keys(doc).sort(), ['appVersion', 'createdAt', 'favorites', 'list', 'prefs', 'saveId', 'schema', 'settings', 'stores', 'userRecipes'], 'a fixed set of sections');
  assert.deepEqual(Object.keys(doc.prefs).sort(), ['appIcon', 'appPrefs', 'household', 'listSort', 'loveCycle', 'mode', 'rxSort', 'rxStore', 'scanHistory', 'theme']);
  // list lines carry what the user typed; a line's own saved price (already in shopsmartr:v1 since 0.2.x) is list data, not the price feed
  assert.ok(Object.keys(doc).every((k) => !/price|feed|cache/i.test(k)), 'no price-feed or cache section');
  for (const it of doc.list.items) assert.ok(!('price' in it) && !('each' in it), 'no loose price fields on list items');
  // a hostile file that names those keys in prefs is cleaned down to the registry
  const bad = JSON.parse(text); bad.prefs.passphrase = 'x'; bad.prefs['shopsmartr:sync:v1'] = 'y'; bad.prefs.syncKey = 'z';
  const r = B.parseBackup(JSON.stringify(bad));
  assert.ok(r.ok); assert.ok(!('passphrase' in r.backup.prefs) && !('syncKey' in r.backup.prefs) && !('shopsmartr:sync:v1' in r.backup.prefs));
  // and restoring never writes anything but registered pref keys
  const out = memoryStorage(); K.writePrefs(r.backup.prefs, out);
  for (const k of out.keys?.() ?? Object.keys(out._m ?? {})) assert.ok(K.classifyKey(k) && K.classifyKey(k) !== 'exclude', k);
});

test('restore: validated whole before anything applies (version, schema, size cap, hostile keys)', () => {
  const { st, state } = device();
  const { doc } = docFor(st, state);
  const good = B.backupJSON(doc);
  assert.ok(B.parseBackup(good).ok);
  const fail = (text) => { const r = B.parseBackup(text); assert.equal(r.ok, false); assert.ok(typeof r.error === 'string' && r.error.length); return r.error; };
  fail('not json'); fail('[]'); fail('{}'); fail(JSON.stringify({ ...doc, schema: 'other/2' }));
  assert.match(fail(JSON.stringify({ ...doc, schema: 'shopsmartr.backup/9' })), /newer/);
  fail(JSON.stringify({ ...doc, appVersion: 'x' })); fail(JSON.stringify({ ...doc, createdAt: 'never' }));
  fail(JSON.stringify({ ...doc, list: { items: 'no' } })); fail(JSON.stringify({ ...doc, favorites: { items: {} } })); fail(JSON.stringify({ ...doc, userRecipes: {} }));
  assert.equal(fail('x'.repeat(B.MAX_LOAD_BYTES + 1)), B.TOO_LARGE);
  assert.match(fail(JSON.stringify({ ...doc, list: { items: Array.from({ length: B.MAX_LOAD_ITEMS + 1 }, () => ({ name: 'a' })) } })), /items/);
  // prototype pollution keys do nothing
  const hostile = good.replace('"prefs": {', '"__proto__": {"polluted": true}, "constructor": {"prototype": {"polluted": true}}, "prefs": {"__proto__": {"polluted": true}, ');
  const r = B.parseBackup(hostile);
  assert.ok(r.ok, r.error);
  assert.equal({}.polluted, undefined); assert.equal(Object.prototype.polluted, undefined);
  assert.equal(r.backup.prefs.polluted, undefined);
  const items = JSON.parse(good); items.list.items[0].__proto__ = { polluted: 1 }; items.list.items[0].constructor = 'x';
  const r2 = B.parseBackup(JSON.stringify(items)); assert.ok(r2.ok); assert.equal({}.polluted, undefined);
  assert.ok(!Object.keys(r2.backup.state.items[0]).some((k) => k === '__proto__' || k === 'constructor'));
  // a rejected file changes nothing: parse is pure (no storage argument at all)
  assert.ok(!/localStorage|storage\./.test(B.parseBackup.toString()));
});

test('restore: Merge keeps this device and adds the file; Replace swaps it (the choice is still offered)', () => {
  const { st, state } = device();
  const { doc } = docFor(st, state);
  const r = B.parseBackup(B.backupJSON(doc)).backup;
  let cur = L.addItem(L.emptyState(), { name: 'Bread', qty: 1, unit: '' });
  const curFavs = F.addFavorite(F.emptyFavorites(), { name: 'Butter', qty: 1, unit: '', notes: '' }, 'f-b');
  const base = { state: cur, favs: curFavs, shopStore: 'tops:12', userRecipes: [], prefs: { theme: 'espresso-mango' } };
  const merged = B.applyBackup(base, r, 'merge');
  assert.deepEqual(merged.state.items.map((i) => i.name).sort(), ['Bread', 'Brie', 'Milk']);
  assert.deepEqual(merged.favs.items.map((x) => x.name).sort(), ['Butter', 'Eggs']);
  assert.equal(merged.shopStore, 'tops:12', 'merge keeps this device\'s store');
  assert.equal(merged.prefs.theme, undefined, 'merge never overrides a setting this device already has');
  assert.equal(merged.prefs.household, 4, 'but fills in the ones it lacks');
  const rep = B.applyBackup(base, r, 'replace');
  assert.deepEqual(rep.state.items.map((i) => i.name).sort(), ['Brie', 'Milk']);
  assert.equal(rep.shopStore, 'wegmans:90'); assert.equal(rep.prefs.theme, 'blueberry-lemon');
  assert.throws(() => B.applyBackup(base, r, 'either'));
  const html = read('index.html');
  assert.match(html, /name="mode" value="merge"/); assert.match(html, /name="mode" value="replace"/);
});

test('restore: old backups still restore (backup/1, backup/2 without prefs or imported recipes, 0.2.x to 0.4.4)', () => {
  const item = { id: 'i1', name: 'Milk', qty: 1, unit: 'gal', notes: '', storeId: '', checked: true };
  const v1 = { schema: 'shopsmartr.backup/1', saveId: ID, appVersion: '0.1.5', createdAt: '2026-05-01T12:00:00Z', list: { items: [item], sort: { by: 'price' } }, favorites: { items: [{ id: 'f1', name: 'Eggs', qty: 1, unit: '', notes: '' }], meals: [] }, stores: {}, settings: {} };
  const r1 = B.parseBackup(JSON.stringify(v1));
  assert.ok(r1.ok, r1.error); assert.equal(r1.backup.state.items[0].checked, true); assert.equal(r1.backup.favs.items[0].name, 'Eggs');
  assert.equal(r1.backup.hasRecipes, false); assert.deepEqual(r1.backup.prefs, {});
  const v2 = { ...v1, schema: 'shopsmartr.backup/2', appVersion: '0.2.3', favorites: { items: [], meals: [], recipes: [{ id: 'wf-9', source: 'wegmans', title: 'Soup', image: null, savedAt: '2026-06-01T00:00:00Z' }] } };
  const r2 = B.parseBackup(JSON.stringify(v2));
  assert.ok(r2.ok); assert.equal(r2.backup.favs.recipes[0].id, 'wf-9'); assert.equal(r2.backup.hasUserRecipes, false);
  // a 0.4.4 file: prefs without the 0.4.5 settings and imported recipes kept separately from saved ones
  const u = I.makeUserRecipe({ title: 'Old import', url: 'https://example.org/o', image: '', lines: ['1 cup rice'], steps: [] });
  const v44 = { ...v2, appVersion: '0.4.4', prefs: { theme: 'coconut-lagoon', household: 2 }, userRecipes: [u] };
  const r3 = B.parseBackup(JSON.stringify(v44));
  assert.ok(r3.ok); assert.deepEqual(r3.backup.prefs, { theme: 'coconut-lagoon', household: 2 }); assert.equal(r3.backup.userRecipes.length, 1);
  const done = B.applyBackup({ state: L.emptyState(), favs: F.emptyFavorites(), shopStore: '', userRecipes: [], prefs: {} }, r3.backup, 'replace');
  assert.equal(done.userRecipes.length, 1);
  assert.ok(!('appPrefs' in done.prefs), 'an old file leaves the love-notes setting alone');
});

test("love notes: off on a new install, on where love-note state already exists, an explicit choice wins, notes are never deleted", () => {
  const fresh = memoryStorage();
  assert.equal(P.loveNotesOn(fresh), false, 'new install: off');
  assert.equal(fresh.getItem(N.NOTES_KEY), null);
  assert.equal(P.hasLoveNoteState(fresh), false);
  const lauren = memoryStorage();
  N.nextNote(['a', 'b', 'c'], lauren, () => 0.5);   // a device that has been showing notes
  const cycle = lauren.getItem(N.NOTES_KEY);
  assert.ok(cycle);
  assert.equal(P.loveNotesOn(lauren), true, 'migration: stays on');
  assert.equal(JSON.parse(lauren.getItem(P.APP_PREFS_KEY)).loveNotes, true, 'and writes the choice down');
  P.setLoveNotes(false, lauren);
  assert.equal(P.loveNotesOn(lauren), false, 'unchecked turns them off');
  assert.equal(lauren.getItem(N.NOTES_KEY), cycle, 'the saved rotation is hidden, never deleted');
  P.setLoveNotes(true, lauren);
  assert.equal(P.loveNotesOn(lauren), true);
  assert.equal(P.loveNotesOn(memoryStorage()), false, 'still off elsewhere');
  const odd = memoryStorage(); odd.setItem(P.APP_PREFS_KEY, '{"loveNotes":"yes"}'); odd.setItem(N.NOTES_KEY, '{}');
  assert.equal(P.loveNotesOn(odd), true, 'a damaged choice falls back to the migration rule');
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.equal(P.loveNotesOn(blocked), false); assert.equal(P.setLoveNotes(true, blocked), false);
  assert.deepEqual(P.cleanAppPrefs({ loveNotes: true, extra: 1, __proto__: { x: 1 } }), { loveNotes: true });
  assert.ok(N.cleanCycle(JSON.parse(cycle)) && N.cleanCycle({ v: 1, n: 3, order: [0, 0, 1], pos: 0 }) === null);
});

test("love notes: the checkbox, the menu and the note line are wired", () => {
  const html = read('index.html'), app = read('src/app.js');
  assert.match(html, /<input class="cbx" type="checkbox" id="love-notes-check"><\/span><span>Steve's Wife\?<\/span>/, 'a checkbox labelled exactly "Steve\'s Wife?" in the existing checkbox style');
  assert.match(html, /id="settings-sheet"[\s\S]*love-notes-check[\s\S]*<\/dialog>/, 'in the Settings sheet');
  assert.match(html, /id="love-box" aria-live="polite" hidden/, 'the note line is hidden until the setting is on');
  const open = app.slice(app.indexOf('function openMenu('), app.indexOf('function openMenu(') + 900);
  assert.match(open, /loveNotesOn\(\)[\s\S]*love-box'\)\.hidden = !loveOn[\s\S]*if \(loveOn\) el\('love-text'\)\.textContent = nextNote\(NOTES\)/, 'off: no note line, and no note is drawn');
  assert.match(app, /love-notes-check'\)\.addEventListener\('change', \(e\) => \{ setLoveNotes\(e\.target\.checked\)/);
  assert.match(app, /el\('love-notes-check'\)\.checked = loveNotesOn\(\)/);
});

test('menu: Backup & restore opens one sheet with Back up everything and Restore; Settings holds Theme, App icon, Household size, Steve\'s Wife?', () => {
  const html = read('index.html'), app = read('src/app.js');
  const bk = html.slice(html.indexOf('id="backup-sheet"'), html.indexOf('</dialog>', html.indexOf('id="backup-sheet"')));
  assert.deepEqual([...bk.matchAll(/data-bk="(\w+)"/g)].map((m) => m[1]), ['save', 'load']);
  assert.match(bk, /Back up everything/); assert.match(bk, /Restore from a file/);
  assert.match(bk, /Prices and your household passphrase are never in it/);
  const se = html.slice(html.indexOf('id="settings-sheet"'), html.indexOf('</dialog>', html.indexOf('id="settings-sheet"')));
  assert.deepEqual([...se.matchAll(/data-set="(\w+)"/g)].map((m) => m[1]), ['theme', 'appicon', 'household']);
  assert.match(app, /data-bk="load"[\s\S]{0,40}|b\.dataset\.bk === 'load'\) \{ sh\.close\(\); openLoadPicker\(\)/);
  assert.match(app, /navigator\.share\(\{ files: \[file\]/, 'share a File (Save to Files on iOS), then fall back to a download link');
  assert.match(app, /UI\.download\(name, json, 'application\/json'\)/);
  assert.match(html, /id="load-file"[^>]*type="file"|type="file"[^>]*id="load-file"/, 'a file picker for restore');
});
