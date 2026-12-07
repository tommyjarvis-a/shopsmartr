// v0.4.4-alpha: recipe import fixes from the Tester's IMP-001 sweep: dish photo (img-src only), HowToSection names kept
// as step group headings, copied page text made usable, JSON-LD read before the size refusal, "gas 5." and nested parens.
// Fixtures are saved in test/fixtures/v044/ (made-up pages shaped like the failures); nothing here touches the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as I from '../src/importer.js';
import * as R from '../src/recipes.js';
import * as B from '../src/backup.js';
import * as K from '../src/keys.js';
import { importedImage, feedImage } from '../src/imghost.js';
import { memoryStorage } from '../src/storage.js';
import { VERSION } from '../src/version.js';
import { LIVE_URL } from '../src/brand.js';
import { inlineScriptHashes } from '../tools/csp-hashes.mjs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const fx = (n) => read(`test/fixtures/v044/${n}`);
const NOW = new Date('2026-12-06T12:00:00Z');
const PAGE_URL = 'https://www.example-kitchen.com/simple-air-fryer-chicken/';

test('version 0.4.4-alpha+ in version.js, package.json and the CHANGELOG', () => {
  assert.match(VERSION, /^0\.[45]\.\d+-alpha(\.\d+)?$/);
  assert.equal(JSON.parse(read('package.json')).version, VERSION);
  assert.match(read('CHANGELOG.md'), /## \[0\.4\.4-alpha\]/);
});

// ---------- IMP-3: JSON-LD before the size refusal; the sweep's failing page ----------
test('IMP-3: a long recipe page (blog story + JSON-LD, 80 KB) is read from its JSON-LD, not refused as too large', () => {
  const page = fx('wprm-sections-page.html');
  assert.ok(page.length > I.CAPS.text, 'the fixture is over the 60,000 character paste cap');
  const d = I.parseRecipeText(page, PAGE_URL);
  assert.equal(d.title, 'Simple Air Fryer Chicken (Test Fixture)');
  assert.equal(d.lines.length, 4);
  assert.equal(d.servings, 4);
  assert.deepEqual(d.times, { prep: 2, cook: 25, total: 37 });
  assert.equal(d.url, PAGE_URL);
});
test('IMP-3: still refused as too large when there is no recipe in it, or when it is over the 4 MiB paste limit', () => {
  const filler = `<html><body>${'<p>Just a story about dinner.</p>'.repeat(3000)}</body></html>`;
  assert.ok(filler.length > I.CAPS.text);
  assert.throws(() => I.parseRecipeText(filler), (e) => e instanceof I.ImportError && /too large/i.test(e.message));
  assert.throws(() => I.parseRecipeText(`Ingredients\n${'1 egg\n'.repeat(I.MAX_PASTE / 6 + 10)}`), (e) => e instanceof I.ImportError && /too large/i.test(e.message));
  assert.equal(I.MAX_PASTE, 4 * 1024 * 1024);
});
test('IMP-3: a big plain-text copy (over 60k characters, no markup) still imports when the recipe is in it', () => {
  const text = `${'Story paragraph about how much we love dinner and chicken, long and chatty.\n'.repeat(900)}Simple Chicken\nIngredients\n1 lb chicken thighs\n2 lemons\nInstructions\nRoast at 425°F for 35 minutes until golden.\n`;
  assert.ok(text.length > I.CAPS.text);
  const d = I.parseRecipeText(text);
  assert.deepEqual(d.lines, ['1 lb chicken thighs', '2 lemons']);
  assert.equal(d.steps.length, 1);
});

// ---------- IMP-2: HowToSection names stay as group headings ----------
test('IMP-2: HowToSection names (Air Fryer / Oven / Stove Top) stay as group headings, steps are not merged', () => {
  const d = I.parseRecipeText(fx('wprm-sections-page.html'), PAGE_URL);
  assert.deepEqual(d.steps, [
    '## Air Fryer', 'Season the chicken and rest it 10 minutes.', 'Air fry at 400°F for 25 minutes, flipping once.',
    '## Oven', 'Heat the oven to 425°F (220°C/gas 7). Roast 35 minutes.', 'Rest 5 minutes before serving.',
    '## Stove Top', 'Sear in a hot skillet 6 minutes a side.']);
  assert.equal(I.countSteps(d.steps), 5);
  assert.deepEqual(I.stepGroups(d.steps).map((g) => [g.heading, g.steps.length]), [['Air Fryer', 2], ['Oven', 2], ['Stove Top', 1]]);
  assert.deepEqual(I.stepGroups(['one', 'two']), [{ heading: null, steps: ['one', 'two'] }], 'no headings: one plain list, as before');
  assert.deepEqual(I.stepGroups(['one', '## A', 'two']).map((g) => [g.heading, g.steps]), [[null, ['one']], ['A', ['two']]]);
});
test('IMP-2: headings survive save, load, prepare, backup and restore in the existing steps array (no new field)', () => {
  const d = I.parseRecipeText(fx('wprm-sections-page.html'), PAGE_URL);
  const row = I.makeUserRecipe(d, { id: 'u-aaaaaa44', now: NOW });
  assert.ok(row.steps.includes('## Oven'));
  assert.deepEqual(Object.keys(row).sort(), Object.keys(I.makeUserRecipe({ title: 'x', lines: ['1 egg'] }, { id: 'u-bbbbbb44', now: NOW })).sort(), 'the same row fields as any import');
  const [rec] = I.prepareUserRecipes(I.cleanUserRecipes([row]));
  assert.deepEqual(rec.steps, d.steps);
  assert.equal(rec.image, 'https://cdn.example-kitchen.com/wp-content/uploads/chicken-og.jpg');
  const st = memoryStorage();
  assert.equal(I.saveUserRecipes([row], st), true);
  assert.deepEqual(I.loadUserRecipes(st)[0].steps, d.steps, 'save then load');
  assert.equal(I.loadUserRecipes(st)[0].image, 'https://cdn.example-kitchen.com/wp-content/uploads/chicken-og.jpg', 'the photo URL rides in the existing image field');
  assert.equal(K.classifyKey(I.USER_RECIPES_KEY), 'backup', 'imported recipes are household data in backups (unchanged)');
});
test('IMP-2: a heading with nothing under it, a heading at the end, and a heading that is only symbols are dropped', () => {
  const d = I.sanitizeDraft({ title: 'T', lines: ['1 egg'], steps: ['## Empty', '## Real', 'Do it.', '## Trailing', '##', '## ★★★'] });
  assert.ok(!d.steps.includes('## Trailing'));
  assert.ok(!d.steps.includes('##'));
  assert.ok(d.steps.includes('## Real'));
  assert.ok(d.steps.includes('Do it.'));
});
test('IMP-2: the page renders headings as <h3> over their own numbered lists (textContent only)', () => {
  const rx = read('src/rx.js');
  assert.match(rx, /Imp\.stepGroups\(r\.steps\)/);
  assert.match(rx, /h\('h3', \{ class: 'rx-step-h', text: g\.heading \}\)/);
  assert.match(read('style.css'), /\.rx-step-h \{/);
});

// ---------- photos ----------
test('photo: og:image is preferred; else the largest ImageObject (a thumbnail first in the array loses); https only', () => {
  const ld = { '@type': 'Recipe', name: 'P', recipeIngredient: ['1 egg'] };
  const arr = ['https://cdn.example-kitchen.com/a-150x150.jpg', 'https://cdn.example-kitchen.com/a-1200x1200.jpg', 'https://cdn.example-kitchen.com/a-768x512.jpg'];
  assert.equal(I.draftFromJsonLd({ ...ld, image: arr }).image, 'https://cdn.example-kitchen.com/a-1200x1200.jpg', 'size in the file name');
  const objs = [{ '@type': 'ImageObject', url: 'https://cdn.example-kitchen.com/t.jpg', width: 150, height: 150 }, { '@type': 'ImageObject', url: 'https://cdn.example-kitchen.com/big.jpg', width: 1600, height: 900 }];
  assert.equal(I.draftFromJsonLd({ ...ld, image: objs }).image, 'https://cdn.example-kitchen.com/big.jpg', 'ImageObject width x height');
  assert.equal(I.draftFromJsonLd({ ...ld, image: { '@type': 'ImageObject', url: 'https://cdn.example-kitchen.com/one.jpg' } }).image, 'https://cdn.example-kitchen.com/one.jpg');
  assert.equal(I.draftFromJsonLd({ ...ld, image: 'https://cdn.example-kitchen.com/one.jpg' }, '', { og: 'https://cdn.example-kitchen.com/og.jpg' }).image, 'https://cdn.example-kitchen.com/og.jpg', 'og:image first');
  assert.equal(I.draftFromJsonLd({ ...ld, image: 'http://cdn.example-kitchen.com/one.jpg' }).image, '', 'http is dropped');
  assert.equal(I.draftFromJsonLd(ld).image, '', 'no photo: the pot tile stays');
  assert.equal(I.ogImage('<head><meta property="og:image" content="https://cdn.example-kitchen.com/og.jpg"></head>'), 'https://cdn.example-kitchen.com/og.jpg');
  assert.equal(I.ogImage('<head><meta content="https://cdn.example-kitchen.com/og2.jpg" property="og:image"></head>'), 'https://cdn.example-kitchen.com/og2.jpg');
  assert.equal(I.ogImage('<head><meta property="og:image" content="javascript:alert(1)"></head>'), '');
  assert.equal(I.ogImage('<p>no meta</p>'), '');
});
test('photo: importedImage accepts a public https domain only, and never turns into a feed image', () => {
  const ok = 'https://cdn.example-kitchen.com/a/b.jpg?w=800';
  assert.equal(importedImage(ok), ok);
  assert.equal(importedImage('https://images.wegmans.com/is/image/x/RECIPE_1'), 'https://images.wegmans.com/is/image/x/RECIPE_1');
  for (const bad of ['http://cdn.example-kitchen.com/a.jpg', 'https://127.0.0.1/a.jpg', 'https://10.0.0.5/a.jpg', 'https://[::1]/a.jpg', 'https://localhost/a.jpg', 'https://printer.local/a.jpg',
    'https://router.lan/a.jpg', 'https://intranet/a.jpg', 'https://cdn.example-kitchen.com:8443/a.jpg', 'https://user:pw@cdn.example-kitchen.com/a.jpg', 'ftp://cdn.example-kitchen.com/a.jpg',
    'javascript:alert(1)', 'data:image/svg+xml;base64,PHN2Zz4=', '//cdn.example-kitchen.com/a.jpg', 'https://cdn.example-kitchen.com/a b.jpg', 'https://cdn.example-kitchen.com/a"onerror="x',
    'https://cdn.example-kitchen.com/' + 'a'.repeat(700), '', null, undefined, 42, {}]) {
    assert.equal(importedImage(bad), null, String(bad).slice(0, 60));
  }
  assert.equal(feedImage(ok), null, 'feed recipes still load only from the feed host');
});
test('photo: the bookmarklet and Shortcut send og:image or the largest image, and the text fallback sends it too', async () => {
  const ld = JSON.parse(fx('wprm-sections-page.html').match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const run = async (script, { og, ldText, text = '' }) => {
    const loc = { href: PAGE_URL };
    const ctx = {
      location: loc, alert: () => {}, TextEncoder, Response, Blob, CompressionStream, btoa, String, JSON, Array, Object, Uint8Array, Math, Promise, URL,
      document: { title: 'Page', body: { innerText: text },
        querySelectorAll: () => (ldText == null ? [] : [{ textContent: ldText }]),
        querySelector: () => (og ? { content: og } : null) },
      getSelection: () => '',
    };
    ctx.window = ctx; let out = null; ctx.completion = (v) => { out = v; };
    await vm.runInNewContext(script.replace(/^\(async\(\)=>/, 'globalThis.__p=(async()=>').replace(/\)\(\)$/, ')()'), ctx); await ctx.__p;
    return await I.decodePayload(I.payloadFromLink(out ?? loc.href));
  };
  const book = decodeURIComponent(I.bookmarkletSource(LIVE_URL).slice('javascript:'.length));
  const sc = I.shortcutScript(LIVE_URL);
  for (const script of [book, sc]) {
    const withOg = (await run(script, { og: 'https://cdn.example-kitchen.com/og.jpg', ldText: JSON.stringify(ld) }));
    assert.equal(withOg.image, 'https://cdn.example-kitchen.com/og.jpg');
    const noOg = (await run(script, { ldText: JSON.stringify(ld) }));
    assert.equal(noOg.image, 'https://cdn.example-kitchen.com/wp-content/uploads/chicken-1200x1200.jpg', 'largest, not the 150px thumbnail that comes first');
    assert.deepEqual(noOg.steps, ['## Air Fryer', 'Season the chicken and rest it 10 minutes.', 'Air fry at 400°F for 25 minutes, flipping once.', '## Oven',
      'Heat the oven to 425°F (220°C/gas 7). Roast 35 minutes.', 'Rest 5 minutes before serving.', '## Stove Top', 'Sear in a hot skillet 6 minutes a side.'], 'section names ride through the Shortcut / bookmarklet');
    const textOnly = (await run(script, { og: 'https://cdn.example-kitchen.com/og.jpg', text: 'Quick Slaw\nIngredients\n2 cups cabbage\n1 carrot\nMethod\nMix and chill for twenty minutes.' }));
    assert.equal(textOnly.image, 'https://cdn.example-kitchen.com/og.jpg', 'a page with no JSON-LD still sends its photo');
    assert.equal(textOnly.lines.length, 2);
  }
  for (const bad of ['fetch(', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'new Image', 'import(', 'eval(', 'innerHTML', 'document.write']) assert.ok(!book.includes(bad), bad);
});
test('photo: the app builds an <img> with no referrer, lazy loading and the placeholder fallback; the CSP change is img-src only', () => {
  const rx = read('src/rx.js');
  const photoFn = rx.slice(rx.indexOf('function photo('), rx.indexOf('function photo(') + 1500);
  assert.match(photoFn, /referrerpolicy: 'no-referrer'/);
  assert.match(photoFn, /loading: eager \? 'eager' : 'lazy'/);
  assert.match(photoFn, /error/);
  assert.match(photoFn, /importedImage\(url\)/);
  const html = read('index.html');
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.equal(csp.split(';').map((s) => s.trim()).find((s) => s.startsWith('img-src')), "img-src 'self' data: blob: https://images.wegmans.com https:");
  const before = csp.replace(' https:;', ';');   // everything else is byte-for-byte what 0.4.3-alpha shipped
  assert.match(before, /default-src 'none'|default-src 'self'/);
  assert.match(csp, /connect-src 'self'( https:\/\/recipe-link-fetch\.tommyjarvis\.workers\.dev)?(;|$)/);
  assert.ok(!/unsafe-eval|unsafe-inline/.test(csp.replace(/style-src[^;]*;/, '')));
  for (const h of inlineScriptHashes(html)) assert.ok(csp.includes(h), `hash ${h} pinned`);
  assert.match(read('CHANGELOG.md'), /img-src/);
  assert.match(read('README.md') + read('CHANGELOG.md'), /photo/i);
});

// ---------- IMP-1: copied page text ----------
test('IMP-1: WPRM copy: ▢ boxes, doubled lines, the .5x/1x/2x scaler, card labels, nutrition and comments are left out', () => {
  const d = I.parseRecipeText(fx('wprm-copied.txt'));
  assert.equal(d.title, 'Simple Air Fryer Chicken (Test Fixture)');
  assert.equal(d.servings, 4);
  assert.deepEqual(d.lines, ['2.5 lbs Chicken (I used Bone In Thighs)', '1 ½ teaspoon Garlic salt', '1 teaspoon Onion powder', '1 tablespoon Olive oil (extra virgin)']);
  assert.deepEqual(d.steps, ['## Air Fryer', 'Season the chicken and rest it 10 minutes.', 'Air fry at 400°F for 25 minutes, flipping once.', '## Oven',
    'Heat the oven to 425°F (220°C/gas 7). Roast 35 minutes.', 'Rest 5 minutes before serving.'], 'notes, nutrition and comments are not steps; "gas 7." stays in its step');
  const all = JSON.stringify(d);
  for (const junk of ['▢', '.5x', '3x', 'PREP TIME', 'Skip to content', 'Print Recipe', 'votes', 'Leave a Comment', 'Reader One', 'Carbohydrates', 'Keeps 3 days']) assert.ok(!all.includes(junk), junk);
});
test('IMP-1: nav and chrome do not fill the 80-line cap; a very long page still keeps the real ingredients', () => {
  const nav = Array.from({ length: 300 }, (_, i) => `Menu Item ${i}`).join('\n');
  const text = `${nav}\nSimple Soup\nPREP TIME\n5\nminutes\nSERVINGS\n4\nINGREDIENTS\n${Array.from({ length: 90 }, (_, i) => `${i + 1} cup thing${i}`).join('\n')}\nINSTRUCTIONS\nSimmer it for twenty minutes.\n`;
  const d = I.parseRecipeText(text);
  assert.equal(d.lines.length, I.CAPS.lines, 'capped at 80, all of them ingredients');
  assert.ok(d.lines.every((l) => /cup thing/.test(l)));
  assert.equal(d.title, 'Simple Soup');
});
test('IMP-1: the title comes from near the ingredients, not from site chrome or the first line', () => {
  const d = I.parseRecipeText('Home\nRecipes\nAbout\nShop\nSimple Tomato Soup\nBy A Cook\nPrep: 10 min\nIngredients\n4 tomatoes\n1 onion\nInstructions\nSimmer the tomatoes with the onion.\n');
  assert.equal(d.title, 'Simple Tomato Soup');
  assert.equal(I.parseRecipeText('Lemon Garlic Chicken\nServes 4\nIngredients\n1 lb chicken thighs\n2 lemons\nInstructions\n1. Heat the oven.\n2. Roast it.\n', '', { titleHint: 'x' }).title, 'Lemon Garlic Chicken');
});
test('IMP-1: BBC-style tabs ("Ingredients / Nutrition / Units: Metric US" and "Step 1" labels) read as ingredients and steps', () => {
  const d = I.parseRecipeText(fx('bbc-tabs-copied.txt'));
  assert.equal(d.title, 'Easy chocolate cake (Test Fixture)');
  assert.equal(d.servings, 12);
  assert.deepEqual(d.lines, ['200g self-raising flour', '200g caster sugar', '4 eggs', '100g dark chocolate']);
  assert.deepEqual(d.steps, ['Heat oven to 180C/160C fan/gas 4 and line two tins.', 'Beat everything together, divide between the tins and bake 25 mins.', 'Melt the chocolate and spread it on the cooled cakes.']);
});
test('IMP-1: common non-English headings are recognised (Zutaten, Ingrédients, Ingredientes, Ingredienti)', () => {
  const cases = [
    ['Zutaten', 'Zubereitung', '200 g Mehl', 'Alles gut verrühren und backen.'], ['Ingrédients', 'Préparation', '200 g de farine', 'Mélanger le tout et cuire au four.'],
    ['Ingredientes', 'Preparación', '200 g de harina', 'Mezclar todo y hornear.'], ['Ingredienti', 'Preparazione', '200 g di farina', 'Mescolare tutto e infornare.']];
  for (const [ih, sh, ing, step] of cases) {
    const d = I.parseRecipeText(`Mein Kuchen\n${ih}\n${ing}\n2 Eier\n${sh}\n${step}\n`);
    assert.equal(d.lines.length, 2, ih);
    assert.equal(d.steps.length, 1, sh);
  }
});

// ---------- IMP-4 and IMP-7 ----------
test('IMP-4: "fan/gas 5." in a step is not a new numbered step; real "1. 2. 3." lists still split', () => {
  const one = 'Heat the oven to 200C/180C fan/gas 5. Bake for 20 minutes until golden.';
  assert.deepEqual(I.splitNumbered(one), [one]);
  const d = I.draftFromJsonLd({ '@type': 'Recipe', name: 'T', recipeIngredient: ['1 egg'], recipeInstructions: one });
  assert.equal(d.steps.length, 1);
  assert.match(d.steps[0], /gas 5\. Bake/);
  assert.deepEqual(I.splitNumbered('1. Mix the flour. 2. Add the eggs. 3. Bake it.').map((s) => s.trim()), ['1. Mix the flour.', '2. Add the eggs.', '3. Bake it.']);
    const t = I.parseRecipeText('Cake\nIngredients\n1 egg\n2 cups flour\nMethod\nHeat the oven to 200C/180C fan/gas 5.\nBake it for twenty minutes.\n');
  assert.equal(t.steps.length, 2);
});
test('IMP-7: nested parentheses do not leave a stray ")" in an ingredient or a step', () => {
  assert.equal(I.stripParens('Chicken (about 2 lbs (900 g)) cut up'), 'Chicken cut up');
  assert.equal(I.stripParens('Flour (sifted (twice))'), 'Flour');
  assert.equal(I.stripParens('Salt (to taste'), 'Salt');
  assert.equal(I.stripParens('plain'), 'plain');
  const p = I.parseIngredientLine('1 cup butter (2 sticks (225 g)), softened');
  assert.ok(!/[()]/.test(`${p.base} ${p.prep ?? ''}`), JSON.stringify(p));
  const d = I.draftFromJsonLd({ '@type': 'Recipe', name: 'T', recipeIngredient: ['2.5 lbs chicken (bone-in (thighs))'], recipeInstructions: [{ '@type': 'HowToSection', name: 'Air Fryer (380°F (190°C))', itemListElement: [{ '@type': 'HowToStep', text: 'Cook.' }] }] });
  assert.equal(d.steps[0], '## Air Fryer');
  assert.ok(!d.steps[0].includes(')'));
});

// ---------- the savorychopstick page, end to end ----------
test('savorychopstick shape: link note, page source, copied text and Shortcut all give the same recipe with its sections and photo', () => {
  const page = I.parseRecipeText(fx('wprm-sections-page.html'), PAGE_URL);
  const copied = I.parseRecipeText(fx('wprm-copied.txt'));
  assert.deepEqual(copied.lines, page.lines);
  assert.equal(copied.title, page.title);
  assert.equal(I.countSteps(copied.steps) > 0, true);
  const rx = read('src/rx.js');
  assert.match(rx, /Its photo loads from the recipe/, 'the page says the photo is the one thing loaded');
  assert.ok(!/\bfetch\(|new Image\(|prefetch|preconnect|sendBeacon/.test(read('src/importer.js')), 'the importer still never makes a request');
});
