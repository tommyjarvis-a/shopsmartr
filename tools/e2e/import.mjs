// Dev-only (not part of npm test, not part of the app). v0.4.4: an imported recipe's dish photo in a real browser under the
// real CSP: it loads from a public https host (fulfilled by the test, nothing leaves the machine), sends no Referer, and a
// photo that fails to load falls back to the pot tile. Section names show as headings. FAKE data only.
//   E2E_PLAYWRIGHT_DIR=~/pw node tools/e2e/import.mjs
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join, extname, normalize, resolve as resolvePath } from 'node:path';
import { REPO, buildSite } from './build-site.mjs';
import * as I from '../../src/importer.js';
import { memoryStorage } from '../../src/storage.js';
import { LINK_WORKER_ORIGIN } from '../../src/linkfetch.js';

const require = createRequire(join(resolvePath(process.env.E2E_PLAYWRIGHT_DIR || process.cwd()), 'x.js'));
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = await import('playwright').catch(() => { console.error('Playwright not found. Set E2E_PLAYWRIGHT_DIR.'); process.exit(2); })); }

const { site: SITE } = await buildSite();
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\]\.\.)+/, '');
  try { const f = p.endsWith('/') ? `${p}index.html` : p; const body = readFileSync(join(SITE, f)); res.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' }); res.end(body); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(Number(process.env.E2E_PORT || 0), '127.0.0.1', r));
server.unref();
const URL_ = `http://127.0.0.1:${server.address().port}/`;
let fails = 0;
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails++; };

const GOOD = 'https://cdn.example-recipes.com/dish.png';
const BAD = 'https://broken.example-recipes.com/missing.png';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const st = memoryStorage();
const NOW = new Date('2026-12-06T12:00:00Z');
const mk = (id, title, image, steps) => I.makeUserRecipe({ title, image, url: 'https://www.example-recipes.com/r', lines: ['1 lb chicken thighs', '2 lemons'], steps }, { id, now: NOW });
I.saveUserRecipes([mk('u-photo0001', 'Photo Chicken', GOOD, ['## Air Fryer', 'Cook it 25 minutes.', '## Oven', 'Roast it 35 minutes.']), mk('u-broken002', 'Broken Photo Chicken', BAD, ['Cook it.']), mk('u-nophoto03', 'No Photo Chicken', '', ['Cook it.'])], st);
const rows = st.getItem(I.USER_RECIPES_KEY);

