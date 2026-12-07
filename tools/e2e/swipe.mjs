// Dev-only: browser test of the row swipe (v0.4.5). FAKE data only. Uses synthetic pointer events for the gesture
// itself, plus real touch input through Chrome DevTools for "vertical scroll still works" and one real swipe.
//   E2E_PLAYWRIGHT_DIR=~/pw E2E_CHROME=/usr/bin/google-chrome node tools/e2e/swipe.mjs
import { createRequire } from 'node:module';
import { join, resolve as resolvePath } from 'node:path';
import { startFakeApp } from './fake-app.mjs';

const require = createRequire(join(resolvePath(process.env.E2E_PLAYWRIGHT_DIR || process.cwd()), 'x.js'));
const { chromium } = require('playwright');
const { URL_, PASS, seeds, LONG_MILK } = await startFakeApp({ label: 'swipe' });
const browser = await chromium.launch({ ...(process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {}), args: ['--no-sandbox'] });
let fails = 0;
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails++; };

const ctx = await browser.newContext({ viewport: { width: 430, height: 900 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.addInitScript((s) => { if (!sessionStorage.getItem('seeded')) { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); } }, seeds);

// synthetic touch pointer events on a row: down, a few moves, up (dx/dy relative to the row's centre-right)
async function gesture(sel, { dx = 0, dy = 0, hold = 0, up = true, id = 7, from = 0.85 } = {}) {
  await page.evaluate(async ([sel, dx, dy, hold, up, id, from]) => {
    const li = document.querySelector(sel); const r = li.getBoundingClientRect();
    const x0 = r.left + r.width * from, y0 = r.top + r.height / 2;
    const ev = (type, x, y) => li.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1 }));
    ev('pointerdown', x0, y0);
    for (let i = 1; i <= 8; i++) { ev('pointermove', x0 + (dx * i) / 8, y0 + (dy * i) / 8); await new Promise((r) => setTimeout(r, 8)); }
    if (hold) await new Promise((r) => setTimeout(r, hold));
    if (up) ev('pointerup', x0 + dx, y0 + dy);
  }, [sel, dx, dy, hold, up, id, from]);
  await page.waitForTimeout(320);
}
const R = (n) => `#list-groups [data-item-id]:nth-of-type(${n})`;
const rowSel = (name) => `xpath=//*[@id="list-groups"]//li[.//*[@data-name][normalize-space()="${name}"]]`;
const state = (sel) => page.$eval(sel, (li) => ({ open: li.dataset.swipe === 'open', sx: li.style.getPropertyValue('--r2-sx'), h: Math.round(li.getBoundingClientRect().height) }));
const openRows = () => page.$$eval('.r2.sw[data-swipe="open"]', (n) => n.length);
const names = () => page.$$eval('#list-groups [data-name]', (n) => n.map((x) => x.textContent));
const toastText = () => page.$eval('#toast', (t) => (t.hidden ? '' : t.innerText.replace(/\s+/g, ' ').trim()));

await page.goto(`${URL_}#list`); await page.waitForSelector('#list-groups .row');
const first = '#list-groups li.row:nth-of-type(1)';
const rows = await page.$$eval('#list-groups li.row', (n) => n.map((x) => x.dataset.itemId));
const sel = (i) => `#list-groups li[data-item-id="${rows[i]}"]`;
console.log('rows', rows.length);

// ---- closed state: no always-visible star or X; full-width name; 72px ----
ok(rows.length >= 5, 'A: list has rows');
const vis = await page.$$eval('#list-groups li.row', (lis) => lis.map((li) => {
  const lr = li.getBoundingClientRect();
  return [...li.querySelectorAll('.r2-actions button')].some((b) => { const r = b.getBoundingClientRect(); return r.right <= lr.right + 0.5 && r.left < lr.right - 1; });
}));
ok(!vis.some(Boolean), 'A: the Favorite and Remove buttons are not visible on any closed row');
const nameW = await page.$eval(sel(0), (li) => { const b = li.querySelector('.r2-body').getBoundingClientRect(); const l = li.getBoundingClientRect(); return [Math.round(b.right), Math.round(l.right)]; });
ok(nameW[1] - nameW[0] <= 14, `A: the name and details use the full row width (body right ${nameW[0]}, row right ${nameW[1]})`);
ok((await page.$$eval('#list-groups li.row', (n) => [...new Set(n.map((x) => Math.round(x.getBoundingClientRect().height)))])).join() === '72', 'A: every row is 72px');

