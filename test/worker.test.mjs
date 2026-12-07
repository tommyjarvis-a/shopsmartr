// v0.4.5-alpha: the link-reader Worker (worker/). Every outside request goes to a fake fetch, so nothing here
// touches the network: DNS-over-HTTPS answers and pages are scripted per test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import W, { handle, checkTarget, resolvePublic, fallbackLimit, resetFallbackLimiter, DEFAULTS, Refusal } from '../worker/src/index.js';
import { isPublicIp, parseV6 } from '../worker/src/ip.js';
import { publicHost, publicHttpsUrl } from '../src/imghost.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const APP = 'https://tommyjarvis-a.github.io';
const SELF = 'https://happywife.example-worker.dev';
const HTML = '<!doctype html><html><head><script type="application/ld+json">{"@type":"Recipe","name":"Soup","recipeIngredient":["1 onion"]}</script></head><body>Soup</body></html>';

/** A scripted internet: dns { host: ['1.2.3.4', ...] | 'nx' | 'hang' }, pages { url: Response | () => Response | 'hang' }. */
function net({ dns = {}, pages = {} } = {}) {
  const calls = [];
  const hang = (signal) => new Promise((_, rej) => signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
  const fetchFn = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const u = new URL(url);
    if (u.hostname === 'cloudflare-dns.com') {
      const name = u.searchParams.get('name'); const type = u.searchParams.get('type');
      const d = dns[name];
      if (d === 'hang') return hang(init.signal);
      if (d === 'nx' || d == null) return Response.json({ Status: 3, Answer: [] });
      const want = type === 'A' ? 1 : 28;
      const Answer = [{ name, type: 5, data: `cdn.${name}.` }, ...d.map((ip) => ({ name, type: ip.includes(':') ? 28 : 1, data: ip }))].filter((a) => a.type === want || a.type === 5);
      return Response.json({ Status: 0, Answer });
    }
    const p = pages[u.href];
    if (p === 'hang') return hang(init.signal);
    if (!p) return new Response('nope', { status: 404, headers: { 'content-type': 'text/html' } });
    return typeof p === 'function' ? p(init) : p.clone();
  };
  return { fetchFn, calls };
}
const html = (body = HTML, h = {}) => new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', ...h } });
const redirect = (to, status = 302) => new Response(null, { status, headers: { location: to } });
const req = (target, { origin = APP, method = 'GET', headers = {}, path = '/fetch' } = {}) => new Request(`${SELF}${path}${target == null ? '' : `?url=${encodeURIComponent(target)}`}`, { method, headers: { ...(origin ? { origin } : {}), 'cf-connecting-ip': headers.ip ?? '203.0.113.9', ...headers } });
const ENV = { TIMEOUT_MS: '400' };
async function call(target, n, opts = {}, env = ENV) { resetFallbackLimiter(); const r = await handle(req(target, opts), env, { fetchFn: n.fetchFn }); const ct = r.headers.get('content-type') ?? ''; return { r, body: ct.startsWith('application/json') ? await r.json() : await r.text() }; }

// ---------- addresses ----------
test('isPublicIp: private, loopback, link-local, CGNAT, multicast, reserved and documentation IPv4 are refused', () => {
  for (const ip of ['10.0.0.1', '10.255.255.255', '127.0.0.1', '127.1.2.3', '0.0.0.0', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.1.1', '100.64.0.1', '100.127.255.255',
    '192.0.0.8', '192.0.2.1', '198.18.0.1', '198.51.100.7', '203.0.113.5', '224.0.0.251', '239.255.255.250', '240.0.0.1', '255.255.255.255', '192.88.99.1'])
    assert.equal(isPublicIp(ip), false, ip);
  for (const ip of ['93.184.216.34', '8.8.8.8', '1.1.1.1', '172.15.255.255', '172.32.0.1', '100.63.255.255', '100.128.0.1', '192.169.0.1', '151.101.1.67'])
    assert.equal(isPublicIp(ip), true, ip);
  for (const bad of ['', '1.2.3', '1.2.3.4.5', '256.1.1.1', '01.2.3.4', '0x7f.0.0.1', '2130706433', 'example.com', null]) assert.equal(isPublicIp(bad), false, String(bad));
});
test('isPublicIp: IPv6 loopback, unspecified, ULA, link-local, multicast, mapped/NAT64/6to4/Teredo and documentation are refused', () => {
  for (const ip of ['::1', '::', '[::1]', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'fe80::1%eth0', 'ff02::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:7f00:1', '::127.0.0.1',
    '64:ff9b::a00:1', '64:ff9b::8.8.8.8', '2002:c0a8:101::1', '2001::1', '2001:0:4136:e378::1', '2001:db8::1', '3fff::1', '100::1', 'fec0::1', '1::1', '::ffff:8.8.8.8'])
    assert.equal(isPublicIp(ip), false, ip);
  for (const ip of ['2606:4700:4700::1111', '2a00:1450:4001:80b::200e', '2001:4860:4860::8888', '2600:1f18::1']) assert.equal(isPublicIp(ip), true, ip);
  assert.deepEqual(parseV6('1:2:3:4:5:6:7:8'), [1, 2, 3, 4, 5, 6, 7, 8]);
  for (const bad of ['1::2::3', '1:2:3:4:5:6:7:8:9', 'g::1', '12345::1']) assert.equal(parseV6(bad), null, bad);
});

