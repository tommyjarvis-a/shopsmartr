// v0.4.5: swipe a row left to reveal its actions (iOS Mail style: Favorite, Remove; a full swipe removes).
// Two parts: a pure gesture state machine (createGesture, unit-tested without a DOM) and attachSwipe, which wires
// pointer events, keyboard and long-press onto a row. The row's action buttons are real buttons in the row's markup
// (.r2-actions in index.html), so they keep their labels and handlers and stay in the accessibility tree.

/** Width of one revealed action button in px (must equal --r2-act-w in style.css; a test pins it). */
export const ACT_W = 84;
export const LOCK_PX = 10;         // movement before the gesture picks an axis
export const OPEN_PX = 40;         // a swipe this long (from closed) snaps open; dragging back this far closes
export const FULL_FRAC = 0.6;      // a swipe past this fraction of the row width is a full swipe (remove)
export const HOLD_MS = 500;        // long-press opens the row (the touch alternative to swiping)
const OVER = 1.2;                  // without a full swipe, the row can be pulled this far past the buttons

/**
 * One touch's gesture. Phases: pending (not moved enough), swiping (horizontal lock), scroll (vertical lock: the
 * browser scrolls, we stay out), ignore (a rightward drag on a closed row), done.
 * offset is the row's translateX in px: 0 closed, -actionsW open, down to -width on a full swipe.
 */
export function createGesture({ width, actionsW, canFull = true, startOpen = false, lock = LOCK_PX, openAt = OPEN_PX, fullFrac = FULL_FRAC }) {
  const base = startOpen ? -actionsW : 0;
  let phase = 'idle', x0 = 0, y0 = 0, offset = base;
  const limit = canFull ? width : actionsW * OVER;
  const clamp = (v) => Math.max(-limit, Math.min(0, v));
  return {
    get phase() { return phase; },
    get offset() { return offset; },
    down(x, y) { phase = 'pending'; x0 = x; y0 = y; offset = base; return { phase }; },
    move(x, y) {
      if (phase === 'pending') {
        const dx = x - x0, dy = y - y0;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < lock) return { phase, offset };
        if (Math.abs(dy) >= Math.abs(dx)) phase = 'scroll';                 // vertical wins ties: scrolling stays easy
        else if (!startOpen && dx > 0) phase = 'ignore';                   // nothing to reveal to the right of a closed row
        else phase = 'swiping';
      }
      if (phase === 'swiping') offset = clamp(base + (x - x0));
      return { phase, offset };
    },
    /** The finger lifted. result: tap | open | close | full | none. */
    up() {
      const was = phase; phase = 'done';
      if (was === 'pending') return { result: 'tap', offset: base };
      if (was !== 'swiping') return { result: 'none', offset: base };
      if (canFull && -offset >= width * fullFrac) return { result: 'full', offset };
      if (startOpen) return { result: -offset > actionsW - openAt ? 'open' : 'close', offset };
      return { result: -offset >= openAt ? 'open' : 'close', offset };
    },
    /** Held without moving: opens a closed row. */
    hold() {
      if (phase !== 'pending' || startOpen) return { result: 'none' };
      phase = 'done';
      return { result: 'hold' };
    },
    /** The browser took the touch (pointercancel): go back to where the row was. */
    cancel() { const was = phase; phase = 'done'; return { result: startOpen ? 'open' : 'close', moved: was === 'swiping' }; },
  };
}

/** Only one row is open at a time: opening a row closes the previous one. */
export function createGroup() {
  let cur = null;
  return {
    get current() { return cur; },
    open(c) { if (cur && cur !== c) cur.close(); cur = c; },
    closed(c) { if (cur === c) cur = null; },
    closeAll() { const c = cur; cur = null; if (c) c.close(); },
  };
}
export const swipeGroup = createGroup();

let docWired = false;
function wireDocument(group) {
  if (docWired || typeof document === 'undefined') return;
  docWired = true;
  // A touch anywhere outside the open row (another row, the header, the page) closes it; that touch still does its job.
  document.addEventListener('pointerdown', (e) => { const c = group.current; if (c && !c.li.contains(e.target)) c.close(); }, true);
  window.addEventListener('hashchange', () => group.closeAll());
}

/**
 * Makes a row swipeable. The row needs a .r2-actions child holding the action buttons (the last one is the full-swipe
 * action). Returns { open, close, isOpen, li } or null when the row has no actions.
 */
