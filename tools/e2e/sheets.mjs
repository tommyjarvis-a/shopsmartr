// Dev-only: every sheet is fully opaque once settled, in every theme, light and dark.
//   E2E_PLAYWRIGHT_DIR=/workspace/pw-tools E2E_CHROME=/usr/bin/google-chrome node tools/e2e/sheets.mjs
import { createRequire } from 'node:module';
import { join, resolve as resolvePath } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startFakeApp, routeRecipeFeed } from './fake-app.mjs';
import { waitForSheet, assertSheetOpaque } from './sheet-ready.mjs';

const require = createRequire(join(resolvePath(process.env.E2E_PLAYWRIGHT_DIR || process.cwd()), 'x.js'));
const { chromium } = require('playwright');
const REPO = resolvePath(join(new URL('.', import.meta.url).pathname, '../..'));
const { THEME_IDS, THEME_KEY, MODE_KEY } = await import(pathToFileURL(join(REPO, 'src/themes.js')).href);
const { URL_, PASS, seeds } = await startFakeApp({ label: 'sheets' });
const browser = await chromium.launch({ ...(process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {}), args: ['--no-sandbox'] });
let fails = 0;
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails++; };

const closeTop = async (page) => {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(80);
};

const openMenu = async (page) => {
  const open = await page.$eval('#export-menu', (e) => !e.hidden).catch(() => false);
  if (!open) await page.click('[data-menu-toggle]:visible');
  await page.waitForSelector('#export-menu:not([hidden])');
};

const unlock = async (page) => {
  await page.goto(`${URL_}#shop`);
  const pass = page.locator('#unlock-pass');
  const open = page.locator('#shop-open:not([hidden])');
  await Promise.race([
    pass.waitFor({ state: 'visible', timeout: 30000 }),
    open.waitFor({ state: 'visible', timeout: 30000 }),
  ]).catch(() => {});
  if (await pass.isVisible()) {
    await pass.fill(PASS);
    await page.click('#unlock-btn');
  }
  await open.waitFor({ state: 'visible', timeout: 30000 });
};

const check = async (page, sel, label) => {
  await waitForSheet(page, sel);
  const r = await assertSheetOpaque(page, sel);
  ok(r.ok, `${label}: ${sel} opaque (opacity=${r.opacity}, bg=${r.backgroundColor})${r.issues.length ? ' — ' + r.issues.join('; ') : ''}`);
  return r.ok;
};

