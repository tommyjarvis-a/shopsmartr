// v0.5.0: draws the Share list QR code on a <canvas>, on this phone, with the vendored ZXing encoder (nothing is sent
// anywhere to make it). Always dark modules on white with a 4-module quiet zone, so phone cameras read it in dark mode too.

/** text -> { size, dark(x, y) } (error correction M; byte mode, so the whole link fits in about version 7). */
export async function qrMatrix(text) {
  const Z = await import('./vendor/zxing-qr.js');
  const hints = new Map([[Z.EncodeHintType.CHARACTER_SET, 'UTF-8']]);
  const m = Z.QRCodeEncoder.encode(text, Z.ErrorCorrectionLevel.M, hints).getMatrix();
  const size = m.getWidth();
  return { size, dark: (x, y) => m.get(x, y) === 1 };
}

/** Draws `text` into `canvas` at about `cssPx` square (sharp on high-density screens). Resolves the module count. */
export async function drawQr(canvas, text, { cssPx = 232, quiet = 4, ratio = globalThis.devicePixelRatio || 1 } = {}) {
  const q = await qrMatrix(text);
  const total = q.size + quiet * 2;
  const scale = Math.max(1, Math.floor((cssPx * ratio) / total));
  const px = total * scale;
  canvas.width = px; canvas.height = px;
  canvas.style.width = `${Math.round(px / ratio)}px`; canvas.style.height = `${Math.round(px / ratio)}px`;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, px, px);
  ctx.fillStyle = '#000000';
  for (let y = 0; y < q.size; y += 1) for (let x = 0; x < q.size; x += 1) if (q.dark(x, y)) ctx.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
  return q.size;
}
