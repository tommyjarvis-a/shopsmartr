// Dev-only: 0.4.5 screenshots + contrast numbers, FAKE data only. Not part of npm test or the app.
//   E2E_PLAYWRIGHT_DIR=~/pw node tools/e2e/shots045.mjs --label after --out DIR [--repo /other/checkout] [--before]
// --before: only what exists on the old UI (menu, Recipes root, tabs). Without it: swiped rows per theme, sheets, My Recipes, etc.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve as resolvePath } from 'node:path';
import { REPO } from './build-site.mjs';
import { startFakeApp, routeRecipeFeed } from './fake-app.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const LABEL = arg('label', 'after'); const OUT = resolvePath(arg('out', join(tmpdir(), 'shopsmartr-shots'))); const SRC = resolvePath(arg('repo', REPO));
const BEFORE = process.argv.includes('--before');
const require = createRequire(join(resolvePath(process.env.E2E_PLAYWRIGHT_DIR || process.cwd()), 'x.js'));
const { chromium } = require('playwright');
mkdirSync(OUT, { recursive: true });
const { URL_, PASS, seeds } = await startFakeApp({ label: `s045-${LABEL}`, repo: SRC });
const { THEME_IDS, THEME_KEY, MODE_KEY } = await import(pathToFileURL(join(REPO, 'src/themes.js')).href);
const browser = await chromium.launch({ ...(process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {}), args: ['--no-sandbox'] });
const shots = []; const contrast = {};
const noUser = Object.fromEntries(Object.entries(seeds).filter(([k]) => !/userRecipes/.test(k)));

async function session(mode, { theme, seed = seeds, w = 430, h = 1000 } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, colorScheme: mode });
  const page = await ctx.newPage();
  await page.addInitScript(([s, th, md, tk, mk]) => { if (!sessionStorage.getItem('seeded')) { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); if (th) { localStorage.setItem(tk, th); localStorage.setItem(mk, md); } sessionStorage.setItem('seeded', '1'); } }, [seed, theme, mode, THEME_KEY, MODE_KEY]);
  await routeRecipeFeed(page);
  const snap = async (name, opts = {}) => { await page.waitForTimeout(400); const f = join(OUT, `${LABEL}-${name}-${w}-${mode}.png`); await page.screenshot({ path: f, ...opts }); shots.push(f); };
  return { ctx, page, snap };
}
const openMenu = async (page) => { await page.click('[data-menu-toggle]:visible'); await page.waitForSelector('#export-menu:not([hidden])'); };

