import { pathToFileURL } from 'node:url';
// Dev-only: before/after screenshots of every tab at iPhone widths, light and dark, FAKE data only (made-up list,
// favorites, an imported recipe and a throwaway-passphrase price feed). Not part of npm test or the app.
//   E2E_PLAYWRIGHT_DIR=~/pw node tools/e2e/shots.mjs --label after --out /tmp/shots [--repo /path/to/other/checkout]
// Also prints the computed contrast of the row aisle text against the row background (WCAG), per mode.
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname, normalize, resolve as resolvePath } from 'node:path';
import { REPO } from './build-site.mjs';
import { startFakeApp } from './fake-app.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const LABEL = arg('label', 'after'); const OUT = resolvePath(arg('out', join(tmpdir(), 'shopsmartr-shots'))); const SRC = resolvePath(arg('repo', REPO));
const require = createRequire(join(resolvePath(process.env.E2E_PLAYWRIGHT_DIR || process.cwd()), 'x.js'));
const { chromium } = require('playwright');
mkdirSync(OUT, { recursive: true });

const { URL_, PASS, seeds } = await startFakeApp({ label: LABEL, repo: SRC });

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
