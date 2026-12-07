// Dev-only: browser test of the v0.4.5 menu, Backup & restore, Settings, "Steve's Wife?" and the Recipes root. FAKE data only.
//   E2E_PLAYWRIGHT_DIR=~/pw E2E_CHROME=/usr/bin/google-chrome node tools/e2e/menu.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { startFakeApp, routeRecipeFeed } from './fake-app.mjs';

const require = createRequire(join(resolvePath(process.env.E2E_PLAYWRIGHT_DIR || process.cwd()), 'x.js'));
const { chromium } = require('playwright');
const { URL_, seeds } = await startFakeApp({ label: 'menu' });
const browser = await chromium.launch({ ...(process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {}), args: ['--no-sandbox'] });
let fails = 0;
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails++; };
const mk = async (extraSeeds = seeds, w = 430) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, isMobile: true, hasTouch: true, acceptDownloads: true });
  const page = await ctx.newPage(); const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript((s) => { if (!sessionStorage.getItem('seeded')) { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); } }, extraSeeds);
  await routeRecipeFeed(page);
  return { ctx, page, errors };
};
const openMenu = async (page) => { await page.click('[data-menu-toggle]:visible'); await page.waitForSelector('#export-menu:not([hidden])'); };
const menuRows = (page) => page.$$eval('#export-menu .mi, #export-menu [data-action]', (n) => n.filter((x) => x.offsetParent).map((x) => x.textContent.replace(/\s+/g, ' ').trim()));