// ---------- the link ----------
test('checkTarget: https public domains only: no http, credentials, ports, IP literals in any spelling, local names or this Worker', () => {
  for (const ok of ['https://www.example-recipes.com/soup', 'https://example-recipes.com:443/soup?x=1#top', 'https://xn--bcher-kva.de/rezept', 'https://cooking.nytimes.com/recipes/1']) {
    const u = checkTarget(ok); assert.ok(u instanceof URL, ok); assert.equal(u.hash, '', 'the #fragment is not sent');
  }
  for (const bad of ['http://www.example-recipes.com/soup', 'ftp://example-recipes.com/', 'javascript:alert(1)', 'data:text/html,<p>', 'file:///etc/passwd',
    'https://user:pw@example-recipes.com/', 'https://user@example-recipes.com/', 'https://example-recipes.com:8443/', 'https://example-recipes.com:80/', 'https://example-recipes.com:0/',
    'https://127.0.0.1/', 'https://10.0.0.1/', 'https://169.254.169.254/latest/meta-data/', 'https://2130706433/', 'https://0x7f000001/', 'https://0177.0.0.1/', 'https://127.1/',
    'https://[::1]/', 'https://[fe80::1]/', 'https://[::ffff:127.0.0.1]/', 'https://localhost/', 'https://foo.localhost/', 'https://printer.local/', 'https://db.internal/', 'https://intranet/',
    'https://router.lan/', 'https://x.home.arpa/', 'https://1.0.0.127.in-addr.arpa/', 'https://abc.onion/', 'https://happywife.example-worker.dev/fetch', 'https://exa mple.com/', 'https://example.com/\\@evil',
    `https://example-recipes.com/${'a'.repeat(2100)}`, '', null, undefined]) {
    assert.throws(() => checkTarget(bad, 'happywife.example-worker.dev'), (e) => e instanceof Refusal && e.code === 'bad_url', String(bad).slice(0, 60));
  }
  assert.equal(publicHost('Example-Recipes.COM'), true);
  assert.equal(publicHttpsUrl('https://example-recipes.com:443/a').port, '');
});