// ---- swipe left below the threshold, then past it ----
await gesture(sel(0), { dx: -25 });
ok(!(await state(sel(0))).open, 'B: a 25px swipe snaps back closed');
await gesture(sel(0), { dx: -110 });
let s0 = await state(sel(0));
ok(s0.open && s0.sx === '-168px', `B: a 110px swipe opens the row (offset ${s0.sx})`);
ok(s0.h === 72, 'B: an open row is still 72px');
const btn = await page.$eval(`${sel(0)} [data-remove]`, (b) => { const r = b.getBoundingClientRect(); const li = b.closest('li').getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), inside: r.left >= li.left && r.right <= li.right + 0.5, color: getComputedStyle(b).color, bg: getComputedStyle(b).backgroundColor }; });
ok(btn.w >= 44 && btn.h >= 44 && btn.inside, `B: Remove is on screen and ${btn.w}x${btn.h}px`);
const favb = await page.$eval(`${sel(0)} [data-fav-star]`, (b) => { const r = b.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), text: b.innerText.trim() }; });
ok(favb.w >= 44 && favb.h >= 44 && favb.text === 'Favorite', `B: Favorite is ${favb.w}x${favb.h}px, labelled "${favb.text}"`);

// ---- one open at a time ----
await gesture(sel(1), { dx: -110, id: 8 });
ok((await state(sel(1))).open && !(await state(sel(0))).open && (await openRows()) === 1, 'C: swiping another row closes the first; exactly one is open');
// tapping elsewhere closes it (and that touch still works)
await page.evaluate(() => document.querySelector('h1, .app-title, header').dispatchEvent(new PointerEvent('pointerdown', { pointerId: 9, pointerType: 'touch', isPrimary: true, bubbles: true, clientX: 10, clientY: 10, button: 0 })));
await page.waitForTimeout(300);
ok((await openRows()) === 0, 'C: a touch outside the row closes the open row');

// ---- axis lock: a vertical drag never opens ----
await gesture(sel(2), { dx: -20, dy: 60 });
ok(!(await state(sel(2))).open && (await state(sel(2))).sx === '', 'D: a mostly vertical drag does not move the row');
await gesture(sel(2), { dx: 20, dy: 0 });
ok(!(await state(sel(2))).open, 'D: a rightward drag on a closed row does nothing');

// ---- tap-to-check and edit still work; a tap on an open row only closes it ----
const before = await page.$eval(`${sel(1)} [data-check]`, (c) => c.checked);
await page.touchscreen.tap(...(await page.$eval(`${sel(1)} .cbx-wrap`, (e) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })));
await page.waitForTimeout(200);
ok((await page.$eval(`${sel(1)} [data-check]`, (c) => c.checked)) !== before, 'E: tapping the checkbox still checks the item');
await page.touchscreen.tap(...(await page.$eval(`${sel(1)} .cbx-wrap`, (e) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })));
await page.waitForTimeout(200);
await page.touchscreen.tap(...(await page.$eval(`${sel(3)} [data-edit]`, (e) => { const r = e.getBoundingClientRect(); return [r.left + 40, r.top + 20]; })));
await page.waitForTimeout(300);
ok(await page.$eval('dialog[open]', () => true).catch(() => false), 'E: tapping a row still opens its editor');
await page.evaluate(() => document.getElementById('item-sheet').close()); await page.waitForTimeout(250);
await gesture(sel(3), { dx: -110 });
const checkedBefore = await page.$eval(`${sel(3)} [data-check]`, (c) => c.checked);
await page.touchscreen.tap(...(await page.$eval(sel(3), (li) => [100, li.getBoundingClientRect().top + 30])));   // on the slid-over face
await page.waitForTimeout(350);
ok(!(await state(sel(3))).open, 'E: tapping the face of an open row closes it');
ok(!(await page.$eval('dialog[open]', () => true).catch(() => false)), 'E: ...without opening the editor');
ok((await page.$eval(`${sel(3)} [data-check]`, (c) => c.checked)) === checkedBefore, 'E: ...or changing the check');

