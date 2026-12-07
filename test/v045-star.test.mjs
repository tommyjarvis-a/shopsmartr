// L75: the favorite-star fill itself is a non-text graphic and must be at least 3:1 on the row
// in every theme, light and dark. The row has no background of its own, so the painted background
// is the page (--color-bg) or a card (--color-surface). The fill is --color-fav-star, a deeper gold
// per theme; a darker stroke may remain but is not what this test scores.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const lum = (hex) => { const c = hex.match(/[0-9a-f]{2}/gi).map((x) => parseInt(x, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
export const contrastRatio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

const THEME_IDS = ['tomato-parmesan', 'blueberry-lemon', 'blackberry-lavender', 'coconut-lagoon', 'espresso-mango'];

/** Every colour block in tokens.css that sets --color-fav-star, with its theme and mode. */
export function favStarBlocks(css = read('tokens.css')) {
  const blocks = [];
  const re = /([^{}]+)\{([^{}]*--color-fav-star[^{}]*)\}/g;
  let m;
  while ((m = re.exec(css))) {
    const sel = m[1].replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\s+/g, ' ').trim();
    const body = m[2];
    const hex = (k) => body.match(new RegExp(`--${k}:\\s*(#[0-9A-Fa-f]{6})`))?.[1];
    let fill = body.match(/--color-fav-star:\s*([^;]+);/)[1].trim();
    if (fill.startsWith('var(--')) {
      const ref = fill.match(/var\(--([a-z0-9-]+)\)/)[1];
      fill = hex(ref);
    }
    const theme = THEME_IDS.find((id) => sel.includes(`data-theme="${id}"`)) || (sel.includes('data-theme=') ? null : 'tomato-parmesan');
    const mode = /data-mode="dark"|:not\(\[data-mode="light"\]\)/.test(sel) ? 'dark' : 'light';
    blocks.push({ sel, theme, mode, fill, bg: hex('color-bg'), surface: hex('color-surface') });
  }
  return blocks;
}

test('L75: the star fill is --color-fav-star (not the light --color-sun) and the row has no background of its own', () => {
  const css = read('style.css');
  assert.match(css, /\.r2 \.r2-fav svg \{[^}]*fill:\s*var\(--color-fav-star\)/);
  assert.ok(!/\.r2 \.r2-fav svg \{[^}]*fill:\s*var\(--color-sun\)/.test(css), 'the fill is no longer the too-light --color-sun');
  // .r2 itself doesn't paint a background, so the star sits on the page or the card
  const r2 = css.match(/^\.r2 \{[^}]+\}/m)[0];
  assert.ok(!/background/.test(r2), r2);
});

test('L75: the favorite-star fill is at least 3:1 against the row background in all 10 theme and mode combinations', () => {
  const blocks = favStarBlocks();
  assert.ok(blocks.length >= 15, `expected a light, auto-dark and forced-dark block per theme, got ${blocks.length}`);
  const seen = new Set();
  const rows = [];
  for (const b of blocks) {
    assert.ok(b.theme && b.fill && b.bg && b.surface, JSON.stringify(b));
    const onBg = contrastRatio(b.fill, b.bg);
    const onSurface = contrastRatio(b.fill, b.surface);
    rows.push({ theme: b.theme, mode: b.mode, fill: b.fill, bg: b.bg, surface: b.surface, onBg, onSurface });
    assert.ok(onBg >= 3, `${b.theme}/${b.mode}: fill ${b.fill} on page ${b.bg} is ${onBg.toFixed(2)}:1, below 3:1`);
    assert.ok(onSurface >= 3, `${b.theme}/${b.mode}: fill ${b.fill} on card ${b.surface} is ${onSurface.toFixed(2)}:1, below 3:1`);
    // still a gold / amber (or, in dark themes, the theme's sun gold): not grey, not brown-black
    const [r, g, bl] = b.fill.match(/[0-9a-f]{2}/gi).map((x) => parseInt(x, 16));
    assert.ok(r > bl && g > bl * 0.8 && r >= 0x90, `${b.theme}/${b.mode} fill ${b.fill} should stay clearly yellow/gold`);
    seen.add(`${b.theme}/${b.mode}`);
  }
  for (const id of THEME_IDS) for (const mode of ['light', 'dark']) assert.ok(seen.has(`${id}/${mode}`), `missing ${id}/${mode}`);
  assert.equal(seen.size, 10);
  // one printed line per combination (light and dark), so a failure names the worst pair
  const unique = [];
  const got = new Set();
  for (const r of rows) {
    const k = `${r.theme}/${r.mode}`;
    if (got.has(k)) continue; got.add(k);
    unique.push(`${k}  fill ${r.fill}  on bg ${r.bg} ${r.onBg.toFixed(2)}:1  on card ${r.surface} ${r.onSurface.toFixed(2)}:1`);
  }
  assert.equal(unique.length, 10, unique.join('\n'));
});