export function attachSwipe(li, { group = swipeGroup, canFull = true } = {}) {
  const acts = li.querySelector(':scope > .r2-actions');
  const btns = acts ? [...acts.querySelectorAll('button')] : [];
  if (!acts || !btns.length) { acts?.remove(); return null; }
  wireDocument(group);
  const W = btns.length * ACT_W;
  let isOpen = false, g = null, pid = null, holdT = 0, snapT = 0, dragging = false;
  li.classList.add('sw');
  li.style.setProperty('--r2-aw', `${W}px`);

  const setOffset = (px) => { li.style.setProperty('--r2-sx', `${px}px`); li.style.setProperty('--r2-aw', `${Math.max(W, -px)}px`); };
  const snapTo = (px) => {
    li.classList.add('r2-snap'); setOffset(px);
    clearTimeout(snapT); snapT = setTimeout(() => li.classList.remove('r2-snap'), 260);
  };
  let unsuppress = null;
  const suppressClick = () => {
    unsuppress?.();
    const stop = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
    li.addEventListener('click', stop, true);
    const t = setTimeout(() => unsuppress?.(), 350);
    unsuppress = () => { clearTimeout(t); li.removeEventListener('click', stop, true); unsuppress = null; };
  };
  const ctrl = {
    li,
    get isOpen() { return isOpen; },
    open() { isOpen = true; li.dataset.swipe = 'open'; group.open(ctrl); snapTo(-W); },
    close() { isOpen = false; delete li.dataset.swipe; group.closed(ctrl); snapTo(0); },
  };
  const full = () => {
    li.classList.add('r2-snap'); setOffset(-li.clientWidth);
    clearTimeout(snapT);
    snapT = setTimeout(() => { li.classList.remove('r2-snap'); unsuppress?.(); btns[btns.length - 1].click(); if (li.isConnected) ctrl.close(); }, 180);   // the finger-lift click is long gone; this one is ours
  };
  const end = () => { clearTimeout(holdT); g = null; pid = null; if (dragging) { dragging = false; li.classList.remove('r2-drag'); } };

  li.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || !e.isPrimary || (e.button ?? 0) !== 0 || g) return;
    if (acts.contains(e.target)) return;                                      // the revealed buttons are plain taps
    g = createGesture({ width: li.clientWidth, actionsW: W, canFull, startOpen: isOpen });
    g.down(e.clientX, e.clientY); pid = e.pointerId;
    holdT = setTimeout(() => { if (g && g.hold().result === 'hold') { end(); suppressClick(); ctrl.open(); } }, HOLD_MS);
  });
  li.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== pid) return;
    const r = g.move(e.clientX, e.clientY);
    if (r.phase === 'swiping') {
      if (!dragging) {
        dragging = true; clearTimeout(holdT); clearTimeout(snapT); li.classList.remove('r2-snap'); li.classList.add('r2-drag');
        try { li.setPointerCapture(e.pointerId); } catch { /* synthetic or finished pointer: events still reach the row */ }
      }
      setOffset(r.offset);
      if (e.cancelable) e.preventDefault();
    } else if (r.phase === 'scroll' || r.phase === 'ignore') end();            // vertical: the browser scrolls; we stay out
  });
  const finish = (e) => {
    if (!g || e.pointerId !== pid) return;
    const r = g.up(); const wasOpen = isOpen;
    try { li.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
    end();
    if (r.result === 'tap') { if (wasOpen) { suppressClick(); ctrl.close(); } }   // a tap on an open row only closes it
    else if (r.result === 'open') { suppressClick(); ctrl.open(); }
    else if (r.result === 'close') { suppressClick(); ctrl.close(); }
    else if (r.result === 'full') { suppressClick(); full(); }
  };
  li.addEventListener('pointerup', finish);
  li.addEventListener('pointercancel', (e) => {
    if (!g || e.pointerId !== pid) return;
    const moved = g.cancel().moved; end();
    if (moved) snapTo(isOpen ? -W : 0);
  });

  // Non-touch paths: context menu / long-press, Shift+F10 or the Menu key, Escape, and focusing a revealed button.
  li.addEventListener('contextmenu', (e) => { e.preventDefault(); ctrl.open(); });
  li.addEventListener('keydown', (e) => {
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault(); ctrl.open();
      btns[0].focus({ preventScroll: true });
    } else if (e.key === 'Escape' && isOpen) {
      e.stopPropagation(); ctrl.close();
      if (acts.contains(document.activeElement)) li.querySelector('.r2-body, .body')?.focus({ preventScroll: true });
    }
  });
  li.addEventListener('focusin', (e) => {
    // Browsers scroll a clipped row to a focused child; keep the row itself still.
    if (li.scrollLeft) li.scrollLeft = 0;
    if (!isOpen && acts.contains(e.target) && e.target.matches(':focus-visible')) ctrl.open();
  });
  li.addEventListener('focusout', (e) => { if (isOpen && e.relatedTarget && !li.contains(e.relatedTarget)) ctrl.close(); });
  li.addEventListener('scroll', () => { li.scrollLeft = 0; });
  // Using a button closes the row after a touch or click; a keyboard activation leaves it open so focus stays visible.
  acts.addEventListener('click', (e) => { if (e.detail !== 0 && isOpen) ctrl.close(); }, true);   // capture: the star button stops its clicks from bubbling
  return ctrl;
}
