// Entry for src/vendor/zxing-qr.js (dev-only; see src/vendor/README.md for the exact build command).
// Only QR Code: the reader (camera frames -> text) and the encoder (text -> module matrix). No wasm, no workers.
export { default as QRCodeReader } from '@zxing/library/esm/core/qrcode/QRCodeReader.js';
export { default as QRCodeEncoder } from '@zxing/library/esm/core/qrcode/encoder/Encoder.js';
export { default as ErrorCorrectionLevel } from '@zxing/library/esm/core/qrcode/decoder/ErrorCorrectionLevel.js';
export { default as BinaryBitmap } from '@zxing/library/esm/core/BinaryBitmap.js';
export { default as HybridBinarizer } from '@zxing/library/esm/core/common/HybridBinarizer.js';
export { default as GlobalHistogramBinarizer } from '@zxing/library/esm/core/common/GlobalHistogramBinarizer.js';
export { default as RGBLuminanceSource } from '@zxing/library/esm/core/RGBLuminanceSource.js';
export { default as DecodeHintType } from '@zxing/library/esm/core/DecodeHintType.js';
export { default as EncodeHintType } from '@zxing/library/esm/core/EncodeHintType.js';
