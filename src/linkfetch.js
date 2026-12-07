// v0.4.5-alpha: the recipe link box reads a page through the link-reader Worker (worker/), because a web app can't
// read another site itself. The Worker only opens public https pages, checks every redirect and returns the page's
// HTML as text; the app then reads it with the same importer as pasted text (JSON-LD first, sanitised).
// Only the link is sent; nothing from the list, the household or the device goes with it.
import { cleanUrl, parseRecipeText, sanitizeDraft, ogImage } from './importer.js';

/**
 * The one place the Worker's address lives. '' turns the link box back into the note-only box of 0.4.4 (no request,
 * no extra CSP origin). index.html's CSP connect-src must be exactly "'self' " + this origin (test/v045.test.mjs).
 */
export const LINK_WORKER_ORIGIN = 'https://recipe-link-fetch.tommyjarvis.workers.dev';
export const LINK_TIMEOUT_MS = 15000;          // the Worker gives up at 8 s; this covers a slow phone network on top
export const MAX_PAGE_CHARS = 2 * 1024 * 1024 + 1024;

export class LinkFetchError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
export function linkImportEnabled(origin = LINK_WORKER_ORIGIN) {
  return typeof origin === 'string' && /^https:\/\/[a-z0-9.-]+$/.test(origin);
}

const FALLBACK = 'use the Happy Wife bookmark on that page (or Share › Happy Wife Import), or copy the recipe\'s text and paste it below.';
const MESSAGES = {
  offline: `You're offline. Connect and try again, or paste the recipe text below.`,
  network: `Couldn't reach the link reader. Check your connection and try again, or ${FALLBACK}`,
  bad_url: 'That link can\'t be opened. Only public https recipe pages work. Paste a link that starts with https://, or paste the recipe text below.',
  blocked_ip: 'That link can\'t be opened. Only public https recipe pages work. Paste the recipe text below instead.',
  dns_failed: `Couldn't find that website. Check the link, or ${FALLBACK}`,
  not_html: `That link isn't a recipe web page. Check the link, or ${FALLBACK}`,
  too_large: `That page is too large to read. Instead, ${FALLBACK}`,
  timeout: `That website took too long to answer. Try again, or ${FALLBACK}`,
  rate_limited: 'Too many links in a row. Wait a minute and try again, or paste the recipe text below.',
  too_many_redirects: `That link redirects too many times. Instead, ${FALLBACK}`,
  bad_redirect: `That website sent a broken redirect. Instead, ${FALLBACK}`,
  upstream_status: `That website didn't hand over the page (some sites block readers). Instead, ${FALLBACK}`,
  upstream_failed: `That website didn't answer. Try again, or ${FALLBACK}`,
  generic: `Couldn't read that page. Instead, ${FALLBACK}`,
};
export const linkMessage = (code) => MESSAGES[code] ?? MESSAGES.generic;

/**
 * Link -> { html, finalUrl } from the Worker, or throws LinkFetchError with a message for the status line.
 * GET with no credentials, no cookies and no referrer, so it is a simple CORS request (no preflight).
 */
export async function fetchRecipePage(link, { origin = LINK_WORKER_ORIGIN, fetchImpl = globalThis.fetch, timeoutMs = LINK_TIMEOUT_MS, online = globalThis.navigator?.onLine } = {}) {
  let url = cleanUrl(String(link ?? '').trim());
  if (!url) throw new LinkFetchError('bad_url', linkMessage('bad_url'));
  try { const u = new URL(url); u.hash = ''; url = u.href; } catch { throw new LinkFetchError('bad_url', linkMessage('bad_url')); }   // the #fragment stays on the phone
  if (!linkImportEnabled(origin)) throw new LinkFetchError('generic', linkMessage('generic'));
  if (online === false) throw new LinkFetchError('offline', linkMessage('offline'));
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(`${origin}/fetch?url=${encodeURIComponent(url)}`, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: ctl.signal });
  } catch {
    clearTimeout(timer);
    throw new LinkFetchError(ctl.signal.aborted ? 'timeout' : 'network', linkMessage(ctl.signal.aborted ? 'timeout' : 'network'));
  }
  try {
    if (!res.ok) {
      let code = 'generic';
      try { const j = await res.json(); if (typeof j?.error === 'string') code = j.error; } catch { /* not json */ }
      if (res.status === 429) code = 'rate_limited';
      throw new LinkFetchError(code, linkMessage(code));
    }
    const html = await res.text();
    if (html.length > MAX_PAGE_CHARS) throw new LinkFetchError('too_large', linkMessage('too_large'));
    const finalUrl = cleanUrl(res.headers.get('x-final-url') ?? '') || url;
    return { html, finalUrl };
  } catch (e) {
    if (e instanceof LinkFetchError) throw e;
    throw new LinkFetchError(ctl.signal.aborted ? 'timeout' : 'network', linkMessage(ctl.signal.aborted ? 'timeout' : 'network'));
  } finally { clearTimeout(timer); }
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', frac12: '½', frac14: '¼', frac34: '¾', deg: '°', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', times: '×' };
/**
 * A page's HTML -> its visible text, one block per line (for pages with no JSON-LD recipe). Scripts, styles,
 * templates, SVG and comments are dropped; nothing is parsed as HTML or put in the page.
 */
export function textFromHtml(html) {
  return String(html ?? '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg|iframe|object|head|nav|footer)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(?:br|hr)\b[^>]*>/gi, '\n')
    .replace(/<\/?(?:p|div|li|ul|ol|h[1-6]|tr|td|th|section|article|header|footer|aside|nav|main|figure|figcaption|blockquote|dd|dt|dl|table|tbody|thead|label|button|form)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e) => {
      if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' '; }
      return ENT[e.toLowerCase()] ?? m;
    })
    .split('\n').map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim()).filter(Boolean).join('\n');
}

/**
 * The page the Worker returned -> an import draft, or null. Its JSON-LD recipe first (parseRecipeText); a page with
 * none is turned into plain text and read like a pasted copy, keeping the page's og:image as the photo.
 */
export function draftFromPage(html, pageUrl) {
  const ok = (d) => (d && d.lines?.length ? d : null);
  let d = null;
  try { d = ok(parseRecipeText(html, pageUrl)); } catch { d = null; }
  if (d) return d;
  try { d = ok(parseRecipeText(textFromHtml(html), pageUrl)); } catch { d = null; }
  if (d && !d.image) { const im = ogImage(html); if (im) d = sanitizeDraft({ ...d, image: im }); }
  return d;
}
