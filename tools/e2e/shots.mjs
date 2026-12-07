import { pathToFileURL } from 'node:url';
// Dev-only: before/after screenshots of every tab at iPhone widths, light and dark, FAKE data only (made-up list,
// favorites, an imported recipe and a throwaway-passphrase price feed). Not part of npm test or the app.
//   E2E_PLAYWRIGHT_DIR=~/pw node tools/e2e/shots.mjs --label after --out /tmp/shots [--repo /path/to/other/checkout]
// Also prints the computed contrast of the row aisle text against the row background (WCAG), per mode.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname, normalize, resolve as resolvePath } from 'node:path';
import { REPO, buildSite } from './build-site.mjs';
import * as I from '../../src/importer.js';
import * as F from '../../src/favorites.js';
import { memoryStorage } from '../../src/storage.js';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const LABEL = arg('label', 'after'); const OUT = resolvePath(arg('out', join(tmpdir(), 'shopsmartr-shots'))); const SRC = resolvePath(arg('repo', REPO));
const require = createRequire(join(resolvePath(process.env.E2E_PLAYWRIGHT_DIR || process.cwd()), 'x.js'));
const { chromium } = require('playwright');
mkdirSync(OUT, { recursive: true });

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
fav = F.addFavorite(fav, { name: LONG_MILK, qty: 2, unit: '', notes: '' }, 'f-milk');
fav = F.addFavorite(fav, { name: 'Eggs', qty: null, unit: '', notes: '' }, 'f-eggs');
fav = F.addFavorite(fav, { name: LONG_OIL, qty: 1, unit: 'bottle', notes: 'green tin' }, 'f-oil');
fav = F.createMeal(fav, 'Taco night', [{ name: 'Corn tortillas, white, 30 count family pack from the bakery aisle', qty: 1 }, { name: 'Limes', qty: 3 }], { id: 'm-taco' });
const favs = F.serializeFavorites(fav);
const st = memoryStorage();
I.saveUserRecipes([I.makeUserRecipe({ title: 'Simple Air Fryer Chicken', url: 'https://www.example-recipes.com/chicken', image: '', lines: ['2.5 lbs bone-in chicken thighs, skin on, patted very dry with paper towels', '1 tablespoon olive oil', '1 teaspoon garlic salt', 'Eggs'], steps: ['Season the chicken.', 'Air fry 25 minutes.'] }, { id: 'u-shots001', now: new Date('2026-12-06T12:00:00Z') })], st);
const seeds = { 'shopsmartr:v1': list, [F.FAVORITES_KEY]: favs, [I.USER_RECIPES_KEY]: st.getItem(I.USER_RECIPES_KEY) };

