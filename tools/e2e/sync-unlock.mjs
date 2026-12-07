// Dev-only: v0.5.0 M13 — a #pair link and Share list on a locked phone must prompt for the
// household passphrase before any join confirm, QR, or /sync request.
//   SHOTS=<dir> MODE=light|dark also saves 430-wide screenshots of the new unlock sheet.
//   E2E_PLAYWRIGHT_DIR=/workspace/pw-tools E2E_CHROME=/usr/bin/google-chrome node tools/e2e/sync-unlock.mjs
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { startFakeApp, routeRecipeFeed } from './fake-app.mjs';
import { startRelay, routeSync } from './sync-relay.mjs';
import { waitOpenSheets } from './sheet-ready.mjs';
import * as SC from '../../src/synccrypto.js';

const require = createRequire(join(resolvePath(process.env.E2E_PLAYWRIGHT_DIR || process.cwd()), 'x.js'));
const { chromium } = require('playwright');
const MODE = process.env.MODE === 'dark' ? 'dark' : 'light';
const SHOTS = process.env.SHOTS || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const { URL_, PASS, seeds } = await startFakeApp({ label: `sync-unlock-${MODE}` });
const relay = await startRelay(URL_.replace(/\/$/, ''));
const CH = process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {};
let fails = 0;
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails++; };
const W = 430; const H = 900;

async function lockedPhone(browser) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: MODE });
  const page = await ctx.newPage();
  const errors = [];
  const syncReqs = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|CORS policy|recipe-link-fetch|ERR_FAILED|net::ERR/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => { const t = String(e); if (!/recipe-link-fetch|Failed to fetch/.test(t)) errors.push(t); });
  await page.addInitScript((s) => { if (!sessionStorage.getItem('seeded')) { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); } }, seeds);
  await routeRecipeFeed(page);
  const net = await routeSync(ctx, relay);
  page.on('request', (req) => { if (/\/sync\//.test(req.url())) syncReqs.push({ url: req.url(), method: req.method() }); });
  return { ctx, page, errors, net, syncReqs };
}
const snap = async (page, n) => { if (SHOTS) { await waitOpenSheets(page); await page.screenshot({ path: join(SHOTS, `${n}-${MODE}.png`) }); } };
const pairingUrl = (p) => SC.pairingUrl(URL_.replace(/\/$/, '') + '/', p);
const hash = (page) => page.evaluate(() => location.hash);
const unpaired = (page) => page.evaluate(async () => {
  const sub = document.getElementById('share-sub')?.textContent ?? '';
  const open = await new Promise((res) => {
    const r = indexedDB.open('shopsmartr-sync');
    r.onerror = () => res(null);
    r.onsuccess = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('kv')) { res(null); return; }
      const q = db.transaction('kv').objectStore('kv').get('meta');
      q.onsuccess = () => res(q.result?.pair ?? null);
      q.onerror = () => res(null);
    };
  });
  return { sub, pair: open };
});

const browser = await chromium.launch({ ...CH, args: ['--no-sandbox'] });

