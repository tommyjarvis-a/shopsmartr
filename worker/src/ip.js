// Is an IP address one the link reader may connect to? Only public unicast addresses pass: private, loopback,
// link-local, CGNAT (100.64/10), multicast, documentation, benchmarking, reserved, and IPv6 forms that embed or
// tunnel an IPv4 address (mapped, NAT64, 6to4, Teredo) are refused. Pure functions, unit-tested in Node.

/** "a.b.c.d" (decimal, no leading zeros) -> [a,b,c,d], else null. */
export function parseV4(s) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(s));
  if (!m) return null;
  const o = m.slice(1).map((x) => (x.length > 1 && x[0] === '0' ? NaN : Number(x)));
  return o.every((x) => Number.isInteger(x) && x >= 0 && x <= 255) ? o : null;
}
const V4_BLOCK = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.31.196.0', 24], ['192.52.193.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['192.175.48.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
].map(([a, bits]) => [parseV4(a).reduce((n, o) => n * 256 + o, 0), bits]);
const v4num = (o) => o.reduce((n, x) => n * 256 + x, 0);
export function publicV4(o) {
  if (!o) return false;
  const n = v4num(o);
  return !V4_BLOCK.some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(base / 2 ** (32 - bits)));
}

/** IPv6 text (optionally [bracketed], with an embedded dotted quad, no zone) -> 8 numbers, else null. */
export function parseV6(s) {
  let t = String(s).replace(/^\[|\]$/g, '').toLowerCase();
  if (!t.includes(':') || t.includes('%')) return null;
  const dq = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(t);
  if (dq) { const o = parseV4(dq[1]); if (!o) return null; t = `${t.slice(0, -dq[1].length)}${((o[0] << 8) | o[1]).toString(16)}:${((o[2] << 8) | o[3]).toString(16)}`; }
  const halves = t.split('::');
  if (halves.length > 2) return null;
  const part = (x) => (x ? x.split(':') : []);
  const head = part(halves[0]); const tail = halves.length === 2 ? part(halves[1]) : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if ((halves.length === 2 && fill < 1) || (halves.length === 1 && head.length !== 8)) return null;
  const all = [...head, ...Array(fill).fill('0'), ...tail];
  if (all.length !== 8 || !all.every((h) => /^[0-9a-f]{1,4}$/.test(h))) return null;
  return all.map((h) => parseInt(h, 16));
}
export function publicV6(w) {
  if (!w) return false;
  if ((w[0] & 0xe000) !== 0x2000) return false;                       // only global unicast 2000::/3 (no ::, ::1, fc00::/7, fe80::/10, ff00::/8, ::ffff:0:0/96 ...)
  if (w[0] === 0x2001 && w[1] < 0x0200) return false;                  // 2001::/23 IETF protocol assignments, incl. Teredo 2001::/32
  if (w[0] === 0x2001 && w[1] === 0x0db8) return false;                // documentation
  if (w[0] === 0x2002) return false;                                   // 6to4 (embeds an IPv4 address)
  if (w[0] === 0x3fff && w[1] < 0x1000) return false;                  // documentation 3fff::/20
  return true;
}
/** Text form of an address from DNS or a URL -> true only for a public unicast IPv4 or IPv6 address. */
export function isPublicIp(s) {
  const v4 = parseV4(s);
  if (v4) return publicV4(v4);
  const v6 = parseV6(s);
  if (!v6) return false;
  if (v6.slice(0, 5).every((x) => x === 0) && (v6[5] === 0xffff || v6[5] === 0)) return false;   // mapped / compatible IPv4
  if (v6[0] === 0x64 && v6[1] === 0xff9b) return false;               // NAT64
  return publicV6(v6);
}
