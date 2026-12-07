// Happy Wife Helper link reader (v0.4.5-alpha). GET /fetch?url=<https recipe page> -> the page's HTML as text, for
// the app's link box. The app then reads it with the same importer as pasted text (JSON-LD first, sanitised).
//
// Locks (work order 0.4.5, Phase A):
// - CORS: only the app's GitHub Pages origin (ALLOWED_ORIGIN); any other Origin, or none, gets 403 and no CORS headers.
// - The link: https only, no credentials, port 443 only, a public domain name (src/imghost.js publicHost: no IPs,
//   no .local/.internal/single-label names), not this Worker's own host.
// - The address: the name is resolved with DNS-over-HTTPS first and every A/AAAA answer must be a public unicast
//   address (src/ip.js: no private, loopback, link-local, CGNAT, multicast, reserved or IPv4-embedding IPv6).
// - Redirects are followed by hand (redirect: 'manual'), at most 3, and each hop is checked again from the top.
// - text/html only, 2 MB cap (Content-Length and while streaming), 8 s for the whole thing.
// - Per-IP rate limit (Workers Rate Limiting binding; a per-isolate fallback when the binding is missing).
// - Sends no cookies or client headers on, sets no cookies, returns text/plain with nosniff and no-store.
// - Logs nothing (no console calls; Workers observability is off in wrangler.toml).
// Phase B (0.5.0 sync) can add /sync/* routes and a Durable Object to this same Worker and origin.
import { publicHttpsUrl } from '../../src/imghost.js';
import { isPublicIp } from './ip.js';

export const DEFAULTS = Object.freeze({
  ALLOWED_ORIGIN: 'https://tommyjarvis-a.github.io',
  DOH_URL: 'https://cloudflare-dns.com/dns-query',
  MAX_BYTES: 2 * 1024 * 1024,
  TIMEOUT_MS: 8000,
  MAX_REDIRECTS: 3,
  RATE_LIMIT: 20,          // fallback limiter: requests per IP per minute per isolate
});
const UA = 'RecipeLinkFetch/0.4.5 (recipe import; one page per request)';

export class Refusal extends Error {
  constructor(status, code, extra = {}) { super(code); this.status = status; this.code = code; this.extra = extra; }
}
const cfg = (env, k) => (env && env[k] != null && env[k] !== '' ? env[k] : DEFAULTS[k]);
const num = (env, k) => Number(cfg(env, k));

/** The link from ?url= -> a URL the Worker may open, or a Refusal. */
export function checkTarget(raw, selfHost = '') {
  const u = publicHttpsUrl(String(raw ?? ''));
  if (!u) throw new Refusal(400, 'bad_url');
  if (selfHost && u.hostname === selfHost.toLowerCase()) throw new Refusal(400, 'bad_url');
  return u;
}

/** DNS-over-HTTPS: every A and AAAA answer for host must be public; at least one must exist. */
export async function resolvePublic(host, { fetchFn, dohUrl, signal }) {
  // redirect 'manual': Workers support only follow|manual, and a 3xx is then !ok and fails closed
  const ask = async (type) => {
    const q = `${dohUrl}?name=${encodeURIComponent(host)}&type=${type}`;
    let r;
    try { r = await fetchFn(q, { headers: { accept: 'application/dns-json' }, signal, redirect: 'manual' }); } catch (e) { if (signal?.aborted) throw e; throw new Refusal(502, 'dns_failed'); }
    if (!r.ok) throw new Refusal(502, 'dns_failed');
    let j; try { j = await r.json(); } catch { throw new Refusal(502, 'dns_failed'); }
    if (j.Status === 3) return [];                                   // NXDOMAIN
    if (j.Status !== 0) throw new Refusal(502, 'dns_failed');
    return (Array.isArray(j.Answer) ? j.Answer : []).filter((a) => a && (a.type === 1 || a.type === 28)).map((a) => String(a.data).trim());
  };
  const [a, aaaa] = await Promise.all([ask('A'), ask('AAAA')]);
  const ips = [...a, ...aaaa];
  if (!ips.length) throw new Refusal(502, 'dns_failed');
  if (!ips.every(isPublicIp)) throw new Refusal(403, 'blocked_ip');
  return ips;
}

