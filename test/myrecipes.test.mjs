// v0.4.5: My Recipes = saved + imported in one list: dedupe by id then URL, richer record wins, nothing lost, repeatable.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { myRecipes, normUrl, richness } from '../src/myrecipes.js';
import * as I from '../src/importer.js';
import * as F from '../src/favorites.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const saved = (id, title, at, extra = {}) => ({ id, source: 'wegmans', title, image: null, savedAt: at, ...extra });
const feed = (id, extra = {}) => ({ id, title: `Feed ${id}`, image: 'https://images.wegmans.com/x.jpg', ing: [{}, {}, {}], steps: ['a', 'b'], time: 30, url: `https://www.wegmans.com/recipes/${id}`, ...extra });
const imp = (id, title, url, at, extra = {}) => ({ id, title, url, image: null, ing: [{}, {}], steps: ['a'], importedAt: at, imported: true, ...extra });

test('myRecipes: every saved and every imported recipe appears once, newest first', () => {
  const list = myRecipes({
    saved: [saved('s1', 'Saved one', '2026-12-01T00:00:00Z'), saved('s2', 'Saved two', '2026-12-03T00:00:00Z')],
    user: [imp('u-1', 'Mine', 'https://a.example/r', '2026-12-02T00:00:00Z')],
    byId: new Map([['s1', feed('s1')]]),
  });
  assert.deepEqual(list.map((e) => e.id), ['s2', 'u-1', 's1']);
  assert.deepEqual(list.map((e) => [e.saved, e.imported]), [[true, false], [false, true], [true, false]]);
  assert.equal(list[2].recipe.title, 'Feed s1', 'a saved recipe shows its full feed record when the feed is open');
  assert.equal(list[0].recipe.title, 'Saved two', 'and its snapshot when it is not');
});

test('myRecipes: same id collapses, keeping the richer record and both flags', () => {
  const list = myRecipes({
    saved: [saved('u-1', 'Snapshot', '2026-12-05T00:00:00Z', { source: 'import' })],
    user: [imp('u-1', 'Full import', 'https://a.example/r', '2026-12-02T00:00:00Z')],
  });
  assert.equal(list.length, 1);
  assert.equal(list[0].recipe.title, 'Full import');
  assert.ok(list[0].saved && list[0].imported);
});

test('myRecipes: same normalised URL collapses across ids (www, trailing slash, tracking query, hash)', () => {
  assert.equal(normUrl('https://WWW.Example.com/Recipes/Soup/?utm_source=x#top'), 'https://example.com/Recipes/Soup');
  assert.equal(normUrl('ftp://x.example/a'), ''); assert.equal(normUrl('not a url'), ''); assert.equal(normUrl(''), '');
  const poor = imp('u-1', 'Soup (older)', 'https://example.com/recipes/soup', '2026-12-01T00:00:00Z', { ing: [{}], steps: [] });
  const rich = imp('u-2', 'Soup', 'https://www.example.com/recipes/soup/?utm_campaign=email#top', '2026-12-02T00:00:00Z', { ing: [{}, {}, {}, {}], steps: ['1', '2'], image: 'https://img.example/p.jpg' });
  const list = myRecipes({ user: [poor, rich] });
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'u-2', 'the richer record wins');
  assert.deepEqual(list[0].also, ['u-1'], 'the folded id is reported');
  assert.ok(richness(rich) > richness(poor));
  const sv = myRecipes({ saved: [saved('wf-9', 'Chili', '2026-12-01T00:00:00Z')], user: [imp('u-3', 'Chili', 'https://www.wegmans.com/recipes/wf-9/', '2026-12-02T00:00:00Z', { ing: [{}], steps: [] })], byId: new Map([['wf-9', feed('wf-9')]]) });
  assert.equal(sv.length, 1, 'a saved feed recipe and an import of the same page are one recipe');
  assert.equal(sv[0].id, 'wf-9');
});

test('L76: the same path with different meaningful query strings shows both cards', () => {
  assert.equal(normUrl('https://site.example/recipe.php?id=1'), 'https://site.example/recipe.php?id=1');
  assert.equal(normUrl('https://site.example/recipe.php?id=2'), 'https://site.example/recipe.php?id=2');
  assert.notEqual(normUrl('https://site.example/recipe.php?id=1'), normUrl('https://site.example/recipe.php?id=2'));
  const list = myRecipes({ user: [
    imp('u-1', 'Recipe one', 'https://site.example/recipe.php?id=1', '2026-12-01T00:00:00Z'),
    imp('u-2', 'Recipe two', 'https://site.example/recipe.php?id=2', '2026-12-02T00:00:00Z'),
  ] });
  assert.deepEqual(list.map((e) => e.id).sort(), ['u-1', 'u-2']);
  // path case is part of the identity too (/PIE is not /pie)
  assert.notEqual(normUrl('https://site.example/PIE'), normUrl('https://site.example/pie'));
  const cased = myRecipes({ user: [imp('u-a', 'Pie', 'https://site.example/PIE', '2026-12-01T00:00:00Z'), imp('u-b', 'pie', 'https://site.example/pie', '2026-12-02T00:00:00Z')] });
  assert.deepEqual(cased.map((e) => e.id).sort(), ['u-a', 'u-b']);
});