// ---------- DNS ----------
test('a public name that resolves to a private, loopback, link-local, CGNAT or IPv6-local address is refused before any page request', async () => {
  for (const ip of ['10.0.0.5', '127.0.0.1', '169.254.169.254', '100.64.1.1', '192.168.0.10', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '64:ff9b::a00:1']) {
    const n = net({ dns: { 'evil.example-recipes.com': [ip] }, pages: { 'https://evil.example-recipes.com/': html() } });
    const { r, body } = await call('https://evil.example-recipes.com/', n);
    assert.equal(r.status, 403, ip); assert.equal(body.error, 'blocked_ip', ip);
    assert.ok(!n.calls.some((c) => c.url.startsWith('https://evil.')), `${ip}: the page itself is never requested`);
  }
  const mixed = net({ dns: { 'mixed.example-recipes.com': ['93.184.216.34', '10.0.0.1'] }, pages: { 'https://mixed.example-recipes.com/': html() } });
  assert.equal((await call('https://mixed.example-recipes.com/', mixed)).body.error, 'blocked_ip', 'one private answer among public ones is enough to refuse');
  const nx = net({ dns: {} });
  assert.equal((await call('https://nowhere.example-recipes.com/', nx)).body.error, 'dns_failed');
  const ok = net({ dns: { 'www.example-recipes.com': ['93.184.216.34', '2606:4700::6810:84e5'] }, pages: { 'https://www.example-recipes.com/soup': html() } });
  const g = await call('https://www.example-recipes.com/soup', ok);
  assert.equal(g.r.status, 200); assert.equal(g.body, HTML);
  const doh = ok.calls.filter((c) => c.url.startsWith(DEFAULTS.DOH_URL));
  assert.deepEqual(doh.map((c) => new URL(c.url).searchParams.get('type')).sort(), ['A', 'AAAA'], 'asks for both A and AAAA');
  assert.equal(doh[0].init.headers.accept, 'application/dns-json');
});
test('resolvePublic: DoH server errors and garbage answers fail closed', async () => {
  for (const resp of [new Response('x', { status: 500 }), new Response('not json', { status: 200 }), Response.json({ Status: 2 })]) {
    await assert.rejects(resolvePublic('a.example-recipes.com', { fetchFn: async () => resp.clone(), dohUrl: DEFAULTS.DOH_URL }), (e) => e.code === 'dns_failed');
  }
  await assert.rejects(resolvePublic('a.example-recipes.com', { fetchFn: async () => { throw new TypeError('net'); }, dohUrl: DEFAULTS.DOH_URL }), (e) => e.code === 'dns_failed');
  await assert.rejects(resolvePublic('a.example-recipes.com', { fetchFn: async () => Response.json({ Status: 0, Answer: [{ type: 1, data: 'not-an-ip' }] }), dohUrl: DEFAULTS.DOH_URL }), (e) => e.code === 'blocked_ip');
});

// ---------- redirects ----------
test('redirects are followed by hand, at most 3, and every hop is checked again (scheme, host, port, DNS)', async () => {
  const dns = { 'a.example-recipes.com': ['93.184.216.34'], 'b.example-recipes.com': ['93.184.216.35'], 'inside.example-recipes.com': ['10.1.2.3'] };
  const go = (pages, url = 'https://a.example-recipes.com/1') => call(url, net({ dns, pages }));
  assert.equal((await go({ 'https://a.example-recipes.com/1': redirect('https://inside.example-recipes.com/admin') })).body.error, 'blocked_ip', 'redirect to a name that resolves privately');
  for (const to of ['http://b.example-recipes.com/', 'https://127.0.0.1/', 'https://[::1]/', 'https://localhost/', 'https://b.example-recipes.com:8080/', 'https://u:p@b.example-recipes.com/', 'https://metadata.google.internal/'])
    assert.equal((await go({ 'https://a.example-recipes.com/1': redirect(to, 301) })).body.error, 'bad_url', `redirect to ${to}`);
  const chain = { 'https://a.example-recipes.com/1': redirect('/2'), 'https://a.example-recipes.com/2': redirect('https://b.example-recipes.com/3', 307), 'https://b.example-recipes.com/3': redirect('/4', 308), 'https://b.example-recipes.com/4': html() };
  const three = await call('https://a.example-recipes.com/1', net({ dns, pages: chain }));
  assert.equal(three.r.status, 200, '3 redirects are fine');
  assert.equal(three.r.headers.get('x-final-url'), 'https://b.example-recipes.com/4');
  const four = { ...chain, 'https://b.example-recipes.com/4': redirect('/5'), 'https://b.example-recipes.com/5': html() };
  assert.equal((await go(four)).body.error, 'too_many_redirects');
  assert.equal((await go({ 'https://a.example-recipes.com/1': new Response(null, { status: 302 }) })).body.error, 'bad_redirect');
  const n = net({ dns, pages: { 'https://a.example-recipes.com/1': html() } });
  await call('https://a.example-recipes.com/1', n);
  assert.equal(n.calls.find((c) => c.url === 'https://a.example-recipes.com/1').init.redirect, 'manual');
});

