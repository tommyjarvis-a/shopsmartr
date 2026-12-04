// Entry for src/vendor/zxing-upcean.js (dev-only; see src/vendor/README.md for the exact build command).
// Only the retail 1-D readers: UPC-A, UPC-E, EAN-13, EAN-8. No QR, no other symbologies, no wasm, no workers.
import UPCEReader from '@zxing/library/esm/core/oned/UPCEReader.js';
import UPCEANReader from '@zxing/library/esm/core/oned/UPCEANReader.js';
import Result from '@zxing/library/esm/core/Result.js';
import ResultPoint from '@zxing/library/esm/core/ResultPoint.js';
import NotFoundException from '@zxing/library/esm/core/NotFoundException.js';
import BarcodeFormat from '@zxing/library/esm/core/BarcodeFormat.js';

// Patch: @zxing/library 0.23.0's UPCEReader never decodes (its decodeMiddle returns a number instead of
// { rowOffset, resultString }, then the shared decodeRow checks the end guard and checksum as if it were EAN).
// This replacement follows the Java ZXing UPCEReader: 6 digits + parity -> number system and check digit,
// UPC-E end guard, quiet zone, and the check digit verified on the expanded UPC-A.
const expand = (s) => {
  const [d1, d2, d3, d4, d5, d6] = s.slice(1, 7);
  const body = '012'.includes(d6) ? `${d1}${d2}${d6}0000${d3}${d4}${d5}` : d6 === '3' ? `${d1}${d2}${d3}00000${d4}${d5}`
    : d6 === '4' ? `${d1}${d2}${d3}${d4}00000${d5}` : `${d1}${d2}${d3}${d4}${d5}0000${d6}`;
  return `${s[0]}${body}${s[7]}`;
};
UPCEReader.prototype.decodeRow = function decodeRowUPCE(rowNumber, row) {
  const start = UPCEANReader.findStartGuardPattern(row);
  const counters = new Int32Array(4);
  let off = start[1]; let digits = ''; let lg = 0;
  for (let x = 0; x < 6 && off < row.getSize(); x += 1) {
    const best = UPCEANReader.decodeDigit(row, counters, off, UPCEANReader.L_AND_G_PATTERNS);
    digits += String(best % 10);
    for (const c of counters) off += c;
    if (best >= 10) lg |= 1 << (5 - x);
  }
  let text = null;
  for (let ns = 0; ns <= 1 && !text; ns += 1) {
    const d = UPCEReader.NUMSYS_AND_CHECK_DIGIT_PATTERNS[ns].indexOf(lg);
    if (d >= 0) text = `${ns}${digits}${d}`;
  }
  if (!text || digits.length !== 6) throw new NotFoundException();
  const end = UPCEANReader.findGuardPatternWithoutCounters(row, off, true, UPCEReader.MIDDLE_END_PATTERN);
  const quietEnd = end[1] + (end[1] - end[0]);
  if (quietEnd >= row.getSize() || !row.isRange(end[1], quietEnd, false)) throw new NotFoundException();
  if (!UPCEANReader.checkChecksum(expand(text))) throw new NotFoundException();
  const pts = [new ResultPoint((start[0] + start[1]) / 2, rowNumber), new ResultPoint((end[0] + end[1]) / 2, rowNumber)];
  return new Result(text, null, 0, pts, BarcodeFormat.UPC_E, Date.now());
};

export { BarcodeFormat };
export { default as MultiFormatUPCEANReader } from '@zxing/library/esm/core/oned/MultiFormatUPCEANReader.js';
export { default as BinaryBitmap } from '@zxing/library/esm/core/BinaryBitmap.js';
export { default as HybridBinarizer } from '@zxing/library/esm/core/common/HybridBinarizer.js';
export { default as GlobalHistogramBinarizer } from '@zxing/library/esm/core/common/GlobalHistogramBinarizer.js';
export { default as RGBLuminanceSource } from '@zxing/library/esm/core/RGBLuminanceSource.js';
export { default as DecodeHintType } from '@zxing/library/esm/core/DecodeHintType.js';
