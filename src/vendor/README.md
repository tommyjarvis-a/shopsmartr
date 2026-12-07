# Vendored code

| File | What | Version | License |
| --- | --- | --- | --- |
| `zxing-upcean.js` | Retail 1-D barcode readers (UPC-A, UPC-E, EAN-13, EAN-8) from [@zxing/library](https://github.com/zxing-js/library) | 0.23.0 | Apache-2.0 (`LICENSE-zxing.txt`) |
| `zxing-qr.js` | QR Code reader (Scan button: Share list codes) and encoder (Share list sheet) from the same library (v0.5.0) | 0.23.0 | Apache-2.0 (`LICENSE-zxing.txt`) |

Plain JavaScript (no WebAssembly, no workers, no `eval`), loaded only when the Scan button opens the camera on a
browser without a working native `BarcodeDetector` (iPhone, desktop). Served from this origin, so `script-src 'self'`
covers it.

## Rebuilding `zxing-upcean.js`
```
mkdir /tmp/zx && cd /tmp/zx && npm init -y && npm i @zxing/library@0.23.0 esbuild
cp <repo>/tools/vendor-zxing/entry.mjs .
npx esbuild entry.mjs --bundle --minify --format=esm --target=es2019 --legal-comments=none --outfile=out.js
```
Then put the two-line header comment back on top of `out.js` and save it as `src/vendor/zxing-upcean.js`.

## Rebuilding `zxing-qr.js` (v0.5.0)
Same folder and install as above, then:
```
cp <repo>/tools/vendor-zxing/entry-qr.mjs .
npx esbuild entry-qr.mjs --bundle --minify --format=esm --target=es2019 --legal-comments=none --outfile=out-qr.js
```
Put its two-line header comment back on top and save it as `src/vendor/zxing-qr.js`. It is loaded only when the Scan
camera starts or the Share list sheet draws its code; nothing is fetched from anywhere else.