// ---------- 1. #pair link on a locked phone: prompt, no confirm, no /sync, hash gone ----------
{
  const p = SC.newPairing();
  const { ctx, page, errors, syncReqs } = await lockedPhone(browser);
  await page.goto(pairingUrl(p));
  await page.waitForSelector('#pair-unlock-sheet[open]', { timeout: 20000 });
  await page.waitForTimeout(300);
  ok(!(await page.$('#confirm-dlg[open]')), 'locked #pair: the join confirm does not appear before unlock');
  ok(!/#pair=/.test(await hash(page)), `locked #pair: the hash is gone from the URL ("${await hash(page)}")`);
  ok(syncReqs.length === 0, `locked #pair: no /sync request before unlock (${syncReqs.length})`);
  await snap(page, '14-pair-link-unlock');
  await page.click('#pair-unlock-cancel');
  await page.waitForFunction(() => !document.getElementById('pair-unlock-sheet')?.open);
  await page.waitForTimeout(200);
  ok(!(await page.$('#confirm-dlg[open]')), 'cancel unlock: join confirm still closed');
  const st = await unpaired(page);
  ok(!st.pair && st.sub === '', `cancel unlock: the phone stays unpaired (sub="${st.sub}")`);
  ok(syncReqs.length === 0, 'cancel unlock: still no /sync request');
  ok(errors.length === 0, `no console errors ${errors.join(' | ').slice(0, 200)}`);
  await ctx.close();
}

// ---------- 2. unlocking a #pair link shows the join confirm with Cancel focused ----------
{
  const p = SC.newPairing();
  const { ctx, page, errors, syncReqs } = await lockedPhone(browser);
  await page.goto(pairingUrl(p));
  await page.waitForSelector('#pair-unlock-sheet[open]', { timeout: 20000 });
  ok(syncReqs.length === 0, 'before typing the passphrase: no /sync request');
  await page.fill('#pair-unlock-pass', PASS);
  await page.click('#pair-unlock-btn');
  await page.waitForSelector('#confirm-dlg[open]', { timeout: 20000 });
  ok(!(await page.$('#pair-unlock-sheet[open]')), 'after unlock: the passphrase sheet closes');
  const focused = await page.evaluate(() => document.activeElement?.dataset?.value || document.activeElement?.textContent?.trim());
  ok(focused === 'cancel' || /^Cancel$/i.test(focused), `join confirm focuses Cancel (got "${focused}")`);
  const title = await page.textContent('#confirm-title');
  ok(/Sync with the other phone/.test(title), `join confirm title ("${title}")`);
  await page.click('#confirm-actions [data-value="cancel"]');
  await page.waitForFunction(() => !document.getElementById('confirm-dlg')?.open);
  const st = await unpaired(page);
  ok(!st.pair, 'cancelling the join confirm leaves the phone unpaired');
  ok(syncReqs.length === 0, 'cancelling the join confirm sends no /sync request');
  ok(errors.length === 0, `no console errors ${errors.join(' | ').slice(0, 200)}`);
  await ctx.close();
}

// ---------- 3. Share list on a locked phone prompts for unlock before any QR ----------
{
  const { ctx, page, errors, syncReqs } = await lockedPhone(browser);
  await page.goto(`${URL_}#list`);
  await page.waitForSelector('#list-groups .row');
  await page.click('[data-menu-toggle]:visible');
  await page.waitForSelector('#export-menu:not([hidden])');
  await page.click('#export-menu [data-action="sharelist"]');
  await page.waitForSelector('#pair-unlock-sheet[open]', { timeout: 20000 });
  await page.waitForTimeout(300);
  ok(!(await page.$('#share-sheet[open]')), 'Share list while locked: the share sheet (and QR) stay closed');
  const qr = await page.$eval('#share-qr', (c) => ({ w: c.width, h: c.height, hidden: c.closest('[hidden]') != null || !c.offsetParent })).catch(() => ({ w: 0, h: 0, hidden: true }));
  ok(!qr.w && !qr.h || qr.hidden, `Share list while locked: no QR is drawn (${JSON.stringify(qr)})`);
  ok(syncReqs.length === 0, 'Share list while locked: no /sync request');
  const title = await page.textContent('#pair-unlock-title');
  ok(/share/i.test(title), `Share list unlock title mentions share ("${title}")`);
  await snap(page, '15-share-list-unlock');
  await page.click('#pair-unlock-cancel');
  await page.waitForFunction(() => !document.getElementById('pair-unlock-sheet')?.open);
  const st = await unpaired(page);
  ok(!st.pair, 'cancelling Share list unlock creates no pairing');
  ok(errors.length === 0, `no console errors ${errors.join(' | ').slice(0, 200)}`);
  await ctx.close();
}

await browser.close();
relay.stop();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