// ---- Favorite from the reveal: inline yellow star in the details line, labelled ----
const favName = (await page.$eval(`${sel(0)} [data-name]`, (n) => n.textContent));
ok(await page.$eval(`${sel(0)} [data-fav-mark]`, (m) => m.hidden), 'F: no star mark before it is a favorite');
await gesture(sel(0), { dx: -110 });
await page.tap(`${sel(0)} [data-fav-star]`); await page.waitForTimeout(500);
ok(!(await page.$eval(`${sel(0)} [data-fav-mark]`, (m) => m.hidden)), 'F: Favorite from the reveal shows the star mark');
const mk = await page.$eval(`${sel(0)} [data-fav-mark]`, (m) => { const meta = m.parentElement; const mr = m.getBoundingClientRect(), br = meta.getBoundingClientRect(); const visibleKids = [...meta.children].filter((c) => !c.hidden && c.getBoundingClientRect().width); return { first: visibleKids[0] === m, label: m.getAttribute('aria-label'), role: m.getAttribute('role'), fill: getComputedStyle(m.querySelector('path')).fill, stroke: getComputedStyle(m.querySelector('path')).stroke, inLine: mr.top >= br.top - 1 && mr.bottom <= br.bottom + 1 }; });
ok(mk.first && mk.label === 'Favorite' && mk.role === 'img' && mk.inLine, `F: the mark is first in the details line, role=img, label "${mk.label}"`);
ok((await page.$eval(`${sel(0)} [data-edit]`, (b) => b.getAttribute('aria-label'))).endsWith(', favorite'), 'F: the row button label ends with ", favorite"');
ok(!(await state(sel(0))).open, 'F: using an action closes the row');
ok((await page.$eval(sel(0), (li) => Math.round(li.getBoundingClientRect().height))) === 72, 'F: still 72px');

// ---- long-press opens ----
await gesture(sel(4), { hold: 700, dx: 0, id: 11 });
ok((await state(sel(4))).open, 'G: long-press opens the row');
await page.evaluate(() => document.activeElement?.blur?.());
await gesture(sel(4), { dx: 0, id: 12 }); // a tap on the open row closes it
ok(!(await state(sel(4))).open, 'G: a tap closes it again');

// ---- keyboard: Shift+F10 and the Menu key ----
await page.focus(`${sel(2)} [data-edit]`);
await page.keyboard.press('Shift+F10'); await page.waitForTimeout(300);
ok((await state(sel(2))).open && (await page.evaluate(() => document.activeElement?.hasAttribute('data-fav-star'))), 'H: Shift+F10 on a focused row opens it and focuses Favorite');
await page.keyboard.press('Tab');
ok(await page.evaluate(() => document.activeElement?.hasAttribute('data-remove')), 'H: Tab reaches Remove');
await page.keyboard.press('Escape'); await page.waitForTimeout(300);
ok(!(await state(sel(2))).open && (await page.evaluate(() => document.activeElement?.hasAttribute('data-edit'))), 'H: Escape closes the row and returns focus to the row');
await page.keyboard.press('ContextMenu'); await page.waitForTimeout(300);
ok((await state(sel(2))).open, 'H: the Menu key opens it too');
await page.keyboard.press('Escape'); await page.waitForTimeout(250);
// Tab onto a hidden action opens its row (keyboard users who Tab through)
await page.focus(`${sel(1)} [data-edit]`); await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await page.waitForTimeout(300);
const tabbed = await page.evaluate(() => document.activeElement?.closest('li')?.dataset.swipe);
ok(tabbed === 'open', 'H: tabbing onto a row\'s action buttons reveals them');
await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await page.waitForTimeout(300);
ok((await openRows()) <= 1, 'H: tabbing on never leaves two rows open');
await page.evaluate(() => document.activeElement?.blur?.()); await page.keyboard.press('Escape');

// ---- full swipe removes, with the existing Undo toast ----
await page.goto(`${URL_}#list`); await page.waitForSelector('#list-groups .row');
const n0 = (await names()).length, victim = await page.$eval(sel(4), (li) => li.querySelector('[data-name]').textContent);
await gesture(sel(4), { dx: -330, id: 13 }); await page.waitForTimeout(300);
ok((await names()).length === n0 - 1 && !(await names()).includes(victim), 'I: a full swipe removes the item');
ok((await toastText()).startsWith(`Removed ${victim}`) && (await toastText()).includes('Undo'), `I: with the Undo toast ("${await toastText()}")`);
await page.click('#toast-undo'); await page.waitForTimeout(300);
ok((await names()).length === n0 && (await names()).includes(victim), 'I: Undo puts it back');
await gesture(sel(1), { dx: -150 }); await page.tap(`${sel(1)} [data-remove]`); await page.waitForTimeout(300);
ok((await names()).length === n0 - 1, 'I: the revealed Remove button removes too');
await page.click('#toast-undo'); await page.waitForTimeout(300);