const browser = await chromium.launch({ ...(process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {}), args: ['--no-sandbox'] });
const shots = []; const contrast = {};
for (const mode of ['light', 'dark']) {
  for (const width of [375, 430]) {
    const ctx = await browser.newContext({ viewport: { width, height: 1100 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, colorScheme: mode });
    const page = await ctx.newPage();
    await page.addInitScript((s) => { if (!sessionStorage.getItem('seeded')) { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); } }, seeds);
    const snap = async (tab) => { await page.waitForTimeout(350); const f = join(OUT, `${LABEL}-${tab}-${width}-${mode}.png`); await page.screenshot({ path: f }); shots.push(f); };
    await page.goto(`${URL_}#list`); await page.waitForSelector('#list-groups .row'); await snap('list');
    if (width === 375) {
      contrast[mode] = await page.evaluate(() => {
        const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
        const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const b = getComputedStyle(e).backgroundColor; if (b && !/rgba\(0, 0, 0, 0\)|transparent/.test(b)) return b; } return 'rgb(255,255,255)'; };
        const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
        const out = {};
        for (const [k, sel] of [['aisle', '#list-groups .row:not(.done) .aisle:not([hidden])'], ['meta', '#list-groups .row:not(.done) .r2-meta'], ['name', '#list-groups .row:not(.done) [data-name]']]) {
          const el = document.querySelector(sel); if (!el) continue;
          const cs = getComputedStyle(el);
          out[k] = { color: cs.color, bg: bgOf(el), ratio: ratio(cs.color, bgOf(el)), size: cs.fontSize, weight: cs.fontWeight };
        }
        const row = document.querySelector('#list-groups .row'); out.rowHeights = [...document.querySelectorAll('#list-groups .row')].map((r) => Math.round(r.getBoundingClientRect().height));
        out.minTap = Math.min(...[...row.querySelectorAll('button, input, a, label')].filter((e) => e.offsetParent && !(e.matches('input') && e.closest('label'))).map((e) => Math.round(Math.min(e.getBoundingClientRect().height, e.getBoundingClientRect().width))));
        return out;
      });
    }
    const rowStats = async (tab, sel) => {
      if (width !== 375) return;
      ((contrast[mode] ||= {}).tabs ||= {})[tab] = await page.evaluate((sel) => {
        const rows = [...document.querySelectorAll(sel)].filter((r) => r.offsetParent);
        const taps = rows.flatMap((r) => [...r.querySelectorAll('button, a, label')].filter((e) => e.offsetParent && !(e.matches('input') && e.closest('label'))))
          .map((e) => { const b = e.getBoundingClientRect(); const bf = getComputedStyle(e, '::before'); const ex = bf.content !== 'none' && bf.position === 'absolute' ? Math.max(parseFloat(bf.height) || 0, 0) : 0; return Math.round(Math.max(Math.min(b.height, b.width), ex)); });
        return { rows: rows.length, heights: [...new Set(rows.map((r) => Math.round(r.getBoundingClientRect().height)))], minTap: taps.length ? Math.min(...taps) : null };
      }, sel);
    };
    await page.goto(`${URL_}#shop`); await page.fill('#unlock-pass', PASS); await page.click('#unlock-btn');
    await page.waitForSelector('#shop-open:not([hidden])');
    await page.fill('#shop-q', 'milk'); await page.press('#shop-q', 'Enter');
    await page.waitForSelector('#shop-results .cat-row', { timeout: 8000 }).catch(() => {}); await snap('shop'); await rowStats('shop', '#shop-results .cat-li');
    await page.goto(`${URL_}#recipes/r/u-shots001`); await page.waitForSelector('.rx-hero', { timeout: 8000 }).catch(() => {}); await snap('recipes-detail'); await rowStats('recipes-detail', 'li.ing');
    await page.goto(`${URL_}#recipes/cook`); await page.waitForTimeout(500); await snap('recipes-cook');
    await page.goto(`${URL_}#favorites`); await page.waitForSelector('#fav-list .row', { timeout: 8000 }).catch(() => {}); await snap('favorites'); await rowStats('favorites', '#fav-list .row');
    await page.goto(`${URL_}#stores`); await page.waitForTimeout(300);
    if (await page.$('#zip')) { await page.fill('#zip', '14221'); await page.press('#zip', 'Enter').catch(() => {}); }
    await page.waitForSelector('.pick', { timeout: 5000 }).catch(() => {}); await snap('stores'); await rowStats('stores', '.pick');
    await ctx.close();
  }
}
// Aisle and details-line contrast in every theme and mode, against the page and card backgrounds rows sit on.
const themes = {};
if (!process.argv.includes('--no-themes')) {
  const { THEME_IDS, THEME_KEY, MODE_KEY } = await import(pathToFileURL(join(REPO, 'src/themes.js')).href);
  const ctx = await browser.newContext({ viewport: { width: 375, height: 700 } });
  const page = await ctx.newPage();
  await page.addInitScript((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }, seeds);
  for (const id of THEME_IDS) for (const mode of ['light', 'dark']) {
    await page.goto(`${URL_}#list`); await page.evaluate(([k, v, mk, mv]) => { localStorage.setItem(k, v); localStorage.setItem(mk, mv); }, [THEME_KEY, id, MODE_KEY, mode]);
    await page.reload(); await page.waitForSelector('#list-groups .row'); await page.waitForTimeout(150);
    themes[`${id}/${mode}`] = await page.evaluate(() => {
      const probe = (v) => { const d = document.createElement('i'); d.style.color = `var(${v})`; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; };
      const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
      const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
      const aisle = getComputedStyle(document.querySelector('#list-groups .row:not(.done) .r2-aisle:not([hidden])') || document.body).color;
      const meta = getComputedStyle(document.querySelector('#list-groups .row:not(.done) .r2-meta')).color;
      const bg = probe('--color-bg'), card = probe('--color-surface');
      return { aisle, meta, bg, card, aisleOnBg: ratio(aisle, bg), aisleOnCard: ratio(aisle, card), metaOnBg: ratio(meta, bg), metaOnCard: ratio(meta, card) };
    });
  }
  await ctx.close();
}
await browser.close();
console.log(JSON.stringify({ shots, contrast, themes }, null, 1));
