// v0.5.0-alpha: end-to-end encryption for list + recipe sync. WebCrypto only; nothing here ever logs or sends a key.
//
// The pairing secret is one random 256-bit key (it travels phone to phone in the Share list QR code's #fragment).
// Two non-extractable subkeys are derived from it with HKDF-SHA-256:
//   enc: AES-GCM-256, a fresh random 96-bit IV for every record write; the list id and the record's key are bound
//        in as additional data, so a ciphertext can't be replayed under another record or list.
//   id:  HMAC-SHA-256 that turns "kind:id" into the opaque record key the relay sees (it can't tell a list line from
//        a recipe, or link a record to an item id).
// The write token is a separate random 256-bit value; the relay keeps only a hash of it.

const te = new TextEncoder();
const td = new TextDecoder();

export function b64uEncode(bytes) {
  let s = '';
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < b.length; i += 1) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function b64uDecode(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]*$/.test(str)) throw new Error('bad base64url');
  const s = str.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}
export const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

/** A new pairing: list id (128-bit), key (256-bit) and write token (256-bit), all base64url. */
export function newPairing() {
  return { listId: b64uEncode(randomBytes(16)), key: b64uEncode(randomBytes(32)), token: b64uEncode(randomBytes(32)) };
}
export const IV_BYTES = 12;

/** raw key (base64url, 32 bytes) -> { enc, id } non-extractable CryptoKeys. */
export async function deriveKeys(keyB64) {
  const raw = b64uDecode(keyB64);
  if (raw.length !== 32) throw new Error('bad key');
  const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
  const salt = te.encode('hwh-sync/salt/v1');
  const enc = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode('hwh-sync/enc/v1') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const id = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode('hwh-sync/id/v1') }, base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']);
  return { enc, id };
}

/** The opaque 22-character record key for "kind:id". */
export async function recordKey(keys, kind, id) {
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', keys.id, te.encode(`${kind}:${id}`)));
  return b64uEncode(mac.slice(0, 16));
}

const aad = (listId, recKey) => te.encode(`hwh-sync/v1|${listId}|${recKey}`);

/** obj -> base64url(iv || AES-GCM ciphertext+tag). A new random IV every call. */
export async function encryptRecord(keys, listId, recKey, obj) {
  const iv = randomBytes(IV_BYTES);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(listId, recKey), tagLength: 128 }, keys.enc, te.encode(JSON.stringify(obj))));
  const out = new Uint8Array(IV_BYTES + ct.length);
  out.set(iv); out.set(ct, IV_BYTES);
  return b64uEncode(out);
}
/** The inverse; throws on a wrong key, a tampered byte, or a ciphertext moved to another record or list. */
export async function decryptRecord(keys, listId, recKey, ctB64) {
  const all = b64uDecode(ctB64);
  if (all.length < IV_BYTES + 16) throw new Error('short ciphertext');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, IV_BYTES), additionalData: aad(listId, recKey), tagLength: 128 }, keys.enc, all.slice(IV_BYTES));
  return JSON.parse(td.decode(pt));
}

// ---------- pairing link (what the QR code holds) ----------
// https://tommyjarvis-a.github.io/shopsmartr/#pair=1.<listId>.<key>.<token>
// Everything secret is after the '#', which browsers never send to any server.
const PAIR_RE = /^pair=1\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/;

export function pairingUrl(appUrl, p) {
  const u = new URL(appUrl); u.hash = ''; u.search = '';
  return `${u.href}#pair=1.${p.listId}.${p.key}.${p.token}`;
}
/**
 * A scanned text -> { listId, key, token } when it is this app's pairing link (same origin and path as one of
 * `appUrls`), else null. A pairing code for some other site is never accepted.
 */
export function parsePairing(text, appUrls = []) {
  if (typeof text !== 'string' || text.length > 400) return null;
  let u;
  try { u = new URL(text.trim()); } catch { return null; }
  const m = PAIR_RE.exec(u.hash.replace(/^#/, ''));
  if (!m) return null;
  const here = `${u.origin}${u.pathname.replace(/index\.html$/, '')}`;
  const ok = appUrls.some((a) => { try { const x = new URL(a); return `${x.origin}${x.pathname.replace(/index\.html$/, '')}` === here; } catch { return false; } });
  if (!ok) return null;
  const key = b64uDecode(m[2]); const token = b64uDecode(m[3]); const id = b64uDecode(m[1]);
  if (key.length !== 32 || token.length !== 32 || id.length !== 16) return null;
  return { listId: m[1], key: m[2], token: m[3] };
}
/** True when a location hash looks like a pairing link (so the router can ignore it). */
export const isPairHash = (hash) => /^#?pair=/.test(String(hash ?? ''));
