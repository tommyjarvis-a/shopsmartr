// Dev-only: writes a still barcode picture as a one-frame Y4M "video" for Chrome's fake camera
// (--use-file-for-fake-video-capture=<file>.y4m; Chrome loops it). Uses the test-only barcode drawer.
import { writeFileSync } from 'node:fs';
import { render } from '../../test/helpers/barcode.mjs';

/** code: digits as printed (UPC-A 12, EAN-13 13, EAN-8 8, UPC-E 8); type: upca | ean13 | ean8 | upce */
export function barcodeY4M(file, code, type = 'upca', { width = 640, height = 480, scale = 3 } = {}) {
  const im = render(code, { type, scale, height: 140 });
  const Y = Buffer.alloc(width * height, 235);   // light grey "paper"
  const ox = Math.max(0, (width - im.width) >> 1); const oy = Math.max(0, (height - im.height) >> 1);
  for (let y = 0; y < im.height && oy + y < height; y++) {
    for (let x = 0; x < im.width && ox + x < width; x++) Y[(oy + y) * width + ox + x] = im.gray[y * im.width + x] < 128 ? 16 : 235;
  }
  const C = Buffer.alloc((width / 2) * (height / 2), 128);
  writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${width} H${height} F10:1 Ip A1:1 C420jpeg\nFRAME\n`), Y, C, C]));
  return file;
}

/** A plain grey frame with no barcode, so the scanner stays open until the test closes it. */
export function blankY4M(file, { width = 640, height = 480 } = {}) {
  const Y = Buffer.alloc(width * height, 120);
  const C = Buffer.alloc((width / 2) * (height / 2), 128);
  writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${width} H${height} F10:1 Ip A1:1 C420jpeg\nFRAME\n`), Y, C, C]));
  return file;
}
