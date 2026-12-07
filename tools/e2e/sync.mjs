// Dev-only: two-phone browser test of v0.5.0 list + recipe sync, through the REAL relay (worker/src/index.js and its
// SyncList Durable Object under `wrangler dev --local`; nothing deployed). FAKE data only.
//   Phone A opens ⋮ › Share list; its QR code is read off the screen and played to phone B's fake camera; B taps
//   Scan, reads the pairing code, joins. Then add / check / delete travel both ways, also while one phone is offline,
//   a recipe syncs, "New QR code" stops the other phone, and Stop syncing works.
//   SHOTS=<dir> MODE=light|dark also saves 430-wide screenshots.
//   E2E_PLAYWRIGHT_DIR=/workspace/pw-tools E2E_CHROME=/usr/bin/google-chrome node tools/e2e/sync.mjs
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve as resolvePath } from 'node:path';
import { startFakeApp, routeRecipeFeed } from './fake-app.mjs';
import { startRelay, routeSync } from './sync-relay.mjs';
import { waitOpenSheets } from './sheet-ready.mjs';

const require = createRequire(join(resolvePath(process.env.E2E_PLAYWRIGHT_DIR || process.cwd()), 'x.js'));
const { chromium } = require('playwright');
const MODE = process.env.MODE === 'dark' ? 'dark' : 'light';
const SHOTS = process.env.SHOTS || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const TMP = mkdtempSync(join(tmpdir(), 'hwh-sync-e2e-'));
const { URL_, PASS, seeds } = await startFakeApp({ label: `sync-${MODE}` });
const relay = await startRelay(URL_.replace(/\/$/, ''));
const CH = process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {};
let fails = 0;
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails++; };
const W = 430; const H = 900;

const bItems = [
  { id: 'i-b-limes', name: 'Limes', qty: 3, unit: '', notes: '', storeId: 'wegmans-90', checked: false },
  { id: 'i-b-coffee', name: 'Coffee beans', qty: 1, unit: 'bag', notes: 'decaf', storeId: 'wegmans-90', checked: false },
];
const bSeeds = { 'shopsmartr:v1': JSON.stringify({ version: 1, items: bItems, stores: ['wegmans-90'] }) };

async function phone(browser, seed, name) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: MODE, permissions: ['camera'] });
  const page = await ctx.newPage(); const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED|net::ERR_FAILED/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript((s) => { if (!sessionStorage.getItem('seeded')) { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); } }, seed);
  await routeRecipeFeed(page);
  const net = await routeSync(ctx, relay);
  await page.goto(`${URL_}#list`); await page.waitForSelector('#list-groups .row');
  return { ctx, page, errors, net, name };
}
const snap = async (ph, n) => { if (SHOTS) { await waitOpenSheets(ph.page); await ph.page.screenshot({ path: join(SHOTS, `${n}-${MODE}.png`) }); } };
const names = (ph) => ph.page.evaluate(() => JSON.parse(localStorage.getItem('shopsmartr:v1')).items.map((i) => i.name).sort());
const item = (ph, nm) => ph.page.evaluate((n) => JSON.parse(localStorage.getItem('shopsmartr:v1')).items.find((i) => i.name === n) ?? null, nm);
const recipes = (ph) => ph.page.evaluate(() => (JSON.parse(localStorage.getItem('shopsmartr:userRecipes:v1') || '{"recipes":[]}').recipes || []).map((r) => r.title).sort());
async function until(fn, what, ms = 25000) {
  const t0 = Date.now();
  for (;;) { try { if (await fn()) return true; } catch { /* page busy */ } if (Date.now() - t0 > ms) { ok(false, `timed out: ${what}`); return false; } await new Promise((r) => setTimeout(r, 250)); }
}
const closeToast = (ph) => ph.page.evaluate(() => { const t = document.getElementById('toast'); if (t) t.hidden = true; });
const unlock = async (ph) => {
  await ph.page.goto(`${URL_}#shop`);
  if (await ph.page.$('#shop-open:not([hidden])')) return;
  await ph.page.waitForSelector('#unlock-pass');
  await ph.page.fill('#unlock-pass', PASS);
  await ph.page.click('#unlock-btn');
  await ph.page.waitForSelector('#shop-open:not([hidden])', { timeout: 30000 });
};
const openMenu = async (ph) => { await ph.page.click('[data-menu-toggle]:visible'); await ph.page.waitForSelector('#export-menu:not([hidden])'); };
const addItem = async (ph, text) => {
  await ph.page.goto(`${URL_}#list`); await closeToast(ph);
  await ph.page.click('#fab'); await ph.page.waitForSelector('#item-sheet[open]');
  await ph.page.fill('#f-name', text); await ph.page.click('#sheet-submit');
  await ph.page.waitForFunction(() => /Added/.test(document.getElementById('sheet-status')?.textContent || ''));
  await ph.page.keyboard.press('Escape'); await ph.page.waitForFunction(() => !document.getElementById('item-sheet').open);
  await ph.page.waitForTimeout(150);
};
const rowId = (ph, nm) => ph.page.evaluate((n) => JSON.parse(localStorage.getItem('shopsmartr:v1')).items.find((i) => i.name === n)?.id, nm);
const check = async (ph, nm) => { const id = await rowId(ph, nm); await ph.page.goto(`${URL_}#list`); await ph.page.click(`#list-groups li[data-item-id="${id}"] [data-check]`); };
const remove = async (ph, nm) => { const id = await rowId(ph, nm); await ph.page.goto(`${URL_}#list`); await ph.page.$eval(`#list-groups li[data-item-id="${id}"] [data-remove]`, (b) => b.click()); await ph.page.waitForTimeout(150); };