// ---------- responses ----------
test('only text/html; 2 MB cap by Content-Length and while streaming; upstream errors reported', async () => {
  const dns = { 'a.example-recipes.com': ['93.184.216.34'] };
  const one = (resp) => call('https://a.example-recipes.com/', net({ dns, pages: { 'https://a.example-recipes.com/': resp } }));
  for (const ct of ['application/json', 'image/png', 'text/plain', 'application/xhtml+xml', 'text/html-sandboxed', '']) {
    const { r, body } = await one(new Response('x', { headers: ct ? { 'content-type': ct } : {} }));
    assert.equal(r.status, 415, ct); assert.equal(body.error, 'not_html', ct);
  }
  assert.equal((await one(new Response('x', { headers: { 'content-type': 'text/html', 'content-length': String(3 * 1024 * 1024) } }))).body.error, 'too_large');
  const big = () => new Response(new ReadableStream({ start(c) { for (let i = 0; i < 33; i += 1) c.enqueue(new Uint8Array(64 * 1024)); c.close(); } }), { headers: { 'content-type': 'text/html' } });
  assert.equal((await one(big)).body.error, 'too_large', 'no Content-Length, 2.06 MB streamed');
  const exact = new Response(new Uint8Array(DEFAULTS.MAX_BYTES).fill(97), { headers: { 'content-type': 'text/html' } });
  assert.equal((await one(exact)).r.status, 200, 'exactly 2 MB is fine');
  const e = await one(new Response('gone', { status: 503, headers: { 'content-type': 'text/html' } }));
  assert.equal(e.r.status, 502); assert.deepEqual(e.body, { error: 'upstream_status', upstream: 503 });
  const latin = await one(new Response(new Uint8Array([0x43, 0x72, 0xe8, 0x6d, 0x65]), { headers: { 'content-type': 'text/html; charset=windows-1252' } }));
  assert.equal(latin.body, 'Crème', 'the page charset is decoded');
});
test('8 s budget for the whole request: a hanging DNS answer, page, or body times out', async () => {
  const env = { TIMEOUT_MS: '60' };
  assert.equal(DEFAULTS.TIMEOUT_MS, 8000);
  let t0 = Date.now();
  const a = await call('https://slow.example-recipes.com/', net({ dns: { 'slow.example-recipes.com': 'hang' } }), {}, env);
  assert.equal(a.r.status, 504); assert.equal(a.body.error, 'timeout');
  const b = await call('https://a.example-recipes.com/', net({ dns: { 'a.example-recipes.com': ['93.184.216.34'] }, pages: { 'https://a.example-recipes.com/': 'hang' } }), {}, env);
  assert.equal(b.body.error, 'timeout');
  const dribble = () => new Response(new ReadableStream({ pull(c) { return new Promise((r) => setTimeout(() => { try { c.enqueue(new Uint8Array(10)); } catch { /* cancelled */ } r(); }, 20)); } }), { headers: { 'content-type': 'text/html' } });
  t0 = Date.now();
  const c = await call('https://a.example-recipes.com/', net({ dns: { 'a.example-recipes.com': ['93.184.216.34'] }, pages: { 'https://a.example-recipes.com/': dribble } }), {}, env);
  assert.equal(c.body.error, 'timeout');
  assert.ok(Date.now() - t0 < 1000, 'the budget covers the body too');
});

