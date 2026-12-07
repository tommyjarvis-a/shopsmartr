// v0.4.5: small device preferences that don't belong to the list or Favorites. One key, shopsmartr:prefs:v1, a tiny JSON
// object ({ v: 1, loveNotes: true|false }), kept apart from shopsmartr:v1 like the scan history. Carried in a backup's prefs.
import { NOTES_KEY } from './lovenotes.js';

export const APP_PREFS_KEY = 'shopsmartr:prefs:v1';

/** Cleans a stored or restored value: only known fields with the right type survive. */
export function cleanAppPrefs(x) {
  const out = {};
  if (x && typeof x === 'object' && !Array.isArray(x) && typeof x.loveNotes === 'boolean') out.loveNotes = x.loveNotes;
  return out;
}
export function loadAppPrefs(storage = globalThis.localStorage) {
  try { return cleanAppPrefs(JSON.parse(storage?.getItem(APP_PREFS_KEY) ?? 'null')); } catch { return {}; }
}
export function saveAppPrefs(prefs, storage = globalThis.localStorage) {
  try { storage.setItem(APP_PREFS_KEY, JSON.stringify({ v: 1, ...cleanAppPrefs(prefs) })); return true; } catch { return false; }
}
/** A device that has already shown love notes has a rotation saved; a fresh install doesn't. */
export function hasLoveNoteState(storage = globalThis.localStorage) {
  try { return storage?.getItem(NOTES_KEY) != null; } catch { return false; }
}
/**
 * Love notes are off on a new install. A device that already has love-note state (it has been showing them) stays on:
 * the first run after the update writes that choice down. An explicit choice always wins. Notes are only hidden when
 * off, never deleted.
 */
export function loveNotesOn(storage = globalThis.localStorage) {
  const p = loadAppPrefs(storage);
  if (typeof p.loveNotes === 'boolean') return p.loveNotes;
  if (hasLoveNoteState(storage)) { saveAppPrefs({ loveNotes: true }, storage); return true; }
  return false;
}
export function setLoveNotes(on, storage = globalThis.localStorage) { return saveAppPrefs({ ...loadAppPrefs(storage), loveNotes: Boolean(on) }, storage); }
