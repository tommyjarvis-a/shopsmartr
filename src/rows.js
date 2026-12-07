// v0.4.5: the one item-row layout every tab uses (.r2 in style.css): the name on top (up to 2 lines), one small
// muted details line under it, and the same fixed row height everywhere. These helpers fill the details line;
// the templates in index.html and the recipe rows in rx.js share the same classes.

/** One details part -> a <span> (or null when empty). A part is a string, a Node, or { text, cls }. */
export function metaPart(p) {
  if (p == null || p === false || p === '') return null;
  if (typeof Node !== 'undefined' && p instanceof Node) return p;
  const o = typeof p === 'object' ? p : { text: String(p) };
  if (!o.text) return null;
  const s = document.createElement('span');
  if (o.cls) s.className = o.cls;
  s.textContent = o.text;
  return s;
}
/** Details parts in order (empty ones skipped); the "·" between them comes from CSS. */
export const metaParts = (parts) => parts.map(metaPart).filter(Boolean);
/** Put parts at the start of a details line (before any spans the template already has). */
export function prependMeta(el, parts) { el.prepend(...metaParts(parts)); return el; }
/** The quantity part: the number keeps its own [data-qty] span; the small "Qty" label shows only with a number. */
export function setQty(root, text) {
  const q = root.querySelector('[data-qty]');
  if (q) q.textContent = text ?? '';
  const l = root.querySelector('[data-qty-lbl]');
  if (l) l.hidden = !text;
}
/** The aisle part: bold in the accent colour (AA checked in every theme). */
export const aislePart = (text) => (text ? { text, cls: 'r2-aisle' } : null);
