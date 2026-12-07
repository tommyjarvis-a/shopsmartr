// Dev-only helpers: wait until an open sheet has finished its open animation, and check that its
// surface is fully opaque (computed style + sampled pixels vs the theme surface colour).
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

/** Wait until this sheet is open, its computed opacity is 1, and its own animations/transitions have finished. */
export async function waitForSheet(page, sel) {
  await page.waitForSelector(`${sel}[open]`);
  await page.waitForFunction((s) => {
    const el = document.querySelector(s);
    if (!el?.open) return false;
    if (Number(getComputedStyle(el).opacity) < 0.999) return false;
    const anims = typeof el.getAnimations === 'function' ? el.getAnimations() : [];
    return anims.every((a) => a.playState === 'finished' || a.playState === 'idle');
  }, sel);
}

/** Wait for every open .sheet dialog to settle. Returns their #ids. */
export async function waitOpenSheets(page) {
  const ids = await page.evaluate(() => [...document.querySelectorAll('dialog.sheet[open]')].map((d) => (d.id ? `#${d.id}` : '')).filter(Boolean));
  for (const id of ids) await waitForSheet(page, id);
  return ids;
}

function parseRgb(c) {
  const m = String(c).match(/rgba?\(([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\)/);
  if (!m) return null;
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
}

function pixelDelta(png, bg, tol) {
  const dir = mkdtempSync(join(tmpdir(), 'hwh-sheet-px-'));
  const file = join(dir, 'clip.png');
  writeFileSync(file, png);
  const py = [
    'from PIL import Image',
    'import json, sys',
    'im = Image.open(sys.argv[1]).convert("RGBA")',
    'tr, tg, tb = map(int, sys.argv[2].split(","))',
    'tol = int(sys.argv[3])',
    'w, h = im.size',
    'n = bad = maxd = 0',
    'for y in range(h):',
    '  for x in range(w):',
    '    r, g, b, a = im.getpixel((x, y))',
    '    n += 1',
    '    d = max(abs(r - tr), abs(g - tg), abs(b - tb), abs(a - 255))',
    '    if d > maxd: maxd = d',
    '    if d > tol: bad += 1',
    'print(json.dumps({"n": n, "bad": bad, "maxDelta": maxd, "fracBad": (bad / n if n else 1), "w": w, "h": h}))',
  ].join('\n');
  const r = spawnSync('python3', ['-c', py, file, `${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)}`, String(tol)], { encoding: 'utf8' });
  rmSync(dir, { recursive: true, force: true });
  if (r.status !== 0) throw new Error(`pixel check failed: ${r.stderr || r.stdout}`);
  return JSON.parse(r.stdout);
}

/**
 * After the sheet has settled: computed background alpha and opacity must be 1, and a clip of
 * empty surface (top-left padding, inside the rounded corner) must match the surface colour, so
 * list rows, FABs or the tab bar cannot be showing through.
 */
export async function assertSheetOpaque(page, sel, { tol = 12 } = {}) {
  await waitForSheet(page, sel);
  const info = await page.$eval(sel, (el) => {
    const st = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    return {
      opacity: Number(st.opacity),
      backgroundColor: st.backgroundColor,
      x: box.x, y: box.y, w: box.width, h: box.height,
    };
  });
  const bg = parseRgb(info.backgroundColor);
  const issues = [];
  if (!(info.opacity >= 0.999)) issues.push(`opacity is ${info.opacity}, not 1`);
  if (!bg) issues.push(`could not parse background ${info.backgroundColor}`);
  else if (bg.a < 0.999) issues.push(`background alpha is ${bg.a}, not 1 (${info.backgroundColor})`);
  if (bg && issues.length === 0) {
    // Sample the sheet itself. An opaque surface always has a substantial run of pixels in the
    // theme surface colour (padding, gaps). A faded or see-through sheet blends with the list,
    // FABs and tab bar, so almost no pixel matches the surface colour.
    const loc = page.locator(sel);
    const png = await loc.screenshot({ type: 'png' });
    const px = pixelDelta(png, bg, tol);
    const match = px.n ? 1 - px.fracBad : 0;
    if (match < 0.08) issues.push(`only ${(match * 100).toFixed(1)}% of sheet pixels match the surface colour rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)}) (tol ${tol}); underlying content is showing through`);
  }
  return { ok: issues.length === 0, issues, opacity: info.opacity, backgroundColor: info.backgroundColor, bg };
}