// ---------- CORS, methods, rate limit, hygiene ----------
test('CORS: only the GitHub Pages origin; other origins, http, look-alikes and no Origin get 403 with no CORS headers', async () => {
  const n = net({ dns: { 'a.example-recipes.com': ['93.184.216.34'] }, pages: { 'https://a.example-recipes.com/': html() } });
  for (const origin of [null, 'https://evil.example', 'http://tommyjarvis-a.github.io', 'https://tommyjarvis-a.github.io.evil.com', 'https://evil.github.io', 'null', 'https://tommyjarvis-a.github.io:8443']) {
    const { r, body } = await call('https://a.example-recipes.com/', n, { origin });
    assert.equal(r.status, 403, String(origin)); assert.equal(body.error, 'origin_not_allowed');
    assert.equal(r.headers.get('access-control-allow-origin'), null, String(origin));
  }
  assert.ok(!n.calls.length, 'nothing was fetched for a refused origin');
  const pre = await handle(req(null, { method: 'OPTIONS' }), ENV, { fetchFn: n.fetchFn });
  assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), APP); assert.equal(pre.headers.get('access-control-allow-methods'), 'GET');
  assert.equal((await handle(req(null, { method: 'OPTIONS', origin: 'https://evil.example' }), ENV, { fetchFn: n.fetchFn })).status, 403);
  const ok = await call('https://a.example-recipes.com/', n);
  assert.equal(ok.r.headers.get('access-control-allow-origin'), APP);
  assert.equal(ok.r.headers.get('vary'), 'Origin');
  assert.match(ok.r.headers.get('access-control-expose-headers'), /X-Final-Url/i);
  assert.equal(ok.r.headers.get('access-control-allow-credentials'), null);
  const err = await call('http://a.example-recipes.com/', n);
  assert.equal(err.r.headers.get('access-control-allow-origin'), APP, 'the app can read error codes');
});
test('routes and methods: /fetch GET only; a missing url is a bad_url', async () => {
  const n = net();
  assert.equal((await call('https://a.example-recipes.com/', n, { path: '/other' })).r.status, 404);
  assert.equal((await call('https://a.example-recipes.com/', n, { method: 'POST' })).r.status, 405);
  assert.equal((await call(null, n)).body.error, 'bad_url');
});
test('per-IP rate limit: the binding is used when present; the fallback allows 20 a minute per IP', async () => {
  const n = net({ dns: { 'a.example-recipes.com': ['93.184.216.34'] }, pages: { 'https://a.example-recipes.com/': html() } });
  const keys = [];
  const env = { ...ENV, LINK_RATE_LIMITER: { limit: async ({ key }) => { keys.push(key); return { success: keys.length <= 2 }; } } };
  resetFallbackLimiter();
  const r1 = await handle(req('https://a.example-recipes.com/'), env, { fetchFn: n.fetchFn });
  await handle(req('https://a.example-recipes.com/'), env, { fetchFn: n.fetchFn });
  const r3 = await handle(req('https://a.example-recipes.com/'), env, { fetchFn: n.fetchFn });
  assert.deepEqual([r1.status, r3.status], [200, 429]);
  assert.equal(keys[0], 'fetch:203.0.113.9', 'keyed by CF-Connecting-IP');
  assert.equal(r3.headers.get('retry-after'), '60');
  resetFallbackLimiter();
  const t = 1_000_000;
  for (let i = 0; i < 20; i += 1) assert.equal(fallbackLimit('1.2.3.4', 20, t + i), true);
  assert.equal(fallbackLimit('1.2.3.4', 20, t + 30), false);
  assert.equal(fallbackLimit('5.6.7.8', 20, t + 30), true, 'other IPs are separate');
  assert.equal(fallbackLimit('1.2.3.4', 20, t + 61_000), true, 'the window slides');
});
test('hygiene: no client headers or cookies go upstream; no Set-Cookie comes back; text/plain, nosniff, no-store', async () => {
  const n = net({ dns: { 'a.example-recipes.com': ['93.184.216.34'] }, pages: { 'https://a.example-recipes.com/': html(HTML, { 'set-cookie': 'track=1', 'x-frame-options': 'DENY' }) } });
  const { r } = await call('https://a.example-recipes.com/', n, { headers: { cookie: 'sid=secret', authorization: 'Bearer x', 'x-forwarded-for': '10.0.0.1' } });
  const sent = n.calls.find((c) => c.url === 'https://a.example-recipes.com/').init.headers;
  assert.deepEqual(Object.keys(sent).sort(), ['accept', 'accept-language', 'user-agent']);
  assert.match(sent['user-agent'], /^RecipeLinkFetch\//);
  assert.equal(r.headers.get('set-cookie'), null);
  assert.equal(r.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'; sandbox/);
});
test('the Worker module: default export, no logging, no secrets or account ids in its config', () => {
  assert.equal(typeof W.fetch, 'function');
  const src = read('worker/src/index.js') + read('worker/src/ip.js');
  assert.ok(!/console\./.test(src), 'nothing is logged');
  const toml = read('worker/wrangler.toml');
  assert.ok(!/^\s*account_id\s*=/m.test(toml), 'no account_id');
  assert.ok(!/^\s*(?:api_token|CLOUDFLARE_API_TOKEN|CLOUDFLARE_ACCOUNT_ID)\s*=|\b[0-9a-f]{32}\b/m.test(toml), 'no tokens or 32-hex ids');
  assert.match(toml, /^name = "recipe-link-fetch"$/m, 'a neutral Worker name');
  assert.match(toml, /\[observability\]\s*\nenabled = false/);
  assert.match(toml, /ALLOWED_ORIGIN = "https:\/\/tommyjarvis-a\.github\.io"/);
  assert.match(toml, /\[\[ratelimits\]\]/);
  assert.equal(DEFAULTS.MAX_BYTES, 2 * 1024 * 1024); assert.equal(DEFAULTS.MAX_REDIRECTS, 3);
});
