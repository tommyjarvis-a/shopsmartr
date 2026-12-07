// Dev-only: recipe card + detail header screenshots, with and without a user photo (v0.4.5). FAKE data only.
//   node tools/e2e/shots-photo.mjs --label after --out DIR --photo /tmp/bread.jpg [--repo /other/checkout] [--before]
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve as resolvePath } from 'node:path';
import { REPO } from './build-site.mjs';
import { startFakeApp, routeRecipeFeed, I } from './fake-app.mjs';
import { memoryStorage } from '../../src/storage.js';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const LABEL = arg('label', 'after'); const OUT = resolvePath(arg('out', join(tmpdir(), 'shopsmartr-shots'))); const SRC = resolvePath(arg('repo', REPO));
const BEFORE = process.argv.includes('--before'); const PHOTO = readFileSync(arg('photo', '/tmp/bread.jpg'));
const require = createRequire(join(resolvePath(process.env.E2E_PLAYWRIGHT_DIR || process.cwd()), 'x.js'));
const { chromium } = require('playwright');
mkdirSync(OUT, { recursive: true });
const { URL_, seeds } = await startFakeApp({ label: `sp-${LABEL}`, repo: SRC });
const rows = I.cleanUserRecipes(JSON.parse(seeds[I.USER_RECIPES_KEY]).recipes);
const bread = I.makeUserRecipe({ title: "Mom's Sunday Bread, the long-rise one with honey butter on top", url: '', image: '', lines: ['3 cups bread flour', '1 packet yeast', '1 tablespoon honey', '1 teaspoon salt'], steps: ['Mix.', 'Rise overnight.', 'Bake 40 minutes.'] }, { id: 'u-bread001', now: new Date('2026-12-06T12:05:00Z') });
const st = memoryStorage(); I.saveUserRecipes([bread, ...rows], st);
const seed = { ...seeds, [I.USER_RECIPES_KEY]: st.getItem(I.USER_RECIPES_KEY) };
const browser = await chromium.launch({ ...(process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {}), args: ['--no-sandbox'] });
const shots = [];
for (const mode of ['light', 'dark']) {
  const ctx = await browser.newContext({ viewport: { width: 430, height: 1000 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, colorScheme: mode });
  const page = await ctx.newPage();
  await page.addInitScript((s) => { if (!sessionStorage.getItem('seeded')) { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); } }, seed);
  await routeRecipeFeed(page);
  const snap = async (name, sel) => { await page.waitForTimeout(500); const f = join(OUT, `${LABEL}-${name}-430-${mode}.png`); await page.screenshot({ path: f, ...(sel ? { clip: await page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { x: 0, y: Math.max(0, r.top - 8), width: innerWidth, height: Math.min(innerHeight - Math.max(0, r.top - 8), r.height + 16) }; }) } : {}) }); shots.push(f); };
  // before 0.4.5 there is no My Recipes page: imported recipes were listed on the Recipes root
  await page.goto(`${URL_}#recipes${BEFORE ? '' : '/mine'}`); await page.waitForSelector(BEFORE ? '.rx-choice' : '.rx-grid .rx-card');
  await snap('photo-card-none');
  await page.goto(`${URL_}#recipes/r/u-bread001`); await page.waitForSelector('.rx-hero').catch(() => {}); await snap('photo-detail-none');
  if (!BEFORE) {
    await page.setInputFiles('#rx-photo-file', { name: 'moms-bread.jpg', mimeType: 'image/jpeg', buffer: PHOTO });
    await page.waitForSelector('#rx-photo-remove'); await page.waitForTimeout(600); await page.evaluate(() => document.querySelector('#toast')?.setAttribute('hidden', ''));
    await snap('photo-detail-with');
    await page.goto(`${URL_}#recipes/mine`); await page.waitForSelector('.rx-grid .rx-card img'); await snap('photo-card-with');
  }
  await ctx.close();
}
await browser.close();
console.log(shots.join('\n'));
