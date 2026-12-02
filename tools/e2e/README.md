# Browser smoke test for the "Shop at" store switch (dev only)

A one-off helper for checking the v0.3.0 three-store switch in a real browser. It is **not** part of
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
