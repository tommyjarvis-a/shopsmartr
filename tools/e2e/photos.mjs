// Dev-only: browser test of recipe photos (v0.4.5): Add / Change / Remove through <input type=file>, privacy (EXIF/GPS), orientation,
// resize, storage in IndexedDB, display on the card / detail / banner, deletion, backup and restore. FAKE data only.
//   E2E_PLAYWRIGHT_DIR=~/pw E2E_CHROME=/usr/bin/google-chrome node tools/e2e/photos.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { startFakeApp, routeRecipeFeed } from './fake-app.mjs';
import { REPO } from './build-site.mjs';

const require = createRequire(join(resolvePath(process.env.E2E_PLAYWRIGHT_DIR || process.cwd()), 'x.js'));
const { chromium } = require('playwright');
const { URL_, seeds } = await startFakeApp({ label: 'photos' });
const browser = await chromium.launch({ ...(process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {}), args: ['--no-sandbox'] });
let fails = 0;
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails++; };
const FIXTURE = readFileSync(join(REPO, 'test/fixtures/photo-gps-orient6.jpg'));
const mk = async (seed = seeds) => {
  const ctx = await browser.newContext({ viewport: { width: 430, height: 900 }, isMobile: true, hasTouch: true, acceptDownloads: true });
  const page = await ctx.newPage(); const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript((s) => { if (!sessionStorage.getItem('seeded')) { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); } }, seed);
  await routeRecipeFeed(page);
  return { ctx, page, errors };
};
const DETAIL = `${URL_}#recipes/r/u-shots001`;
/** What IndexedDB holds: [{ id, size, type, w, h, exif, gps }] decoded in the page. */
const stored = (page) => page.evaluate(async () => {
  const { jpegMeta } = await import('./src/photos.js');
  const db = await new Promise((res, rej) => { const o = indexedDB.open('shopsmartr-photos', 1); o.onsuccess = () => res(o.result); o.onerror = () => rej(o.error); o.onupgradeneeded = () => { o.result.createObjectStore('recipePhotos'); }; });
  const keys = await new Promise((res) => { const r = db.transaction('recipePhotos').objectStore('recipePhotos').getAllKeys(); r.onsuccess = () => res(r.result); });
  const out = [];
  for (const id of keys) {
    const blob = await new Promise((res) => { const r = db.transaction('recipePhotos').objectStore('recipePhotos').get(id); r.onsuccess = () => res(r.result); });
    const bytes = new Uint8Array(await blob.arrayBuffer()); const bmp = await createImageBitmap(blob, { imageOrientation: 'none' }); const m = jpegMeta(bytes);
    out.push({ id, size: blob.size, type: blob.type, w: bmp.width, h: bmp.height, exif: m.exif, gps: m.gps, jpeg: bytes[0] === 0xff && bytes[1] === 0xd8 });
  }
  db.close(); return out;
});
const heroImg = (page) => page.$eval('.rx-hero .ph img', (i) => ({ src: i.src.slice(0, 5), w: i.naturalWidth, h: i.naturalHeight, fit: getComputedStyle(i).objectFit })).catch(() => null);
const barText = (page) => page.$eval('.rx-photobar', (b) => b.innerText.replace(/\s+/g, ' ').trim());
const bigPng = (page, w, h) => page.evaluate(async ([w, h]) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#c33'; g.fillRect(0, 0, w, h); g.fillStyle = '#39c'; g.fillRect(0, 0, w / 2, h); const b = await new Promise((r) => c.toBlob(r, 'image/png')); return [...new Uint8Array(await b.arrayBuffer())]; }, [w, h]).then((a) => Buffer.from(a));

const { ctx, page, errors } = await mk();
await page.goto(DETAIL); await page.waitForSelector('.rx-hero');
ok(/Add photo/.test(await barText(page)) && !(await page.$('#rx-photo-remove')), 'detail: "Add photo" only, with no photo yet');
ok(!!(await page.$('.rx-hero .ph-none')), 'no photo and no imported image: the placeholder shows');
const input = await page.$('#rx-photo-file');
ok((await input.getAttribute('accept')) === 'image/*' && !(await input.getAttribute('capture')), 'file input accepts image/* with no capture attribute (iOS offers Take Photo / Library)');
const tap = await page.$eval('#rx-photo-pick', (b) => { const r = b.getBoundingClientRect(); return Math.round(Math.min(r.width, r.height)); });
ok(tap >= 44, `Add photo target is ${tap}px`);

// Add: the GPS + orientation-6 fixture (240x120 stored sideways, displays 120x240)
await page.setInputFiles('#rx-photo-file', { name: 'moms-bread.jpg', mimeType: 'image/jpeg', buffer: FIXTURE });
await page.waitForSelector('#rx-photo-remove', { timeout: 8000 });
ok(/Change photo/.test(await barText(page)) && /Remove photo/.test(await barText(page)), 'now offers Change photo and Remove photo');
let s = await stored(page);
ok(s.length === 1 && s[0].id === 'u-shots001' && s[0].type === 'image/jpeg' && s[0].jpeg, 'one JPEG Blob in IndexedDB recipePhotos, keyed by recipe id');
ok(s[0].exif === false && s[0].gps === false, 'stored photo has no EXIF and no GPS (the original has both)');
ok(s[0].w === 120 && s[0].h === 240, `orientation applied: stored ${s[0].w}x${s[0].h} (source 240x120 tagged rotate 90)`);
ok(!(await page.evaluate(() => Object.keys(localStorage).some((k) => /photo/i.test(k)) || Object.values(localStorage).some((v) => v.length > 200000))), 'nothing photo-sized in localStorage');
let hi = await heroImg(page);
ok(hi?.src === 'blob:' && hi.w === 120 && hi.fit === 'cover', `detail header shows the photo (${JSON.stringify(hi)}) with object-fit: cover`);
// card + banner
await page.goto(`${URL_}#recipes/mine`); await page.waitForSelector('.rx-grid .rx-card');
ok((await page.$eval('.rx-card .ph img', (i) => i.src.slice(0, 5))) === 'blob:', 'recipe card shows the photo');
await page.goto(`${URL_}#recipes`); await page.waitForSelector('.rx-choice');
ok(await page.$$eval('.rx-choices .rx-choice:nth-child(2) .strip img', (n) => n.some((i) => i.src.startsWith('blob:'))), 'My Recipes banner uses it');
// persists
await page.reload(); await page.waitForSelector('.rx-choice'); await page.goto(DETAIL); await page.waitForSelector('.rx-hero .ph img');
ok((await heroImg(page))?.src === 'blob:', 'still there after a reload');

const url1 = await page.$eval('.rx-hero .ph img', (i) => i.src);
const loads = (u) => page.evaluate((u) => new Promise((res) => { const i = new Image(); i.onload = () => res(true); i.onerror = () => res(false); i.src = u; }), u);
ok(await loads(url1), 'the photo\'s object URL loads');
// Change: a big PNG is shrunk to 1200 on the long edge and saved as JPEG
await page.setInputFiles('#rx-photo-file', { name: 'big.png', mimeType: 'image/png', buffer: await bigPng(page, 3000, 2000) });
await page.waitForFunction((u) => document.querySelector('.rx-hero .ph img')?.src !== u, url1, { timeout: 10000 });
s = await stored(page);
ok(s.length === 1 && s[0].w === 1200 && s[0].h === 800 && s[0].type === 'image/jpeg' && s[0].size < 1.5 * 1024 * 1024, `changed: 3000x2000 PNG became ${s[0].w}x${s[0].h} JPEG, ${Math.round(s[0].size / 1024)} KB`);
ok(!(await loads(url1)), 'the replaced photo\'s object URL was revoked (img-src only; no connect-src needed)');

// Errors: not an image, too big, undecodable. The photo stays and nothing crashes.
const status = () => page.$eval('.rx-photo-status', (p) => p.textContent.trim());
await page.setInputFiles('#rx-photo-file', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
await page.waitForFunction(() => document.querySelector('.rx-photo-status')?.textContent.length > 3);
ok(/isn't a picture/.test(await status()), `text file refused: "${await status()}"`);
await page.setInputFiles('#rx-photo-file', { name: 'huge.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(26 * 1024 * 1024, 1) });
await page.waitForFunction(() => /too large/.test(document.querySelector('.rx-photo-status')?.textContent));
ok(/too large/.test(await status()), `26 MB refused: "${await status()}"`);
await page.setInputFiles('#rx-photo-file', { name: 'broken.heic', mimeType: 'image/heic', buffer: Buffer.from('not really a heic file at all') });
await page.waitForFunction(() => /Couldn't read/.test(document.querySelector('.rx-photo-status')?.textContent), null, { timeout: 8000 });
ok(/Couldn't read/.test(await status()), `undecodable file: "${await status()}"`);
ok((await stored(page)).length === 1 && (await stored(page))[0].w === 1200, 'the existing photo is untouched by the failures');
ok(!(await page.$eval('#rx-photo-pick', (b) => b.disabled)), 'controls are usable again');

// Remove, then Undo, then Remove again
await page.click('#rx-photo-remove'); await page.waitForSelector('#rx-photo-pick');
await page.waitForFunction(() => /Add photo/.test(document.querySelector('.rx-photobar')?.innerText));
ok((await stored(page)).length === 0 && !!(await page.$('.rx-hero .ph-none')), 'removed: the IndexedDB record is gone and the placeholder is back');
await page.click('#toast-undo'); await page.waitForSelector('#rx-photo-remove', { timeout: 5000 });
ok((await stored(page)).length === 1, 'Undo brings the photo back');
await page.click('#rx-photo-remove'); await page.waitForFunction(() => /Add photo/.test(document.querySelector('.rx-photobar')?.innerText));
await page.setInputFiles('#rx-photo-file', { name: 'again.jpg', mimeType: 'image/jpeg', buffer: FIXTURE }); await page.waitForSelector('#rx-photo-remove');

// Backup: size shown, photos inside as base64, no secrets
await page.goto(`${URL_}#list`); await page.waitForSelector('#list-groups .row');
await page.click('[data-menu-toggle]:visible'); await page.click('#export-menu [data-action="backup"]'); await page.waitForSelector('#backup-sheet[open]');
await page.waitForFunction(() => /Backup size/.test(document.querySelector('#backup-size')?.textContent));
const sizeTxt = await page.$eval('#backup-size', (p) => p.textContent);
ok(/about [\d.]+ (KB|MB), including 1 recipe photo/.test(sizeTxt), `backup sheet shows the size: "${sizeTxt}"`);
const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), page.click('#backup-sheet [data-bk="save"]')]);
const file = readFileSync(await dl.path(), 'utf8'); const doc = JSON.parse(file);
ok(doc.photos?.length === 1 && doc.photos[0].id === 'u-shots001' && doc.photos[0].b64.startsWith('/9j/'), 'backup carries the photo as base64 JPEG');
const shown = parseFloat(sizeTxt.match(/about ([\d.]+)/)[1]) * (/MB/.test(sizeTxt) ? 1024 * 1024 : 1024);
ok(Math.abs(shown - file.length) / file.length < 0.35, `shown size ~ real size (${Math.round(shown / 1024)} KB vs ${Math.round(file.length / 1024)} KB)`);
ok(!/passphrase|sync|derived|shopsmartr-keys/i.test(file), 'no passphrase, sync or key material');
const real = errors.filter((e) => !/ERR_FILE_NOT_FOUND/.test(e));   // the one expected: this test's own probe of a revoked URL
ok(real.length === 0, `no console errors / CSP violations ${real.slice(0, 2).join(' | ').slice(0, 160)}`);
await ctx.close();

// Restore into a fresh device (Replace)
{
  const B = await mk({}); await B.page.goto(`${URL_}#list`); await B.page.waitForTimeout(400);
  await B.page.click('[data-menu-toggle]:visible'); await B.page.click('#export-menu [data-action="backup"]');
  const [ch] = await Promise.all([B.page.waitForEvent('filechooser'), B.page.click('#backup-sheet [data-bk="load"]')]);
  await ch.setFiles({ name: 'r.json', mimeType: 'application/json', buffer: Buffer.from(file) });
  await B.page.waitForSelector('#load-sheet[open]');
  ok(/1 photo/.test(await B.page.$eval('#load-stats', (e) => e.innerText)), 'the restore sheet lists "1 photo"');
  await B.page.click('#load-confirm'); await B.page.waitForTimeout(800);
  await B.page.goto(DETAIL); await B.page.waitForSelector('.rx-hero .ph img', { timeout: 8000 });
  ok((await heroImg(B.page))?.src === 'blob:', 'restored photo shows on a fresh device');
  const rs = await stored(B.page); ok(rs.length === 1 && !rs[0].exif && !rs[0].gps, 'restored photo is stored without metadata');
  // an old backup (no photos section) restores and leaves the photo alone
  const old = JSON.parse(file); delete old.photos; old.saveId = '99999999-2222-4333-8444-555555555555';
  await B.page.goto(`${URL_}#list`); await B.page.waitForTimeout(300);
  await B.page.click('[data-menu-toggle]:visible'); await B.page.click('#export-menu [data-action="backup"]');
  const [c2] = await Promise.all([B.page.waitForEvent('filechooser'), B.page.click('#backup-sheet [data-bk="load"]')]);
  await c2.setFiles({ name: 'old.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(old)) });
  await B.page.waitForSelector('#load-sheet[open]'); await B.page.check('#load-form input[value="replace"]', { force: true }).catch(() => {});
  await B.page.click('#load-confirm'); await B.page.waitForTimeout(800);
  ok((await stored(B.page)).length === 1, 'an old backup without photos restores and keeps this device\'s photo');
  // deleting the recipe deletes its photo
  await B.page.goto(DETAIL); await B.page.waitForSelector('#rx-imp-delete'); await B.page.click('#rx-imp-delete'); await B.page.waitForTimeout(600);
  ok((await stored(B.page)).length === 0, 'deleting the recipe deleted its photo');
  await B.page.click('#toast-undo').catch(() => {}); await B.page.waitForTimeout(700);
  ok((await stored(B.page)).length === 1, 'Undo of the delete brings the photo back too');
  ok(B.errors.length === 0, `no console errors on the fresh device ${B.errors.slice(0, 2).join(' | ').slice(0, 160)}`);
  await B.ctx.close();
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
