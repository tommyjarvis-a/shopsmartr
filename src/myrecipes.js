// v0.4.5: "My Recipes" is one list of every recipe the user has saved (starred from Browse) or imported.
// It is a view over the two stores that already exist (Favorites' saved recipes and the imported-recipes store), so
// nothing is rewritten and nothing can be lost: the same inputs always give the same list (idempotent), and a
// backup keeps carrying both stores exactly as before. Duplicates are folded: same id first, then same normalised
// page URL; the richer record is the one shown.

/** Tracking params that don't identify a recipe (stripped). utm_* covers the whole family. */
const TRACKING = /^(utm_.*|fbclid|gclid|gclsrc|dclid|gbraid|wbraid|msclkid|mc_cid|mc_eid|mc_tc|igshid|twclid|yclid|ttclid|_hsenc|_hsmi|mkt_tok|wickedid|zanpid|srsltid|icid|ncid)$/i;

/**
 * A page address reduced to what identifies the recipe (L76).
 * Lowercases the scheme and host (and drops a leading "www."), keeps the path's case, drops the #fragment,
 * strips known tracking params, and keeps every other query param with the keys (and values) sorted.
 */
export function normUrl(u) {
  if (typeof u !== 'string' || !u.trim()) return '';
  let x;
  try { x = new URL(u.trim()); } catch { return ''; }
  if (x.protocol !== 'https:' && x.protocol !== 'http:') return '';
  const host = x.hostname.toLowerCase().replace(/^www\./, '');
  const path = x.pathname.replace(/\/+$/, '');
  const params = [...x.searchParams].filter(([k]) => !TRACKING.test(k));
  params.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  const q = new URLSearchParams(params).toString();
  return `${x.protocol}//${host}${path}${q ? `?${q}` : ''}`;
}

/** How much a record knows: used to keep the richer of two entries for the same recipe. */
export function richness(r) {
  if (!r) return 0;
  const n = (a) => (Array.isArray(a) ? a.length : 0);
  return (r.image ? 2 : 0) + Math.min(n(r.ing) + n(r.ingredients), 40) + Math.min(n(r.steps), 20) + (r.time || r.times ? 2 : 0) + (r.url ? 1 : 0) + (r.servings ? 1 : 0) + (r.rating ? 1 : 0);
}

const stamp = (e) => Date.parse(e.at) || 0;

/**
 * saved: Favorites' saved-recipe rows ({ id, source, title, image, savedAt }).
 * user: prepared imported recipes ({ id, title, url, image, ing, … }) with an optional importedAt.
 * byId: Map of feed recipes by id (to show a saved recipe's full record when the feed is open).
 * Returns [{ id, recipe, saved, imported, also: [absorbed ids] }], newest first.
 */
export function myRecipes({ saved = [], user = [], byId = new Map() } = {}) {
  const entries = [];
  for (const u of user) entries.push({ id: String(u.id), recipe: u, saved: false, imported: true, at: u.importedAt, also: [] });
  for (const s of saved) {
    const full = byId.get?.(s.id);
    entries.push({ id: String(s.id), recipe: full ?? { ...s, ing: [], time: null }, saved: true, imported: false, at: s.savedAt, also: [] });
  }
  const fold = (keep, other) => {
    const d = richness(other.recipe) - richness(keep.recipe);
    const win = d > 0 || (d === 0 && (other.imported && !keep.imported || (other.imported === keep.imported && other.id < keep.id))) ? other : keep;   // ties: an import, then the lower id (same answer in any order)
    const lose = win === keep ? other : keep;
    return { id: win.id, recipe: win.recipe, saved: keep.saved || other.saved, imported: keep.imported || other.imported, at: stamp(keep) >= stamp(other) ? keep.at : other.at, also: [...new Set([...keep.also, ...other.also, ...(lose.id !== win.id ? [lose.id] : [])])] };
  };
  const byIdMap = new Map();
  for (const e of entries) byIdMap.set(e.id, byIdMap.has(e.id) ? fold(byIdMap.get(e.id), e) : e);
  const byUrl = new Map(); const out = [];
  for (const e of byIdMap.values()) {
    const k = normUrl(e.recipe.url);
    if (k && byUrl.has(k)) { const i = byUrl.get(k); out[i] = fold(out[i], e); continue; }
    if (k) byUrl.set(k, out.length);
    out.push(e);
  }
  return out.sort((a, b) => stamp(b) - stamp(a) || a.id.localeCompare(b.id)).map(({ at, ...rest }) => rest);
}
