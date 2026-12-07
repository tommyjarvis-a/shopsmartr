// v0.5.0: the sheet surface is the opaque theme surface colour; the open animation must not fade it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('every theme surface token is a fully opaque colour, and sheets use it without fading', () => {
  const tokens = read('tokens.css');
  const surfaces = [...tokens.matchAll(/--color-surface:\s*([^;]+);/g)].map((m) => m[1].trim());
  assert.ok(surfaces.length >= 10, `expected a surface token per theme and mode, got ${surfaces.length}`);
  for (const v of surfaces) {
    assert.match(v, /^#(?:[0-9A-Fa-f]{6})$/, `--color-surface must be an opaque hex, not ${v}`);
  }
  const css = read('style.css');
  assert.match(css, /\.sheet\s*\{[^}]*background:\s*var\(--color-surface\)/, 'sheets use the theme surface colour');
  assert.match(css, /\.sheet\s*\{[^}]*opacity:\s*1/, 'the settled sheet opacity is 1');
  assert.match(css, /\.sheet::backdrop\s*\{[^}]*background:\s*var\(--color-scrim\)/, 'the usual scrim sits behind the sheet');
  const keyframes = css.match(/@keyframes\s+sheet-in\s*\{[\s\S]*?\}/);
  assert.ok(keyframes, 'sheet-in animation is defined');
  assert.ok(!/opacity\s*:/.test(keyframes[0]), 'the open animation must not fade opacity (that made the list show through)');
});
