// Dev-only browser test for barcode scan (v0.4.0). NOT part of npm test and not part of the app.
// Chrome's fake camera (--use-fake-device-for-media-stream + --use-file-for-fake-video-capture) shows a generated
// barcode picture; the price feed is the FAKE three-store feed from build-site.mjs. See README.md in this folder.
// Same environment variables as smoke.mjs (E2E_PORT, E2E_CHROME, E2E_PLAYWRIGHT_DIR, E2E_SITE).
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname, normalize, resolve as resolvePath } from 'node:path';
import { REPO, buildSite, CODES } from './build-site.mjs';
import { barcodeY4M, blankY4M } from './barcode-video.mjs';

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
const TMP = mkdtempSync(join(tmpdir(), 'shopsmartr-e2e-scan-'));
const PROFILE = join(TMP, 'profile');   // one browser profile for the whole run, so the list and the unlock carry over
const save = JSON.parse(readFileSync(join(REPO, 'test/fixtures/save-v026.json'), 'utf8'));
save.items.splice(3, 0, { id: 'i-pasta', name: 'pasta', qty: 3, unit: '', notes: 'penne', storeId: '', checked: false });
let fails = 0;
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails++; };

/** Opens the app in Chrome whose (fake) camera shows `code`; `native` fakes a BarcodeDetector instead. */
async function open(code, type = 'upca', { width = 1100, height = 900, native = null, blank = false } = {}) {
  const video = blank ? blankY4M(join(TMP, 'blank.y4m')) : barcodeY4M(join(TMP, `${code}.y4m`), code, type);
  const ctx = await chromium.launchPersistentContext(PROFILE, {
    ...(process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {}),
    args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${video}`],
    viewport: { width, height }, permissions: ['camera'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(([s, nat]) => {
    if (!localStorage.getItem('shopsmartr:v1')) localStorage.setItem('shopsmartr:v1', s);
    if (nat) {
      window.BarcodeDetector = class { static async getSupportedFormats() { return ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'qr_code']; }
        constructor(o) { window.__nativeFormats = o.formats; } async detect() { window.__nativeUsed = true; return [{ rawValue: nat, format: 'upc_a' }]; } };
    }
  }, [JSON.stringify(save), native]);
  await page.goto(URL_); await page.waitForSelector('#list-groups .row');
  return { ctx, page, errors };
}
const list = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('shopsmartr:v1')).items);
const toast = async (page, re) => { await page.waitForFunction((src) => new RegExp(src).test(document.getElementById('toast-text')?.textContent || '') && !document.getElementById('toast').hidden, re.source, { timeout: 15000 }); return page.textContent('#toast-text'); };
async function scan(page, button = '#scan-btn') {
  await page.click(button);
  await page.waitForSelector('#scan-sheet[open]');
  await page.waitForFunction(() => !document.getElementById('scan-sheet').open, null, { timeout: 15000 });
}
const upc = (g) => g.slice(2);   // the 12 digits printed under a UPC-A
async function liveScan(page, button = '#scan-btn') {
  await page.click(button);
  await page.waitForSelector('#scan-sheet[open]');
  await page.waitForFunction(() => {
    const t = document.getElementById('scan-video')?.srcObject?.getVideoTracks?.()[0];
    if (!t || t.readyState !== 'live') return false;
    window.__scanTrack = t;
    return true;
  }, null, { timeout: 15000 });
}
const trackState = (page) => page.evaluate(() => window.__scanTrack?.readyState ?? null);

// ---------- 1. locked ----------
{
  const { ctx, page, errors } = await open(upc(CODES.milk));
  ok(await page.isVisible('#scan-btn'), '1: Scan button next to Add (desktop)');
  ok(!(await page.isVisible('#scan-fab')), '1: phone pill hidden on desktop');
  await page.click('#scan-btn');
  ok((await toast(page, /Unlock prices to scan/)) === 'Unlock prices to scan', '1: locked -> "Unlock prices to scan"');
  ok(!(await page.$eval('#scan-sheet', (d) => d.open)), '1: camera not opened while locked');
  await page.waitForSelector('#unlock-pass'); await page.fill('#unlock-pass', PASS); await page.click('#unlock-btn');
  await page.waitForSelector('#shop-open:not([hidden])');
  ok(errors.length === 0, `1: no console errors ${errors.join('|')}`);
  await ctx.close();
}
// ---------- 2. exact match bumps the quantity (ZXing path, UPC-A) ----------
{
  const { ctx, page, errors } = await open(upc(CODES.milk));
  await page.click('#scan-btn'); await page.waitForSelector('#scan-sheet[open]');
  ok(await page.$eval('#scan-torch', (b) => b.hidden), '2: no Light button (fake camera has no torch)');
  await page.waitForFunction(() => !document.getElementById('scan-sheet').open, null, { timeout: 15000 });
  const t = await toast(page, /now 3/);
  ok(/Whole Milk: now 3/.test(t), `2: milk bumped, no prompt (${t})`);
  ok(!(await page.$eval('#confirm-dlg', (d) => d.open)), '2: no question asked');
  const it = (await list(page)).find((i) => i.id === 'i-milk');
  ok(it.qty === 3 && (await list(page)).length === 8, '2: same line, qty 2 -> 3, nothing added');
  ok(await page.evaluate(() => !document.querySelector('video')?.srcObject), '2: camera released after the read');
  ok(errors.length === 0, `2: no console errors ${errors.join('|')}`);
  await ctx.close();
}
// ---------- 3. replace prompt for a typed line, Replace + Undo ----------
{
  const { ctx, page, errors } = await open(upc(CODES.pasta));
  await scan(page);
  await page.waitForSelector('#confirm-dlg[open]');
  const title = (await page.textContent('#confirm-dlg [id$="title"], #confirm-dlg h2')).trim();
  ok(title === "Replace 'pasta' with 'Pasta penne'?", `3: asks "${title}"`);
  const btns = await page.$$eval('#confirm-dlg button', (b) => b.filter((x) => x.offsetParent).map((x) => x.textContent.trim()));
  ok(btns.includes('Replace') && btns.includes('Add separately'), `3: buttons ${btns.join(', ')}`);
  await page.click('#confirm-dlg button:has-text("Replace")');
  await toast(page, /Replaced pasta with Pasta penne/);
  let items = await list(page);
  const i = items.findIndex((x) => x.id === 'i-pasta');
  ok(i === 3 && items[i].name === 'Pasta penne' && items[i].qty === 3 && items[i].notes === 'penne' && items[i].priced?.sku === '70001', '3: replaced in place, qty and notes kept, priced');
  await page.click('#toast-undo');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('shopsmartr:v1')).items.some((x) => x.name === 'pasta'));
  items = await list(page);
  ok(items[3].id === 'i-pasta' && items[3].name === 'pasta' && !items[3].priced, '3: Undo puts "pasta" back');
  ok(errors.length === 0, `3: no console errors ${errors.join('|')}`);
  await ctx.close();
}
// ---------- 4. sold only at another store -> "Not sold at" ----------
{
  const { ctx, page, errors } = await open(upc(CODES.roses));
  await scan(page);
  const t = await toast(page, /Not sold at/);
  ok(/Roses: Not sold at Wegmans Transit Rd\./.test(t), `4: ${t}`);
  const r = (await list(page)).find((x) => x.name === 'Roses');
  ok(r && r.noMatch?.storeKey === 'wegmans:90' && r.noMatch.sku === '70002' && !r.priced, '4: added flagged, no price');
  const row = await page.$$eval('#list-groups .row', (rs) => rs.map((x) => x.innerText).find((x) => /Roses/.test(x)) || '');
  ok(/Not sold at Wegmans Transit Rd\./.test(row), '4: row shows the flag');
  ok(errors.length === 0, `4: no console errors ${errors.join('|')}`);
  await ctx.close();
}
// ---------- 5. unknown code ----------
{
  const { ctx, page, errors } = await open(upc(CODES.unknown));
  const n = (await list(page)).length;
  await scan(page);
  await page.waitForSelector('#confirm-dlg[open]');
  ok(/Not in Wegmans' online catalog/.test(await page.textContent('#confirm-dlg')), '5: "Not in Wegmans\' online catalog"');
  await page.click('#confirm-dlg button:has-text("Type a name")');
  await page.waitForFunction(() => document.activeElement?.id === 'quick-name');
  ok(true, '5: Type a name focuses the normal item box');
  ok((await list(page)).length === n, '5: nothing added');
  ok(errors.length === 0, `5: no console errors ${errors.join('|')}`);
  await ctx.close();
}
// ---------- 6. UPC-E (expanded to the stored UPC-A) ----------
{
  const { ctx, page, errors } = await open('04252614', 'upce');
  const before = (await list(page)).filter((x) => x.priced?.sku === '31111').reduce((a, x) => a + x.qty, 0);
  await scan(page);
  await toast(page, /Orange juice/);
  const after = (await list(page)).filter((x) => x.priced?.sku === '31111').reduce((a, x) => a + x.qty, 0);
  ok(after === before + 1, `6: UPC-E label adds Orange juice (${before} -> ${after})`);
  ok(errors.length === 0, `6: no console errors ${errors.join('|')}`);
  await ctx.close();
}
// ---------- 7. phone: native BarcodeDetector path, Scan pill beside "Add item", second code of a product ----------
{
  const { ctx, page, errors } = await open(upc(CODES.unknown), 'upca', { width: 390, height: 800, native: upc(CODES.milk2) });
  ok(!(await page.isVisible('#scan-btn')) && await page.isVisible('#scan-fab'), '7: phone shows the Scan pill, not the desktop button');
  const [a, s] = await Promise.all(['#fab', '#scan-fab'].map((q) => page.$eval(q, (b) => { const r = b.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, h: r.height }; })));
  ok(s.r <= a.l && s.l >= 0 && Math.abs(s.t - a.t) < 8, `7: pill sits left of Add item (${Math.round(s.l)}-${Math.round(s.r)} | ${Math.round(a.l)}-${Math.round(a.r)})`);
  ok(s.h >= 44, `7: pill is ${Math.round(s.h)} px tall`);
  await page.screenshot({ path: join(TMP, 'phone.png') });
  await scan(page, '#scan-fab');
  const t = await toast(page, /now 4/);
  ok(await page.evaluate(() => window.__nativeUsed === true), '7: used the browser\'s BarcodeDetector');
  ok(/Whole Milk: now 4/.test(t), `7: the product's second code finds it (${t})`);
  ok(errors.length === 0, `7: no console errors ${errors.join('|')}`);
  await ctx.close();
}
// ---------- 8. Fairport Rd. (#4 file has only `upc`): Brie isn't sold there ----------
{
  const { ctx, page, errors } = await open(upc(CODES.brie));
  await page.click('#shopat-btn'); await page.click('#shopat-items [data-store-key="wegmans:4"]');
  await page.waitForFunction(() => document.getElementById('shopat-label').textContent.trim() === 'Fairport Rd.');
  await page.waitForTimeout(400);
  const n = (await list(page)).length;
  await scan(page);
  const t = await toast(page, /Brie wedge/);
  ok(/Brie wedge: now 2/.test(t), `8: Brie already flagged at Fairport -> its line is bumped (${t})`);
  ok((await list(page)).length === n, '8: no duplicate line');
  await page.screenshot({ path: join(TMP, 'desktop.png') });
  ok(errors.length === 0, `8: no console errors ${errors.join('|')}`);
  await ctx.close();
}
// ---------- 9. M12: a hash change ends the camera track and closes the sheet; Scan can reopen ----------
{
  const { ctx, page, errors } = await open(upc(CODES.milk), 'upca', { blank: true });
  await page.goto(URL_ + '#list'); await page.waitForSelector('#scan-btn:not([hidden])');
  await liveScan(page);
  ok((await trackState(page)) === 'live', '9: camera track is live while the sheet is open');
  await page.evaluate(() => { location.hash = '#shop'; });
  await page.waitForFunction(() => window.__scanTrack.readyState === 'ended' && !document.getElementById('scan-sheet').open, null, { timeout: 8000 });
  ok((await trackState(page)) === 'ended', '9: hashchange ends the camera track (readyState ended)');
  ok(!(await page.$eval('#scan-sheet', (d) => d.open)), '9: scan sheet closed after hashchange');
  await page.evaluate(() => { location.hash = '#list'; });
  await page.waitForSelector('#scan-btn:not([hidden])');
  await liveScan(page);
  ok((await trackState(page)) === 'live', '9: reopening Scan after a hash change starts a fresh live track');
  ok(errors.length === 0, `9: no console errors ${errors.join('|')}`);
  await ctx.close();
}
// ---------- 10. M12: a hidden document ends the camera track; Scan can reopen ----------
{
  const { ctx, page, errors } = await open(upc(CODES.milk), 'upca', { blank: true });
  await page.goto(URL_ + '#list'); await page.waitForSelector('#scan-btn:not([hidden])');
  await liveScan(page);
  ok((await trackState(page)) === 'live', '10: camera track is live while the sheet is open');
  await page.evaluate(() => {
    window.__hidden = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(() => window.__scanTrack.readyState === 'ended' && !document.getElementById('scan-sheet').open, null, { timeout: 8000 });
  ok((await trackState(page)) === 'ended', '10: visibility hidden ends the camera track (readyState ended)');
  ok(!(await page.$eval('#scan-sheet', (d) => d.open)), '10: scan sheet closed after hide');
  await page.evaluate(() => { window.__hidden = false; delete document.hidden; });
  await liveScan(page);
  ok((await trackState(page)) === 'live', '10: reopening Scan after hide starts a fresh live track');
  ok(errors.length === 0, `10: no console errors ${errors.join('|')}`);
  await ctx.close();
}
// ---------- 11. exact scan of a checked-off line: uncheck + bump, Undo restores both ----------
{
  const { ctx, page, errors } = await open(upc(CODES.milk));
  await page.evaluate(() => {
    localStorage.setItem('shopsmartr:shopStore:v1', 'wegmans:90');
    const st = JSON.parse(localStorage.getItem('shopsmartr:v1'));
    for (const i of st.items) {
      if (i.priced?.sku === '94427') { i.checked = true; i.qty = 2; i.storeId = 'wegmans-90'; if (i.priced) i.priced.storeNo = '90'; }
    }
    localStorage.setItem('shopsmartr:v1', JSON.stringify(st));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.goto(URL_ + '#list'); await page.waitForSelector('#scan-btn:not([hidden])');
  await page.waitForFunction(() => {
    const i = JSON.parse(localStorage.getItem('shopsmartr:v1')).items.find((x) => x.priced?.sku === '94427');
    return i && i.checked === true && i.qty === 2;
  });
  await page.waitForFunction(() => (document.getElementById('shopat-label')?.textContent || '').trim() === 'Transit Rd.');
  await scan(page);
  const t = await toast(page, /Unchecked/);
  ok(/Unchecked Whole Milk, qty 3/.test(t), `11: toast is "Unchecked Whole Milk, qty 3" (${t})`);
  const after = (await list(page)).find((i) => i.priced?.sku === '94427');
  ok(after.qty === 3 && after.checked === false, `11: unchecked and qty 2 -> 3 (qty ${after.qty}, checked ${after.checked})`);
  await page.click('#toast-undo');
  await page.waitForFunction(() => {
    const i = JSON.parse(localStorage.getItem('shopsmartr:v1')).items.find((x) => x.priced?.sku === '94427');
    return i && i.qty === 2 && i.checked === true;
  });
  const back = (await list(page)).find((i) => i.priced?.sku === '94427');
  ok(back.qty === 2 && back.checked === true, '11: Undo restores checked state and qty 2');
  ok(errors.length === 0, `11: no console errors ${errors.join('|')}`);
  await ctx.close();
}
server.close();
console.log(`screenshots in ${TMP}`);
if (!process.env.E2E_KEEP) rmSync(PROFILE, { recursive: true, force: true });
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