for (const mode of ['light', 'dark']) {
  // tabs
  { const { ctx, page, snap } = await session(mode);
    await page.goto(`${URL_}#list`); await page.waitForSelector('#list-groups .row'); await snap('list');
    await openMenu(page); await snap('menu-notes-off');
    await page.keyboard.press('Escape');
    await page.goto(`${URL_}#shop`); await page.fill('#unlock-pass', PASS); await page.click('#unlock-btn'); await page.waitForSelector('#shop-open:not([hidden])');
    await page.fill('#shop-q', 'milk'); await page.press('#shop-q', 'Enter'); await page.waitForSelector('#shop-results .cat-row', { timeout: 8000 }).catch(() => {}); await snap('shop');
    await page.goto(`${URL_}#favorites`); await page.waitForSelector('#fav-list .row', { timeout: 8000 }).catch(() => {}); await snap('favorites');
    await page.goto(`${URL_}#recipes`); await page.waitForSelector('.rx-choice'); await snap('recipes-root');
    await ctx.close(); }
  if (BEFORE) continue;
  // menu with notes ON, Backup & restore and Settings sheets, the toggle
  { const { ctx, page, snap } = await session(mode, { seed: { ...seeds, 'shopsmartr:prefs:v1': '{"v":1,"loveNotes":true}' } });
    await page.goto(`${URL_}#list`); await page.waitForSelector('#list-groups .row'); await openMenu(page); await snap('menu-notes-on'); await page.keyboard.press('Escape');
    await ctx.close(); }
  { const { ctx, page, snap } = await session(mode);
    await page.goto(`${URL_}#list`); await page.waitForSelector('#list-groups .row');
    await openMenu(page); await page.click('#export-menu [data-action="backup"]'); await page.waitForSelector('#backup-sheet[open]'); await snap('sheet-backup'); await page.keyboard.press('Escape');
    await openMenu(page); await page.click('#export-menu [data-action="settings"]'); await page.waitForSelector('#settings-sheet[open]'); await snap('sheet-settings-notes-off');
    await page.click('label.set-check'); await snap('sheet-settings-notes-on');
    await ctx.close(); }
  // recipes
  { const { ctx, page, snap } = await session(mode);
    await page.goto(`${URL_}#recipes/browse`); await page.waitForSelector('.rx-sub-row'); await snap('recipes-browse');
    await page.goto(`${URL_}#recipes/mine`); await page.waitForSelector('.rx-grid'); await snap('recipes-mine');
    await ctx.close(); }
  { const { ctx, page, snap } = await session(mode, { seed: noUser });
    await page.goto(`${URL_}#recipes/mine`); await page.waitForSelector('.empty'); await snap('recipes-mine-empty'); await page.goto(`${URL_}#recipes`); await page.waitForSelector('.rx-choice'); await snap('recipes-root-nodata');
    await ctx.close(); }
}
if (!BEFORE) {
  // every theme, light and dark: a swiped-open row (with the yellow stars on the other rows) and the contrast numbers
  for (const mode of ['light', 'dark']) for (const theme of THEME_IDS) {
    const { ctx, page, snap } = await session(mode, { theme, h: 900 });
    await page.goto(`${URL_}#list`); await page.waitForSelector('#list-groups .row'); await page.waitForTimeout(200);
    await page.evaluate(async () => { // open "Bananas" by a synthetic touch drag
      const li = [...document.querySelectorAll('#list-groups li.r2')].find((l) => /Bananas/.test(l.textContent)); const r = li.getBoundingClientRect();
      const x0 = r.left + r.width * 0.85, y0 = r.top + r.height / 2; const ev = (t, x) => li.dispatchEvent(new PointerEvent(t, { pointerId: 3, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY: y0 }));
      ev('pointerdown', x0); for (let i = 1; i <= 8; i++) { ev('pointermove', x0 - 22 * i); await new Promise((q) => setTimeout(q, 10)); } ev('pointerup', x0 - 176);
    });
    await page.waitForTimeout(400);
    const f = join(OUT, `${LABEL}-swiped-${theme}-430-${mode}.png`); await page.screenshot({ path: f }); shots.push(f);
    contrast[`${theme}/${mode}`] = await page.evaluate(() => {
      const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
      const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
      const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const b = getComputedStyle(e).backgroundColor; if (b && !/rgba\(0, 0, 0, 0\)|transparent/.test(b)) return b; } return 'rgb(255,255,255)'; };
      const probe = (v) => { const d = document.createElement('i'); d.style.color = `var(${v})`; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; };
      const fav = document.querySelector('.r2-act-fav'), rm = document.querySelector('.r2-act-rm'), star = document.querySelector('.r2-fav:not([hidden]) svg path');
      const row = star.closest('li'); const rowBg = bgOf(row);
      const out = { favAction: ratio(getComputedStyle(fav).color, getComputedStyle(fav).backgroundColor), rmAction: ratio(getComputedStyle(rm).color, getComputedStyle(rm).backgroundColor) };
      const sc = getComputedStyle(star); out.starFillOnRow = ratio(sc.fill, rowBg); out.starStrokeOnRow = ratio(sc.stroke, rowBg);
      out.starFillOnBg = ratio(sc.fill, probe('--color-bg')); out.starStrokeOnBg = ratio(sc.stroke, probe('--color-bg'));
      out.starBestOnRow = Math.max(out.starFillOnRow, out.starStrokeOnRow);
      out.rowHeights = [...new Set([...document.querySelectorAll('#list-groups li.r2')].map((l) => Math.round(l.getBoundingClientRect().height)))];
      out.minTap = Math.min(...[...fav.parentElement.querySelectorAll('button')].map((b) => { const r = b.getBoundingClientRect(); return Math.round(Math.min(r.width, r.height)); }));
      return out;
    });
    await ctx.close();
  }
}
await browser.close();
console.log(JSON.stringify({ shots: shots.length, contrast }, null, 1));
