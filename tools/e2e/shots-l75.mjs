// Dev-only: L75 before/after of the yellow favorite star at 430, light and dark, full list and a close-up crop.
//   node tools/e2e/shots-l75.mjs --label after --out /workspace/shopsmartr-shots/0.4.5-l75 [--repo /other/checkout]
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { mkdirSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { REPO } from './build-site.mjs';
import { startFakeApp } from './fake-app.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const LABEL = arg('label', 'after'); const OUT = resolvePath(arg('out', '/tmp/l75')); const SRC = resolvePath(arg('repo', REPO));
mkdirSync(OUT, { recursive: true });
const require = createRequire(join(resolvePath(process.env.E2E_PLAYWRIGHT_DIR || process.cwd()), 'x.js'));
const { chromium } = require('playwright');
const { URL_, seeds } = await startFakeApp({ label: `l75-${LABEL}`, repo: SRC });
const { THEME_IDS, THEME_KEY, MODE_KEY } = await import(pathToFileURL(join(SRC, 'src/themes.js')).href);
const browser = await chromium.launch({ ...(process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {}), args: ['--no-sandbox'] });
const shots = [];
const contrast = {};
for (const mode of ['light', 'dark']) for (const theme of THEME_IDS) {
  const ctx = await browser.newContext({ viewport: { width: 430, height: 900 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, colorScheme: mode });
  const page = await ctx.newPage();
  await page.addInitScript(([s, th, md, tk, mk]) => { if (!sessionStorage.getItem('seeded')) { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); localStorage.setItem(tk, th); localStorage.setItem(mk, md); sessionStorage.setItem('seeded', '1'); } }, [seeds, theme, mode, THEME_KEY, MODE_KEY]);
  await page.goto(`${URL_}#list`); await page.waitForSelector('#list-groups .r2-fav:not([hidden])'); await page.waitForTimeout(250);
  const full = join(OUT, `${LABEL}-star-${theme}-430-${mode}.png`);
  await page.screenshot({ path: full }); shots.push(full);
  const cropBox = await page.evaluate(() => {
    const star = document.querySelector('#list-groups .r2-fav:not([hidden])');
    const row = star.closest('li');
    const s = star.getBoundingClientRect(), r = row.getBoundingClientRect();
    const pad = 24;
    return { x: Math.max(0, r.left), y: Math.max(0, s.top - pad), width: Math.min(innerWidth, r.width), height: Math.min(r.height + pad * 2, s.height + pad * 2 + 8) };
  });
  // a tight crop around the details line (star + aisle/qty), and an even tighter crop of just the star
  const line = join(OUT, `${LABEL}-star-crop-${theme}-430-${mode}.png`);
  await page.screenshot({ path: line, clip: cropBox }); shots.push(line);
  const starBox = await page.evaluate(() => {
    const s = document.querySelector('#list-groups .r2-fav:not([hidden])').getBoundingClientRect();
    const pad = 8;
    return { x: Math.max(0, s.left - pad), y: Math.max(0, s.top - pad), width: s.width + pad * 2, height: s.height + pad * 2 };
  });
  const tight = join(OUT, `${LABEL}-star-tight-${theme}-430-${mode}.png`);
  await page.screenshot({ path: tight, clip: starBox }); shots.push(tight);
  contrast[`${theme}/${mode}`] = await page.evaluate(() => {
    const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
    const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const b = getComputedStyle(e).backgroundColor; if (b && !/rgba\(0, 0, 0, 0\)|transparent/.test(b)) return b; } return 'rgb(255,255,255)'; };
    const star = document.querySelector('#list-groups .r2-fav:not([hidden]) svg');
    const row = star.closest('li');
    const fill = getComputedStyle(star).fill;
    return { fill, rowBg: bgOf(row), fillOnRow: ratio(fill, bgOf(row)), stroke: getComputedStyle(star).stroke, strokeOnRow: ratio(getComputedStyle(star).stroke, bgOf(row)) };
  });
  await ctx.close();
}
await browser.close();
console.log(JSON.stringify({ shots: shots.length, contrast }, null, 1));