test('L76: URLs that differ only in utm, similar tracking params, or the fragment collapse into one card', () => {
  assert.equal(normUrl('https://www.Example.com/bread/?b=2&a=1&utm_source=x&fbclid=Iw&gclid=C&mc_cid=1&mc_eid=2#section'), 'https://example.com/bread?a=1&b=2', 'scheme and host lowercased, www and fragment dropped, tracking params stripped, remaining params in a stable order');
  assert.equal(normUrl('http://example.com/bread?b=2&a=1'), 'http://example.com/bread?a=1&b=2', 'http stays http (the scheme is part of the address)');
  const list = myRecipes({ user: [
    imp('u-1', 'Bread (shared)', 'https://example.com/bread?utm_medium=email#top', '2026-12-01T00:00:00Z', { ing: [{}], steps: [] }),
    imp('u-2', 'Bread', 'https://www.example.com/bread/?fbclid=abc&utm_source=ig', '2026-12-02T00:00:00Z', { ing: [{}, {}, {}], steps: ['1', '2'], image: 'https://img.example/b.jpg' }),
  ] });
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'u-2');
  assert.deepEqual(list[0].also, ['u-1']);
});

test('L76: an id match wins even when the URLs differ', () => {
  const list = myRecipes({
    saved: [saved('u-1', 'Snapshot', '2026-12-05T00:00:00Z', { source: 'import' })],
    user: [imp('u-1', 'Full import', 'https://a.example/r?id=9', '2026-12-02T00:00:00Z', { ing: [{}, {}, {}], steps: ['a', 'b'] })],
  });
  assert.equal(list.length, 1, 'same id is one card, even if the addresses are different');
  assert.equal(list[0].id, 'u-1');
  assert.ok(list[0].saved && list[0].imported);
  assert.equal(list[0].recipe.title, 'Full import', 'the richer record is the one shown');
  assert.deepEqual(list[0].also, []);
});

test('L76: a photo on a folded duplicate still carries over to the kept card', async () => {
  const P = await import('../src/photos.js');
  const a = imp('u-aaaaaaa1', "Mom's bread", 'https://example.org/bread?utm_source=x', '2026-12-03T00:00:00Z', { ing: [{}], steps: [] });
  const b = imp('u-bbbbbbb2', "Mom's bread", 'https://www.example.org/bread/', '2026-12-01T00:00:00Z', { ing: [{}, {}, {}], steps: ['Mix.', 'Bake.'] });
  const entries = myRecipes({ saved: [], user: [a, b], byId: new Map() });
  assert.equal(entries.length, 1);
  const win = entries[0].recipe.id, lose = win === a.id ? b.id : a.id;
  const lib = P.createLibrary({ store: P.memoryPhotoStore(), urls: P.urlCache({ createObjectURL: (x) => 'blob:x', revokeObjectURL() {} }) });
  await lib.set(lose, new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }));
  assert.deepEqual(P.adoptions(entries, lib.has), [{ from: lose, to: win }]);
  assert.equal((await lib.adopt(entries)).length, 1);
  assert.ok(lib.has(win), 'the kept card has the photo');
});

test('myRecipes: no data is lost and nothing is rewritten (every input id is in the output or reported as folded)', () => {
  const savedRows = Array.from({ length: 30 }, (_, i) => saved(`s${i}`, `S${i}`, new Date(1e12 + i * 1e6).toISOString()));
  const userRows = Array.from({ length: 12 }, (_, i) => imp(`u-${i}`, `U${i}`, i % 3 === 0 ? `https://dup.example/r${i % 2}` : `https://x.example/${i}`, new Date(1.1e12 + i * 1e6).toISOString()));
  userRows.push(imp('u-same', 'Same id as a saved one', 'https://z.example/q', '2026-12-01T00:00:00Z')); savedRows.push(saved('u-same', 'x', '2026-12-02T00:00:00Z', { source: 'import' }));
  const frozen = JSON.stringify([savedRows, userRows]);
  const out = myRecipes({ saved: savedRows, user: userRows });
  const seen = new Set(out.flatMap((e) => [e.id, ...e.also]));
  for (const r of [...savedRows, ...userRows]) assert.ok(seen.has(r.id), `${r.id} kept or folded`);
  assert.equal(new Set(out.map((e) => e.id)).size, out.length, 'one entry per recipe');
  assert.equal(JSON.stringify([savedRows, userRows]), frozen, 'inputs are not modified');
});

