// v0.4.5-alpha: the recipe link box reads a page through the link-reader Worker (worker/, tests in worker.test.mjs).
// App side: one config constant, connect-src gains only that origin, errors with the paste fallback, the same importer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as LF from '../src/linkfetch.js';
import { LIVE_URL } from '../src/brand.js';
import { VERSION } from '../src/version.js';
import { DEFAULTS } from '../worker/src/index.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const ORIGIN = 'https://recipe-link-fetch.example-worker.dev';
const PAGE = read('test/fixtures/v044/wprm-sections-page.html');

test('version 0.4.5-alpha+ in version.js, package.json and the CHANGELOG', () => {
  assert.match(VERSION, /^0\.(4\.([5-9]|\d{2,})|[5-9]\.\d+)-alpha(\.\d+)?$/);
  assert.equal(JSON.parse(read('package.json')).version, VERSION);
  assert.match(read('CHANGELOG.md'), /## \[0\.4\.5-alpha\]/);
});

// ---------- CSP and the one config constant ----------
test('CSP: connect-src is exactly \'self\' plus LINK_WORKER_ORIGIN (or just \'self\' while it is unset); nothing else changed from 0.4.4', () => {
  const html = read('index.html');
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  const conn = csp.split(';').map((s) => s.trim()).find((s) => s.startsWith('connect-src'));
  assert.equal(conn, LF.LINK_WORKER_ORIGIN ? `connect-src 'self' ${LF.LINK_WORKER_ORIGIN}` : "connect-src 'self'");
  if (LF.LINK_WORKER_ORIGIN) assert.ok(LF.linkImportEnabled(), 'a set origin is a plain https origin (no path, no slash)');
  const others = csp.split(';').map((s) => s.trim()).filter((s) => !s.startsWith('connect-src'));
  assert.ok(others.every((d) => !d.includes('workers.dev')), 'the Worker is in connect-src only');
  assert.match(csp, /img-src 'self' data: blob: https:\/\/images\.wegmans\.com https:(;|$)/, 'img-src as in 0.4.4');
  assert.match(csp, /default-src 'self'/);
});
test('the Worker accepts exactly the app\'s Pages origin', () => {
  assert.equal(DEFAULTS.ALLOWED_ORIGIN, new URL(LIVE_URL).origin);
  assert.match(read('worker/wrangler.toml'), new RegExp(`ALLOWED_ORIGIN = "${new URL(LIVE_URL).origin.replace(/\./g, '\\.')}"`));
  assert.match(read('worker/src/index.js'), /import \{ publicHttpsUrl \} from '\.\.\/\.\.\/src\/imghost\.js'/, 'the Worker reuses the app\'s host rules');
});
test('with no origin configured the link box is the 0.4.4 note-only box (no request)', async () => {
  assert.equal(LF.linkImportEnabled(''), false);
  for (const bad of ['http://x.example-worker.dev', 'https://x.example-worker.dev/', 'https://x.example-worker.dev/fetch', 'javascript:alert(1)', null]) assert.equal(LF.linkImportEnabled(bad), false, String(bad));
  let called = 0;
  await assert.rejects(LF.fetchRecipePage('https://www.example-recipes.com/a', { origin: '', fetchImpl: async () => { called += 1; } }));
  assert.equal(called, 0);
  const rx = read('src/rx.js');
  assert.match(rx, /if \(Imp\.cleanUrl\(v\) && LF\.linkImportEnabled\(\)\) \{ readLink\(v\); return; \}/);
  assert.match(rx, /This app doesn't open other websites/, 'the old note is still there for the unset case');
});

// ---------- fetchRecipePage ----------
const fake = (resp, seen = []) => async (url, init) => { seen.push({ url, init }); if (resp instanceof Error) throw resp; return typeof resp === 'function' ? resp(url, init) : resp.clone(); };
test('fetchRecipePage: one GET to <origin>/fetch?url=, no credentials or referrer; HTML and the final URL come back', async () => {
  const seen = [];
  const r = await LF.fetchRecipePage(' https://www.example-recipes.com/soup?x=1 ', { origin: ORIGIN, online: true, fetchImpl: fake(new Response(PAGE, { headers: { 'x-final-url': 'https://www.example-recipes.com/soup/' } }), seen) });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, `${ORIGIN}/fetch?url=${encodeURIComponent('https://www.example-recipes.com/soup?x=1')}`);
  assert.equal(seen[0].init.method, 'GET'); assert.equal(seen[0].init.credentials, 'omit'); assert.equal(seen[0].init.referrerPolicy, 'no-referrer');
  assert.ok(!seen[0].init.headers, 'no custom headers, so no CORS preflight');
  assert.equal(r.html, PAGE);
  assert.equal(r.finalUrl, 'https://www.example-recipes.com/soup/');
  const bad = await LF.fetchRecipePage('https://www.example-recipes.com/a', { origin: ORIGIN, online: true, fetchImpl: fake(new Response('x', { headers: { 'x-final-url': 'javascript:alert(1)' } })) });
  assert.equal(bad.finalUrl, 'https://www.example-recipes.com/a', 'a bad final URL falls back to the link');
});
test('fetchRecipePage: offline, unreachable, blocked, not a page, too large, slow, rate-limited and refused sites each get a clear message', async () => {
  const opts = (resp) => ({ origin: ORIGIN, online: true, fetchImpl: fake(resp) });
  const code = async (p) => { try { await p; return 'ok'; } catch (e) { assert.ok(e instanceof LF.LinkFetchError); assert.ok(e.message.length > 20); return e.code; } };
  let called = 0;
  assert.equal(await code(LF.fetchRecipePage('https://www.example-recipes.com/a', { origin: ORIGIN, online: false, fetchImpl: async () => { called += 1; } })), 'offline');
  assert.equal(called, 0, 'offline: no request');
  assert.match(LF.linkMessage('offline'), /offline/i);
  assert.equal(await code(LF.fetchRecipePage('http://www.example-recipes.com/a', opts(new Response('')))), 'bad_url');
  assert.equal(await code(LF.fetchRecipePage('https://www.example-recipes.com/a', opts(new TypeError('Load failed')))), 'network');
  for (const [status, err, want] of [[403, 'blocked_ip', 'blocked_ip'], [400, 'bad_url', 'bad_url'], [415, 'not_html', 'not_html'], [413, 'too_large', 'too_large'], [504, 'timeout', 'timeout'],
    [502, 'upstream_status', 'upstream_status'], [502, 'dns_failed', 'dns_failed'], [508, 'too_many_redirects', 'too_many_redirects'], [403, 'origin_not_allowed', 'origin_not_allowed'], [429, 'rate_limited', 'rate_limited']]) {
    const got = await code(LF.fetchRecipePage('https://www.example-recipes.com/a', opts(Response.json({ error: err }, { status }))));
    assert.equal(got, want, err);
  }
  assert.equal(await code(LF.fetchRecipePage('https://www.example-recipes.com/a', opts(new Response('<html>oops', { status: 500 })))), 'generic');
  assert.equal(await code(LF.fetchRecipePage('https://www.example-recipes.com/a', opts(new Response('x'.repeat(LF.MAX_PAGE_CHARS + 1))))), 'too_large');
  const hang = (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
  assert.equal(await code(LF.fetchRecipePage('https://www.example-recipes.com/a', { origin: ORIGIN, online: true, timeoutMs: 30, fetchImpl: hang })), 'timeout');
  for (const c of ['blocked_ip', 'not_html', 'upstream_status', 'generic']) assert.match(LF.linkMessage(c), /paste/i, `${c} points to pasting the text`);
  assert.equal(LF.linkMessage('origin_not_allowed'), LF.linkMessage('generic'));
});

// ---------- the page -> the same importer ----------
test('draftFromPage: a page with a JSON-LD recipe goes through parseRecipeText (sections, photo, final URL as source)', () => {
  const d = LF.draftFromPage(PAGE, 'https://www.example-kitchen.com/chicken/');
  assert.equal(d.title, 'Simple Air Fryer Chicken (Test Fixture)');
  assert.equal(d.url, 'https://www.example-kitchen.com/chicken/');
  assert.ok(d.steps.includes('## Oven'));
  assert.equal(d.image, 'https://cdn.example-kitchen.com/wp-content/uploads/chicken-og.jpg');
});
test('draftFromPage: a page with no JSON-LD is read as text (scripts and styles dropped) and keeps its og:image; no recipe -> null', () => {
  const page = `<!doctype html><html><head><title>Soup</title><meta property="og:image" content="https://cdn.example-recipes.com/soup.jpg"><style>.x{color:red}</style>
    <script>var ingredients = "1 cup evil";</script></head><body><nav><a>Home</a><a>Recipes</a></nav><article><h1>Simple Tomato Soup</h1>
    <h2>Ingredients</h2><ul><li>4 tomatoes</li><li>1 onion, chopped</li><li>2 cups stock &amp; water</li></ul>
    <h2>Instructions</h2><ol><li>Simmer the tomatoes and onion in the stock for 20 minutes.</li><li>Blend until smooth and season.</li></ol></article>
    <footer>© Example</footer><!-- <li>1 cup hidden</li> --></body></html>`;
  const d = LF.draftFromPage(page, 'https://www.example-recipes.com/soup');
  assert.equal(d.title, 'Simple Tomato Soup');
  assert.deepEqual(d.lines, ['4 tomatoes', '1 onion, chopped', '2 cups stock & water']);
  assert.equal(d.steps.length, 2);
  assert.equal(d.image, 'https://cdn.example-recipes.com/soup.jpg');
  assert.ok(!JSON.stringify(d).includes('evil') && !JSON.stringify(d).includes('hidden'));
  assert.equal(LF.draftFromPage('<html><body><p>Just a story.</p></body></html>', 'https://www.example-recipes.com/x'), null);
  assert.equal(LF.draftFromPage('', ''), null);
});
test('textFromHtml: blocks become lines, entities decoded, nothing parsed as markup', () => {
  assert.equal(LF.textFromHtml('<p>a &amp; b</p><div>1&frac12; cups&nbsp;flour</div><br>3 &#8211; 4 &#x2013; 5'), 'a & b\n1½ cups flour\n3 – 4 – 5');
  assert.equal(LF.textFromHtml('<svg><text>x</text></svg><template><li>t</li></template><iframe>i</iframe>ok'), 'ok');
  assert.equal(LF.textFromHtml('&#0; &#1114112; &bogus;'), '&bogus;');
});
test('the link box reuses the existing "Reading the recipe…" state and status line: no new UI', () => {
  const rx = read('src/rx.js');
  const fn = rx.slice(rx.indexOf('async function readLink('), rx.indexOf('function importText('));
  assert.match(fn, /rx\.imp\.busy = true/);
  assert.match(fn, /LF\.fetchRecipePage\(url\)/);
  assert.match(fn, /LF\.draftFromPage\(page\.html, page\.finalUrl\)/);
  assert.match(fn, /rx\.imp\.came = 'fetch'/, 'not "link", so no home-screen hand-off card appears');
  assert.ok(!/h\('/.test(fn), 'readLink builds no elements');
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML/.test(read('src/linkfetch.js')));
});

// v0.4.5 rows: one shared two-line row (.r2) on every tab, one fixed height, AA aisle accent, 44px controls.
test('v0.4.5 rows: every list template uses the shared .r2 row', () => {
  const html = read('index.html');
  for (const id of ['tpl-item', 'tpl-fav', 'tpl-cat-row', 'tpl-store']) {
    const m = html.match(new RegExp(`<template id="${id}">([\\s\\S]*?)</template>`));
    assert.ok(m, id);
    assert.match(m[1], /class="[^"]*\br2\b/, `${id} row has .r2`);
    assert.match(m[1], /r2-body/, `${id} has the row body`);
    assert.match(m[1], /r2-name/, `${id} has the name line`);
    assert.match(m[1], /r2-meta/, `${id} has the details line`);
  }
  const rx = read('src/rx.js');
  assert.match(rx, /class: `ing r2 /, 'recipe ingredient rows use .r2');
  assert.match(rx, /row mini-add r2/, 'add-to-list rows use .r2');
  assert.match(read('src/ui.js'), /from '\.\/rows\.js'/, 'ui.js fills details through rows.js');
});

test('v0.4.5 rows: fixed height, 2-line name, small muted details, bold accent aisle', () => {
  const css = read('style.css');
  const v = (k) => css.match(new RegExp(`--${k}:\\s*([^;]+);`))?.[1].trim();
  assert.equal(v('r2-h'), '72px');
  assert.equal(v('r2-name-fs'), '15px');
  assert.equal(v('r2-meta-fs'), '12px', 'about 0.75em of the 16px body text');
  // 8 + 2 x 19 + 2 + 16 + 8 = 72: the fixed height fits a 2-line name plus the details line
  assert.equal(2 * parseInt(v('r2-pad')) + 2 * parseInt(v('r2-name-lh')) + 2 + parseInt(v('r2-meta-lh')), 72);
  assert.match(css, /\.r2 \{[^}]*height: var\(--r2-h\)/);
  assert.match(css, /\.r2 \.r2-name \{[^}]*-webkit-line-clamp: 2[^}]*height: calc\(2 \* var\(--r2-name-lh\)\)/);
  assert.match(css, /\.r2 \.r2-meta \{[^}]*color: var\(--color-text-faint\)/);
  assert.match(css, /\.r2 \.r2-meta \.r2-aisle \{[^}]*font-weight: var\(--fw-bold\)[^}]*color: var\(--color-primary-text\)/);
  assert.match(css, /\.r2-body \{[^}]*min-height: var\(--tap-min\)/);
});

test('v0.4.5 rows: rows.js helpers', async () => {
  const R = await import('../src/rows.js');
  assert.deepEqual(R.aislePart('Aisle 12'), { text: 'Aisle 12', cls: 'r2-aisle' });
  assert.equal(R.aislePart(''), null);
  assert.ok(!/innerHTML/.test(read('src/rows.js')));
});
