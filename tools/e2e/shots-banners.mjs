// Dev-only: close-up crops of every Recipes-root banner at 320 and 430, largest text scale (x1.6), light and dark, with the
// placeholder tiles ("plain") and with tall real-photo-shaped tiles ("photos", which is what made the old banner text overlap).
// Works on any checkout (the old markup has no shared classes beyond .rx-choice). FAKE data only.
//   node tools/e2e/shots-banners.mjs --label before --repo /tmp/wt-before --out DIR
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { REPO } from './build-site.mjs';
import { startFakeApp, routeRecipeFeed } from './fake-app.mjs';
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const require = createRequire(join(resolvePath(process.env.E2E_PLAYWRIGHT_DIR || process.cwd()), 'x.js'));
const { chromium } = require('playwright');
const LABEL = arg('label', 'after'); const OUT = resolvePath(arg('out', '/tmp/banner-shots')); mkdirSync(OUT, { recursive: true });
const { URL_, seeds } = await startFakeApp({ label: `sb-${LABEL}`, repo: resolvePath(arg('repo', REPO)) });
const TEXT_VARS = { 'fs-xs': 12, 'fs-sm': 14, 'fs-md': 16, 'fs-lg': 18, 'fs-xl': 22, 'fs-2xl': 28, 'lh-xs': 16, 'lh-sm': 20, 'lh-md': 24, 'lh-lg': 26, 'lh-xl': 30, 'lh-2xl': 34 };
const browser = await chromium.launch({ ...(process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {}), args: ['--no-sandbox'] });
const out = [];
for (const mode of ['light', 'dark']) for (const width of [320, 430]) {
  const ctx = await browser.newContext({ viewport: { width, height: 1400 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: mode });
  const page = await ctx.newPage(); await routeRecipeFeed(page);
  await page.addInitScript((s) => { if (!sessionStorage.getItem('seeded')) { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); } }, seeds);
  await page.goto(`${URL_}#recipes`); await page.waitForSelector('.rx-choice'); await page.waitForTimeout(500);
  await page.evaluate((vars) => { const st = document.createElement('style'); st.textContent = `:root{${Object.entries(vars).map(([k, v]) => `--${k}:${(v * 1.6).toFixed(1)}px`).join(';')}}`; document.head.append(st); }, TEXT_VARS);
  for (const variant of ['plain', 'photos']) {
    if (variant === 'photos') await page.evaluate(() => {
      const tall = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d9a066"/><stop offset="1" stop-color="#8a5a2b"/></linearGradient></defs><rect width="1200" height="1600" fill="url(#g)"/><circle cx="600" cy="800" r="380" fill="#f2d9a8"/></svg>')}`;
      document.querySelectorAll('.rx-choice').forEach((b) => { const st = b.querySelector('.strip'); if (st) st.innerHTML = [0, 1, 2].map(() => `<div class="ph"><img src="${tall}" alt=""></div>`).join(''); });
    });
    await page.waitForTimeout(300);
    const els = await page.$$('.rx-choice');
    for (let i = 0; i < els.length; i++) { const f = join(OUT, `${LABEL}-banner-${variant}-${i + 1}-${width}-${mode}-x160.png`); await els[i].screenshot({ path: f }); out.push(f); }
  }
  await ctx.close();
}
await browser.close();
console.log(out.length, 'crops');