// ---- real touch input through DevTools: vertical scroll still scrolls; a real horizontal swipe reveals ----
const cdp = await ctx.newCDPSession(page);
await page.setViewportSize({ width: 430, height: 640 });
await page.goto(`${URL_}#list`); await page.waitForSelector('#list-groups .row'); await page.waitForTimeout(300);
const touch = async (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
const box = await page.$eval(sel(1), (li) => { const r = li.getBoundingClientRect(); return { x: r.left + r.width * 0.85, y: r.top + r.height / 2 }; });
await touch('touchStart', box.x, box.y);
for (let i = 1; i <= 10; i++) { await touch('touchMove', box.x - 2, box.y - i * 12); await page.waitForTimeout(16); }
await touch('touchEnd');
await page.waitForTimeout(400);
ok((await openRows()) === 0, 'J: a real vertical touch drag opens nothing');
const sy = await page.evaluate(() => scrollY);
ok(sy > 20, `J: ...and the page scrolled (scrollY ${Math.round(sy)})`);
await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(200);
const box2 = await page.$eval(sel(1), (li) => { const r = li.getBoundingClientRect(); return { x: r.left + r.width * 0.85, y: r.top + r.height / 2 }; });
await touch('touchStart', box2.x, box2.y);
for (let i = 1; i <= 10; i++) { await touch('touchMove', box2.x - i * 12, box2.y); await page.waitForTimeout(16); }
await touch('touchEnd'); await page.waitForTimeout(400);
ok((await state(sel(1))).open, 'J: a real horizontal touch swipe opens the row');
ok((await page.evaluate(() => scrollY)) < 5, 'J: ...without scrolling the page');
await page.setViewportSize({ width: 430, height: 900 });

// ---- Favorites tab: Remove only; full swipe removes with Undo ----
await page.goto(`${URL_}#favorites`); await page.waitForSelector('#fav-list .row');
const frow = '#fav-list li.row:nth-of-type(2)';
ok((await page.$$eval(`${frow} .r2-actions button`, (b) => b.length)) === 1, 'K: Favorites rows reveal just Remove');
ok(await page.$eval(`${frow} [data-fav-add]`, (b) => { const r = b.getBoundingClientRect(); return r.width >= 44 && r.height >= 36 && r.top >= 0 && getComputedStyle(b, '::before').content !== 'none'; }), 'K: the + List button stays visible, 44px wide, with its 44px tap area');
const fcount = await page.$$eval('#fav-list li.row', (n) => n.length);
await gesture(frow, { dx: -110, id: 21 });
ok((await state(frow)).open, 'K: swipe opens a Favorites row');
await gesture(frow, { dx: 0, id: 22 });
await gesture(frow, { dx: -330, id: 23 }); await page.waitForTimeout(300);
ok((await page.$$eval('#fav-list li.row', (n) => n.length)) === fcount - 1 && (await toastText()).includes('from Favorites') && (await toastText()).includes('Undo'), `K: a full swipe removes the staple with Undo ("${await toastText()}")`);
await page.click('#toast-undo'); await page.waitForTimeout(300);
ok((await page.$$eval('#fav-list li.row', (n) => n.length)) === fcount, 'K: Undo restores it');
await page.click('[data-fav-tab="meals"], button:has-text("Meals")').catch(() => {}); await page.waitForTimeout(300);
ok((await page.$$eval('#meals-list li.row.sw, #fav-meals li.row.sw, .meal li.row.sw', (n) => n.length)) >= 1, 'K: meal items swipe too');

// ---- Shop tab: Favorite only, no full-swipe remove ----
await page.goto(`${URL_}#shop`); await page.fill('#unlock-pass', PASS); await page.click('#unlock-btn');
await page.waitForSelector('#shop-open:not([hidden])');
await page.fill('#shop-q', 'milk'); await page.press('#shop-q', 'Enter');
await page.waitForSelector('#shop-results .cat-li'); await page.waitForTimeout(800);
const crow = '#shop-results .cat-li:nth-of-type(1)';
ok((await page.$$eval(`${crow} .r2-actions button`, (b) => b.length)) === 1, 'L: Shop rows reveal just Favorite');
const catCount = await page.$$eval('#shop-results .cat-li', (n) => n.length);
await gesture(crow, { dx: -330, id: 31 });
ok((await state(crow)).open && (await state(crow)).sx === '-84px' && (await page.$$eval('#shop-results .cat-li', (n) => n.length)) === catCount, 'L: a long swipe just opens (nothing to remove from the catalog)');
await page.tap(`${crow} [data-fav-star]`); await page.waitForTimeout(500);
ok(!(await page.$eval(`${crow} [data-fav-mark]`, (m) => m.hidden)), 'L: Favorite from the reveal shows the star mark on the Shop row');
ok(await page.$eval(`${crow} .r2-body`, (b) => { const l = b.closest('li').getBoundingClientRect(); return Math.round(l.right - b.getBoundingClientRect().right) <= 14; }), 'L: Shop names use the full width');

ok(!errors.filter((e) => !/Content Security Policy|example/.test(e)).length, `no console errors ${JSON.stringify(errors.slice(0, 3))}`);
await browser.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
