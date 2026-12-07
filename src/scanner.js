// v0.4.0/v0.4.2: camera + barcode decoding for the Scan button. The native BarcodeDetector is used where it really works
// (Chrome on Android); everywhere else (iPhone Safari, desktop) the vendored ZXing UPC/EAN readers decode frames
// drawn from the <video> onto a canvas. Plain JS on the main thread: no workers, no wasm, nothing fetched.
import { scanRoi, qrRoi } from './scan.js';

export const SCAN_FORMATS = ['ean_13', 'upc_a', 'upc_e', 'ean_8'];

/** A native detector for the retail formats, or null when the browser has none (or one without EAN/UPC). */
export async function nativeDetector(g = globalThis) {
  if (!('BarcodeDetector' in g)) return null;
  try {
    const have = await g.BarcodeDetector.getSupportedFormats();
    const formats = SCAN_FORMATS.filter((f) => have.includes(f));
    if (!formats.includes('ean_13') && !formats.includes('upc_a')) return null;
    return new g.BarcodeDetector({ formats });
  } catch { return null; }
}

let zx = null;
async function zxingReader() {
  if (!zx) {
    const Z = await import('./vendor/zxing-upcean.js');
    const F = Z.BarcodeFormat;
    const hints = new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, [F.UPC_A, F.UPC_E, F.EAN_13, F.EAN_8]], [Z.DecodeHintType.TRY_HARDER, true]]);
    const reader = new Z.MultiFormatUPCEANReader(hints);
    zx = {
      /** gray: Uint8ClampedArray luminance; returns { text, format } or null. */
      decode(gray, width, height) {
        for (const Bin of [Z.HybridBinarizer, Z.GlobalHistogramBinarizer]) {
          try {
            const r = reader.decode(new Z.BinaryBitmap(new Bin(new Z.RGBLuminanceSource(gray, width, height))), hints);
            return { text: r.getText(), format: F[r.getBarcodeFormat()] };
          } catch { /* not found in this frame */ }
        }
        return null;
      },
    };
  }
  return zx;
}

// v0.5.0: QR codes (the Share list pairing code), read with the vendored ZXing QR reader on every path (a native
// BarcodeDetector call is kept for the retail box only). Tried on every third frame where no retail code was read.
let qz = null;
export async function qrReader() {
  if (!qz) {
    const Z = await import('./vendor/zxing-qr.js');
    const hints = new Map([[Z.DecodeHintType.TRY_HARDER, true]]);
    const reader = new Z.QRCodeReader();
    qz = {
      decode(gray, width, height) {
        for (const Bin of [Z.HybridBinarizer, Z.GlobalHistogramBinarizer]) {
          try { return { text: reader.decode(new Z.BinaryBitmap(new Bin(new Z.RGBLuminanceSource(gray, width, height))), hints).getText(), format: 'qr_code' }; } catch { /* none in this frame */ }
        }
        return null;
      },
    };
  }
  return qz;
}
export const QR_EVERY = 3;