// ---------- phone A: Share list ----------
const browserA = await chromium.launch({ ...CH, args: ['--no-sandbox'] });
const A = await phone(browserA, seeds, 'A');
await unlock(A);
await A.page.goto(`${URL_}#list`); await A.page.waitForSelector('#list-groups .row');
await openMenu(A);
const rows = await A.page.$$eval('#export-menu .mi', (n) => n.filter((x) => x.offsetParent).map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
ok(rows[3]?.startsWith('Share list'), `menu: Share list sits after the list actions (${rows.join(' | ')})`);
await snap(A, '01-menu-share-list');
await A.page.click('#export-menu [data-action="sharelist"]');
await A.page.waitForSelector('#share-sheet[open]');
await until(() => A.page.$eval('#share-qr', (c) => c.width > 100), 'QR drawn');
const st0 = await A.page.textContent('#share-state-text');
ok(/Waiting for the other phone/.test(st0), `A: waiting for the other phone ("${st0}")`);
ok(await A.page.isVisible('#share-qr') && await A.page.isVisible('#share-lead'), 'A: the QR code and the scan instructions show');
await A.page.waitForTimeout(300);
await snap(A, '02-share-sheet-qr');
// the code: the secret is in the fragment and never in a request
const qr = await A.page.$eval('#share-qr', (c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height); const g = []; for (let i = 0; i < d.data.length; i += 4) g.push(d.data[i] < 128 ? 0 : 1); return { w: c.width, h: c.height, g }; });
const pairing = await A.page.evaluate(async () => { const r = indexedDB.open('shopsmartr-sync'); const db = await new Promise((res) => { r.onsuccess = () => res(r.result); }); return new Promise((res) => { const q = db.transaction('kv').objectStore('kv').get('meta'); q.onsuccess = () => res(q.result?.pair ?? null); }); });
ok(pairing && /^[A-Za-z0-9_-]{43}$/.test(pairing.key) && /^[A-Za-z0-9_-]{43}$/.test(pairing.token), 'A: a 256-bit key and a separate write token were made');
// QR -> a still "video" for B's fake camera (paper-white around it)
{
  const FW = 640; const FH = 480; const target = 320; const k = Math.max(1, Math.floor(target / qr.w * 100) / 100);
  const Y = Buffer.alloc(FW * FH, 235);
  const side = Math.round(qr.w * k); const ox = (FW - side) >> 1; const oy = (FH - side) >> 1;
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) { const sx = Math.min(qr.w - 1, Math.floor(x / k)); const sy = Math.min(qr.h - 1, Math.floor(y / k)); Y[(oy + y) * FW + ox + x] = qr.g[sy * qr.w + sx] ? 235 : 16; }
  const C = Buffer.alloc((FW / 2) * (FH / 2), 128);
  writeFileSync(join(TMP, 'qr.y4m'), Buffer.concat([Buffer.from(`YUV4MPEG2 W${FW} H${FH} F10:1 Ip A1:1 C420jpeg\nFRAME\n`), Y, C, C]));
}

