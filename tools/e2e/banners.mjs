// Dev-only: layout check for the three Recipes-root banners (Browse, My Recipes, Import). FAKE data only.
// For widths 320/375/390/430 and text scales 100/130/160%, with normal and very long titles, asserts that the text
// never intersects the image strip, nothing is clipped or overflows, and every banner is the same layout.
//   E2E_PLAYWRIGHT_DIR=~/pw E2E_CHROME=/usr/bin/google-chrome node tools/e2e/banners.mjs [--shots dir --label name]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { startFakeApp, routeRecipeFeed } from './fake-app.mjs';
import { REPO } from './build-site.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const require = createRequire(join(resolvePath(process.env.E2E_PLAYWRIGHT_DIR || process.cwd()), 'x.js'));
const { chromium } = require('playwright');
const { URL_, seeds } = await startFakeApp({ label: `banners-${arg('label', 'run')}`, repo: resolvePath(arg('repo', REPO)) });
const browser = await chromium.launch({ ...(process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {}), args: ['--no-sandbox'] });
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log(`FAIL  ${m}`); } return c; };
const SHOTS = arg('shots', ''); if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LONG_T = 'A very long collection title that has to wrap onto several lines';
const LONG_D = 'And a long description line that also wraps because the text is large and the phone is narrow';
const TEXT_VARS = { 'fs-xs': 12, 'fs-sm': 14, 'fs-md': 16, 'fs-lg': 18, 'fs-xl': 22, 'fs-2xl': 28, 'lh-xs': 16, 'lh-sm': 20, 'lh-md': 24, 'lh-lg': 26, 'lh-xl': 30, 'lh-2xl': 34 };
let checks = 0;
for (const mode of ['light', 'dark']) for (const width of [320, 375, 390, 430]) {
  const ctx = await browser.newContext({ viewport: { width, height: 1400 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: mode });
  const page = await ctx.newPage();
  await routeRecipeFeed(page);
  await page.addInitScript((s) => { if (!sessionStorage.getItem('seeded')) { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); } }, seeds);
  await page.goto(`${URL_}#recipes`); await page.waitForSelector('.rx-choice'); await page.waitForTimeout(400);
  for (const photos of [false, true]) for (const scale of [1, 1.3, 1.6]) for (const long of [false, true]) {
    if (photos && scale === 1.3) continue;
    if (mode === 'dark' && (scale !== 1.6 || !long) && !SHOTS) continue;
    await page.evaluate(([vars, scale, long, T, D, photos]) => {
      // real photos are tall and wide: swap the placeholder tiles for big images to check they stay inside the strip
      const tall = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600"><rect width="1200" height="1600" fill="#c96"/></svg>')}`;
      document.querySelectorAll('.rx-choice .strip').forEach((st) => { if (photos) { st.dataset.o ??= st.innerHTML; st.innerHTML = [0, 1, 2].map(() => `<div class="ph"><img src="${tall}" alt=""></div>`).join(''); } else if (st.dataset.o) st.innerHTML = st.dataset.o; });
      let st = document.getElementById('scale-probe'); if (!st) { st = document.createElement('style'); st.id = 'scale-probe'; document.head.append(st); }
      st.textContent = `:root{${Object.entries(vars).map(([k, v]) => `--${k}:${(v * scale).toFixed(1)}px`).join(';')}}`;
      document.querySelectorAll('.rx-choice').forEach((b, i) => { const t = b.querySelector('.ttl'), d = b.querySelector('.d'); t.dataset.o ??= t.textContent; d.dataset.o ??= d.textContent; t.textContent = long ? `${t.dataset.o}: ${T}` : t.dataset.o; d.textContent = long ? D : d.dataset.o; });
    }, [TEXT_VARS, scale, long, LONG_T, LONG_D, photos]);
    await page.waitForTimeout(120);
    const res = await page.evaluate(() => [...document.querySelectorAll('.rx-choice')].map((b) => {
      const R = (e) => { const r = e.getBoundingClientRect(); return { t: r.top, b: r.bottom, l: r.left, r: r.right }; };
      const br = R(b), s = R(b.querySelector('.strip')), t = R(b.querySelector('.ttl')), d = R(b.querySelector('.d')), g = R(b.querySelector('.go'));
      const hit = (a, c) => a.l < c.r - 0.5 && a.r > c.l + 0.5 && a.t < c.b - 0.5 && a.b > c.t + 0.5;
      const ttl = b.querySelector('.ttl'), dd = b.querySelector('.d');
      const tiles = [...b.querySelectorAll('.strip img, .strip .ph')].map(R);
      const tileHit = tiles.some((x) => hit(t, x) || hit(d, x) || hit(g, x)); const tileOut = tiles.some((x) => x.b > s.b + 0.5 || x.t < s.t - 0.5);
      return {
        name: b.querySelector('.ttl').dataset.o, br, s, t, d, hs: [hit(t, s), hit(d, s), hit(g, s), tileHit], tileOut, tOverD: t.b > d.t + 0.5,
        clipV: ttl.scrollHeight > ttl.clientHeight + 1 || dd.scrollHeight > dd.clientHeight + 1, overH: b.scrollWidth > b.clientWidth + 1 || ttl.scrollWidth > ttl.clientWidth + 1 || dd.scrollWidth > dd.clientWidth + 1,
        inside: t.l >= br.l - 0.5 && d.r <= br.r + 0.5 && d.b <= br.b + 0.5 && t.t >= s.b - 0.5, sh: Math.round(s.b - s.t), bh: Math.round(br.b - br.t), cs: getComputedStyle(b).overflow,
        docOver: document.documentElement.scrollWidth > innerWidth + 1,
      };
    }));
    const tag = `${mode} ${width}px x${scale}${long ? ' long' : ''}${photos ? ' photos' : ''}`;
    ok(res.length === 3, `${tag}: three banners (found ${res.length})`);
    for (const r of res) {
      checks++;
      ok(!r.hs.some(Boolean), `${tag} [${r.name}]: text or chevron intersects the image strip ${JSON.stringify(r.hs)}`);
      ok(!r.tileOut, `${tag} [${r.name}]: an image tile spills out of the strip`);
      ok(!r.tOverD, `${tag} [${r.name}]: title overlaps the description`);
      ok(!r.clipV && !r.overH, `${tag} [${r.name}]: clipped (${r.clipV}) or overflowing (${r.overH})`);
      ok(r.inside, `${tag} [${r.name}]: text is not inside the banner below the image`);
      ok(!r.docOver, `${tag} [${r.name}]: the page scrolls sideways`);
    }
    ok(new Set(res.map((r) => r.sh)).size === 1, `${tag}: image strips differ in height ${res.map((r) => r.sh)}`);
    if (SHOTS && ((width === 320 || width === 430) && scale === 1.6 && long === false && !photos)) {
      const els = await page.$$('.rx-choice'); const names = ['browse', 'mine', 'import'];
      for (let i = 0; i < els.length; i++) await els[i].screenshot({ path: join(SHOTS, `${arg('label', 'after')}-banner-${names[i] ?? i}-${width}-${mode}-x160.png`) });
    }
  }
  await ctx.close();
}
await browser.close();
console.log(fails ? `\n${fails} FAILED (${checks} banner checks)` : `\nALL PASS (${checks} banner checks)`);
process.exit(fails ? 1 : 0);
