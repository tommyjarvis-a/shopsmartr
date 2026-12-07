// v0.4.5 row swipe: the gesture state machine (threshold, axis lock, one open row, full swipe) and the wiring contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createGesture, createGroup, ACT_W, LOCK_PX, OPEN_PX, FULL_FRAC, HOLD_MS } from '../src/swipe.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const W = 2 * ACT_W;
const mk = (o = {}) => createGesture({ width: 375, actionsW: W, ...o });
const drag = (g, dx, dy = 0, x0 = 300, y0 = 100) => { g.down(x0, y0); let r; for (let i = 1; i <= 10; i++) r = g.move(x0 + (dx * i) / 10, y0 + (dy * i) / 10); return r; };

test('swipe: a tap (no movement past the lock) is a tap and never moves the row', () => {
  const g = mk(); g.down(100, 100);
  assert.equal(g.move(100 + LOCK_PX - 1, 100).phase, 'pending');
  assert.equal(g.up().result, 'tap');
  const o = mk({ startOpen: true }); o.down(100, 100);
  assert.deepEqual(o.up(), { result: 'tap', offset: -W }, 'a tap on an open row reports tap (the wiring closes it)');
});

test('swipe: axis lock. Mostly vertical hands the touch to scrolling, mostly horizontal captures it', () => {
  const v = mk(); const r = drag(v, -30, 60);
  assert.equal(r.phase, 'scroll'); assert.equal(v.offset, 0, 'a scroll never offsets the row');
  assert.equal(v.up().result, 'none');
  const h = mk(); assert.equal(drag(h, -60, 12).phase, 'swiping');
  const tie = mk(); tie.down(0, 0); assert.equal(tie.move(-20, 20).phase, 'scroll', 'ties go to scrolling');
  const once = mk(); once.down(0, 0); once.move(0, 30); once.move(-80, 30);
  assert.equal(once.phase, 'scroll', 'the axis stays locked for the rest of the touch');
  const right = mk(); assert.equal(drag(right, 80).phase, 'ignore', 'a rightward drag on a closed row does nothing');
  assert.equal(right.up().result, 'none');
});

test('swipe: threshold. Snaps open from OPEN_PX, back closed below it; the row follows the finger within limits', () => {
  const g = mk(); drag(g, -(OPEN_PX - 4)); assert.equal(g.up().result, 'close');
  const o = mk(); drag(o, -(OPEN_PX + 4)); assert.equal(o.offset, -(OPEN_PX + 4)); assert.equal(o.up().result, 'open');
  const c = mk({ canFull: false }); drag(c, -300);
  assert.ok(c.offset >= -W * 1.2 - 0.001 && c.offset < -W, 'without a full swipe the row stops a little past the buttons');
  assert.equal(c.up().result, 'open', 'and snaps to the open position');
  const ok = mk(); drag(ok, -100); assert.equal(ok.offset, -100);
});

test('swipe: an open row closes by dragging back far enough, and stays open for a small nudge', () => {
  const g = mk({ startOpen: true }); drag(g, OPEN_PX + 4); assert.equal(g.up().result, 'close');
  const n = mk({ startOpen: true }); drag(n, OPEN_PX - 8); assert.equal(n.up().result, 'open');
  const more = mk({ startOpen: true }); const r = drag(more, -20); assert.equal(r.offset, -W - 20); assert.equal(more.up().result, 'open');
});

test('swipe: a full swipe (past FULL_FRAC of the row) is a full swipe; short of it just opens', () => {
  const g = mk(); drag(g, -(375 * FULL_FRAC + 5)); assert.equal(g.up().result, 'full');
  const s = mk(); drag(s, -(375 * FULL_FRAC - 20)); assert.equal(s.up().result, 'open');
  const big = mk(); drag(big, -900); assert.equal(big.offset, -375, 'never past the row width');
  const noFull = mk({ canFull: false }); drag(noFull, -340); assert.equal(noFull.up().result, 'open', 'Shop rows have nothing to remove: no full swipe');
});

test('swipe: long-press opens a closed row only if it has not moved; the browser taking the touch reverts', () => {
  const g = mk(); g.down(0, 0); assert.equal(g.hold().result, 'hold');
  const m = mk(); drag(m, -50); assert.equal(m.hold().result, 'none');
  const o = mk({ startOpen: true }); o.down(0, 0); assert.equal(o.hold().result, 'none');
  const c = mk(); drag(c, -50); assert.deepEqual(c.cancel(), { result: 'close', moved: true });
  const co = mk({ startOpen: true }); co.down(0, 0); assert.deepEqual(co.cancel(), { result: 'open', moved: false });
  assert.ok(HOLD_MS >= 350 && HOLD_MS <= 800);
});

test('swipe: only one row is open at a time', () => {
  const group = createGroup(); const log = [];
  const mkRow = (n) => { const c = { close() { log.push(`close ${n}`); group.closed(c); } }; return c; };
  const a = mkRow('a'), b = mkRow('b');
  group.open(a); assert.equal(group.current, a);
  group.open(b); assert.deepEqual(log, ['close a']); assert.equal(group.current, b);
  group.open(b); assert.deepEqual(log, ['close a'], 're-opening the open row closes nothing');
  group.closeAll(); assert.deepEqual(log, ['close a', 'close b']); assert.equal(group.current, null);
});

test('swipe: wiring contract (templates, CSS, accessibility paths, undo reuse)', () => {
  const html = read('index.html'), css = read('style.css'), sw = read('src/swipe.js'), ui = read('src/ui.js');
  for (const id of ['tpl-item', 'tpl-cat-row', 'tpl-fav']) {
    const t = html.match(new RegExp(`<template id="${id}">([\\s\\S]*?)</template>`))[1];
    assert.match(t, /class="r2-actions"/, `${id} has the revealed actions`);
    assert.ok(!/class="[^"]*\b(r2-low|r2-high)\b/.test(t), `${id} has no always-visible side controls`);
  }
  assert.match(html.match(/<template id="tpl-item">([\s\S]*?)<\/template>/)[1], /data-fav-star[\s\S]*data-remove/);
  assert.match(html.match(/<template id="tpl-fav">([\s\S]*?)<\/template>/)[1], /data-fav-add[\s\S]*r2-actions[\s\S]*data-fav-remove/, 'the + List button stays visible');
  assert.match(css, /--r2-act-w:\s*84px/); assert.equal(ACT_W, 84);
  assert.match(css, /\.r2\.sw \{[^}]*touch-action: pan-y/);
  assert.match(css, /\.r2 \.r2-actions \.r2-act \{[^}]*height: 100%/, 'action buttons are the full 72px row height');
  assert.match(sw, /pointerdown[\s\S]*pointermove[\s\S]*pointerup[\s\S]*pointercancel/);
  assert.match(sw, /e\.key === 'ContextMenu' \|\| \(e\.key === 'F10' && e\.shiftKey\)/);
  assert.match(sw, /'contextmenu'/); assert.match(sw, /HOLD_MS/); assert.match(sw, /focusin/);
  assert.match(sw, /btns\[btns\.length - 1\]\.click\(\)/, 'a full swipe presses the row\'s own Remove button, so the existing undo toast runs');
  assert.ok(!/innerHTML/.test(sw));
  assert.match(ui, /attachSwipe\(li, \{ canFull: false \}\)/, 'Shop rows reveal Favorite only');
  const app = read('src/app.js');
  assert.match(app, /function removeWithUndo[\s\S]*UI\.toast\(`Removed \$\{it\.name\}`/);
  assert.match(app, /function removeFavWithUndo[\s\S]*UI\.toast\(`Removed \$\{it\.name\} from Favorites`/);
});