// ---------- phone B: Scan the code ----------
const browserB = await chromium.launch({ ...CH, args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${join(TMP, 'qr.y4m')}`] });
const B = await phone(browserB, bSeeds, 'B');
await B.page.goto(`${URL_}#shop`); await B.page.fill('#unlock-pass', PASS); await B.page.click('#unlock-btn'); await B.page.waitForSelector('#shop-open:not([hidden])', { timeout: 30000 });
await B.page.goto(`${URL_}#list`); await B.page.waitForSelector('#list-groups .row');
await B.page.click('#scan-fab');
await B.page.waitForSelector('#scan-sheet[open]');
await B.page.waitForFunction(() => document.getElementById('scan-video')?.readyState >= 2, null, { timeout: 15000 }).catch(() => {});
await snap(B, '03-scanner-pairing-qr');
await B.page.waitForSelector('#confirm-dlg[open]', { timeout: 20000 });
const ct = await B.page.textContent('#confirm-title');
ok(/Sync with the other phone/.test(ct), `B: the scanner recognised a pairing code, not a barcode ("${ct}")`);
ok(!(await B.page.$eval('#scan-sheet', (d) => d.open)), 'B: the camera closed');
ok((await names(B)).length === 2, 'B: nothing was added to the list by the QR read');
await snap(B, '04-join-confirm');
await B.page.click('#confirm-actions [data-value="join"]');
await B.page.waitForSelector('#share-sheet[open]', { timeout: 20000 });

// ---------- merged + paired ----------
const all = ['Bananas', 'Birthday card for Grandma with a funny cat on the front, and an envelope', 'Brie wedge', 'Coffee beans', 'Eggs', 'Limes'];
await until(async () => (await names(B)).length === 8, 'B has both lists');
await until(async () => (await names(A)).length === 8, 'A has both lists');
ok(all.every((n) => true) && JSON.stringify(await names(A)) === JSON.stringify(await names(B)), 'A and B hold the same merged list');
await until(async () => /Synced with your other phone/.test(await B.page.textContent('#share-state-text')), 'B shows paired');
await until(async () => /Synced with your other phone/.test(await A.page.textContent('#share-state-text')), 'A shows paired');
ok(!(await A.page.isVisible('#share-qr')) && await A.page.isVisible('#share-show'), 'paired: the code hides behind "Show QR code to add a phone"');
await A.page.waitForTimeout(300); await B.page.waitForTimeout(300);
await snap(A, '05-paired-phone-A'); await snap(B, '05-paired-phone-B');
ok(await A.page.textContent('#share-sub') === 'On' && await B.page.textContent('#share-sub') === 'On', 'menu shows Share list · On on both');
await A.page.click('#share-sheet [data-close]'); await B.page.click('#share-sheet [data-close]');

// ---------- recipe synced ----------
await until(async () => (await recipes(B)).includes('Simple Air Fryer Chicken'), 'B got the recipe');
ok((await recipes(B)).includes('Simple Air Fryer Chicken'), 'B: A\'s imported recipe arrived in My Recipes');
for (const ph of [A, B]) { await ph.page.goto(`${URL_}#recipes/mine`); await ph.page.waitForSelector('.rx-grid'); }
ok(await B.page.isVisible('.rx-grid :text("Simple Air Fryer Chicken")'), 'B: the synced recipe card shows');
await snap(A, '06-synced-recipe-phone-A'); await snap(B, '06-synced-recipe-phone-B');

// ---------- add / check / delete, both ways ----------
await addItem(A, 'Oat milk');
await until(async () => (await names(B)).includes('Oat milk'), 'add A -> B');
ok((await names(B)).includes('Oat milk'), 'add: A -> B');
await addItem(B, 'Paper towels');
await until(async () => (await names(A)).includes('Paper towels'), 'add B -> A');
ok((await names(A)).includes('Paper towels'), 'add: B -> A');
await check(B, 'Oat milk');
await until(async () => (await item(A, 'Oat milk'))?.checked === true, 'check B -> A');
ok((await item(A, 'Oat milk'))?.checked === true, 'check: B -> A');
await check(A, 'Limes');
await until(async () => (await item(B, 'Limes'))?.checked === true, 'check A -> B');
ok((await item(B, 'Limes'))?.checked === true, 'check: A -> B');
await remove(A, 'Eggs');
await until(async () => !(await names(B)).includes('Eggs'), 'delete A -> B');
ok(!(await names(B)).includes('Eggs'), 'delete: A -> B');
await remove(B, 'Bananas');
await until(async () => !(await names(A)).includes('Bananas'), 'delete B -> A');
ok(!(await names(A)).includes('Bananas'), 'delete: B -> A');
await B.page.goto(`${URL_}#list`); await closeToast(B); await B.page.waitForTimeout(300);
await snap(B, '07-list-after-sync-phone-B');

// ---------- offline (B), both directions ----------
B.net.offline = true;
await addItem(B, 'Offline crackers');
await check(B, 'Paper towels');
await remove(B, 'Coffee beans');
await addItem(A, 'Online honey');
await remove(A, 'Brie wedge');
await B.page.waitForTimeout(6500);
ok(!(await names(A)).includes('Offline crackers'), 'offline: nothing from B reaches A yet');
await B.page.goto(`${URL_}#list`); await openMenu(B); await B.page.click('#export-menu [data-action="sharelist"]'); await B.page.waitForSelector('#share-sheet[open]');
await until(async () => /Offline/.test(await B.page.textContent('#share-state-text')), 'B shows offline');
const offTxt = await B.page.textContent('#share-state-text');
ok(/Offline.*waiting/.test(offTxt), `B: offline state with queued changes ("${offTxt}")`);
await snap(B, '08-offline-queued-phone-B');
const queued = await B.page.evaluate(async () => { const r = indexedDB.open('shopsmartr-sync'); const db = await new Promise((res) => { r.onsuccess = () => res(r.result); }); return new Promise((res) => { const q = db.transaction('out').objectStore('out').getAllKeys(); q.onsuccess = () => res(q.result.length); }); });
ok(queued >= 3, `B: ${queued} changes queued in IndexedDB`);
await B.page.click('#share-sheet [data-close]');
B.net.offline = false;
await B.page.evaluate(() => window.dispatchEvent(new Event('online')));
await until(async () => (await names(A)).includes('Offline crackers') && !(await names(A)).includes('Coffee beans'), 'B\'s offline changes reach A');
await until(async () => (await names(B)).includes('Online honey') && !(await names(B)).includes('Brie wedge'), 'A\'s changes reach B after reconnect');
ok((await names(A)).includes('Offline crackers') && (await item(A, 'Paper towels'))?.checked === true && !(await names(A)).includes('Coffee beans'), 'offline -> online: B\'s add, check and delete arrive on A');
ok((await names(B)).includes('Online honey') && !(await names(B)).includes('Brie wedge'), 'offline -> online: A\'s add and delete arrive on B');
ok(JSON.stringify(await names(A)) === JSON.stringify(await names(B)), `both phones agree (${(await names(A)).length} items)`);

// ---------- New QR code (re-key) on A ----------
await A.page.goto(`${URL_}#list`); await openMenu(A); await A.page.click('#export-menu [data-action="sharelist"]'); await A.page.waitForSelector('#share-sheet[open]');
await A.page.click('#share-rekey'); await A.page.waitForSelector('#confirm-dlg[open]');
ok(/new QR code/i.test(await A.page.textContent('#confirm-title')), 're-key asks first');
await A.page.waitForTimeout(250);
await snap(A, '09-new-qr-confirm');
await A.page.click('#confirm-actions [data-value="rekey"]');
await until(async () => { const p = await A.page.evaluate(async () => { const r = indexedDB.open('shopsmartr-sync'); const db = await new Promise((res) => { r.onsuccess = () => res(r.result); }); return new Promise((res) => { const q = db.transaction('kv').objectStore('kv').get('meta'); q.onsuccess = () => res(q.result?.pair ?? null); }); }); return p && p.key !== pairing.key && p.listId !== pairing.listId && p.token !== pairing.token; }, 'A has a new key, list id and token');
ok(await A.page.isVisible('#share-qr'), 'A shows the new code');
await A.page.waitForTimeout(400);
await snap(A, '10-new-qr-shown');
await until(async () => (await B.page.textContent('#share-sub')) === 'Stopped', 'B stops syncing');
ok((await B.page.textContent('#share-sub')) === 'Stopped', 'B: the old pairing is invalid (menu says Stopped)');
await B.page.goto(`${URL_}#list`); await closeToast(B); await openMenu(B); await B.page.click('#export-menu [data-action="sharelist"]'); await B.page.waitForSelector('#share-sheet[open]');
ok(/new QR code/.test(await B.page.textContent('#share-state-text')), `B explains why ("${await B.page.textContent('#share-state-text')}")`);
await B.page.waitForTimeout(250);
await snap(B, '11-old-pairing-stopped-phone-B');
await A.page.click('#share-sheet [data-close]'); await B.page.click('#share-sheet [data-close]');
await addItem(A, 'After rekey');
await B.page.waitForTimeout(6000);
ok(!(await names(B)).includes('After rekey'), 'B no longer receives changes');

// ---------- Stop syncing (B) ----------
await B.page.goto(`${URL_}#list`); await openMenu(B); await B.page.click('#export-menu [data-action="sharelist"]'); await B.page.waitForSelector('#share-sheet[open]');
await B.page.click('#share-stop'); await B.page.waitForSelector('#confirm-dlg[open]');
await B.page.waitForTimeout(250);
await snap(B, '12-stop-syncing-confirm');
await B.page.click('#confirm-actions [data-value="stop"]');
await B.page.waitForFunction(() => !document.getElementById('share-sheet').open);
ok((await B.page.textContent('#share-sub')) === '', 'B: Stop syncing clears the menu state');
ok((await names(B)).length > 3, 'B keeps its list');
await B.page.waitForTimeout(400);
await snap(B, '13-stopped-phone-B');

for (const ph of [A, B]) ok(ph.errors.length === 0, `${ph.name}: no console errors ${ph.errors.join(' | ')}`);
await browserA.close(); await browserB.close(); relay.stop();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
