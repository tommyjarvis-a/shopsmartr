# Browser tests: "Shop at" store switch and barcode Scan (dev only)

Helpers for checking the v0.3.0 three-store switch (`smoke.mjs`) and v0.4.0 barcode scan (`scan.mjs`) in a real browser. It is **not** part of
`npm test` (the unit tests need no browser) and it is **not** part of the app: nothing in `index.html` or `src/`
loads it. GitHub Pages publishes the repo as it is, so these files are reachable there like the other
`tools/` scripts, but they hold no data and no secrets.

## What it uses
- A scratch copy of the app in `<os tmp>/shopsmartr-e2e/site` (or `E2E_SITE`), plus `data/stores.json` and `data/zips.json`.
- A **fake** three-store price feed (a handful of made-up items) encrypted with a **throwaway passphrase** that is
  generated for every run and never saved. The real encrypted feeds in `data/` are never copied or opened.
- The frozen v0.2.6 save in `test/fixtures/save-v026.json` as the starting list.
- A tiny static server on 127.0.0.1 (random port). No network access beyond localhost.

## Requirements
- Node 20+.
- [Playwright](https://playwright.dev) and a Chromium/Chrome. Playwright is not a dependency of this repo, so install it
  somewhere, e.g. `mkdir ~/pw && cd ~/pw && npm i playwright && npx playwright install chromium`.

## Run
```
E2E_PLAYWRIGHT_DIR=~/pw node tools/e2e/smoke.mjs
E2E_PLAYWRIGHT_DIR=~/pw node tools/e2e/scan.mjs
```
Optional environment variables:

| Variable | Meaning | Default |
| --- | --- | --- |
| `E2E_PLAYWRIGHT_DIR` | folder with `node_modules/playwright` | resolve normally, then from the current folder |
| `E2E_CHROME` | path to a Chrome/Chromium binary | Playwright's own Chromium |
| `E2E_PORT` | port of the local static server | any free port |
| `E2E_SITE` | scratch site folder (emptied first) | `<os tmp>/shopsmartr-e2e/site` |

`node tools/e2e/build-site.mjs` only builds the scratch site.

## What it checks
It prints `PASS`/`FAIL` lines and exits 1 if anything fails:
1. Old single-file manifest: the chip is hidden, only the Shop store is offered, the new store files are never requested.
2. Three-store manifest: the chip shows; a locked click says "Unlock prices to switch" and changes nothing.
3. After unlocking: the menu lists three stores; switching to Fairport re-prices by SKU, flags "Not sold at ..." (no price,
   not in the totals), keeps manual, Any-store and Tops lines, remembers the store, and saves `beforeSwitch.bak`.
4. Undo restores the exact list; a reload opens the remembered store (only its file is fetched); switching back re-prices.
5. Aisle sub-headings show only with the Aisle sort. Phone width (390 px): the chip fits and is 44 px tall.

## Scan test (`scan.mjs`)
- Uses Chrome's **fake camera**: `--use-fake-device-for-media-stream --use-file-for-fake-video-capture=<file>.y4m`. Each step writes a
  one-frame Y4M picture of a made-up barcode (`barcode-video.mjs`, drawn by `test/helpers/barcode.mjs`) and launches Chrome with it.
  The fake feed's items carry made-up barcodes; store #90 uses `upcs` on every item, #4 only `upc`, #25 `upcs` only when there are two.
- One throwaway Chrome profile in `<os tmp>/shopsmartr-e2e-scan-*` keeps the list and the unlock between steps (removed at the end
  unless `E2E_KEEP=1`; the phone/desktop screenshots stay there).
- Checks: locked → "Unlock prices to scan"; a UPC-A of a product on the list bumps it with no question; no Light button on a camera
  without a torch; the camera is released after a read; a typed "pasta" line asks "Replace 'pasta' with 'Pasta penne'?", Replace keeps
  quantity, notes and place, Undo puts it back; a product sold only at another store is added "Not sold at"; an unknown code stays orange with
  "Not in the online catalog. Close and type a name", and nothing is added; a UPC-E label finds the UPC-A item; at phone width the Scan pill
  sits left of "Add item", a faked `BarcodeDetector` (Android path) is used, and a product's second code finds it; after switching to
  Fairport Rd. a scanned Brie bumps its "Not sold at" line; with a blank (no-barcode) camera, a hash change
  and a simulated `visibilitychange` (hidden) both end the MediaStream track (`readyState` is `ended`), close
  the scan sheet, and let Scan reopen with a fresh live track.
  A priced line that is already checked off is unchecked and its quantity goes up by one, with Undo restoring both.

### v0.4.2
- The scan sheet now stays open until the green guide is tapped or about 3 s pass; checks: the guide turns green with "Found <name>",
  it is still open 2 s later, a tap on the camera view accepts at once, and one `vibrate(50)` plus one ding oscillator per lock
  (spied in the page). An unknown code goes orange ("Not in the online catalog. Close and type a name"), stays open, adds nothing, and Close
  ends the track. Recent scans show in the empty add box (desktop) and the add sheet's Item field (phone), newest first, without
  codes the open store doesn't sell, and not on Shop search.

### v0.4.3
- L63: a checked typed "pasta" line still gets "Replace 'pasta' with 'Pasta penne'?", Replace unchecks it, Undo puts the checked line back.
- L64: two exact scans of a checked milk line (qty 2 → 3 → 4) still offer Undo that restores checked qty 2.
- L66: after a green "Found Whole Milk", switching the fake BarcodeDetector to an unknown code turns the guide orange and updates the hint at once (no stale "Found").
- L67: Enter while green accepts at once and adds/bumps the item (Close is not activated).
- The unknown-code hint no longer names a store or says "try again".


### v0.4.4 (`import.mjs`)
- `E2E_PLAYWRIGHT_DIR=~/pw node tools/e2e/import.mjs`: an imported recipe's photo loads from a public https host under the real CSP
  (the test answers the request itself; nothing leaves the machine), sends no Referer, falls back to the pot tile when it fails or
  there is none, shows in the import preview, and HowToSection names show as headings over their own numbered lists.
