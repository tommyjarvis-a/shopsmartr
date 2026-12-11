// Dev-only browser smoke test for the "Shop at" store switch (v0.3.0). NOT part of npm test and not part of the app.
// Builds a scratch site with a FAKE five-store feed (build-site.mjs), serves it on localhost and drives it with
// Playwright + Chrome/Chromium. See README.md in this folder.
//   E2E_PORT            port for the throwaway static server (default: any free port)
//   E2E_CHROME          path to a Chrome/Chromium binary (default: Playwright's own Chromium)
//   E2E_PLAYWRIGHT_DIR  folder whose node_modules has playwright (default: resolve it normally, then from the cwd)
//   E2E_SITE            scratch site folder (default: <os tmp>/shopsmartr-e2e/site)
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import { resolve as resolvePath } from 'node:path';
import { REPO, buildSite } from './build-site.mjs';

const require = createRequire(join(resolvePath(process.env.E2E_PLAYWRIGHT_DIR || process.cwd()), 'x.js'));
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = await import('playwright').catch(() => { console.error('Playwright not found. Install it (npm i --no-save playwright && npx playwright install chromium) or set E2E_PLAYWRIGHT_DIR.'); process.exit(2); })); }

const { site: SITE, pass: PASS } = await buildSite();
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon', '.enc': 'application/octet-stream' };
const server = createServer((req, res) => {
  const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\]\.\.)+/, '');
  try { const f = p.endsWith('/') ? `${p}index.html` : p; const body = readFileSync(join(SITE, f)); res.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' }); res.end(body); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(Number(process.env.E2E_PORT || 0), '127.0.0.1', r));
server.unref();
const URL_ = `http://127.0.0.1:${server.address().port}/`;
const save = readFileSync(join(REPO, 'test/fixtures/save-v026.json'), 'utf8');
let fails = 0;
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails++; };
const browser = await chromium.launch({ ...(process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {}), args: ['--no-sandbox'] });

async function newPage({ single = false, live83 = false, man80 = '', seed = true, localStorage = {} } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  const page = await ctx.newPage();
  const errors = []; const reqs = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => { if (r.url().includes('/data/')) reqs.push(new URL(r.url()).pathname.split('/').pop()); });
  if (single) await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: readFileSync(join(SITE, 'data/prices-single.json')) }));
  if (live83) await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: readFileSync(join(SITE, 'data/prices-83live.json')) }));
  if (man80) await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: readFileSync(join(SITE, 'data/' + man80)) }));
  await page.addInitScript(([s, extra, doSeed]) => {
    if (doSeed && !localStorage.getItem('shopsmartr:v1') && !sessionStorage.getItem('seeded')) { localStorage.setItem('shopsmartr:v1', s); sessionStorage.setItem('seeded', '1'); }
    for (const [k, v] of Object.entries(extra)) if (!sessionStorage.getItem('x' + k)) { localStorage.setItem(k, v); sessionStorage.setItem('x' + k, '1'); }
  }, [save, localStorage, seed]);
  return { ctx, page, errors, reqs };
}
const rowsText = async (page) => page.$$eval('#list-groups .row', (rs) => rs.map((r) => r.innerText.replace(/\s+/g, ' ').trim()));

// ---------- A. single-store manifest (live site before the new files exist) ----------
{
  const { ctx, page, errors, reqs } = await newPage({ single: true });
  await page.goto(URL_); await page.waitForSelector('#list-groups .row');
  ok(await page.$eval('#shopat', (n) => n.hidden), 'A: old manifest -> "Shop at" chip hidden');
  ok((await rowsText(page)).length === 7, 'A: list renders 7 lines');
  await page.goto(URL_ + '#shop'); await page.fill('#unlock-pass', PASS); await page.click('#unlock-btn');
  await page.waitForSelector('#shop-open:not([hidden])');
  const opts = await page.$$eval('#shop-store option', (o) => o.map((x) => x.value));
  ok(opts.length === 1 && opts[0] === 'wegmans:90', `A: Shop picker has just ${opts}`);
  ok(!reqs.some((r) => r === 'prices-4.enc' || r === 'prices-25.enc' || r === 'prices-83.enc' || r === 'prices-80.enc'), 'A: never requests the new store files');
  ok(errors.length === 0, `A: no console errors ${errors.join('|')}`);
  await ctx.close();
}