async function session(theme, mode) {
  const ctx = await browser.newContext({
    viewport: { width: 430, height: 900 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: mode,
    permissions: ['camera'],
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|NotAllowedError|Permission|CORS policy|recipe-link-fetch|ERR_FAILED|net::ERR/.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => { const t = String(e); if (!/recipe-link-fetch|Failed to fetch/.test(t)) errors.push(t); });
  await page.route('**/recipe-link-fetch.tommyjarvis.workers.dev/**', (r) => r.abort());
  await page.addInitScript(([s, th, md, tk, mk]) => {
    if (!sessionStorage.getItem('seeded')) {
      for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v);
      localStorage.setItem(tk, th);
      localStorage.setItem(mk, md);
      sessionStorage.setItem('seeded', '1');
    }
  }, [seeds, theme, mode, THEME_KEY, MODE_KEY]);
  await routeRecipeFeed(page);
  return { ctx, page, errors };
}

async function runSuite(page, tag) {
  const seen = new Set();
  const mark = (sel) => { seen.add(sel); };

  await page.goto(`${URL_}#list`);
  await page.waitForSelector('#list-groups .row');

  // Share list while locked: the pairing passphrase sheet
  await openMenu(page);
  await page.click('#export-menu [data-action="sharelist"]');
  await check(page, '#pair-unlock-sheet', tag);
  mark('#pair-unlock-sheet');
  await closeTop(page);

  await unlock(page);
  await page.goto(`${URL_}#list`);
  await page.waitForSelector('#list-groups .row');

  // Share list
  await openMenu(page);
  await page.click('#export-menu [data-action="sharelist"]');
  await check(page, '#share-sheet', tag);
  mark('#share-sheet');

  // Confirm (Stop syncing on a freshly created pairing)
  if (await page.$('#share-stop')) {
    await page.click('#share-stop');
    await check(page, '#confirm-dlg', tag);
    mark('#confirm-dlg');
    await closeTop(page); // confirm
  }
  await closeTop(page); // share

  // Backup & restore
  await openMenu(page);
  await page.click('#export-menu [data-action="backup"]');
  await check(page, '#backup-sheet', tag);
  mark('#backup-sheet');
  await closeTop(page);

  // Settings + Theme, App icon, Household
  await openMenu(page);
  await page.click('#export-menu [data-action="settings"]');
  await check(page, '#settings-sheet', tag);
  mark('#settings-sheet');
  for (const [action, sel] of [['theme', '#theme-sheet'], ['appicon', '#icon-sheet'], ['household', '#household-sheet']]) {
    await page.click(`#settings-sheet [data-set="${action}"]`);
    await check(page, sel, tag);
    mark(sel);
    await closeTop(page);
    await page.waitForSelector('#settings-sheet[open]');
  }
  await closeTop(page);

  // About
  await openMenu(page);
  await page.click('#export-menu [data-action="about"]');
  await check(page, '#about-sheet', tag);
  mark('#about-sheet');
  await closeTop(page);

  // Add item
  await page.click('#fab');
  await check(page, '#item-sheet', tag);
  mark('#item-sheet');
  await closeTop(page);

  const opened = async (sel, ms = 5000) => page.waitForSelector(`${sel}[open]`, { timeout: ms }).then(() => true).catch(() => false);
  const tap = async (sel) => {
    const loc = page.locator(sel).first();
    if (await loc.count() === 0) return false;
    await loc.scrollIntoViewIfNeeded().catch(() => {});
    await loc.click({ timeout: 4000, force: true }).catch(() => loc.evaluate((e) => e.click()));
    return true;
  };

  // Recipe "Add missing to list" sheet
  await page.goto(`${URL_}#recipes/r/u-shots001`);
  await page.waitForSelector('#rx-add-missing, .rx-cta .btn-primary', { timeout: 10000 }).catch(() => {});
  if (await tap('#rx-add-missing, .rx-cta .btn-primary') && await opened('#rx-sheet')) {
    await check(page, '#rx-sheet', tag);
    mark('#rx-sheet');
    await closeTop(page);
  }

  // Favorites item (the edit control is in the swipe actions; click it in the DOM) + meal rename
  await page.goto(`${URL_}#favorites`);
  await page.waitForSelector('[data-fav-edit]', { timeout: 10000 }).catch(() => {});
  const favClicked = await page.evaluate(() => {
    const b = document.querySelector('#fav-items [data-fav-edit], #fav-list [data-fav-edit], [data-fav-edit]');
    if (!b) return false;
    b.click();
    return true;
  });
  if (favClicked && await opened('#fav-sheet')) {
    await check(page, '#fav-sheet', tag);
    mark('#fav-sheet');
    await closeTop(page);
  }
  await tap('[data-fav-tab="meals"]');
  await page.waitForTimeout(150);
  if (await tap('[data-meal-rename]') && await opened('#meal-sheet')) {
    await check(page, '#meal-sheet', tag);
    mark('#meal-sheet');
    await closeTop(page);
  }

  // Unlock once for Shop / Scan / Weekly ads
  await unlock(page);
  await page.waitForSelector('#shop-open:not([hidden])', { timeout: 30000 }).catch(() => {});
  await page.waitForSelector('#shop-dept-grid > *, #shop-sale-list li, #shop-q', { timeout: 10000 }).catch(() => {});

  // Shop item sheet: pick a department, then open a result row (the .cat-row button, not the star)
  if (await page.$('#shop-dept-grid > *')) {
    await page.evaluate(() => document.querySelector('#shop-dept-grid > *')?.click());
    await page.waitForSelector('#shop-results li button.cat-row', { timeout: 8000 }).catch(() => {});
  }
  if (!await page.$('#shop-results li button.cat-row')) {
    if (await page.$('#shop-q')) {
      await page.fill('#shop-q', 'milk');
      await page.evaluate(() => document.getElementById('shop-search-form')?.requestSubmit());
      await page.waitForSelector('#shop-results li button.cat-row', { timeout: 8000 }).catch(() => {});
    }
  }
  const shopClicked = await page.evaluate(() => {
    const b = document.querySelector('#shop-results li button.cat-row, #shop-sale-list li button.cat-row');
    if (!b) return false;
    b.click();
    return true;
  });
  if (shopClicked && await opened('#shop-sheet')) {
    await check(page, '#shop-sheet', tag);
    mark('#shop-sheet');
    await closeTop(page);
  }

  // Scanner
  await page.goto(`${URL_}#list`).catch(() => {});
  if (await tap('#scan-fab') && await opened('#scan-sheet', 8000)) {
    await check(page, '#scan-sheet', tag);
    mark('#scan-sheet');
    await closeTop(page);
  }

  // Weekly ads
  await page.goto(`${URL_}#list`);
  await page.waitForSelector('#list-groups .row');
  await openMenu(page);
  await tap('#export-menu [data-action="ads"]');
  if (await opened('#ads-sheet', 8000)) {
    await check(page, '#ads-sheet', tag);
    mark('#ads-sheet');
    await closeTop(page);
  }

  // Restore sheet: open it empty so the surface still gets a check
  await page.evaluate(() => document.getElementById('load-sheet')?.showModal());
  if (await opened('#load-sheet', 3000)) {
    await check(page, '#load-sheet', tag);
    mark('#load-sheet');
    await closeTop(page);
  }

  return seen;
}

const expected = [
  '#pair-unlock-sheet', '#share-sheet', '#backup-sheet', '#settings-sheet', '#theme-sheet', '#icon-sheet', '#household-sheet',
  '#about-sheet', '#item-sheet', '#confirm-dlg', '#rx-sheet', '#fav-sheet', '#meal-sheet',
  '#shop-sheet', '#scan-sheet', '#ads-sheet', '#load-sheet',
];

const ONLY_MODE = process.env.SHEET_MODE;
const ONLY_THEME = process.env.SHEET_THEME;
for (const mode of ['light', 'dark']) {
  for (const theme of THEME_IDS) {
    if (ONLY_MODE && mode !== ONLY_MODE) continue;
    if (ONLY_THEME && theme !== ONLY_THEME) continue;
    const tag = `${theme}/${mode}`;
    const { ctx, page, errors } = await session(theme, mode);
    let seen = new Set();
    try { seen = await runSuite(page, tag); }
    catch (err) { ok(false, `${tag}: suite threw ${err && err.message ? err.message : err}`); }
    for (const sel of expected) {
      if (!seen.has(sel)) ok(false, `${tag}: did not open ${sel}`);
    }
    ok(errors.length === 0, `${tag}: no console errors ${errors.join(' | ').slice(0, 200)}`);
    await ctx.close();
  }
}

await browser.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