async function readCapped(res, max, signal) {
  const len = Number(res.headers.get('content-length'));
  if (Number.isFinite(len) && len > max) { res.body?.cancel().catch(() => {}); throw new Refusal(413, 'too_large'); }
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const stop = () => { reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', stop, { once: true });
  const parts = []; let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) { reader.cancel().catch(() => {}); throw new Refusal(413, 'too_large'); }
    parts.push(value);
  }
  const out = new Uint8Array(total); let at = 0;
  for (const p of parts) { out.set(p, at); at += p.byteLength; }
  return out;
}
function decode(bytes, contentType) {
  const cs = /charset\s*=\s*"?([\w.:-]+)"?/i.exec(contentType ?? '')?.[1];
  try { return new TextDecoder(cs || 'utf-8').decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}

/** Fetch the page, re-checking the link and its addresses on every redirect. Resolves { html, finalUrl }. */
export async function readPage(start, { env = {}, fetchFn = fetch, signal, selfHost = '' } = {}) {
  let url = start; let hops = 0;
  const dohUrl = cfg(env, 'DOH_URL');
  for (;;) {
    url = checkTarget(url.href ?? url, selfHost);
    await resolvePublic(url.hostname, { fetchFn, dohUrl, signal });
    let res;
    try {
      res = await fetchFn(url.href, {
        method: 'GET', redirect: 'manual', signal,
        headers: { accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1', 'accept-language': 'en-US,en;q=0.8', 'user-agent': UA },
      });
    } catch (e) { if (signal?.aborted) throw e; throw new Refusal(502, 'upstream_failed'); }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      res.body?.cancel().catch(() => {});
      if (!loc) throw new Refusal(502, 'bad_redirect');
      hops += 1;
      if (hops > num(env, 'MAX_REDIRECTS')) throw new Refusal(508, 'too_many_redirects');
      let next; try { next = new URL(loc, url); } catch { throw new Refusal(502, 'bad_redirect'); }
      url = next;
      continue;
    }
    if (!res.ok) { res.body?.cancel().catch(() => {}); throw new Refusal(502, 'upstream_status', { upstream: res.status }); }
    const ct = res.headers.get('content-type') ?? '';
    if (ct.split(';')[0].trim().toLowerCase() !== 'text/html') { res.body?.cancel().catch(() => {}); throw new Refusal(415, 'not_html'); }
    const bytes = await readCapped(res, num(env, 'MAX_BYTES'), signal);
    return { html: decode(bytes, ct), finalUrl: url.href };
  }
}

// Per-isolate fallback limiter (the real one is the LINK_RATE_LIMITER binding, which counts per Cloudflare location).
const hits = new Map();
export function fallbackLimit(key, limit, now = Date.now()) {
  const w = (hits.get(key) ?? []).filter((t) => now - t < 60000);
  if (w.length >= limit) { hits.set(key, w); return false; }
  w.push(now); hits.set(key, w);
  if (hits.size > 5000) hits.clear();
  return true;
}
export function resetFallbackLimiter() { hits.clear(); }

const BASE_HEADERS = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; sandbox" };
function cors(origin) { return { 'access-control-allow-origin': origin, vary: 'Origin', 'access-control-expose-headers': 'X-Final-Url' }; }
const json = (status, body, extra = {}) => new Response(JSON.stringify(body), { status, headers: { ...BASE_HEADERS, 'content-type': 'application/json; charset=utf-8', ...extra } });

export async function handle(request, env = {}, { fetchFn = fetch } = {}) {
  const reqUrl = new URL(request.url);
  const allowed = String(cfg(env, 'ALLOWED_ORIGIN')).split(',').map((s) => s.trim()).filter(Boolean);
  const origin = request.headers.get('origin');
  if (!origin || !allowed.includes(origin)) return json(403, { error: 'origin_not_allowed' }, { vary: 'Origin' });
  const c = cors(origin);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...BASE_HEADERS, ...c, 'access-control-allow-methods': 'GET', 'access-control-max-age': '600' } });
  if (reqUrl.pathname !== '/fetch') return json(404, { error: 'not_found' }, c);
  if (request.method !== 'GET') return json(405, { error: 'method_not_allowed' }, { ...c, allow: 'GET, OPTIONS' });

  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  let ok = true;
  if (env.LINK_RATE_LIMITER?.limit) { try { ok = (await env.LINK_RATE_LIMITER.limit({ key: `fetch:${ip}` })).success; } catch { ok = fallbackLimit(ip, num(env, 'RATE_LIMIT')); } }
  else ok = fallbackLimit(ip, num(env, 'RATE_LIMIT'));
  if (!ok) return json(429, { error: 'rate_limited' }, { ...c, 'retry-after': '60' });

  const ctl = new AbortController();
  let timer;
  const timeout = new Promise((_, rej) => { timer = setTimeout(() => { ctl.abort(); rej(new Refusal(504, 'timeout')); }, num(env, 'TIMEOUT_MS')); });
  try {
    const start = checkTarget(reqUrl.searchParams.get('url'), reqUrl.hostname);
    const work = readPage(start, { env, fetchFn, signal: ctl.signal, selfHost: reqUrl.hostname });
    work.catch(() => {});   // if the timeout wins, the abandoned read must not raise an unhandled rejection
    const { html, finalUrl } = await Promise.race([work, timeout]);
    return new Response(html, { status: 200, headers: { ...BASE_HEADERS, ...c, 'content-type': 'text/plain; charset=utf-8', 'x-final-url': finalUrl } });
  } catch (e) {
    if (e instanceof Refusal) return json(e.status, { error: e.code, ...e.extra }, c);
    if (ctl.signal.aborted) return json(504, { error: 'timeout' }, c);
    return json(502, { error: 'upstream_failed' }, c);
  } finally { clearTimeout(timer); ctl.abort(); }
}

export default { fetch: (request, env) => handle(request, env) };