/** RGBA pixels -> 8-bit luminance (what ZXing reads). */
export function toGray(rgba, n) {
  const g = new Uint8ClampedArray(n);
  for (let i = 0, j = 0; i < n; i += 1, j += 4) g[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  return g;
}

/** Turns the torch off (best-effort) and ends every media track. */
export function releaseCamera(stream, video) {
  for (const t of stream?.getTracks?.() ?? []) {
    try {
      const caps = t.getCapabilities?.();
      // Only ask for torch-off when the camera has one (or when capabilities are unknown). Always
      // swallow a rejected promise: a fake camera throws OverconstrainedError, which is not a crash.
      if (!caps || caps.torch) {
        const p = t.applyConstraints?.({ advanced: [{ torch: false }] });
        if (p && typeof p.then === 'function') p.catch(() => {});
      }
    } catch { /* torch isn't offered, or the track is already ending */ }
    try { t.stop(); } catch { /* already ended */ }
  }
  if (video) video.srcObject = null;
}

/**
 * Calls `stop` when the page is hidden or being unloaded. Returns a function that removes the listeners
 * (so starting the camera twice doesn't stack them).
 */
export function watchPageLeave(stop, target = globalThis) {
  const doc = target.document ?? target;
  const win = target.defaultView ?? target.window ?? target;
  const onVis = () => { if (doc.hidden) stop(); };
  doc.addEventListener('visibilitychange', onVis);
  win.addEventListener('pagehide', stop);
  return () => { doc.removeEventListener('visibilitychange', onVis); win.removeEventListener('pagehide', stop); };
}

/** Error text for a failed camera start. */
export function cameraError(err) {
  const n = err?.name ?? '';
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'Allow camera access to scan';
  if (n === 'NotFoundError' || n === 'OverconstrainedError' || n === 'DevicesNotFoundError') return 'No camera found';
  if (n === 'NotReadableError' || n === 'AbortError') return 'The camera is busy in another app';
  if (!globalThis.navigator?.mediaDevices?.getUserMedia) return 'This browser can\'t use the camera here';
  return 'Couldn\'t start the camera';
}

/**
 * Starts the camera in `video` and calls onFrame(read) for every decode attempt: { text, format } or null.
 * It never stops by itself (the scan session decides); stop() ends the tracks and clears every timer.
 * Only the guide box is decoded on both paths (scanRoi: center 80% x 40% of the visible picture, at most 1280 px
 * wide). `view` is the element the video is shown in (for the object-fit: cover mapping).
 * Returns { stop(), native, torch: boolean, setTorch(on) }. Throws (camera errors) before anything is shown.
 */
export async function startScanner(video, { onFrame, detector, pace = 110, view = null, qr = true } = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
  video.srcObject = stream;
  video.setAttribute('playsinline', ''); video.muted = true;
  try { await video.play(); } catch { /* autoplay with a muted stream normally works; frames still arrive */ }
  const track = stream.getVideoTracks()[0];
  const caps = track?.getCapabilities?.() ?? {};
  const native = detector === undefined ? await nativeDetector() : detector;
  const zxr = native ? null : await zxingReader();
  const qrr = qr ? await qrReader().catch(() => null) : null;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const qcanvas = qrr ? document.createElement('canvas') : null;
  const qctx = qcanvas?.getContext('2d', { willReadFrequently: true });
  let stopped = false; let timer = 0; let unwatch = null; let frames = 0;
  function readQr() {
    const vw = video.videoWidth; const vh = video.videoHeight;
    const r = view?.getBoundingClientRect?.();
    const roi = qrRoi(vw, vh, r?.width ?? 0, r?.height ?? 0);
    qcanvas.width = roi.dw; qcanvas.height = roi.dh;
    qctx.drawImage(video, roi.sx, roi.sy, roi.sw, roi.sh, 0, 0, roi.dw, roi.dh);
    const img = qctx.getImageData(0, 0, roi.dw, roi.dh);
    return qrr.decode(toGray(img.data, roi.dw * roi.dh), roi.dw, roi.dh);
  }
  async function readFrame() {
    const vw = video.videoWidth; const vh = video.videoHeight;
    const r = view?.getBoundingClientRect?.();
    const roi = scanRoi(vw, vh, r?.width ?? 0, r?.height ?? 0);
    canvas.width = roi.dw; canvas.height = roi.dh;
    ctx.drawImage(video, roi.sx, roi.sy, roi.sw, roi.sh, 0, 0, roi.dw, roi.dh);
    if (native) {
      const codes = await native.detect(canvas);
      const c = codes?.[0];
      return c ? { text: c.rawValue, format: c.format } : null;
    }
    const img = ctx.getImageData(0, 0, roi.dw, roi.dh);
    return zxr.decode(toGray(img.data, roi.dw * roi.dh), roi.dw, roi.dh);
  }
  async function tick() {
    if (stopped) return;
    let read = null;
    try { if (video.readyState >= 2 && video.videoWidth) read = await readFrame(); } catch { read = null; /* a bad frame; keep going */ }
    frames += 1;
    if (!read && qrr && !stopped && frames % QR_EVERY === 0) { try { if (video.readyState >= 2 && video.videoWidth) read = readQr(); } catch { read = null; } }
    if (stopped) return;
    try { onFrame?.(read); } catch { /* the session's problem, not the camera's */ }
    if (!stopped) timer = setTimeout(tick, pace);
  }
  function stop() {
    if (stopped) return;
    stopped = true; clearTimeout(timer); timer = 0;
    unwatch?.(); unwatch = null;
    releaseCamera(stream, video);
  }
  unwatch = watchPageLeave(stop);
  timer = setTimeout(tick, pace);
  return {
    stop,
    native: Boolean(native),
    torch: Boolean(caps.torch),
    async setTorch(on) { try { await track.applyConstraints({ advanced: [{ torch: Boolean(on) }] }); return true; } catch { return false; } },
  };
}