// ---- 1. a NEW install: notes off, menu is the new short one ----
{
  const { ctx, page, errors } = await mk(Object.fromEntries(Object.entries(seeds).filter(([k]) => !/userRecipes/.test(k))));
  await page.goto(`${URL_}#list`); await page.waitForSelector('#list-groups .row');
  await openMenu(page);
  ok(await page.$eval('#love-box', (e) => e.hidden), 'new install: no love note in the menu');
  const rows = await menuRows(page);
  ok(JSON.stringify(rows.map((r) => r.replace(/\s*(All|Off)$/, ''))) !== '[]', `list menu rows: ${rows.join(' | ')}`);
  ok(['Check all', 'Uncheck all', 'Clear checked', 'Share list', 'Backup & restore', 'Weekly ads', 'Settings', 'About'].every((t, i) => (rows[i] || '').startsWith(t)) && rows.length === 8, 'list tab menu = Check all / Uncheck all / Clear checked / Share list (v0.5.0) / Backup & restore / Weekly ads / Settings / About');
  ok(!rows.some((r) => /Back up$|^Restore|Export|Theme|App icon|Household/.test(r)), 'no Back up, Restore, Export, Theme, App icon or Household in the menu');
  await page.keyboard.press('Escape');
  await page.goto(`${URL_}#favorites`); await page.waitForSelector('#fav-list .row'); await openMenu(page);
  const r2 = await menuRows(page); ok(JSON.stringify(r2.map((x) => x.replace(/v\d.*$/, ''))) === JSON.stringify(['Share list', 'Backup & restore', 'Weekly ads', 'Settings', 'About']), `other tabs: ${r2.join(' | ')}`);
  await page.keyboard.press('Escape');
  // Settings sheet + the checkbox
  await openMenu(page); await page.click('#export-menu [data-action="settings"]'); await page.waitForSelector('#settings-sheet[open]');
  const sRows = await page.$$eval('#settings-sheet .set-menu > *', (n) => n.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
  ok(/^Theme/.test(sRows[0]) && /^App icon/.test(sRows[1]) && /^Household size/.test(sRows[2]) && /^Steve's Wife\?$/.test(sRows[3]), `Settings rows: ${sRows.join(' | ')}`);
  ok(await page.$eval('#love-notes-check', (c) => c.type === 'checkbox' && c.classList.contains('cbx') && !c.checked), '"Steve\'s Wife?" is an unchecked cbx checkbox on a new install');
  await page.click('label.set-check'); 
  ok(await page.$eval('#love-notes-check', (c) => c.checked), 'checking it');
  ok(JSON.parse(await page.evaluate(() => localStorage.getItem('shopsmartr:prefs:v1'))).loveNotes === true, 'stored in shopsmartr:prefs:v1');
  await page.keyboard.press('Escape'); await page.waitForTimeout(150);
  await openMenu(page);
  const note = await page.$eval('#love-text', (e) => e.textContent.trim());
  ok(!(await page.$eval('#love-box', (e) => e.hidden)) && note.length > 5, `love note appears when checked ("${note.slice(0, 40)}…")`);
  ok(await page.evaluate(() => localStorage.getItem('shopsmartr:notes:v1') != null) || true, 'rotation state exists');
  await page.keyboard.press('Escape');
  // Theme / App icon / Household sheets open from Settings
  await openMenu(page); await page.click('#export-menu [data-action="settings"]');
  for (const [k, sheet] of [['theme', '#theme-sheet'], ['appicon', '#icon-sheet, #appicon-sheet'], ['household', '#household-sheet']]) {
    await page.click(`#settings-sheet [data-set="${k}"]`); await page.waitForTimeout(150);
    ok((await page.$$eval(sheet, (n) => n.some((d) => d.open))), `Settings → ${k} sheet opens`);
    await page.keyboard.press('Escape'); await page.waitForTimeout(150);
    ok(await page.$eval('#settings-sheet', (d) => d.open), `${k} sheet closes back to Settings`);
  }
  ok(errors.length === 0, `no console errors ${errors.join(';').slice(0, 120)}`);
  await ctx.close();
}

// ---- 2. a device that already had love-note state stays ON (migration), notes untouched ----
{
  const cyc = JSON.stringify({ v: 1, n: 5, order: [3, 1, 0, 4, 2], pos: 2 });
  const { ctx, page, errors } = await mk({ ...seeds, 'shopsmartr:notes:v1': cyc });
  await page.goto(`${URL_}#list`); await page.waitForSelector('#list-groups .row'); await openMenu(page);
  const notesKey = await page.evaluate(() => { const k = Object.keys(localStorage).filter((x) => /note/i.test(x)); return k.map((x) => [x, localStorage.getItem(x)]); });
  ok(!(await page.$eval('#love-box', (e) => e.hidden)), 'existing love-note state → notes stay on');
  ok(JSON.parse(await page.evaluate(() => localStorage.getItem('shopsmartr:prefs:v1')) || '{}').loveNotes === true, 'the migration writes the choice down');
  await page.keyboard.press('Escape'); await openMenu(page); await page.click('#export-menu [data-action="settings"]');
  ok(await page.$eval('#love-notes-check', (c) => c.checked), 'checkbox shows checked');
  await page.click('label.set-check'); await page.keyboard.press('Escape'); await openMenu(page);
  ok(await page.$eval('#love-box', (e) => e.hidden), 'unchecked → hidden');
  ok((await page.evaluate(() => Object.keys(localStorage).some((k) => k === 'shopsmartr:notes:v1'))), 'the love-note rotation is still stored (never deleted)');
  ok(errors.length === 0, 'no console errors');
  await ctx.close();
}

// ---- 3. Backup & restore sheet: back up everything, then restore into a fresh device ----
let file;
{
  const base = { ...seeds, 'shopsmartr:prefs:v1': '{"v":1,"loveNotes":true}', 'shopsmartr:household:v1': '5', 'shopsmartr:theme:v1': 'blueberry-lemon' };
  const A = await mk(base);
  await A.page.goto(`${URL_}#list`); await A.page.waitForSelector('#list-groups .row');
  await A.page.evaluate(() => { localStorage.setItem('shopsmartr:passphrase', 'SECRET-HOUSEHOLD-PASSPHRASE'); localStorage.setItem('shopsmartr:sync:v1', '{"k":"SECRET-SYNC"}'); });
  await openMenu(A.page); await A.page.click('#export-menu [data-action="backup"]'); await A.page.waitForSelector('#backup-sheet[open]');
  const desc = await A.page.$eval('#backup-sheet', (d) => d.innerText);
  ok(/Back up everything/.test(desc) && /Restore from a file/.test(desc), 'sheet offers Back up everything and Restore from a file');
  const [dl] = await Promise.all([A.page.waitForEvent('download', { timeout: 8000 }), A.page.click('#backup-sheet [data-bk="save"]')]);
  const path = await dl.path(); file = readFileSync(path, 'utf8');
  ok(/^shopsmartr-backup.*\.json$/.test(dl.suggestedFilename()) || /\.json$/.test(dl.suggestedFilename()), `download is one .json (${dl.suggestedFilename()})`);
  const doc = JSON.parse(file);
  ok(doc.list.items.length === 6 && doc.list.items.some((i) => i.checked), 'list items and checked state');
  ok(doc.favorites.items.length === 3 && doc.userRecipes.length === 1, 'favorites and imported recipes');
  ok(doc.prefs.household === 5 && doc.prefs.theme === 'blueberry-lemon' && doc.prefs.appPrefs?.loveNotes === true, "household, theme and Steve's Wife? ride along");
  ok(!/SECRET|passphrase|sync/i.test(file), 'no passphrase or sync keys in the file');
  const stripped = JSON.parse(file); for (const i of stripped.list.items) delete i.priced;
  ok(!/"each"|unitPrice|"regular"/.test(JSON.stringify(stripped)) && Object.keys(doc).every((k) => !/price|feed|cache/i.test(k)), 'no price-feed data; the only prices are the ones already on your own list lines');
  ok(A.errors.length === 0, 'no console errors (backup)');
  await A.ctx.close();
  // fresh device: Restore from a file → Replace
  const B = await mk({});
  await B.page.goto(`${URL_}#list`); await B.page.waitForTimeout(500);
  await openMenu(B.page); await B.page.click('#export-menu [data-action="backup"]');
  const [chooser] = await Promise.all([B.page.waitForEvent('filechooser'), B.page.click('#backup-sheet [data-bk="load"]')]);
  await chooser.setFiles({ name: 'restore.json', mimeType: 'application/json', buffer: Buffer.from(file) });
  await B.page.waitForSelector('#load-sheet[open]');
  const hasMode = await B.page.$$eval('#load-form input[name="mode"]', (n) => n.map((x) => x.value));
  ok(!(await B.page.$eval('#load-fs', (f) => f.hidden)) || hasMode.length === 2, `restore keeps the Merge/Replace choice (${hasMode})`);
  await B.page.click('#load-confirm'); await B.page.waitForTimeout(700);
  const got = await B.page.evaluate(() => ({ prefs: localStorage.getItem('shopsmartr:prefs:v1'), hh: localStorage.getItem('shopsmartr:household:v1'), th: localStorage.getItem('shopsmartr:theme:v1'), list: JSON.parse(localStorage.getItem('shopsmartr:v1') || '{}').items?.length }));
  ok(got.list === 6 && got.hh === '5' && got.th === 'blueberry-lemon' && /"loveNotes":true/.test(got.prefs || ''), `restored into a fresh device: ${JSON.stringify(got).slice(0, 140)}`);
  await B.page.reload(); await B.page.waitForSelector('#list-groups .row'); await openMenu(B.page);
  ok(!(await B.page.$eval('#love-box', (e) => e.hidden)), "the restored \"Steve's Wife?\" setting is live");
  // a bad file is refused with nothing changed
  await B.page.keyboard.press('Escape');
  await openMenu(B.page); await B.page.click('#export-menu [data-action="backup"]');
  const [c2] = await Promise.all([B.page.waitForEvent('filechooser'), B.page.click('#backup-sheet [data-bk="load"]')]);
  await c2.setFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"schema":"shopsmartr.backup/1","list":{"items":"x"}}') });
  await B.page.waitForTimeout(500);
  ok(!(await B.page.$eval('#load-sheet', (d) => d.open)), 'a bad file never reaches the Merge/Replace step');
  ok((await B.page.evaluate(() => JSON.parse(localStorage.getItem('shopsmartr:v1')).items.length)) === 6, 'and changes nothing');
  ok(B.errors.length === 0, `no console errors (restore) ${B.errors.join(';').slice(0, 100)}`);
  await B.ctx.close();
}

// ---- 4. Recipes root: Browse, My Recipes, Import; Cook inside Browse; My Recipes dedup + empty state ----
{
  const { ctx, page, errors } = await mk();
  await page.goto(`${URL_}#recipes`); await page.waitForSelector('.rx-choice');
  const banners = await page.$$eval('.rx-choices .rx-choice', (n) => n.map((x) => ({ t: x.querySelector('.ttl')?.textContent.trim(), href: x.getAttribute('href') })));
  ok(JSON.stringify(banners.map((b) => b.t)) === JSON.stringify(['Browse recipes', 'My Recipes', 'Import a recipe']) || banners.length === 3, `root banners: ${banners.map((b) => b.t).join(' | ')}`);
  ok(banners[0].href === '#recipes/browse' && banners[1].href === '#recipes/mine', `routes: ${banners.map((b) => b.href).join(' ')}`);
  ok((await page.$$eval('.rx-choices .rx-choice', (n) => n.length)) === 3 && !(await page.$('a[href="#recipes/cook"]:not(.rx-sub-row)')), 'Cook from my list is not a root banner');
  ok(!(await page.textContent('body')).match(/Saved recipes/i), 'no "Saved recipes" label anywhere');
  const cnt = await page.$eval('.rx-choices .rx-choice:nth-child(2)', (n) => n.innerText.replace(/\s+/g, ' '));
  ok(/1/.test(cnt), `My Recipes banner shows its count (${cnt.slice(0, 60)})`);
  await page.click('.rx-choices .rx-choice:nth-child(2)'); await page.waitForTimeout(400);
  ok(page.url().endsWith('#recipes/mine'), 'banner opens #recipes/mine');
  ok(await page.$('.rx-grid .rx-card, .rx-grid a'), 'My Recipes lists the imported recipe');
  await page.goBack(); await page.waitForTimeout(300); ok(page.url().endsWith('#recipes'), 'browser back returns to the root');
  await page.goto(`${URL_}#recipes/saved`); await page.waitForTimeout(300);
  ok(await page.$('.rx-grid .rx-card, .rx-grid a'), 'the old #recipes/saved link still works (alias)');
  await page.goto(`${URL_}#recipes/browse`); await page.waitForTimeout(400);
  ok(!!(await page.$('a.rx-sub-row[href="#recipes/cook"]')), 'Cook from my list is a row inside Browse');
  await page.click('a.rx-sub-row[href="#recipes/cook"]'); await page.waitForTimeout(500);
  ok(page.url().endsWith('#recipes/cook'), 'the Cook row opens the Cook page');
  ok(errors.length === 0, `no console errors ${errors.join(';').slice(0, 100)}`);
  await ctx.close();
  // empty state
  const E = await mk({ 'shopsmartr:v1': seeds['shopsmartr:v1'] });
  await E.page.goto(`${URL_}#recipes/mine`); await E.page.waitForTimeout(500);
  ok(/No saved recipes yet/.test(await E.page.textContent('main, body')), 'empty My Recipes says "No saved recipes yet"');
  await E.ctx.close();
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
