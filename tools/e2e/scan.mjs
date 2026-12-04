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
    // v0.4.2 lock feedback spies: count vibrate calls and ding oscillators (the real Web Audio still runs).
    window.__vib = []; navigator.vibrate = (ms) => { window.__vib.push(ms); return true; };
    window.__osc = 0;
    const RealAC = window.AudioContext;
    if (RealAC) window.AudioContext = class extends RealAC { createOscillator() { window.__osc += 1; return super.createOscillator(); } };
    if (nat) {
      window.__nativeSeq = Array.isArray(nat) ? nat.slice() : [nat];
      window.__nativeI = 0;
      window.BarcodeDetector = class { static async getSupportedFormats() { return ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'qr_code']; }
        constructor(o) { window.__nativeFormats = o.formats; }
        async detect(src) {
          window.__nativeUsed = true; window.__nativeCalls = (window.__nativeCalls || 0) + 1;
          window.__nativeSrc = src instanceof HTMLCanvasElement ? [src.width, src.height] : String(src);
          const v = window.__nativeSeq[Math.min(window.__nativeI, window.__nativeSeq.length - 1)];
          return v ? [{ rawValue: v, format: 'upc_a' }] : [];
        } };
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
const guide = (page) => page.$eval('#scan-sheet .scan-guide', (g) => g.dataset.state || 'red');
const hint = (page) => page.textContent('#scan-hint');
const sheetOpen = (page) => page.$eval('#scan-sheet', (d) => d.open);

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
  await page.waitForFunction(() => document.querySelector('#scan-sheet .scan-guide').dataset.state === 'green', null, { timeout: 15000 });
  const greenAt = Date.now();
  ok(/^Found Whole Milk$/.test(await hint(page)), `2: green says "${await hint(page)}"`);
  await page.waitForTimeout(2000);
  ok(await sheetOpen(page) && (await guide(page)) === 'green', '2: still open and green 2 s after the lock (no auto-dismiss on first read)');
  await page.waitForFunction(() => !document.getElementById('scan-sheet').open, null, { timeout: 5000 });
  const took = Date.now() - greenAt;
  ok(took >= 2500 && took <= 4500, `2: auto-accepted about 3 s after green (${took} ms)`);
  const fb = await page.evaluate(() => ({ vib: window.__vib, osc: window.__osc }));
  ok(fb.vib.length === 1 && fb.vib[0] === 50 && fb.osc === 1, `2: one vibrate(50) and one ding per lock (${JSON.stringify(fb)})`);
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
  await page.click('#scan-btn'); await page.waitForSelector('#scan-sheet[open]');
  await page.waitForFunction(() => document.querySelector('#scan-sheet .scan-guide').dataset.state === 'green', null, { timeout: 15000 });
  const tapAt = Date.now();
  await page.click('#scan-sheet .scan-view');
  await page.waitForFunction(() => !document.getElementById('scan-sheet').open, null, { timeout: 2000 });
  ok(Date.now() - tapAt < 1500, `3: tapping the green camera view accepts at once (${Date.now() - tapAt} ms)`);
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
// ---------- 5. unknown code: orange, stays open, adds nothing; Close ends the camera ----------
{
  const { ctx, page, errors } = await open(upc(CODES.unknown));
  const n = (await list(page)).length;
  await liveScan(page);
  await page.waitForFunction(() => document.querySelector('#scan-sheet .scan-guide').dataset.state === 'orange', null, { timeout: 20000 });
  const h = await hint(page);
  ok(h === "Not in the online catalog. Close and type a name", `5: orange hint "${h}"`);
  await page.waitForTimeout(4000);
  ok(await sheetOpen(page) && (await guide(page)) === 'orange', '5: still open and orange 4 s later (no auto-dismiss)');
  ok(!(await page.$eval('#confirm-dlg', (d) => d.open)), '5: no not-found dialog');
  ok((await list(page)).length === n, '5: nothing added');
  ok(await page.evaluate(() => window.__vib.length === 0 && window.__osc === 0), '5: no buzz or ding without a green lock');
  await page.click('#scan-sheet [data-close]');
  await page.waitForFunction(() => window.__scanTrack.readyState === 'ended', null, { timeout: 5000 });
  ok(!(await sheetOpen(page)) && (await trackState(page)) === 'ended', '5: Close ends the camera track');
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
  const nat = await page.evaluate(() => ({ calls: window.__nativeCalls, src: window.__nativeSrc }));
  ok(nat.calls >= 2, `7: native path needed 2+ identical reads before accepting (${nat.calls} reads)`);
  ok(Array.isArray(nat.src) && nat.src[0] === 512 && nat.src[1] === 192, `7: BarcodeDetector reads only the guide box (canvas ${JSON.stringify(nat.src)} of a 640x480 frame)`);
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
// ---------- 12. Recent scans in the empty add field (desktop bar and phone sheet), not on Shop search ----------
{
  const { ctx, page, errors } = await open(upc(CODES.milk), 'upca', { blank: true });
  await page.goto(URL_ + '#list'); await page.waitForSelector('#scan-btn:not([hidden])');
  const hist = await page.evaluate(() => JSON.parse(localStorage.getItem('shopsmartr:scanHistory:v1') || '[]'));
  ok(hist.length >= 4 && hist.every((e) => /^\d{14}$/.test(e.gtin) && typeof e.at === 'number'), `12: history holds verified scans as {gtin, at} (${hist.length})`);
  ok(new Set(hist.map((e) => e.gtin)).size === hist.length, '12: history deduped by GTIN');
  ok(!hist.some((e) => e.gtin === CODES.unknown), '12: the unknown code was never remembered');
  await page.fill('#quick-name', ''); await page.focus('#quick-name');
  await page.waitForSelector('#quick-sug:not([hidden])', { timeout: 3000 });
  const names = await page.$$eval('#quick-sug [role="option"] [data-name]', (n) => n.map((x) => x.textContent));
  ok(names[0] === 'Whole Milk' && names.includes('Pasta penne') && names.includes('Orange juice') && !names.includes('Roses') && names.length <= 10,
    `12: recents, newest first, only what the open store sells (${names.join(' | ')})`);
  await page.type('#quick-name', 'pen');
  await page.waitForTimeout(400);
  const typed = await page.$$eval('#quick-sug [role="option"]', (n) => n.map((x) => x.textContent));
  ok(typed.some((t) => /without price/.test(t)), '12: typing goes back to normal suggestions');
  await page.fill('#quick-name', ''); await page.waitForTimeout(400);
  ok(await page.isVisible('#quick-sug'), '12: clearing the field shows recents again');
  const before = (await list(page)).filter((i) => i.priced?.sku === '70001').length;
  await page.click('#quick-sug [role="option"]:has-text("Pasta penne")');
  await toast(page, /Pasta penne/);
  const after = (await list(page)).filter((i) => i.priced?.sku === '70001');
  ok(after.length >= 1 && after.length >= before, '12: picking a recent adds it priced (same onPick/addPriced)');
  await page.goto(URL_ + '#shop'); await page.waitForSelector('#shop-q');
  await page.fill('#shop-q', ''); await page.focus('#shop-q'); await page.waitForTimeout(300);
  ok(!(await page.isVisible('#quick-sug')) && !(await page.isVisible('#sheet-sug')), '12: no recents on Shop search');
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(URL_ + '#list'); await page.waitForSelector('#fab');
  await page.click('#fab'); await page.waitForSelector('#item-sheet[open]');
  await page.fill('#f-name', ''); await page.focus('#f-name');
  await page.waitForSelector('#sheet-sug:not([hidden])', { timeout: 3000 });
  const n2 = await page.$$eval('#sheet-sug [role="option"]', (n) => n.length);
  ok(n2 >= 3 && n2 <= 10, `12: phone add sheet shows recents too (${n2})`);
  ok(errors.length === 0, `12: no console errors ${errors.join('|')}`);
  await ctx.close();
}

// ---------- 13. L63: a checked similar (non-exact) line gets the Replace prompt; Replace unchecks ----------
{
  const { ctx, page, errors } = await open(upc(CODES.pasta));
  await page.evaluate(() => {
    localStorage.setItem('shopsmartr:shopStore:v1', 'wegmans:90');
    const st = JSON.parse(localStorage.getItem('shopsmartr:v1'));
    // drop any priced Pasta penne added earlier (recents pick) so the scan is not an exact bump
    st.items = st.items.filter((i) => i.id === 'i-pasta' || i.priced?.sku !== '70001');
    let pasta = st.items.find((i) => i.id === 'i-pasta');
    if (!pasta) { pasta = { id: 'i-pasta', name: 'pasta', qty: 3, unit: '', notes: 'penne', storeId: '', checked: true }; st.items.push(pasta); }
    pasta.checked = true; pasta.name = 'pasta'; pasta.qty = 3; pasta.notes = 'penne'; pasta.unit = pasta.unit || '';
    delete pasta.priced; delete pasta.noMatch;
    localStorage.setItem('shopsmartr:v1', JSON.stringify(st));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.goto(URL_ + '#list'); await page.waitForSelector('#scan-btn:not([hidden])');
  await page.waitForFunction(() => {
    const i = JSON.parse(localStorage.getItem('shopsmartr:v1')).items.find((x) => x.id === 'i-pasta');
    return i && i.checked === true && i.name === 'pasta';
  });
  await page.waitForFunction(() => (document.getElementById('shopat-label')?.textContent || '').trim() === 'Transit Rd.');
  await page.click('#scan-btn'); await page.waitForSelector('#scan-sheet[open]');
  await page.waitForFunction(() => document.querySelector('#scan-sheet .scan-guide').dataset.state === 'green', null, { timeout: 15000 });
  await page.click('#scan-sheet .scan-view');
  await page.waitForSelector('#confirm-dlg[open]', { timeout: 8000 });
  const title = (await page.textContent('#confirm-dlg [id$="title"], #confirm-dlg h2')).trim();
  ok(title === "Replace 'pasta' with 'Pasta penne'?", `13: asks "${title}" (checked similar line)`);
  await page.click('#confirm-dlg button:has-text("Replace")');
  await toast(page, /Replaced pasta with Pasta penne/);
  const after = (await list(page)).find((i) => i.id === 'i-pasta');
  ok(after && after.name === 'Pasta penne' && after.qty === 3 && after.notes === 'penne' && after.priced?.sku === '70001' && after.checked === false,
    `13: replaced in place, unchecked, qty/notes kept (checked=${after?.checked}, name=${after?.name})`);
  await page.click('#toast-undo');
  await page.waitForFunction(() => {
    const i = JSON.parse(localStorage.getItem('shopsmartr:v1')).items.find((x) => x.id === 'i-pasta');
    return i && i.name === 'pasta' && i.checked === true && i.qty === 3;
  });
  const back = (await list(page)).find((i) => i.id === 'i-pasta');
  ok(back.name === 'pasta' && back.checked === true && back.qty === 3 && !back.priced, '13: Undo restores the checked typed line');
  ok(errors.length === 0, `13: no console errors ${errors.join('|')}`);
  await ctx.close();
}
// ---------- 14. L64: a second exact scan still Undoes back to the original checked quantity ----------
{
  const { ctx, page, errors } = await open(upc(CODES.milk));
  await page.evaluate(() => {
    localStorage.setItem('shopsmartr:shopStore:v1', 'wegmans:90');
    const st = JSON.parse(localStorage.getItem('shopsmartr:v1'));
    for (const i of st.items) {
      if (i.priced?.sku === '94427' || i.id === 'i-milk') { i.checked = true; i.qty = 2; i.storeId = 'wegmans-90'; if (i.priced) i.priced.storeNo = '90'; }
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
  const t1 = await toast(page, /Unchecked/);
  ok(/Unchecked Whole Milk, qty 3/.test(t1), `14: first toast is uncheck (${t1})`);
  await scan(page);
  const t2 = await toast(page, /now 4/);
  ok(/Whole Milk: now 4/.test(t2), `14: second toast is "now 4" (${t2})`);
  const mid = (await list(page)).find((i) => i.priced?.sku === '94427');
  ok(mid.qty === 4 && mid.checked === false, `14: qty 4 unchecked before Undo (qty ${mid.qty})`);
  const hasUndo = await page.$eval('#toast-undo', (b) => !!(b && b.offsetParent));
  ok(hasUndo, '14: the second toast still offers Undo');
  await page.click('#toast-undo');
  await page.waitForFunction(() => {
    const i = JSON.parse(localStorage.getItem('shopsmartr:v1')).items.find((x) => x.priced?.sku === '94427');
    return i && i.qty === 2 && i.checked === true;
  });
  const back = (await list(page)).find((i) => i.priced?.sku === '94427');
  ok(back.qty === 2 && back.checked === true, '14: Undo after two scans restores checked qty 2, not just the last bump');
  ok(errors.length === 0, `14: no console errors ${errors.join('|')}`);
  await ctx.close();
}
// ---------- 15. L66: after a green lock, an unknown code updates the hint at once (no stale "Found") ----------
{
  const { ctx, page, errors } = await open(upc(CODES.milk), 'upca', { native: [upc(CODES.milk), upc(CODES.unknown)], blank: true });
  await page.goto(URL_ + '#list'); await page.waitForSelector('#scan-btn:not([hidden])');
  await liveScan(page);
  await page.waitForFunction(() => document.querySelector('#scan-sheet .scan-guide').dataset.state === 'green', null, { timeout: 15000 });
  ok(/^Found Whole Milk$/.test(await hint(page)), `15: locked with "${await hint(page)}"`);
  await page.evaluate(() => { window.__nativeI = 1; });
  await page.waitForFunction(() => document.querySelector('#scan-sheet .scan-guide').dataset.state === 'orange', null, { timeout: 8000 });
  const h = await hint(page);
  ok(h === 'Not in the online catalog. Close and type a name', `15: hint updated at once ("${h}")`);
  ok(!h.startsWith('Found'), '15: aria-live text is not a stale "Found <name>"');
  ok(await sheetOpen(page), '15: sheet stays open');
  const n = (await list(page)).filter((i) => i.priced?.sku === '94427').reduce((a, i) => a + (i.qty || 1), 0);
  await page.waitForTimeout(1500);
  ok(await sheetOpen(page) && (await guide(page)) === 'orange', '15: still orange, nothing auto-accepted');
  await page.click('#scan-sheet [data-close]');
  await page.waitForFunction(() => !document.getElementById('scan-sheet').open, null, { timeout: 5000 });
  ok(errors.length === 0, `15: no console errors ${errors.join('|')}`);
  await ctx.close();
}
// ---------- 16. L67: Enter while green accepts now (and does not just Close) ----------
{
  const { ctx, page, errors } = await open(upc(CODES.milk));
  await page.evaluate(() => {
    localStorage.setItem('shopsmartr:shopStore:v1', 'wegmans:90');
    const st = JSON.parse(localStorage.getItem('shopsmartr:v1'));
    for (const i of st.items) {
      if (i.priced?.sku === '94427' || i.id === 'i-milk') { i.checked = false; i.qty = 2; i.storeId = 'wegmans-90'; if (i.priced) i.priced.storeNo = '90'; }
    }
    localStorage.setItem('shopsmartr:v1', JSON.stringify(st));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.goto(URL_ + '#list'); await page.waitForSelector('#scan-btn:not([hidden])');
  await page.waitForFunction(() => {
    const i = JSON.parse(localStorage.getItem('shopsmartr:v1')).items.find((x) => x.priced?.sku === '94427');
    return i && i.checked === false && i.qty === 2;
  });
  await page.waitForFunction(() => (document.getElementById('shopat-label')?.textContent || '').trim() === 'Transit Rd.');
  await liveScan(page);
  await page.waitForFunction(() => document.querySelector('#scan-sheet .scan-guide').dataset.state === 'green', null, { timeout: 15000 });
  const enterAt = Date.now();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.getElementById('scan-sheet').open, null, { timeout: 2000 });
  ok(Date.now() - enterAt < 1500, `16: Enter while green accepts at once (${Date.now() - enterAt} ms)`);
  const t = await toast(page, /now 3/);
  ok(/Whole Milk: now 3/.test(t), `16: milk bumped (${t})`);
  const after = (await list(page)).find((i) => i.priced?.sku === '94427');
  ok(after && after.qty === 3 && after.checked === false, `16: qty 2 -> 3 (qty ${after?.qty})`);
  ok(errors.length === 0, `16: no console errors ${errors.join('|')}`);
  await ctx.close();
}
server.close();
console.log(`screenshots in ${TMP}`);
if (!process.env.E2E_KEEP) rmSync(PROFILE, { recursive: true, force: true });
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