test('myRecipes: idempotent (the same stores give the same list every time, in any input order)', () => {
  const a = { saved: [saved('s1', 'A', '2026-12-01T00:00:00Z'), saved('s2', 'B', '2026-12-02T00:00:00Z')], user: [imp('u-1', 'C', 'https://a.example/1', '2026-12-03T00:00:00Z'), imp('u-2', 'D', 'https://a.example/1/', '2026-12-04T00:00:00Z')] };
  const once = myRecipes(a);
  assert.deepEqual(myRecipes(a), once);
  assert.deepEqual(myRecipes({ saved: [...a.saved].reverse(), user: [...a.user].reverse() }).map((e) => e.id).sort(), once.map((e) => e.id).sort());
  // feeding the output's records back in changes nothing
  const again = myRecipes({ user: once.filter((e) => e.imported).map((e) => e.recipe), saved: a.saved });
  assert.deepEqual(again.map((e) => e.id), once.map((e) => e.id));
});

test('My Recipes: backups carry both stores unchanged, so old files (separate saved and imported) restore into the one list', async () => {
  const B = await import('../src/backup.js');
  let fav = F.emptyFavorites();
  fav = F.saveRecipe(fav, { id: 'wf-1', title: 'Saved Soup', image: null, source: 'wegmans' });
  const u = I.makeUserRecipe({ title: 'Imported Stew', url: 'https://example.org/stew', image: '', lines: ['1 cup rice', '2 eggs'], steps: ['Cook.'] });
  const doc = B.makeBackup({ state: (await import('../src/list.js')).emptyState(), favs: fav, appVersion: '0.4.5', userRecipes: [u] });
  assert.equal(doc.favorites.recipes.length, 1); assert.equal(doc.userRecipes.length, 1);
  const parsed = B.parseBackup(B.backupJSON(doc));
  assert.ok(parsed.ok);
  const list = myRecipes({ saved: parsed.backup.favs.recipes, user: I.prepareUserRecipes(parsed.backup.userRecipes) });
  assert.deepEqual(list.map((e) => e.recipe.title).sort(), ['Imported Stew', 'Saved Soup']);
  // an old 0.2.x file with no userRecipes section still restores its saved recipes
  const old = JSON.parse(B.backupJSON(doc)); delete old.userRecipes; old.appVersion = '0.2.1';
  const p2 = B.parseBackup(JSON.stringify(old));
  assert.ok(p2.ok && p2.backup.favs.recipes.length === 1);
});

test('My Recipes: the Recipes root has Browse, My Recipes and Import banners (no Saved banner, no inline lists)', () => {
  const rx = read('src/rx.js');
  const landing = rx.slice(rx.indexOf('function landing()'), rx.indexOf('function browseList()'));
  assert.match(landing, /ttl: 'Browse recipes'/); assert.match(landing, /ttl: 'My Recipes'/); assert.match(landing, /ttl: 'Import a recipe'/);
  assert.ok(landing.indexOf("'Browse recipes'") < landing.indexOf("'My Recipes'") && landing.indexOf("'My Recipes'") < landing.indexOf("'Import a recipe'"), 'order: Browse, My Recipes, Import');
  assert.ok(!/Saved recipes/.test(landing) && !/rx-scroller/.test(landing) && !/rx-import-row/.test(landing));
  assert.match(landing, /href: '#recipes\/mine'/);
  assert.match(rx, /\['browse', 'cook', 'import', 'mine', 'saved'\]/, '#recipes/saved still opens the same page');
  assert.match(rx, /function cookLink/); assert.match(rx.slice(rx.indexOf('function browse()')), /cookLink\(\)/, 'Cook from my list is inside Browse');
});

test('rx.js: no function is declared twice in the same module scope (a later declaration silently replaces the first)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/rx.js', import.meta.url), 'utf8');
  // inside the Recipes factory, declarations are indented two spaces
  const names = [...src.matchAll(/^ {2}(?:async )?function (\w+)\(/gm)].map((m) => m[1]);
  const dup = names.filter((n, i) => names.indexOf(n) !== i);
  assert.deepEqual(dup, []);
});
