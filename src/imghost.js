/**
 * v0.2.6-alpha.1 (M11): Wegmans recipe photos from the recipe feed are hotlinked from the host below.
 * v0.4.4: the dish photo of a recipe you imported is also loaded, from the recipe's own site (importedImage
 * below, CSP img-src gains `https:` for it). Nothing else the app shows is ever fetched from another site.
 */
export const IMG_HOSTS = Object.freeze(['images.wegmans.com']);
const SAFE = /^https:\/\/([a-z0-9.-]+)\/[A-Za-z0-9\-._~%/?=&+,;:@!*()]*$/;
/** A feed photo URL -> the same URL when it is https on an allowed host with no odd characters, else null. */
export function feedImage(u) {
  if (typeof u !== 'string' || u.length > 600) return null;
  const m = SAFE.exec(u);
  if (!m || !IMG_HOSTS.includes(m[1])) return null;
  try { const p = new URL(u); return p.protocol === 'https:' && IMG_HOSTS.includes(p.hostname) && !p.username && !p.password && !p.port ? u : null; } catch { return null; }
}

const HOST_OK = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const PRIVATE_TLD = /\.(?:local|localhost|internal|lan|home|corp|intranet|test|invalid|example|arpa)$/;
/**
 * An imported recipe's photo URL -> the same URL when it is a plain https link to a public website (a real
 * domain name: no IP address, no port, no credentials, no .local/.internal names, no odd characters), else null.
 * It is only ever shown with an <img> (no referrer, lazy); the image bytes are never stored.
 */
export function importedImage(u) {
  if (typeof u !== 'string' || u.length > 600) return null;
  const s = u.trim();
  if (!/^https:\/\/[a-z0-9.-]+\/[A-Za-z0-9\-._~%/?=&+,;:@!*()$]*$/i.test(s)) return null;
  try {
    const p = new URL(s);
    const host = p.hostname.toLowerCase();
    if (p.protocol !== 'https:' || p.username || p.password || p.port || !HOST_OK.test(host) || PRIVATE_TLD.test(host) || /^\d+(?:\.\d+){3}$/.test(host)) return null;
    return p.href.length <= 600 ? p.href : null;
  } catch { return null; }
}