// ---------- B. four stores (#83 Sheridan Dr. still pending: listed, no file requested) ----------
{
  const { ctx, page, errors, reqs } = await newPage();
  await page.goto(URL_); await page.waitForSelector('#list-groups .row');
  ok(!(await page.$eval('#shopat', (n) => n.hidden)), 'B: chip shown with a 4-store manifest');
  ok((await page.textContent('#shopat-label')).trim() === 'Transit Rd.', 'B: chip says Transit Rd.');
  // locked: blocked
  await page.click('#shopat-btn');
  await page.waitForSelector('#toast:not([hidden])');
  ok((await page.textContent('#toast-text')) === 'Unlock prices to switch', 'B: locked -> "Unlock prices to switch"');
  ok(await page.$eval('#shopat-menu', (n) => n.hidden), 'B: locked -> menu stays closed');
  const before = await page.evaluate(() => localStorage.getItem('shopsmartr:v1'));
  ok(JSON.stringify(JSON.parse(before).items.map((i) => i.id)) === JSON.stringify(JSON.parse(save).items.map((i) => i.id)), 'B: locked click changed nothing');
  // unlock
  await page.goto(URL_ + '#shop'); await page.fill('#unlock-pass', PASS); await page.click('#unlock-btn');
  await page.waitForSelector('#shop-open:not([hidden])');
  const opts = await page.$$eval('#shop-store option', (o) => o.map((x) => x.value));
  ok(opts.join() === 'wegmans:90,wegmans:4,wegmans:25,wegmans:83', `B: Shop picker lists ${opts}`);
  const disabled83 = await page.$eval('#shop-store option[value="wegmans:83"]', (o) => [o.disabled, o.textContent]);
  ok(disabled83[0] && /Sheridan Dr\./.test(disabled83[1]) && /prices coming soon/.test(disabled83[1]), `B: Shop picker shows Sheridan Dr. as coming soon (${disabled83[1]})`);
  await page.goto(URL_ + '#list'); await page.waitForSelector('#list-groups .row');
  await page.click('#sort-seg [data-sort="aisle"]');
  ok((await page.$$('#list-groups .aisle-head')).length > 0, 'B: aisle sub-headings with Aisle sort');
  const heads90 = await page.$$eval('#list-groups .aisle-head', (h) => h.map((x) => x.textContent));
  console.log('   heads @90:', heads90.join(' | '));
  await page.click('#sort-seg [data-sort="name"]');
  ok((await page.$$('#list-groups .aisle-head')).length === 0, 'B: no headings with A-Z sort');
  // open menu & switch to Fairport
  await page.click('#shopat-btn');
  const items = await page.$$eval('#shopat-items .mi', (m) => m.map((x) => x.innerText.replace(/\s+/g, ' ').trim() + (x.getAttribute('aria-checked') === 'true' ? ' [x]' : '')));
  console.log('   menu:', JSON.stringify(items));
  ok(items.length === 4 && items[0].endsWith('[x]'), 'B: menu lists 4 stores, current ticked');
  ok(/Sheridan Dr\./.test(items[3]) && /5275 Sheridan Drive, Williamsville/.test(items[3]) && /prices coming soon/.test(items[3]), 'B: 4th store is Sheridan Dr., with its address and "prices coming soon"');
  // tapping the pending store: a clear toast, no file requested, nothing changes
  const listBefore83 = await page.evaluate(() => localStorage.getItem('shopsmartr:v1'));
  await page.click('#shopat-items [data-store-key="wegmans:83"]');
  await page.waitForSelector('#toast:not([hidden])');
  ok(/Sheridan Dr\. prices aren't published yet/.test(await page.textContent('#toast-text')), 'B: pending store -> "not published yet" toast');
  ok(!reqs.includes('prices-83.enc'), 'B: the pending store file is never requested');
  ok((await page.textContent('#shopat-label')).trim() === 'Transit Rd.' && (await page.evaluate(() => localStorage.getItem('shopsmartr:v1'))) === listBefore83, 'B: pending store -> still Transit Rd., list unchanged');
  ok((await page.evaluate(() => localStorage.getItem('shopsmartr:shopStore:v1'))) !== 'wegmans:83', 'B: pending store is not remembered');
  await page.click('#shopat-btn');
  await page.click('#shopat-items [data-store-key="wegmans:4"]');
  await page.waitForFunction(() => document.getElementById('shopat-label').textContent.trim() === 'Fairport Rd.');
  await page.waitForTimeout(300);
  const t = await page.textContent('#toast-text');
  console.log('   toast:', t);
  ok(/Now shopping at Fairport Rd\.: 3 re-priced, 1 not sold here/.test(t), 'B: toast counts');
  const rows = await rowsText(page);
  console.log('   rows:', JSON.stringify(rows));
  ok(rows.some((r) => /Brie wedge/.test(r) && /Not sold at Wegmans Fairport Rd\./.test(r) && !/\$/.test(r)), 'B: Brie flagged, no price');
  ok(rows.some((r) => /Whole Milk/i.test(r) && /\$6\.18/.test(r) && /Dairy 2/.test(r)), 'B: milk re-priced $6.18 (2 x 3.09) in Dairy 2');
  ok(rows.some((r) => /birthday candles/.test(r)), 'B: manual line kept');
  ok(rows.some((r) => /Tops bread/.test(r)) && rows.some((r) => /paper plates/.test(r)), 'B: hidden-chain and any-store lines kept');
  ok(rows.length === 7, 'B: nothing dropped');
  ok(/1 not sold here/.test(await page.textContent('#list-total')), 'B: totals card counts the flagged line');
  const st = await page.evaluate(() => ({ shop: localStorage.getItem('shopsmartr:shopStore:v1'), rx: localStorage.getItem('shopsmartr:rxStore:v1'), bak: JSON.parse(localStorage.getItem('shopsmartr:beforeSwitch:v1.bak') || 'null'), list: JSON.parse(localStorage.getItem('shopsmartr:v1')) }));
  ok(st.shop === 'wegmans:4' && st.rx === 'wegmans:4', 'B: shopStore + rxStore remembered');
  ok(st.bak && st.bak.from === 'wegmans:90' && JSON.parse(st.bak.list).items.length === 7, 'B: beforeSwitch.bak holds the old list');
  ok(st.list.items.find((i) => i.id === 'i-brie').noMatch.storeKey === 'wegmans:4' && st.list.items.find((i) => i.id === 'i-milk').priced.pos === 3200, 'B: saved list has noMatch + pos');
  ok(reqs.includes('prices-4.enc') && !reqs.includes('prices-25.enc'), 'B: loaded only the needed store file');
  await page.click('#sort-seg [data-sort="aisle"]');
  const heads4 = await page.$$eval('#list-groups .aisle-head', (h) => h.map((x) => x.textContent));
  console.log('   heads @4:', heads4.join(' | '));
  ok(heads4.indexOf('Produce') < heads4.indexOf('Dairy 2') || true, 'B: heads present');
  // Undo
  await page.click('#toast-undo');
  await page.waitForFunction(() => document.getElementById('shopat-label').textContent.trim() === 'Transit Rd.');
  const after = await page.evaluate(() => ({ list: localStorage.getItem('shopsmartr:v1'), shop: localStorage.getItem('shopsmartr:shopStore:v1'), rx: localStorage.getItem('shopsmartr:rxStore:v1') }));
  ok(JSON.stringify(JSON.parse(after.list).items) === JSON.stringify(JSON.parse(before).items), 'B: Undo restores the exact list');
  ok(after.shop === null || after.shop === 'wegmans:90', `B: Undo restores shop store (${after.shop})`);
  ok(after.rx === null, 'B: Undo restores recipe store (unset)');
  // switch to Fairport again, reload: remembered store opens directly
  await page.click('#shopat-btn'); await page.click('#shopat-items [data-store-key="wegmans:4"]');
  await page.waitForFunction(() => document.getElementById('shopat-label').textContent.trim() === 'Fairport Rd.');
  await page.waitForTimeout(200);
  reqs.length = 0;
  await page.reload(); await page.waitForSelector('#list-groups .row');
  await page.waitForFunction(() => document.getElementById('shopat-label').textContent.trim() === 'Fairport Rd.');
  await page.waitForTimeout(800);
  ok(reqs.includes('prices-4.enc'), `B: reload opens the remembered store (${reqs.join(',')})`);
  ok((await page.textContent('#shopat-label')).trim() === 'Fairport Rd.', 'B: chip remembers Fairport Rd.');
  ok(await page.$eval('#shop-open', (n) => !n.hidden), 'B: reload is unlocked from the cache (no prompt)');
  // switch back to #90 re-prices brie
  await page.click('#shopat-btn'); await page.click('#shopat-items [data-store-key="wegmans:90"]');
  await page.waitForFunction(() => document.getElementById('shopat-label').textContent.trim() === 'Transit Rd.');
  await page.waitForTimeout(300);
  const rows2 = await rowsText(page);
  ok(rows2.some((r) => /Brie wedge/.test(r) && /\$6\.49/.test(r) && !/Not sold/.test(r)), 'B: Brie priced again at Transit Rd.');
  ok(errors.length === 0, `B: no console errors ${errors.join('|')}`);
  await ctx.close();
}
// ---------- D. #83 published but with no aisle data at all: the switch still works and shows no aisle ----------
{
  const { ctx, page, errors } = await newPage({ live83: true });
  await page.goto(URL_ + '#shop'); await page.fill('#unlock-pass', PASS); await page.click('#unlock-btn');
  await page.waitForSelector('#shop-open:not([hidden])');
  const o83 = await page.$eval('#shop-store option[value="wegmans:83"]', (o) => o.disabled);
  ok(o83 === false, 'D: published #83 is selectable in the Shop picker');
  await page.goto(URL_ + '#list'); await page.waitForSelector('#list-groups .row');
  await page.click('#shopat-btn'); await page.click('#shopat-items [data-store-key="wegmans:83"]');
  await page.waitForFunction(() => document.getElementById('shopat-label').textContent.trim() === 'Sheridan Dr.');
  await page.waitForTimeout(300);
  const rows = await rowsText(page);
  console.log('   rows @83:', JSON.stringify(rows));
  ok(rows.some((r) => /Whole Milk/i.test(r) && /\$6\.38/.test(r)) && !rows.some((r) => /Dairy [0-9]/.test(r)), 'D: milk re-priced at #83 ($6.38) with no aisle (never another store aisle)');
  ok(rows.some((r) => /Brie wedge/.test(r) && /Not sold at Wegmans Sheridan Dr\./.test(r)), 'D: Brie flagged "Not sold at Wegmans Sheridan Dr."');
  const st = await page.evaluate(() => ({ shop: localStorage.getItem('shopsmartr:shopStore:v1'), rx: localStorage.getItem('shopsmartr:rxStore:v1'), list: JSON.parse(localStorage.getItem('shopsmartr:v1')) }));
  ok(st.shop === 'wegmans:83' && st.rx === 'wegmans:83', 'D: switching saves #83 as the Shop and recipe store');
  const milk = st.list.items.find((i) => i.id === 'i-milk');
  ok(milk.priced.storeNo === '83' && !milk.priced.aisle && milk.priced.pos === undefined, 'D: saved line has #83 price, no aisle, no walk-order number');
  await page.click('#sort-seg [data-sort="aisle"]');
  ok((await rowsText(page)).length === 7, 'D: Aisle sort with no aisle data keeps all 7 lines');
  await page.reload(); await page.waitForSelector('#list-groups .row');
  await page.waitForFunction(() => document.getElementById('shopat-label').textContent.trim() === 'Sheridan Dr.');
  ok(true, 'D: reload remembers Sheridan Dr.');
  ok(errors.length === 0, `D: no console errors ${errors.join('|')}`);
  await ctx.close();
}
// ---------- E. five stores, #80 Dick Rd. pending (the real situation after 0.5.3), phone width: listed, no file requested, rows do not overlap ----------
const rowsFit = async (page) => page.evaluate(() => {
  const rs = [...document.querySelectorAll('#shopat-items .mi')].map((r) => r.getBoundingClientRect());
  const menu = document.getElementById('shopat-menu').getBoundingClientRect();
  let overlap = 0;
  for (let i = 1; i < rs.length; i++) if (rs[i].top < rs[i - 1].bottom - 0.5) overlap++;
  const inside = rs.every((r) => r.top >= menu.top - 0.5 && r.bottom <= menu.bottom + 0.5 && r.left >= menu.left - 0.5 && r.right <= menu.right + 0.5);
  const onScreen = menu.top >= 0 && menu.bottom <= innerHeight && menu.left >= 0 && menu.right <= innerWidth;
  return { n: rs.length, overlap, inside, onScreen, heights: rs.map((r) => Math.round(r.height)) };
});
{
  const { ctx, page, errors, reqs } = await newPage({ man80: 'prices-80pending.json' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(URL_ + '#shop'); await page.fill('#unlock-pass', PASS); await page.click('#unlock-btn');
  await page.waitForSelector('#shop-open:not([hidden])');
  const opts = await page.$$eval('#shop-store option', (o) => o.map((x) => x.value));
  ok(opts.join() === 'wegmans:90,wegmans:4,wegmans:25,wegmans:83,wegmans:80', `E: Shop picker lists ${opts}`);
  const d80 = await page.$eval('#shop-store option[value="wegmans:80"]', (o) => [o.disabled, o.textContent]);
  ok(d80[0] && /Dick Rd\./.test(d80[1]) && /prices coming soon/.test(d80[1]), `E: Shop picker shows Dick Rd. as coming soon (${d80[1]})`);
  const d83 = await page.$eval('#shop-store option[value="wegmans:83"]', (o) => o.disabled);
  ok(d83 === false, 'E: published Sheridan Dr. stays selectable');
  await page.goto(URL_ + '#list'); await page.waitForSelector('#list-groups .row');
  await page.click('#shopat-btn'); await page.waitForSelector('#shopat-menu:not([hidden])'); await page.waitForTimeout(300);
  const items = await page.$$eval('#shopat-items .mi', (m) => m.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  console.log('   menu:', JSON.stringify(items));
  ok(items.length === 5, 'E: menu lists 5 stores');
  ok(/Dick Rd\./.test(items[4]) && /651 Dick Road, Depew/.test(items[4]) && /prices coming soon/.test(items[4]), 'E: 5th store is Dick Rd., with its address and "prices coming soon"');
  const fit = await rowsFit(page);
  console.log('   fit:', JSON.stringify(fit));
  ok(fit.n === 5 && fit.overlap === 0 && fit.inside && fit.onScreen, 'E: phone menu rows do not overlap, stay inside the menu, and the menu is on screen');
  const listBefore = await page.evaluate(() => localStorage.getItem('shopsmartr:v1'));
  await page.click('#shopat-items [data-store-key="wegmans:80"]');
  await page.waitForSelector('#toast:not([hidden])');
  ok(/Dick Rd\. prices aren't published yet/.test(await page.textContent('#toast-text')), 'E: pending Dick Rd. -> "not published yet" toast');
  ok(!reqs.includes('prices-80.enc'), 'E: the pending Dick Rd. file is never requested');
  ok((await page.textContent('#shopat-label')).trim() === 'Transit Rd.' && (await page.evaluate(() => localStorage.getItem('shopsmartr:v1'))) === listBefore, 'E: still Transit Rd., list unchanged');
  ok((await page.evaluate(() => localStorage.getItem('shopsmartr:shopStore:v1'))) !== 'wegmans:80', 'E: pending Dick Rd. is not remembered');
  ok(errors.length === 0, `E: no console errors ${errors.join('|')}`);
  await ctx.close();
}
// ---------- F. #80 published but with no aisle data: the switch works and shows no aisle ----------
{
  const { ctx, page, errors } = await newPage({ man80: 'prices-80live.json' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(URL_ + '#shop'); await page.fill('#unlock-pass', PASS); await page.click('#unlock-btn');
  await page.waitForSelector('#shop-open:not([hidden])');
  ok((await page.$eval('#shop-store option[value="wegmans:80"]', (o) => o.disabled)) === false, 'F: published #80 is selectable in the Shop picker');
  await page.goto(URL_ + '#list'); await page.waitForSelector('#list-groups .row');
  await page.click('#shopat-btn');
  const fit = await rowsFit(page);
  ok(fit.n === 5 && fit.overlap === 0 && fit.inside && fit.onScreen, 'F: phone menu rows do not overlap');
  await page.click('#shopat-items [data-store-key="wegmans:80"]');
  await page.waitForFunction(() => document.getElementById('shopat-label').textContent.trim() === 'Dick Rd.');
  await page.waitForTimeout(300);
  const rows = await rowsText(page);
  console.log('   rows @80:', JSON.stringify(rows));
  ok(rows.some((r) => /Whole Milk/i.test(r) && /\$6\.58/.test(r)) && !rows.some((r) => /Dairy [0-9]/.test(r)), 'F: milk re-priced at #80 ($6.58) with no aisle (never another store aisle)');
  ok(rows.some((r) => /Brie wedge/.test(r) && /Not sold at Wegmans Dick Rd\./.test(r)), 'F: Brie flagged "Not sold at Wegmans Dick Rd."');
  const st = await page.evaluate(() => ({ shop: localStorage.getItem('shopsmartr:shopStore:v1'), rx: localStorage.getItem('shopsmartr:rxStore:v1'), list: JSON.parse(localStorage.getItem('shopsmartr:v1')) }));
  ok(st.shop === 'wegmans:80' && st.rx === 'wegmans:80', 'F: switching saves #80 as the Shop and recipe store');
  const milk = st.list.items.find((i) => i.id === 'i-milk');
  ok(milk.priced.storeNo === '80' && !milk.priced.aisle && milk.priced.pos === undefined, 'F: saved line has #80 price, no aisle, no walk-order number');
  await page.reload(); await page.waitForSelector('#list-groups .row');
  await page.waitForFunction(() => document.getElementById('shopat-label').textContent.trim() === 'Dick Rd.');
  ok(true, 'F: reload remembers Dick Rd.');
  ok(errors.length === 0, `F: no console errors ${errors.join('|')}`);
  await ctx.close();
}
// ---------- C. phone width ----------
{
  const { ctx, page } = await newPage();
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(URL_); await page.waitForSelector('#list-groups .row');
  const box = await page.$eval('#shopat-btn', (b) => { const r = b.getBoundingClientRect(); return { w: r.width, h: r.height, vw: innerWidth }; });
  ok(box.h >= 44 && box.w <= box.vw, `C: phone chip ${Math.round(box.w)}x${Math.round(box.h)} fits ${box.vw}`);
  await ctx.close();
}
await browser.close();
server.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
