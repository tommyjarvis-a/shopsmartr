// Test-only: draws EAN-13 / UPC-A / EAN-8 / UPC-E barcodes as 8-bit grayscale pixels (no dependencies), so the
// vendored decoder and the e2e fake camera can be fed real-looking codes.
const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
const PAR13 = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
const PARE = ['GGGLLL', 'GGLGLL', 'GGLLGL', 'GGLLLG', 'GLGGLL', 'GLLGGL', 'GLLLGG', 'GLGLGL', 'GLGLLG', 'GLLGLG'];   // number system 0

/** Module pattern ('1' = bar) for a 13-digit EAN (UPC-A = '0' + 12 digits), an 8-digit EAN-8, or an 8-digit UPC-E. */
export function modules(code, type = code.length === 13 ? 'ean13' : code.length === 12 ? 'upca' : 'ean8') {
  const d = [...code].map(Number);
  if (type === 'upca') return modules(`0${code}`, 'ean13');
  if (type === 'ean13') {
    const p = PAR13[d[0]];
    return `101${d.slice(1, 7).map((x, i) => (p[i] === 'L' ? L : G)[x]).join('')}01010${d.slice(7).map((x) => R[x]).join('')}101`;
  }
  if (type === 'ean8') return `101${d.slice(0, 4).map((x) => L[x]).join('')}01010${d.slice(4).map((x) => R[x]).join('')}101`;
  if (type === 'upce') {   // 8 digits: 0 + 6 data + check
    let p = PARE[d[7]]; if (d[0] === 1) p = [...p].map((c) => (c === 'G' ? 'L' : 'G')).join('');
    return `101${d.slice(1, 7).map((x, i) => (p[i] === 'L' ? L : G)[x]).join('')}010101`;
  }
  throw new Error(`unknown type ${type}`);
}

/** { width, height, gray: Uint8ClampedArray } with quiet zones; scale = pixels per module. */
export function render(code, { type, scale = 3, height = 80, quiet = 12 } = {}) {
  const m = modules(code, type);
  const width = (m.length + 2 * quiet) * scale;
  const gray = new Uint8ClampedArray(width * height).fill(255);
  for (let y = 0; y < height; y += 1) for (let i = 0; i < m.length; i += 1) if (m[i] === '1') for (let s = 0; s < scale; s += 1) gray[y * width + (quiet + i) * scale + s] = 0;
  return { width, height, gray };
}

/** Same picture as a binary PGM (P5), for Chrome's --use-file-for-fake-video-capture after conversion, or a quick look. */
export function toPGM({ width, height, gray }) {
  return Buffer.concat([Buffer.from(`P5\n${width} ${height}\n255\n`), Buffer.from(gray)]);
}