const browser = await chromium.launch({ ...(process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {}), args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
const page = await ctx.newPage();
const errors = []; const photoReqs = []; const referers = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_/.test(m.text())) errors.push(m.text()); });
page.on('request', (r) => { if (/example-recipes\.com/.test(r.url())) { photoReqs.push(r.url()); referers.push(r.headers().referer ?? ''); } });
await page.route(GOOD, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
await page.route(BAD, (r) => r.abort());
await page.addInitScript(([k, v]) => { if (!sessionStorage.getItem('seeded44')) { localStorage.setItem(k, v); sessionStorage.setItem('seeded44', '1'); } }, [I.USER_RECIPES_KEY, rows]);

const cspBad = []; page.on('console', (m) => { if (/Content Security Policy|violates/i.test(m.text())) cspBad.push(m.text()); });
await page.goto(`${URL_}#recipes/r/u-photo0001`);
await page.waitForSelector('.rx-hero');
await page.waitForFunction(() => { const i = document.querySelector('.rx-hero .ph img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 8000 }).catch(() => {});
ok(await page.$eval('.rx-hero .ph img', (i) => i.naturalWidth > 0 && i.getAttribute('referrerpolicy') === 'no-referrer' && i.getAttribute('loading') === 'eager').catch(() => false), 'detail: the dish photo loads under the real CSP (https host), no-referrer');
ok(photoReqs.length >= 1 && referers.every((x) => x === ''), `no Referer sent to the photo host (${referers.length} request)`);
ok(cspBad.length === 0, `no CSP violations ${cspBad.join('|').slice(0, 120)}`);
const heads = await page.$$eval('.rx-stepgroups h3.rx-step-h', (n) => n.map((x) => x.textContent));
ok(JSON.stringify(heads) === JSON.stringify(['Air Fryer', 'Oven']), `detail: step group headings ${heads}`);
const lists = await page.$$eval('.rx-stepgroups ol.rx-steps', (n) => n.map((o) => o.querySelectorAll('li').length));
ok(JSON.stringify(lists) === JSON.stringify([1, 1]), `detail: each group is its own numbered list ${lists}`);

await page.goto(`${URL_}#recipes/r/u-broken002`); await page.waitForSelector('.rx-hero');
await page.waitForFunction(() => !document.querySelector('.rx-hero .ph img'), null, { timeout: 8000 }).catch(() => {});
ok(await page.$eval('.rx-hero .ph .ph-none', () => true).catch(() => false), 'a photo that fails to load falls back to the pot tile');
await page.goto(`${URL_}#recipes/r/u-nophoto03`); await page.waitForSelector('.rx-hero');
ok(await page.$eval('.rx-hero .ph .ph-none', () => true).catch(() => false) && !(await page.$('.rx-hero .ph img')), 'no photo: the pot tile, no <img>');

// the import preview shows the photo for a Shortcut/bookmarklet payload
const payload = await I.encodePayload({ title: 'Preview Chicken', url: 'https://www.example-recipes.com/r', image: GOOD, lines: ['1 lb chicken thighs'], steps: ['## Oven', 'Roast it.'], servings: 4, times: {} });
await page.goto(`${URL_}#recipes/import/${payload}`);
await page.waitForSelector('.imp-preview, .rx-imp-preview, #rx-imp-steps-h', { timeout: 8000 }).catch(() => {});
await page.waitForFunction(() => { const i = document.querySelector('.ph img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 8000 }).catch(() => {});
ok(await page.$eval('.ph img', (i) => i.naturalWidth > 0).catch(() => false), 'import preview: the photo shows where the pot tile sat');
ok(/Steps · 1/.test(await page.textContent('#rx-imp-steps-h').catch(() => '')), 'import preview: steps counted without the heading');

// ---------- v0.4.5: the link box reads a page through the link-reader Worker (answered here; nothing leaves the machine) ----------
if (LINK_WORKER_ORIGIN) {
  const PAGE = readFileSync(join(REPO, 'test/fixtures/v044/wprm-sections-page.html'), 'utf8');
  const workerReqs = [];
  let mode = 'ok';
  await page.route('https://cdn.example-kitchen.com/**', (r) => r.abort());   // the fixture's photo: answered here, never fetched
  await page.route(`${LINK_WORKER_ORIGIN}/**`, (r) => {
    workerReqs.push({ url: r.request().url(), headers: r.request().headers() });
    const cors = { 'access-control-allow-origin': new URL(URL_).origin, 'access-control-expose-headers': 'X-Final-Url' };
    if (mode === 'blocked') return r.fulfill({ status: 403, contentType: 'application/json', headers: cors, body: '{"error":"blocked_ip"}' });
    return r.fulfill({ status: 200, contentType: 'text/plain; charset=utf-8', headers: { ...cors, 'x-final-url': 'https://www.example-kitchen.com/chicken/' }, body: PAGE });
  });
  const linkBox = async (link) => {
    await page.goto(`${URL_}#recipes`); await page.waitForTimeout(150);
    await page.goto(`${URL_}#recipes/import`); await page.waitForSelector('#rx-imp-link');
    await page.fill('#rx-imp-link', link); await page.click('#rx-imp-link-btn');
  };
  await linkBox('https://www.example-kitchen.com/chicken/#jump');
  await page.waitForSelector('#rx-imp-steps-h', { timeout: 8000 }).catch(() => {});
  ok(/Steps · 5/.test(await page.textContent('#rx-imp-steps-h').catch(() => '')), 'link box: the Worker\'s page becomes a preview (5 steps, headings not counted)');
  ok(/Simple Air Fryer Chicken/.test(await page.evaluate(() => `${document.body.innerText} ${[...document.querySelectorAll('input')].map((i) => i.value).join(' ')}`)), 'link box: title from the page\'s JSON-LD');
  const wq = workerReqs[0];
  ok(wq && new URL(wq.url).pathname === '/fetch' && new URL(wq.url).searchParams.get('url') === 'https://www.example-kitchen.com/chicken/', `link box: one GET to /fetch with the link, #fragment dropped (${wq?.url})`);
  ok(wq && !wq.headers.cookie && !wq.headers.referer, 'link box: no cookie or Referer sent to the Worker');
  ok(!(await page.$('.imp-handoff')), 'link box: no home-screen hand-off card for a fetched page');
  mode = 'blocked';
  await linkBox('https://www.example-kitchen.com/private');
  await page.waitForFunction(() => document.querySelector('#rx-imp-status')?.dataset.kind === 'error', null, { timeout: 8000 }).catch(() => {});
  ok(/can't be opened/.test(await page.textContent('#rx-imp-status').catch(() => '')), 'link box: a refused link says so, with the paste fallback');
  await ctx.setOffline(true);
  const before = workerReqs.length;
  await linkBox('https://www.example-kitchen.com/chicken/');
  await page.waitForFunction(() => document.querySelector('#rx-imp-status')?.dataset.kind === 'error', null, { timeout: 8000 }).catch(() => {});
  ok(/offline/i.test(await page.textContent('#rx-imp-status').catch(() => '')) && workerReqs.length === before, 'link box: offline -> "You\'re offline", no request');
  await ctx.setOffline(false);
  const blockedElsewhere = await page.evaluate(async () => { try { await fetch('https://example.org/'); return false; } catch { return true; } });
  ok(blockedElsewhere, 'CSP: any other origin is still refused for connections');
}
ok(photoReqs.every((u) => u.startsWith('https://cdn.example-recipes.com/') || u.startsWith('https://broken.example-recipes.com/')), 'the only outside requests are the photo addresses');
ok(errors.filter((e) => !e.includes('example.org')).length === 0, `no page errors (the deliberate example.org CSP refusal aside) ${errors.join('|').slice(0, 200)}`);
await browser.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
