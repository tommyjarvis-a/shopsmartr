// Dev-only: a throwaway copy of the app with FAKE data (made-up list, favorites, an imported recipe and a
// throwaway-passphrase price feed), served on localhost, for the swipe e2e and the screenshot harness.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname, normalize, resolve as resolvePath } from 'node:path';
import { REPO, buildSite } from './build-site.mjs';
import * as I from '../../src/importer.js';
import * as F from '../../src/favorites.js';
import { memoryStorage } from '../../src/storage.js';

export { I, F };
export async function startFakeApp({ label = 'app', repo = REPO } = {}) {
const SRC = resolvePath(repo); const LABEL = label;
const LONG_MILK = 'Wegmans Organic Grass-Fed Vitamin D Whole Milk, Half Gallon Plastic Jug';
const LONG_OIL = 'Extra Virgin Cold-Pressed Italian Olive Oil, Imported, Large Family Size Bottle';
const extra = [
  ['80001', LONG_MILK, 4.79, { 90: 'Dairy 6', 4: 'Dairy 2', 25: 'Dairy 6' }, 'Dairy', 'half gallon'],
  ['80002', LONG_OIL, 12.99, { 90: 'Aisle 12', 4: 'Aisle 9', 25: 'Aisle 12' }, 'Grocery', '33.8 oz'],
];
const { site: SITE, pass: PASS } = await buildSite({ site: join(tmpdir(), 'shopsmartr-e2e', `shots-${LABEL}`), repo: SRC, extra });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
  const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\]\.\.)+/, '');
  try { const f = p.endsWith('/') ? `${p}index.html` : p; const body = readFileSync(join(SITE, f)); res.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' }); res.end(body); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
server.unref();
const URL_ = `http://127.0.0.1:${server.address().port}/`;

// ---- fake data ----
const pr = (sku, each, aisle, extraP = {}) => ({ each, approx: false, regular: null, onSale: false, unitPriceText: '', size: null, aisle, sku, store: 'Wegmans #90', chain: 'wegmans', storeNo: '90', asOf: '2026-12-01T12:00:00Z', shelf: each, unitPrice: each, unitOf: 'ea', byWeight: false, ...extraP });
const items = [
  { id: 'i-milk', name: LONG_MILK, qty: 2, unit: '', notes: '', storeId: 'wegmans-90', priced: pr('80001', 4.79, 'Dairy 6'), checked: false },
  { id: 'i-ban', name: 'Bananas', qty: 6, unit: '', notes: '', storeId: 'wegmans-90', priced: pr('92685', 0.19, 'Produce', { approx: true }), checked: false },
  { id: 'i-oil', name: LONG_OIL, qty: 1, unit: '', notes: 'the green tin if they have it', storeId: 'wegmans-90', priced: pr('80002', 12.99, 'Aisle 12', { onSale: true, regular: 15.49 }), checked: false },
  { id: 'i-brie', name: 'Brie wedge', qty: 1, unit: '', notes: '', storeId: 'wegmans-90', priced: pr('55555', 6.49, 'Cheese Shop'), checked: true },
  { id: 'i-eggs', name: 'Eggs', qty: null, unit: '', notes: '', storeId: 'wegmans-90', checked: false },
  { id: 'i-card', name: 'Birthday card for Grandma with a funny cat on the front, and an envelope', qty: 1, unit: '', notes: '', storeId: 'wegmans-90', checked: false },
];
const list = JSON.stringify({ version: 1, items, stores: ['wegmans-90'] });
let fav = F.emptyFavorites();
fav = F.addFavorite(fav, { name: LONG_MILK, qty: 2, unit: '', notes: '', storeId: 'wegmans-90' }, 'f-milk');
fav = F.addFavorite(fav, { name: 'Eggs', qty: null, unit: '', notes: '', storeId: 'wegmans-90' }, 'f-eggs');
fav = F.addFavorite(fav, { name: LONG_OIL, qty: 1, unit: 'bottle', notes: 'green tin' }, 'f-oil');
fav = F.createMeal(fav, 'Taco night', [{ name: 'Corn tortillas, white, 30 count family pack from the bakery aisle', qty: 1 }, { name: 'Limes', qty: 3 }], { id: 'm-taco' });
const favs = F.serializeFavorites(fav);
const st = memoryStorage();
I.saveUserRecipes([I.makeUserRecipe({ title: 'Simple Air Fryer Chicken', url: 'https://www.example-recipes.com/chicken', image: '', lines: ['2.5 lbs bone-in chicken thighs, skin on, patted very dry with paper towels', '1 tablespoon olive oil', '1 teaspoon garlic salt', 'Eggs'], steps: ['Season the chicken.', 'Air fry 25 minutes.'] }, { id: 'u-shots001', now: new Date('2026-12-06T12:00:00Z') })], st);
const seeds = { 'shopsmartr:v1': list, [F.FAVORITES_KEY]: favs, [I.USER_RECIPES_KEY]: st.getItem(I.USER_RECIPES_KEY) };
return { URL_, PASS, seeds, LONG_MILK, LONG_OIL, items, SITE };
}

/** Serves the repo's real (encrypted) recipe feed files to a page, so the Recipes root shows its Browse banner (still locked). */
export async function routeRecipeFeed(page) {
  for (const f of ['recipes.json', 'recipes.enc']) {
    await page.route(`**/data/${f}`, (r) => r.fulfill({ status: 200, contentType: f.endsWith('.json') ? 'application/json' : 'application/octet-stream', body: readFileSync(join(REPO, 'data', f)) }));
  }
}
