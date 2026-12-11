# Changelog

All notable changes to Happy Wife Helper (formerly ShopSmartR; the repo keeps the shopsmartr name). This project is in **alpha**; data and UI may change.

## [0.5.3-alpha] - 2026-12-10 (alpha)

A fifth Wegmans store: **Dick Rd. (#80)**, 651 Dick Road, Depew NY 14043, phone 716-685-8100. Number, name, address and phone come from Wegmans' own store directory (https://www.wegmans.com/api/stores, store page https://www.wegmans.com/stores/dick-rd-ny). No saved list, backup or sync format changes, and no app code changes: the pending-store handling added for Sheridan Dr. in 0.5.1 is reused.

### Added
- **Dick Rd. in the "Shop at" menu and the Shop tab's store picker**, listed in `data/stores.json` (already there as a store-directory entry) and in the price manifest.
- **"Prices coming soon" until its first crawl.** Dick Rd.'s encrypted prices file does not exist yet, so its manifest entry carries `"pending": true`. The app lists it with its address and "prices coming soon", never requests a file for it, and tapping it says its prices aren't published yet, leaving the list unchanged. In the Shop tab's picker the entry is greyed out. The first publish from the Mac replaces the entry with the real one and the store becomes switchable, with no app update needed.
- **Aisles are per store, never borrowed.** Dick Rd.'s aisle and walk order come only from its own file. Until that file arrives there are none; once it is published without walk-order data, lines show no aisle and sort by name, never another store's aisles.
- **Tests.** `test/v053.test.mjs` (new): version, the Dick Rd. directory entry, the manifest listing five stores with #80 pending, the switcher listing five stores, no request for a pending file, remembered store, and graceful handling of a missing price file and missing aisle data. `tools/e2e/smoke.mjs` (dev only) adds a five-store phone-width check that the menu rows do not overlap.

### Data repo
- `shopsmartr-data` 0.6.3 adds store #80 to the crawl, last in the order. No crawl was run for this release.

## [0.5.2-alpha] - 2026-12-10 (alpha)

### Fixed
- The "Shop at" menu rows grow to fit a hint that wraps. In 0.5.1-alpha a fixed 48 px row let Sheridan Dr.'s two-line hint ("5275 Sheridan Drive, Williamsville · prices coming soon") overlap its neighbours on a phone. CSS only.

## [0.5.1-alpha] - 2026-12-10 (alpha)

A fourth Wegmans store: **Sheridan Dr. (#83)**, 5275 Sheridan Drive, Williamsville NY 14221 (in the town of Amherst). Number and address come from Wegmans' own store directory (https://www.wegmans.com/api/stores, store page https://www.wegmans.com/stores/sheridan-dr-ny). No saved list, backup or sync format changes.

### Added
- **Sheridan Dr. in the "Shop at" menu and the Shop tab's store picker**, next to Transit Rd., Fairport Rd. and Monroe Ave. It is listed in `data/stores.json` (already there as a store-directory entry) and in the price manifest.
- **"Prices coming soon" until its first crawl.** Sheridan Dr.'s encrypted prices file does not exist yet (the crawl runs on Steven's Mac), so its manifest entry carries `"pending": true`. The app lists the store with its address and "prices coming soon", never requests a file for it, and tapping it shows "Sheridan Dr. prices aren't published yet. They arrive after the next price refresh. Your list is unchanged." In the Shop tab's picker the entry is greyed out. The first publish from the Mac replaces the entry with the real one and the store becomes switchable, with no app update needed.
- **Aisles are per store, never borrowed.** A store's aisle and walk order come from its own file. Until Sheridan Dr.'s file arrives there are none; once it is published without walk-order data, lines show no aisle and sort by name, never another store's aisles.
- **Tests.** `test/v051.test.mjs` (new) covers the version, the Amherst entry, the switcher listing four stores (published and pending), no request for a pending file, remembering the store, and graceful handling of a missing price file and of missing aisle data. `tools/e2e/smoke.mjs` (dev only) now has four stores plus a pending store and a published-without-aisles store.

### Data repo
- `shopsmartr-data` 0.6.1 adds store #83 to the crawl (see its CHANGELOG). No crawl was run for this release.

## [0.5.0-alpha] - 2026-12-07 (alpha)

List sync between two phones (Phase B), end-to-end encrypted, with no accounts. This is an alpha release. The saved list (`shopsmartr:v1`), recipes and Favorites keep their formats; sync state lives in its own IndexedDB database (`shopsmartr-sync`), which backups never carry.

### Added
- **⋮ → Share list.** Shows a QR code. On the other phone, tap Scan and point it at the code, then confirm "Sync with the other phone?". Both phones then show "Synced with your other phone". The sheet has **New QR code** (re-key) and **Stop syncing**, and the menu row shows On / Stopped.
- **What the code holds.** The code is a link to the app with everything secret after the `#`, which browsers never send to a server: `#pair=1.<list id>.<key>.<write token>`. The list id is random 128-bit, the key random 256-bit, and the write token a separate random 256-bit value. The scanner recognizes a pairing code and never treats it as a barcode. A `#pair` link opened in the app is also accepted, then removed from the address bar.
- **What syncs.** The list (add, edit, check, delete), Favorites, and all of My Recipes: saved, imported and typed recipes, including edits and deletions. Each item or recipe is its own encrypted record. An imported recipe's web image address syncs. **Photos never sync**: your own photo stays on the phone that took it, and the other phone shows the imported image, then the placeholder.
- **Encryption.** AES-GCM-256 with a fresh random 96-bit IV on every write. The record key and list id are bound in as associated data, so a record cannot be moved to another slot or list. Keys are derived on the device with HKDF and are non-extractable. Record names on the server are opaque HMACs. The key never leaves the phones, is never logged, is separate from the household price passphrase, and is excluded from Backup & restore.
- **Merging.** Per item and per field, last write wins, using a hybrid logical clock plus a device id. Deletions are tombstones. Edits made offline wait in an IndexedDB queue that survives a reload. The app syncs on open, when it comes back into view, and every 5 s while open. There is no background push.
- **Recipes stay deduped after a merge.** The L76 rules (id first, then the normalized page address) apply to synced data too. Two phones that import the same page converge to one card on both: the richer copy is kept, a tie goes to the lower id, stars are re-pointed, and a local photo moves to the card that is kept.
- **Re-key.** "New QR code" makes a new list id, key and token and moves everything to the new list. The relay closes the old list, so the old pairing stops with "Syncing stopped: the other phone made a new QR code…".
- **The relay (`/sync/<list id>` on the existing Worker, backed by a SQLite Durable Object).**
  - Stores only ciphertext, the record's opaque name and revision, and a SHA-256 hash of the write token.
  - Writes are compare-and-set per record, so concurrent edits merge on the phones.
  - Same CORS lock to `https://tommyjarvis-a.github.io`, and a per-IP rate limit (120 a minute).
  - Caps: 512 KB and 64 records per request, 96 KB per record, and 2,000 records and 8 MB per list. A full list shows a clear message and the changes stay queued.
  - Tombstones are purged after 30 days. A list unused for 90 days is erased.
  - `connect-src` is unchanged.
- **Tests.**
  - `test/v050-sync.test.mjs` (16): merge, concurrent edits, tombstones, offline queue, re-key, crypto, no plaintext reaching the relay, recipe sync and dedupe convergence, caps, and tombstone purge.
  - `test/v050-sync-worker.test.mjs` (7): the real Worker in `wrangler dev --local` with an isolated config, checking wrong token, wrong origin, compare-and-set, size caps, re-key close, rate limit, and no plaintext in the Durable Object's files.
  - `tools/e2e/sync.mjs`: two browsers pair by scanning a QR image through a fake camera, then add, check, delete and sync recipes both ways, including offline, re-key and stop.

### Changed
- **The ⋮ menu** adds Share list after Clear checked, so it is the first item on the other tabs.
- **Scanner** also looks for a QR code in a center square every third frame when no barcode is read (vendored ZXing QR reader, `src/vendor/zxing-qr.js`).
- Pairing uses the existing Scan button, which needs the household passphrase to be unlocked first.

### Fixed
- **Share list (and every other sheet) is fully opaque.** The open animation only slides the sheet up; it no longer fades `opacity` from 0, which let the list, Scan / Add item and the tab bar show through for 200 ms (and in a screenshot taken before the animation ended). The sheet surface is `var(--color-surface)` in every theme, light and dark, with the usual scrim behind it. The screenshot harness waits until the animation has finished (computed opacity 1, no running animation) before capturing a sheet.
- **M13. Pairing always requires the household passphrase**, on every path: a `#pair` link, the Scan button, and ⋮ › Share list (and New QR code). If the phone is locked, the `#pair` hash is cleared from the address bar at once (`history.replaceState`) and held only in memory; a passphrase sheet appears, and the join confirm is shown only after a successful unlock. Cancel, Esc, Close, or a failed unlock (other than a typo) discards the held hash and leaves the phone unpaired. Share list does not generate or show a QR until prices are unlocked. The join confirm now focuses Cancel.
- **M14. Sync merge is a pure order on the raw timestamps again.** The L77 change made `cmpTs` depend on each phone's local clock (a wall cap and a "nearer the ahead wall" branch), so two phones could rank the same pair of stamps differently and stay split. `cmpTs` now compares raw wall, then counter, then device id, with no `now`. The +1 day cap stays only in `observe()`, when a remote stamp is folded into the local clock. Trade-off (L77): if one phone's clock is more than about a day behind, an edit it makes after seeing the other phone can lose to that earlier edit. Both phones still agree on the winner.
- **L78. After the 90-day idle erase**, the same live Durable Object is treated as empty (404 `no_list` on read, and a new write can claim it) instead of answering 500 `server_error`.

### Notes
- Steven chose to skip staging and ship this alpha straight to production.
- **Deferred Low follow-ups, accepted as Low for this release:** L77, L72, L73, L74 and L70.
  - **L77** is superseded by the M14 design. The merge compares the raw hybrid-logical-clock stamps (wall, then counter, then device id), so every phone ranks the same pair the same way and the phones converge. The trade-off: if one phone's clock is more than about a day off, an edit made after seeing the other phone can lose to that earlier edit. Skews within about a day still keep the later edit, because `observe()` lets the local clock catch up by at most one day.
  - **L72.** Opening an import link, or restoring a backup, still loads the recipe's photo at preview time, before Save. The photo host sees the device IP (and possibly cookies, where the browser allows them). No list data or Referer is sent.
  - **L73.** A photo URL whose DNS name points at a private address can still pass the device-side host filter (for example `nip.io` or `localtest.me`). The request is https on port 443 only, so in practice TLS stops an HTTP exchange. The Worker's DNS-over-HTTPS check covers link fetches, not photos the device loads.
  - **L74.** The Worker's Origin check is CORS, not authentication: a client can send the app's Origin and use the Worker as a public-HTML proxy, rate-limited at 20 requests/minute/IP. Private targets are still refused.
  - **L70.** The scan e2e step 15 is a race in the test itself (it waits for the orange state, then asserts the catalog hint, while the first orange can still be "Hold steady…"). The app's hint is correct. Carried as Low.
- Approximate encrypted sizes:
  - list item: about 1.1 KB;
  - Favorites row: about 0.6 KB;
  - typical recipe (10 ingredients, 8 steps): about 3.5 KB;
  - large recipe (25 ingredients, 18 steps): about 6.4 KB.
  - 50 recipes and 200 items come to about 0.4-0.5 MB, well under the 8 MB and 2,000-record caps.
- Stop syncing is local to the phone. To cut off a phone you no longer have, use New QR code on the other phone.

## [0.4.5-alpha] - 2026-12-07 (alpha)

The recipe link box now reads the page (through a small link-reader Worker), item rows on every tab share one two-line layout, Recipes is organized around My Recipes, and Backup & restore is one menu item. This is an alpha release. The saved list (`shopsmartr:v1`) is unchanged; settings and photos ride in their own stores and in the backup file.

### Added
- **Import from link reads the page.** Paste a recipe link and tap Import from link: the app asks its link reader at `https://recipe-link-fetch.tommyjarvis.workers.dev` for the page, then reads it with the same importer as pasted text (JSON-LD first, sanitised; a page with no JSON-LD is read as text and keeps its `og:image` photo). Same "Reading the recipe…" state and status line as before. Clear messages for offline, unreachable, blocked, not-a-page, too large, slow and rate-limited links, each pointing to the Happy Wife bookmark or pasting the text. Only the link is sent (no cookies, no referrer, no #fragment, nothing from the list). Works the same in the home-screen app.
- **The link reader (`worker/`, Cloudflare Workers).** `GET /fetch?url=` answers only the app's Pages origin (CORS; any other or no Origin gets 403). It opens only `https` links on a public domain name (the app's `imghost.js` host rules: no IPs, no port but 443, no credentials, no `.local`/`.internal`/single-label names, not its own host), resolves the name with DNS-over-HTTPS first and refuses it if any address is private, loopback, link-local, CGNAT, multicast, reserved or an IPv4-embedding IPv6 form, follows at most 3 redirects by hand re-checking every hop, accepts only `text/html` up to 2 MB, gives up after 8 s, rate-limits per IP, forwards no client headers or cookies, sets no cookies, returns `text/plain` with `nosniff`/`no-store`, and logs nothing (Workers Logs off). No account id or token is in the repo.

- **Swipe a row** (List and Shop rows, Favorites rows): swipe left to reveal Favorite (yellow) and Remove (red), iOS Mail style; a long swipe removes with the usual Undo toast. One row is open at a time and tapping elsewhere closes it. Without swiping: Shift+F10 / the Menu key / a long press / Tab onto the actions opens the row, Escape closes it. Gesture rules live in `src/swipe.js` (pure state machine, unit tested). Shop rows reveal Favorite only; Favorites rows reveal Remove only.
- **A yellow star on the details line** of a favorite row (start of the line, display only, labelled "Favorite"), replacing the star button after the name. Rows stay 72 px.
- **My Recipes.** The Recipes root is three matching banners: Browse, My Recipes and Import. My Recipes (`#recipes/mine`, `#recipes/saved` still works) shows saved and imported recipes together, deduped by id then by normalized web address, richest record kept, with the count on the banner. It is a view over the same two stores (nothing is rewritten, so nothing can be lost and it is idempotent; `src/myrecipes.js`).
- **Cook from my list** moved inside Browse (a row at its top).
- **Your own recipe photo.** Any imported or typed recipe gets Add / Change / Remove photo (a file input with `accept="image/*"`; iOS offers Take Photo and Choose from Library). The picture is decoded on the device with its orientation, shrunk to at most 1200 px on the long edge and re-encoded as a JPEG at quality 0.8 on a canvas, which drops all EXIF including GPS. Files that are not images, or over 25 MB, are refused before decoding; a picture that cannot be decoded shows an error. Photos are Blobs in IndexedDB (`shopsmartr-photos` / `recipePhotos`, keyed by recipe id), never localStorage, shown through object URLs that are revoked when replaced or removed. The order is your photo, then the imported image, then the pot placeholder. Deleting a recipe deletes its photo (Undo brings it back); a merged duplicate gives its photo to the surviving recipe. Photos are carried by Backup & restore as base64 (see below). **Not in the 0.5.0 sync yet (TODO: decide the size budget; each photo is roughly 100-300 KB).**
- **Backup & restore** is one ⋮ menu item and one sheet: Back up everything (list and checked items, Favorites, saved and imported recipes and their photos, stores, each list's store, household size, theme, app icon, sort choices, "Steve's Wife?", love-note position, recent scans) and Restore from a file (Merge or Replace; the whole file is validated first). The sheet shows the approximate size. Never in the file: the household passphrase, derived keys, decrypted price caches, 0.5.0 sync keys. Old backups (no photos, no prefs) still restore. `test/v045-backup.test.mjs` fails if any localStorage key or IndexedDB database is neither carried nor excluded with a reason.
- **Settings sheet** (⋮ → Settings): Theme, App icon, Household size and the "Steve's Wife?" checkbox. Checked = love notes on. Off by default on a new install; a device that already has love-note state stays on; notes are never deleted (`shopsmartr:prefs:v1`).

### Changed
- **The ⋮ menu** is now: the love note (when on), Check all / Uncheck all / Clear checked (List only), Backup & restore, Weekly ads, Settings, About. Back up, Restore and the Export submenu were folded into Backup & restore.
- **Banner text no longer overlaps the image above it.** The three Recipes banners share one layout (`banner()` in `src/rx.js`, one CSS block): a fixed image strip that clips its tiles, with the text in its own grid row, so tall real photos can no longer push under it. `tools/e2e/banners.mjs` checks widths 320 / 375 / 390 / 430 at text scales 100 / 130 / 160%.
- **CSP, `connect-src` only.** `connect-src 'self'` became `connect-src 'self' https://recipe-link-fetch.tommyjarvis.workers.dev`; nothing else in the CSP changed. The origin lives in one constant, `LINK_WORKER_ORIGIN` in `src/linkfetch.js`; set to `''`, the link box goes back to the 0.4.4 note and makes no request (a test pins connect-src to exactly `'self'` plus that constant).
- **One two-line row on every tab.** List, Shop results, Favorites (staples and meal items), Stores and the recipe ingredient and add-to-list rows now share one row style (`.r2` in `style.css`, helpers in `src/rows.js`): the name on its own full-width line (15px, up to 2 lines, then "…"), and under it one small muted details line (12px: aisle, quantity as "Qty 2", price, notes, joined with "·"). The aisle is bold in the theme's accent text colour; contrast on the page and card backgrounds is at least 5.86:1 in every theme, light and dark (Tomato & Parmesan: 6.52:1 light, 8.82:1 dark); the details line is at least 6.42:1. Every row is the same 72px tall: the name block is always two lines high, so a short name sits at the top and the details line is in the same place on every row, also on a row with no details. The star lines up with the details line and × with the name. Same tap, swipe and check behaviour; every control keeps a 44px target (the Favorites "+ List" button widened from 42px to 44px). Not changed: recipe cards, the Cook list rows (photo and coverage bar) and the search suggestions.

### Fixed
- **L75. The favorite-star fill itself now meets the 3:1 non-text contrast** on the row in every theme, light and dark. It uses a new `--color-fav-star` token: a deeper amber or gold per theme (the too-light `--color-sun` is left alone, because it is the Favorite swipe button's background). A darker stroke can stay, but the fill is what the contrast test scores (`test/v045-star.test.mjs`).
- **L76. My Recipes no longer hides a different recipe that shares a path.** Deduping is still by id first, then by the normalised page address, but the address now keeps meaningful query parameters (sorted) and the path's case. Only the #fragment and known tracking parameters (`utm_*`, `fbclid`, `gclid`, `mc_cid`, `mc_eid` and similar) are dropped, so `recipe.php?id=1` and `?id=2` stay two cards, and two copies of the same page that differ only in a `utm_` tag or a #fragment still fold into one (the photo of the folded copy still moves to the card that is kept).

### Notes
- **L72, L73 and L74 are deferred Low follow-ups** and are accepted as Low for this release.
  - **L72.** Opening an import link, or restoring a backup, still loads the recipe's photo at preview time, before Save. The photo host sees the device IP (and possibly cookies, where the browser allows them). No list data or Referer is sent.
  - **L73.** A photo URL whose DNS name points at a private address can still pass the device-side host filter (for example `nip.io` or `localtest.me`). The request is https on port 443 only, so in practice TLS stops an HTTP exchange. The Worker's DNS-over-HTTPS check covers link fetches, not photos the device loads.
  - **L74.** The Worker's Origin check is CORS, not authentication: a client can send the app's Origin and use the Worker as a public-HTML proxy, rate-limited at 20 requests/minute/IP. Private targets are still refused.

## [0.4.4-alpha] - 2026-12-06 (alpha)

Recipe import fixes from the Tester's IMP-001 sweep of 26 real recipe sites. No new buttons, icons or panels, no new `shopsmartr:v1` fields and no new storage keys; the one CSP change is `img-src` (below).

### Changed
- **Dish photo.** An imported recipe now shows its photo where the pot tile sat, on its card, in Cook from my list, on the recipe page and in the import preview. The photo is picked from `og:image`, else the largest image in the page's JSON-LD (the first entry is often a thumbnail). Only the web address is stored, in the existing `image` field; only `https` addresses on a public domain are accepted (no IPs, ports, credentials, `.local`/`.lan`/single-label hosts). It is an `<img>` with `referrerpolicy="no-referrer"` and `loading="lazy"`, and falls back to the pot tile when the photo is missing or fails to load. Favorites still never keep an imported photo. The bookmarklet / Shortcut send the photo address too, also for pages with no JSON-LD.
- **CSP, `img-src` only.** `img-src 'self' data: blob: https://images.wegmans.com` became `img-src 'self' data: blob: https://images.wegmans.com https:`. `connect-src 'self'`, `default-src`, script hashes and everything else are byte-for-byte unchanged, so the app still cannot send anything anywhere; the only thing an import now loads from a recipe's site is its picture (the site sees your IP address when it does, as with any picture on any page). Documented in `docs/import-shortcut.md`.

### Fixed
- **IMP-2. Section names are kept.** A recipe's HowToSection names (for example Air Fryer / Oven / Stove Top on the savorychopstick page) stay as group headings over their own numbered steps, instead of the methods running together. Stored in the existing `steps` list as lines that start with `## `; older recipes and backups are unchanged and the older app versions show those lines as plain steps. Headings with nothing under them are dropped; the step count and "Found N steps" count steps, not headings.
- **IMP-3. Long pages import.** The JSON-LD scan now runs before the 60,000-character size refusal, so a whole page's source (the savorychopstick source is 609 KB) imports from its recipe data. The "too large" refusal stays for text with no recipe in it, or over 4 MiB, or an unreadable page of markup.
- **IMP-1. Copied page text is usable.** Pasting a whole page copy now reads the block around the "Ingredients" heading that is followed by real ingredient lines, so the menu, rating, card labels (PREP TIME / COURSE / SERVINGS ...), the `.5x 1x 2x 3x` scaler, nutrition, notes and comments are left out; the WPRM `▢` checkbox glyphs and doubled `2.5 lbs Chicken ▢ 2.5 lbs Chicken` lines become one clean line; BBC-style `Ingredients / Nutrition / Units: Metric US` tab strips and `Step 1` labels are skipped; `Zutaten`, `Ingrédients`, `Ingredientes`, `Ingredienti` and their step headings are recognised; short Title Case lines over a longer step ("Air Fryer", "Oven") become group headings. The 80-line cap stays, but menu lines can no longer fill it. The title is the nearest line above the card that names something in the recipe, not the first line of the page.
- **IMP-4.** A step is split at "1. 2. 3." only when the numbers run 1, 2, 3 in order, so "fan/gas 5. Butter the tin" stays in one step.
- **IMP-7.** Nested parentheses ("Chicken (about 2 lbs (900 g))") no longer leave a stray `)` in an ingredient or a heading.

### Notes
- Root cause of the savorychopstick failure: the link field never fetches by design (it only shows a note); the Shortcut / bookmarklet flattened the HowToSection alternatives (so Air Fryer, Oven and Stove Top ran together) and dropped the photo; a pasted page was refused as "too large" before its JSON-LD was read, or came out full of page chrome. Text such as "Drumsticks:Air Fryer" is in the site's own JSON-LD, so it is kept as written.
- Parked: IMP-6 (non-English "amount after the name" and unit words in ingredient parsing), IMP-5 (pages with no JSON-LD such as Smitten Kitchen only improve; the bookmarklet's text fallback is still capped at 40,000 characters), titles on a handful of copied pages that put related-recipe links right above the card, and HowToTip text.

## [0.4.3-alpha] - 2026-12-04 (alpha)

Polish from Tester's 0.4.1 and 0.4.2 gates (L63–L67) and the orange catalog wording. No new buttons, icons or panels; the CSP, the saved list (`shopsmartr:v1`) and Save list / Restore are unchanged.

### Fixed
- **L63.** Scanning a product that resembles a *checked* typed or priced line now asks "Replace …?" (an open similar line is still preferred). Replace unchecks the line and keeps its quantity, notes and place; Undo puts the old (checked) line back. Add separately still adds a new priced line.
- **L64.** After a scan unchecks a line, later exact scans of the same line keep an Undo that restores the original checked quantity, not just the last bump. A scan of a different line, or Undo itself, clears that.
- **L65.** Matching no longer offers Apple Sauce for "sauce" or Popcorn Chicken for "chicken". It does offer Sour Cream / Whipped Cream for "cream", Cottage Cheese for "cheese", Whipped Butter for "butter", Linguine for "linguine" (even when the category is "Pasta"), and Coca-Cola for "cola" (even when the category is "Soda"). Garlic Salt is not offered for "salt". Juice still matches Apple Juice; Banana Bread is still not bread; Ice Cream is still not cream.
- **L66.** When a green lock is lost to a different or unknown code, the hint (also the screen-reader text) updates at once. It no longer keeps saying "Found <name>" while the guide is orange. Repeats of the same orange message are still quieted for 5 seconds.
- **L67.** Enter or Space while the guide is green accepts the scan now, and does not activate Close (which would drop the lock and add nothing). Keyboard and switch users no longer have to wait for the 3-second auto-accept. Close still works as usual when the guide is not green.
- **Orange wording.** An unknown code now says "Not in the online catalog. Close and type a name" — it does not name a store, and it no longer says "try again" (rescanning cannot invent a catalog row).

### Tests
- test/v043.test.mjs: L63–L67 and the new orange wording, plus the L61/L62 cases that must still hold. `tools/e2e/scan.mjs`: a checked "pasta" line gets the Replace question; two exact scans after an uncheck still Undo to the original checked quantity; the hint updates as soon as green drops to orange; Enter while green accepts at once.

## [0.4.2-alpha] - 2026-12-04 (alpha)

A quieter, more accurate scanner. No new buttons, icons or panels; the CSP, the saved list (`shopsmartr:v1`) and Save list / Restore are unchanged.

### Changed
- **The guide box shows what the scanner sees.** Red: nothing read yet ("Hold the barcode inside the box"). Orange: something was
  read but isn't trusted, because two frames disagree ("Hold steady…") or the code isn't in any of the three store files
  ("Not in Wegmans' online catalog, try again", not repeated within 5 seconds). Green: the same valid code was read twice in a row
  and found in a store file ("Found <name>"). Both readers need the two matching reads now, including the browser's built-in
  barcode reader on Android.
- **No more closing on the first read.** The camera stays open on red and orange. On green, tap the picture to add it now, or it is
  added after about 3 seconds. Losing the code or reading a different one drops back from green and cancels the countdown. The
  camera ends only on an accepted scan, Close, or when the app is hidden or the screen changes (M12). The "Not in Wegmans' online
  catalog" dialog is gone from the scan; an unknown code just stays orange and nothing is added.
- After a scan is accepted, everything works as before: bump (and uncheck), the Replace question, "Not sold at", and Undo.
- **Only the box is read.** Both readers decode just the guide area (the middle 80% by 40% of what you see, at most 1280 px wide),
  measured on the picture as shown, since the video fills the view and may be cropped at the edges.
- **A buzz and a ding on green**, once per lock: a 50 ms vibration where the phone supports it (Android; nothing on iPhone) and a soft
  120 ms tone made with Web Audio, set up when you tap Scan. On iPhone it follows the silent switch (and is set to mix with music
  where Safari allows).

### Added
- **Recent scans.** With the add box (desktop) or the add sheet's Item field (phone) focused and empty, the last scans that were
  accepted show in the usual suggestion list, newest first (up to 10). Pick one to add it, priced, like any suggestion. Codes the
  open store's file doesn't have are left out. They are kept on this device only (`shopsmartr:scanHistory:v1`, up to 15, one per code),
  not in Save list files. Shop search is unchanged.

### Tests
- test/v042.test.mjs: viewfinder states (red, orange, green), the accept timer and tap, lost or changed codes, stop() clearing timers,
  other-store lookups, the decode area math, vibrate and ding with mocks, audio primed in the tap, scan history and recents.
  `tools/e2e/scan.mjs`: the sheet stays open until a tap or about 3 s, an unknown code stays orange and adds nothing, one buzz and
  one ding per lock, Recent scans in the add box and sheet (not Shop), the fake BarcodeDetector path, and M12 still ends the tracks.

## [0.4.1-alpha] - 2026-12-03 (alpha)

Patch for Tester's v0.4.0-alpha gate (ad9b2fd): one Low (L62) and the checked-line scan behaviour.

### Changed
- **Scanning a product that's already on the list, checked off, unchecks it and adds 1 to the quantity.** The toast
  says **"Unchecked <item>, qty N"** and has Undo, which puts back both the checked state and the old quantity. An
  open (unchecked) line still only goes up by one, with the same toast as before.

### Fixed
- **L62:** the L61 Banana Bread fix was too strict: "juice" no longer matched Apple Juice or Orange Juice, "oil" not
  Vegetable Oil, "eggs" not Extra Large Eggs, and brand or variety words (Horizon Organic Whole Milk, Tropicana
  Orange Juice, Lactose Free Milk) were also rejected. A prefix now only blocks a match when it is a food noun or
  flavor that changes the item (banana, pumpkin, carrot, peanut, ice, almond, chocolate, and a short list like them),
  or when the catalog category is a different kind of food. Extra words alone do not. "bread" still does not match
  Banana Bread or Pumpkin Bread, "cake" not Carrot Cake, "butter" not Peanut Butter, "cream" not Ice Cream, "milk"
  not Almond Milk or a Milk Chocolate bar. A priced Sandwich Bread line is no longer offered as a replace when you
  scan Banana Bread (same category, different SKU).

### Tests
- test/v041.test.mjs: table-driven typed and priced match/reject cases (both directions), uncheck-and-bump plus Undo
  on a checked line. `tools/e2e/scan.mjs` scans a checked priced line, checks the toast, quantity, checked state and Undo.

## [0.4.0-alpha] - 2026-12-03 (alpha)

Scan a barcode to add it to the list. Everything runs on the device; the camera picture never leaves it.

### Added
- **Scan, next to Add.** The only new control on the List: a **Scan** button beside Add (desktop) and a small Scan pill beside
  "Add item" (phone). It opens the camera in a sheet with a guide box. The camera closes on the first good read. There is no typed
  barcode entry anywhere. A **Light** (torch) button appears inside the camera view only on phones that support it.
- **What a scan does** (at the store you shop at):
  - Already on the list (same product): the quantity goes up by one, no question.
  - Looks like a line you have, such as a typed "milk" for Wegmans Whole Milk, or 1% Milk when you scan Whole Milk: asks
    **"Replace 'milk' with 'Wegmans Vitamin D Whole Milk'?"** with **Replace** / **Add separately**. Replace keeps the quantity,
    notes and place in the list, and the toast has Undo. Unrelated items never ask (tests cover "butter" vs Peanut Butter,
    "cream" vs Ice Cream, "bread" vs Banana Bread or Pumpkin Bread, "cake" vs Carrot Cake, "milk" vs Almond Milk or a
    Milk Chocolate bar, "chips" vs Chocolate Chip Cookies and others). Variety of the same food still matches
    ("milk" vs Whole Milk, "bread" vs Sandwich Bread or Italian Bread, "cream" vs Heavy Cream).
  - Otherwise it is added, priced, like picking it from the Shop tab.
  - Sold at another of the three stores but not this one: added with the red **"Not sold at <store>"** flag, like a store switch.
  - Not in any store file: **"Not in Wegmans' online catalog"**, with **Type a name** (the normal add-item box).
  - Prices locked: Scan says **"Unlock prices to scan"**.
- **Codes:** UPC-A, UPC-E, EAN-13 and EAN-8, checked by their check digit and compared as 14-digit GTINs (UPC-E is expanded).
  Random-weight deli and produce labels (starting with 2) match by their item number and are priced at the item's usual
  approximate weight, since the label's own price is not read.
- **Decoder:** Android Chrome uses the browser's built-in barcode reader. Everywhere else (iPhone, desktop) uses a small vendored
  copy of ZXing's 1D retail readers (`src/vendor/zxing-upcean.js`, 64 KB, 16 KB gzipped, Apache-2.0, `src/vendor/LICENSE-zxing.txt`),
  loaded only when you first tap Scan, served from the app's own site. It includes a fix for ZXing-js 0.23.0's broken UPC-E reader.
  No WebAssembly and no workers are used, and the **CSP is unchanged**.
- The barcode index is built the first time you scan (not at start-up). The other stores' files are opened only when a code isn't
  at your store, so "Not sold here" can be told apart from "not in the catalog".

### Data
- Works with every feed shape: `upcs` when present and not empty, else `[upc]`. That covers today's feed (only `upc`), shopsmartr-data
  0.6.0 (`upcs` on every item) and a later "`upcs` only when there is more than one" feed.

### Compatibility
- No new saved fields: scanned lines are ordinary priced or "Not sold at" lines. Storage stays `shopsmartr:v1`, a v0.2.6 save loads
  unchanged, and Save list / Restore are unchanged.

### Fixed
- **M12:** the camera (and the torch) now stop when the app is backgrounded (`visibilitychange` / `pagehide`) or the hash
  route changes, not only when the scan sheet is closed. Tracks are ended (`readyState` is `ended`), the sheet is closed, and
  a later Scan starts a fresh camera. Leave-listeners are bound once and removed when the camera stops, so they don't stack.
- **L61:** scanning Banana Bread no longer offers to replace a typed "bread" line. A word in front of the product's name
  (Banana Bread, Pumpkin Bread, Carrot Cake) means a different item, the same way Peanut Butter is not butter; variety words
  still match (Whole Milk, Sandwich Bread, Brown Eggs).

### Tests
- test/v040.test.mjs: code normalization and check digits, UPC-E layouts, weighted labels, all three feed shapes, the lazy index, the
  vendored decoder on drawn barcodes, the native-reader choice, replace-prompt positives and negatives (including Banana Bread / L61),
  line picking, other-store lookup, old saves, the UI rules and the exact CSP, camera release (torch off, tracks ended) and
  leave-listeners that unsubscribe. `tools/e2e/scan.mjs` drives Chrome with a fake camera showing generated barcodes, and
  asserts tracks end after a hash change and after a simulated `visibilitychange` (hidden).

## [0.3.0-alpha] - 2026-12-02 (alpha)

Three stores. Happy Wife Helper now prices at **Wegmans Transit Rd. (#90, as before)**, **Fairport Rd. (#4, East Rochester)** and
**Monroe Ave. (#25, Rochester/Pittsford)**, and the list has a **Shop at** switch. Store numbers and addresses come from
wegmans.com/api/stores and each store's page.

### Added
- **Shop at, on the List.** A "Shop at: Transit Rd." chip under the title opens a small menu of the three stores. Choosing one moves **every
  store-tagged line** to that store and **re-prices it by SKU**, so the price, size, sale and **aisle** are that store's own. Aisles really differ:
  the same milk is in Dairy 6 at Transit Rd. and Dairy 2 at Fairport Rd. "Any store" lines, lines you typed without a price, and lines on a hidden
  chain are left alone. Lines for the same product that now sit at the same store are combined (quantities add), like adding it twice.
- **Not sold at <store>.** A line the new store doesn't carry is **kept, never dropped**. Its old price is removed (no stale price), it shows a
  red "Not sold at Wegmans Fairport Rd." flag, it is left out of the totals, and the list counts them ("2 not sold here"). Switch to a store
  that carries it and it is priced again.
- **Undo.** The switch toast has Undo, which puts back the list, the Shop store and the recipe store. A copy of the list is also kept in this
  browser just before the switch (`shopsmartr:beforeSwitch:v1.bak`, not part of Save list).
- **Store walk order.** Each store's file carries that store's aisle order (from its own layout), so the Aisle sort follows how that store is
  walked (Fairport Rd. starts with Floral and "Aisle A", Transit Rd. with Produce). Lines remember the position (`priced.pos`); older lines get it
  from the open feed. With the Aisle sort on, a small heading appears each time the aisle changes. The other sorts show no headings.
- **One store at a time.** The chosen store is remembered on this device (`shopsmartr:shopStore:v1`, already in Save list) and recipes
  (`shopsmartr:rxStore:v1`) price at the same store. The Shop tab's store picker lists the three stores and does the same switch. Only the chosen
  store's file (about 2 to 2.5 MB) is opened, and the others load when you switch to them.
- Needs the prices unlocked: with them locked, switching says **"Unlock prices to switch"** and nothing changes.
- `data/stores.json` has Wegmans Fairport Rd. (#4, 851 Fairport Rd., East Rochester 14445) and Wegmans Monroe Ave. (#25, 3195 Monroe Ave.,
  Rochester 14618), so their names and addresses show on the list.

### Data (private shopsmartr-data v0.5.0)
- One encrypted file per store: `data/prices.enc` is still **#90** (every older build keeps reading it), plus `data/prices-4.enc` and
  `data/prices-25.enc`, all AES-GCM with the same household passphrase. The manifest `data/prices.json` keeps its old top-level fields and adds
  `stores: [{ key, file, updated, itemCount, complete, envelope }]`.
- **Before the new files exist the app behaves exactly as before:** a manifest without `stores` means a single-store feed, the "Shop at" chip
  stays hidden, and nothing else changes. A listed store whose file can't be opened leaves the list as it is.
- The Shop store picker and recipes use whichever store file is open.

### Compatibility
- Existing saves, Favorites, backups and storage keys are unchanged (`shopsmartr:v1` stays version 1). New line fields are optional and additive
  (`noMatch`, `priced.pos`); a v0.2.6 save loads untouched, and older builds ignore the new fields.
- `.gitignore` now also ignores `data/prices-*.enc` (ciphertext is added on purpose by the publisher, with `git add -f`).

## [0.2.6-alpha.3] - 2026-11-21 (alpha)

Patch for Tester's v0.2.6-alpha.2 gate (fe087b6, GO): one Low.

### Fixed
- **L60: a backup Merge keeps what Add missing remembered.** Merging a backup into a list that already had the same
  line (say Orange Juice you typed) combined the two lines but dropped the incoming line's recipe back-link and the
  ingredient it was added for (L59), so "juice" showed missing again and Add missing bumped Orange Juice from 2 to 3.
  Combined lines now keep both when the existing line has none, the same rule Add missing uses.

## [0.2.6-alpha.2] - 2026-11-21 (alpha)

Patch for Tester's v0.2.6-alpha.1 gate (7525179, GO): one Low.

### Fixed
- **L59: Add missing no longer re-adds a flavoured pick for a bare "juice" or "oil" line.** When the store only had a
  flavoured product for a bare line (Orange Juice for "1 cup juice"), Add missing put it on the list, but the list
  check, which keeps oil and juice strict on purpose (Apple Juice you typed is not "juice"), still called the line
  missing, so the detail showed 1 of 2, Cook said "Missing 1: juice", and a second Add missing bumped Orange Juice to 2.
  A line added by Add missing now remembers the ingredient it was added for (`covers`, kept through merges, saves and
  backups, dropped when you rename the line), and that line counts the ingredient as on the list. Lines you type
  yourself still follow the strict rule.

## [0.2.6-alpha.1] - 2026-11-16 (alpha)

Hotfix for Tester's v0.2.6-alpha gate (566ff52): one High (M11, privacy) and four Lows.

### Security
- **M11: an imported recipe never loads a remote image.** In v0.2.6 the import preview fetched the payload's photo
  URL the moment an import link opened (before Save), and again on every card, Cook row, Favorites tile and the
  detail page, so anyone who sent a `#recipes/import` link could plant a tracking pixel that learns the opener's IP,
  browser and timing. Now:
  - Imported recipes show the themed pot placeholder (with the Imported tag) everywhere: preview, detail, Cook,
    Favorites › Recipes and My recipes. The photo URL from JSON-LD, pasted text, the bookmarklet / Shortcut
    payload, a saved v0.2.6 row, a backup file or a Favorites snapshot is dropped, never stored or requested.
  - **Decision: no "Load photo" button for imported recipes.** The tightened CSP below only lets the browser load
    images from the recipe feed's host. A tap-to-load for an arbitrary site's photo would need either a wider
    `img-src` (which reopens M11 for every link, since the CSP can't tell a tap from an automatic load) or a fetch
    through a server (there is none, and `connect-src` is `'self'`). Keeping the placeholder only is the
    privacy-safe choice: opening, previewing, saving and viewing an imported recipe makes zero requests outside
    the app's own site.
  - **CSP `img-src` is now `'self' data: blob: https://images.wegmans.com`** (was `'self' https: data: blob:`).
    images.wegmans.com is the only photo host in the recipe feed (the crawler's parser test and every fixture
    recipe); the price feed carries no images. Feed photos are also filtered in code (`src/imghost.js`
    `feedImage`: https, exact host, no credentials, port or odd characters), so a feed or Favorites row with any
    other host shows the placeholder instead of a CSP error. Inline script hashes are unchanged and still pinned.
  - Import was re-checked for other requests: no favicons, prefetch/preconnect, CSS `url()` or link previews; the
    source link is a plain `rel="noopener noreferrer"` link that only opens when tapped.

### Fixed
- **L55:** the L53 fix went too far. Chicken Broth, Vegetable Broth, Beef Stock, Chicken/Pork Sausage and
  Strawberry Jam on the list count again for a bare broth / stock / sausage / jam line (Already on your list,
  Cook ranking), so Add missing no longer bumps those lines a second time. Oil and juice stay strict: Coconut Oil
  isn't "oil" and Apple Juice isn't "juice". A bare list name still doesn't cover a flavoured line.
- **L56:** the Restore sheet names the file's imported recipes ("Favorites, store picks, 2 imported recipes and
  settings are replaced too. Your current imported recipes are removed." / Merge: "Its 2 imported recipes are
  added too (yours are kept)."), and the toasts count them: "Backup restored · 1 item, 2 imported recipes and
  2 settings", "Backup merged · 1 item and 1 imported recipe added". Without imported recipes the wording is unchanged.
- **L57:** Cook "Missing N:" uses a new `--color-miss-text` token, at least 4.5:1 on both the surface and the page
  background in all 5 themes, light and dark (Tomato light #8F5C00, 5.7:1; Blueberry and Espresso light darkened
  too). `--color-orange-text` stays as the non-text star colour.
- **L58:** pasting more than 60,000 characters says "That's too large to import (over 60,000 characters). Paste just
  the ingredients and steps." instead of being cut mid-JSON and reporting no ingredients.

### Tests
- test/v026a1.test.mjs: CSP img-src exact host and pinned hashes, `feedImage` host checks, image URLs dropped from
  every import path and from Favorites snapshots, feed photos kept only on the host, renderer wiring; L55 both
  sides and Add missing; L56 wording and toast counts; L57 contrast per theme block; L58 cap. Updated the L53/L51
  and L50 tests for the new behaviour.

## [0.2.6-alpha] - 2026-11-16 (alpha)

Recipes Phase 2: **Cook from my list** and **Import a recipe**. Everything runs on the device; nothing is sent anywhere.

### Added
- **Cook from my list** (Recipes › Cook from my list): recipes ranked by how much of them is already on your list,
  using the same foodRelation rules as matching (a recipe shows when 3+ of its ingredients, or half, are on the
  list). Each row shows "N of M on your list" with a bar, what's still missing, and a low-to-high **to buy** range
  for just the missing lines. Sorts: Coverage (default), Time, Price, A–Z, Rating; the Cook sort is saved apart
  from Browse. The landing card says how many recipes are 1–2 items away. Detail's **Add missing to list** works
  as before (merge, "Added N, updated M", Undo, 500 ms guards).
- **Import a recipe** (Recipes › Import): paste the recipe text (ingredient and step headings are found, or
  guessed), a page's JSON-LD, or an import link. A preview shows the title, servings and time (editable), every
  ingredient line as parsed (lines without an amount are flagged and added as written), and the steps, with Edit
  for both lists. Pasting a plain web link explains that the app doesn't open other websites.
- **Bookmarklet** "Happy Wife" and an **iOS Shortcut** "Happy Wife Import" (docs/import-shortcut.md) read the
  schema.org Recipe on the page you're on (or its text) and open the app with it in the link's #fragment
  (compressed, size-capped, never sent to a server). The app clears the fragment on arrival, validates and
  sanitizes it, and shows the preview. In Safari a "Copy for the home-screen app" button hands it to the
  home-screen app, which keeps separate storage. About › Import a recipe has short steps for both.
- **My recipes**: imported recipes are saved on this device, starred in Favorites › Recipes with an Imported tag,
  listed on the Recipes page, and work with list matching, Cook ranking, prices, Add missing and the cost range.
  Detail shows "Imported from <site>" and **Delete recipe** (with Undo).
- **Backup**: the full backup includes imported recipes (`userRecipes`, additive to backup/2; Replace takes the
  file's, Merge keeps this device's copy of any duplicate) and the Cook sort. v1 and older v2 files still load.
- **Content Security Policy** (meta): scripts only from the app (inline scripts pinned by hash, no eval),
  `connect-src 'self'`, no plugins, `base-uri`/`form-action` self. `tools/csp-hashes.mjs` prints the hashes.

### Fixed
- **L53:** a flavoured product on the list no longer counts as the bare ingredient: Coconut Oil isn't "oil",
  Apple Juice isn't "juice", Chicken Broth isn't "broth" for **Already on your list**, Cook ranking or Add missing.
  The L51 fallback still offers those products as picks when nothing plainer exists. (Vegetable Oil still counts
  as oil, and Vanilla Ice Cream as ice cream.)
- **L54:** at tablet widths (768–1200px) the Recipe detail no longer squeezes its info column next to the photo:
  the info moves below the photo when it would get less than 20rem, the Servings label keeps its room (the
  stepper wraps under it on a narrow card), and Missing / On your list sit side by side only from 1200px.

### Tests
- test/v026-lows.test.mjs (L53, L54). test/v026.test.mjs: line parser, JSON-LD and text parsing, sanitising (script tags, handlers, javascript: links,
  bidi characters, huge fields), the fragment codec (damaged, oversized, zip bomb, wrong version), the bookmarklet
  run against a fake page (no network calls), Cook ranking and sorts, the backup round trip and old files, the key
  registry and the CSP.

## [0.2.5-alpha.1] - 2026-11-15 (alpha)

The iPhone home-screen bottom-bar fix and Tester's Lows from the v0.2.4 gate (26ec923), on top of themes v2. The v0.2.5-alpha tag was already
pushed before these landed, so they ship as 0.2.5-alpha.1 (tags are never moved).

### Fixed
- **Home-screen app on iPhone: tab bar floating above the screen edge.** v0.2.5's theme rules added the
  home-indicator safe area to the tab bar's `bottom` *and* its `padding-bottom`, so in the home-screen app
  (inset about 34px) the bar sat 34px up with page content showing beneath it, and the sticky
  **Add missing to list** bar and the running-total bar (still placed at a fixed 72px + inset) were half
  hidden behind it. Safari with its toolbar has no inset, so it looked fine there. The inset is now applied
  once (a flush bar sits at `bottom: 0` and pads it; Coconut & Lagoon's floating bar lifts by it instead),
  and everything that stacks on the tab bar (Add bar, total bar, store breakdown, Add item button, toasts,
  page bottom padding) follows the bar's measured height (`--tabbar-h`, ResizeObserver), so a theme's
  taller or floating bar can't overlap them. Full-height layouts use `100dvh` with a `100vh` fallback.
- **L50:** the Replace description in Load now reads "Favorites and store picks are replaced too" for a
  file without settings (and "Favorites, store picks and settings" with them).
- **L51:** bare broth, stock, jam, jelly, preserves, sausage, oil and juice no longer match nothing when every
  product has a food word in front: with no plainer product they offer Chicken/Beef/Vegetable Broth,
  Chicken Stock, Strawberry Jam, Chicken Sausage, ranked behind any plain product. "oil" offers
  Vegetable Oil alongside Canola. The M10 look-alikes (Ice Cream for cream, Peanut Butter, Banana
  Bread, Almond Milk) stay out. The list check agrees (Chicken Broth on the list covers "broth").
- **L52:** Brown Sugar and Sugar no longer cover each other, and Green Beans no longer count as beans.
  A flavour word in front of a multi-word ingredient keeps it the same food, so Vanilla Ice Cream on the list
  counts for "ice cream" and Add missing no longer bumps that line.

### Tests
- New test/v025-lows.test.mjs (7 tests: L50, L51 ×4, L52 ×2) and test/bottom-bars.test.mjs (3 tests, bottom-bar regression). 251 tests in total.

## [0.2.5-alpha] - 2026-11-15 (alpha)

**Themes.** Five approved themes (Designer's themes v2), each with its own colours, fonts, icon set,
corners and tab bar, in Light, Dark or Auto. Cook from my list and Import follow in v0.2.6.

### Added
- **⋮ › Theme** (the row hidden in v0.2.4 now shows the current theme) opens the Theme sheet from
  Designer's picker-v2: an **Auto / Light / Dark** control, then one card per theme with a mini
  preview drawn from that theme's tokens in the current mode (page colour, header, "Aa" in its
  heading face, card shape and style, button shape and active-tab marker).
  - **Tomato & Parmesan** (default): the shipped colours, now in Nunito, shipped icons, pill tab.
  - **Blueberry & Lemon**: cool white + slate, Inter, Lucide thin-line icons, 10 px corners, top
    indicator on the active tab.
  - **Blackberry & Lavender**: lavender surfaces, Fraunces headings, Phosphor duotone icons,
    elevated 22 px cards, top-rounded tab bar.
  - **Coconut & Lagoon**: sea-salt aqua, Quicksand, Phosphor fill icons, flat tinted cards, a
    floating pill tab bar with a solid lagoon bubble.
  - **Espresso & Mango**: greige paper + charcoal, DM Serif Display headings, IBM Plex Mono prices,
    Phosphor light icons, 6 px corners, mango underline on the active tab.
  - Picks apply right away. Auto follows the phone's setting, live.
- **Saved per device** in `shopsmartr:theme:v1` and `shopsmartr:mode:v1`. Both are registered
  as settings in the key registry, so the **full backup** carries them. Replace restores them;
  Merge only fills in one this device doesn't have; Undo puts them back. The App icon picker stays
  separate.
- **No flash on load.** A small inline script in `<head>` reads the saved theme and mode and sets
  `data-theme` / `data-mode` before first paint. A second one, straight after the icon sprite,
  puts the theme's icons in from a local copy (`shopsmartr:spriteCache:v1`, excluded from
  backups and refreshed when the app version changes).
- **Only the active theme's fonts download.** The page holds only that theme's `@font-face`
  rules (`<style id="theme-fonts">`, swapped on change), self-hosted from `fonts/` with
  `font-display: swap`, no font CDN. Per theme: Tomato 38 KB (Nunito), Blueberry 47 KB (Inter),
  Blackberry 18 KB (Fraunces), Lagoon 28 KB (Quicksand), Espresso 24 KB + 15 KB (DM Serif
  Display, plus IBM Plex Mono once prices show).
- **Theme sheet previews** show each name in its own heading face using tiny subsets
  (`fonts/preview/`, only the glyphs of the five names and "Aa", ~20 KB for all five, loaded
  the first time the sheet opens) instead of the ~150 KB of full faces the spec mentions. The
  subsets carry their own family names ("HWH Preview …") because Quicksand's licence reserves
  its name for modified versions.
- Fonts: SIL OFL 1.1, licence files in `fonts/`. Icons: Lucide (ISC) and Phosphor (MIT), licence
  files in `icons/sprites/`. Each theme's sprite is fetched once when picked; icons a set
  doesn't have (the About link icon) come from the default set.

### Changed
- `tokens.css` colour blocks are replaced by Designer's `themes-v2.css`; the light/dark override
  attribute is now `data-mode` (it was an unused `data-theme="light|dark"`).
- `style.css` gains Designer's `chip-border.css` (unselected chips get the ≥3:1
  `--color-control-border` outline), `theme-picker.css`, `picker-v2.css` and
  `theme-shape-v2.css` (identity tokens mapped onto app classes). The Add item button sits
  above the total bar for every tab-bar style.
- Meta `theme-color` and the manifest `theme_color` stay tomato (the spec doesn't change them).

### Tests
- `test/v025.test.mjs` (9 tests): theme registry and settings classes, token blocks for every
  theme and mode, persistence, the full backup round trip (Replace, Merge fills only a missing
  setting, junk dropped), the early-apply script run for every theme × mode (it must write the
  same fonts as `src/themes.js`), font loading for only the active theme, licences, sprites, and
  the menu row + sheet markup. Two v0.2.4 tests were updated for the shown Theme row and the
  new version.

## [0.2.4-alpha] - 2026-11-15 (alpha)

ShopSmartR is now **Happy Wife Helper**. This release also adds app icons, an About sheet, one
global ⋮ menu on every tab, Wegmans-only store views, and full-restore backups. Themes ship in
v0.2.5, and Cook from my list and Import in v0.2.6.

### Changed
- **New name: Happy Wife Helper.** It's used in the tab title, the top-bar wordmark, the manifest
  (`name`), messages and download names. The name under the home-screen icon is **"Happy Wife"**
  (`short_name` and `apple-mobile-web-app-title`). Backups are saved as
  `happy-wife-helper-backup-YYYY-MM-DD.json`, and exports as `happy-wife-helper-list-…` and
  `happy-wife-helper-favorites-…`.
  These keep the old name, so no data is lost: the repo, the Pages URL, every `shopsmartr:*`
  storage key, the feed files (`data/prices.enc`, `data/recipes.enc` and their manifests), the
  backup format id (`shopsmartr.backup/2`), the encryption AAD strings, and the hidden
  password-manager username ("ShopSmartR household"), so saved passphrases still autofill.
- **One ⋮ menu on every tab** (Designer's v2 layout). The love note is on top. A **This list**
  section shows on List only: Export… (CSV, text, copy, Favorites CSV), Check all, Uncheck all,
  and Clear checked items. Next come **Backup** (Back up, Restore…) and **Settings** (App icon,
  Household size, Weekly ads), then **About**. Clear list, My stores and the desktop
  "Save & export" button are gone; on desktop the side nav's **More** opens the same menu.
  **Weekly ads** can be opened from the menu even when Shop is hidden. The Theme row is in the
  markup but hidden until v0.2.5.
- **Only Wegmans is shown.** Other chains are hidden by a flag (`HIDDEN_CHAINS` in
  `src/stores.js`). This covers the store dropdowns and chips, the Stores finder, Shop's store
  list, all-store search, suggestions, the On-sale list, recipe matching and Weekly ads. The
  store button counts only shown picks. Your data isn't touched: list lines, Favorites and store
  picks tied to Tops and the others stay saved and in backups. Their list lines still show,
  under their own store and after the Wegmans sections. Editing one keeps its store, and
  emptying the Set brings everything back.

### Added
- **App icon picker** (⋮ › App icon) with the 5 approved icons: Love Basket (default), Happy Bag,
  Heart Checklist, Tomato Heart and Heart Whisk.
  - Choosing one changes the in-app logo, the favicon and the `apple-touch-icon` link right away.
  - The choice is saved on this device (`shopsmartr:appIcon:v1`) and included in the full backup.
  - The sheet explains that the iPhone home-screen icon only changes when the app is added
    again. It also warns that the home-screen app keeps its own list and Favorites, so removing
    it may erase them. Then it walks through: (1) Back up first, with a one-tap button; (2)
    remove the icon, open the link in Safari, then Share › Add to Home Screen; (3) open the new
    icon and Restore.
- **Web app manifest** (`manifest.webmanifest`, `id` "./"), which `index.html` was missing before.
  It uses the Love Basket "any" and maskable icons, and `theme_color` stays tomato (`#C8321F`).
- **About** (⋮ › About) shows the name, the version, "Made by Steven Moran", the GitHub repo
  and a clear link to the live app. It has **Copy link** (Clipboard API, falling back to
  select-and-copy) and short Add to Home Screen steps, with a "Back up first" reminder. Links
  open in Safari (`target=_blank rel=noopener`), including from the installed app.
- **Full-restore backups.** A new registry (`src/keys.js`) sorts every `shopsmartr:*` key into
  three groups:
  - **backup:** the list, Favorites with saved recipes, the Shop store, and ingredient swaps.
  - **settings:** list sort, household size, app icon, the recipe store and sort, plus theme
    and mode placeholders for v0.2.5.
  - **exclude:** local safety copies, bookkeeping and the love-note rotation. The derived feed
    keys (IndexedDB `shopsmartr-keys`), decrypted data and cached feeds never go into a file.
  Back up writes the settings into a new `prefs` section of `shopsmartr.backup/2`. This is
  additive, so v0.2.3 can still read new files, and v1 and v2 files still load. Restore shows
  the file's date, time and counts (including settings) before the Merge or Replace choice.
  - Replace restores every setting in the file.
  - Merge only fills in settings this device doesn't have yet.
  - Undo puts the old settings back.
  A unit test fails if code uses a `shopsmartr:*` key that isn't classified.

### Fixed (Tester's v0.2.3 gate, 5c67b97 NO-GO)
- **M10 (Medium): "Already on your list" matched too loosely.** The recipe detail's list check
  (`onListItem`) used word containment. Peanut Butter counted as butter, Chicken Broth as
  chicken, Cream Cheese as cream, Banana Bread as bread, Corn Tortillas as corn, Garlic Salt as
  garlic, Pineapple Juice as pineapple and Vanilla Ice Cream as ice, so **Add missing silently
  skipped those lines**.
  - The list check and product matching (`matchRows`) now share one rule, `foodRelation()` in
    `src/recipes.js`. Words after the ingredient's main word may only be a cut, class or pack word
    (Chicken Breast, Garlic Bulb). Words in front may not name another food (Peanut Butter, Ice
    Cream, Banana Bread, Almond Milk). Cream Cheese is never cream.
  - True matches still count: Unsalted Butter → butter, Chicken Breast or Thighs → chicken,
    Heavy (Whipping) Cream → cream, Russet Potatoes → potato, "Butter, unsalted" → unsalted
    butter. A plain "butter" on the list covers "unsalted butter".
  - Processed forms (Chicken Nuggets, Popcorn Chicken) don't cover a plain ingredient. Frozen
    still does (Frozen Peas → peas).
  - Under the same rule, products like Banana Bread for "bread" or Coconut Milk for "milk" are no
    longer offered.
- **L45: a processed word in front of the main word** (Popcorn, Rotisserie, Breaded, Buffalo…
  Chicken) now drops a match level and sorts behind real cuts. A bare "chicken" picks Breast or
  Thighs, not Popcorn Chicken. These stay available as lower Swap options.
- **L46:** Ice Cream, Sour Cream and Whipped Cream are never offered for a bare "cream", whatever
  the catalog holds (no bagged-ice product is needed any more). So they are never Swap options and
  never set the cost range. Heavy Cream and Heavy Whipping Cream lead.
- **L47: a count against a weight-sold pack.** "2 potato" against Russet Potatoes 5 lb used to
  buy two 5 lb bags. It now buys **one pack**, flagged "1 pack for 2 · check the size". Per-each
  products still buy one per piece, "12 ct" packs still divide, and "2 cans" still buys 2.
- **L48: desktop focus after Add or Undo.** Focus used to land on the hidden phone button
  (falling to the page body). It now goes to the first visible target: the side panel's Undo
  after Add; its Add button (or the title) after Undo; and the title once the 6-second Undo
  window ends. Phones keep the CTA.
- **L49:** an old `#ads` link opens the Weekly ads sheet over Shop (or the list when Shop is
  hidden), then rewrites the address to `#shop` with `history.replaceState`. Bookmarks and
  reloads stop saying `#ads`.
- About sheet: the Share icon in "Tap Share" sits inline in the text instead of on its own line.

### Tests
- `test/v024.test.mjs` adds 13 tests: rename strings, manifest, icons, picker and About copy,
  the menu layout, the key registry (including the unclassified-key guard), the backup round
  trip and junk prefs, and v1/v2 compatibility. Hidden chains are tested with the flag on and
  off for the catalog, recipe matching and list grouping. The v0.1.5 store-order regression is
  rewritten to run with the flag on and off.
- `test/v024-matching.test.mjs` adds 37 tests for the gate fixes: each M10 false pair (14) and
  true pair (16), the shared-rule agreement check, the qa9-style detail, L45, L46 (options and
  cost range), L47, and code-path checks for L48/L49. The browser checks for L48/L49 and M10 are in
  the v024 gate probe. Older tests that expected Ice/Sour Cream or Banana Bread as low-ranked
  options were updated to the stricter rule.

## [0.2.3-alpha] - 2026-11-15 (alpha)

Recipes, second slice: what you already have, match review with Swap, and Add missing. Hidden
stores without prices, the global ⋮ menu and full-restore backups follow in v0.2.4; Cook from my
list and Import in v0.2.5.

### Added
- **Missing / Already on your list.** Recipe ingredients are split into two groups using the
  same name matching as "Uses my list"; checked (bought) items count as on your list. The header
  reads "Ingredients · N of M on your list", and lines you have show their store.
- **Add missing to list** opens a match review sheet (a centered Review dialog on desktop):
  - "Matched at" store picker (remembered on this device; it also sets the card costs).
  - One row per missing line ("For 1½ lb green beans") with a checkbox, the product, size and
    price; unchecked rows are skipped.
  - **Swap**: up to 4 alternatives with size and unit price, picked with one tap (a radio
    group, arrow keys work). Your pick is remembered per ingredient and store, and fixes both
    ends of the recipe's cost range to that product.
  - "No match. Add as text" for lines without a product, and "Search <store> for something
    else", which opens Shop searching that store.
  - "Add N to list" with the total. Adding merges into matching open lines (as in v0.2.1), the
    toast and button say "Added N items" / "Updated N items" with Undo for 6 seconds, and a
    double tap or a held Enter still adds once (v0.2.2).
- **Desktop right-hand panel** on a recipe: the missing lines with checkboxes, Review and Add N,
  plus a compact My list grouped by store with "in recipe" tags.
- **"in recipe" badge** on list lines added from a recipe; tap it to open that recipe.
- **Backups include saved recipes (backup/2).** Save list writes `shopsmartr.backup/2` with
  `favorites.recipes`. Load accepts /1 and /2: Replace with a /1 file keeps this device's saved
  recipes, Merge combines them. The Load summary counts saved recipes.

### Changed
- **Weekly ads moved to Shop.** The Ads tab is gone (tabs: List · Shop · Recipes · Favorites, on
  mobile and in the desktop nav). A "Weekly ads" icon button at the top of Shop opens the ad
  links in a small sheet (a popover on desktop); Esc, the backdrop or a click outside closes it
  and focus returns to the button. Links open in a new tab. Old `#ads` links and a saved Ads tab
  open Shop.
- **Bare "cream" and "bread" pick the everyday product.** A one-word ingredient prefers its
  plain form (Heavy or Whipping Cream, Sandwich or White Bread, Whole Milk, Long Grain White
  Rice). A product whose name puts another food before the head noun (Ice Cream, Banana Bread)
  drops a level instead of being rejected, so it is still offered when nothing better exists.
  A bare "cream" stays off Cream Cheese.
- **Plain forms first (L44).** A bare "chicken" or "potato" leads with the plain product, not
  Nuggets, Patties, Wedges, Fries or Chips (ahead of the shorter-name and price tiebreaks); the
  processed forms stay as Swap alternatives.

### Fixed
- **Celery hearts, pineapple chunks and corn on the cob are priced (L43).**
- **No focus ring after a tap (iOS).** Opening Recipes no longer leaves a blue ring on "Browse
  recipes" (or on a heading, tab or a sheet's opener). Rings are keyboard-only app-wide
  (`:focus-visible`, no tap highlight; after a tap or click, programmatic focus draws none) and
  come back on the next key press.
- The closed match sheet no longer stays visible on desktop (found while building this slice).

## [0.2.2-alpha] - 2026-11-15 (alpha)

Second Recipes hotfix (Tester gate on 24f2513). Match review, Swap, "Already on your list", Add
missing and backup/2 move to v0.2.3; Cook from my list and Import to v0.2.4.

### Fixed
- **One-word ingredients match again (M9).** v0.2.1's L39 fix rejected every product whose name
  ended in another word, so "parmesan", "ricotta", "cheddar", "avocado" and "chicken" showed
  No match. A one-word ingredient now matches when the words after it are a class, cut or
  variety of the same food (Parmesan Cheese, Chicken Breast, Chicken Thighs, Avocados Hass,
  Garlic Bulb, Turkey Slices), and is still rejected when they name another food (Ice Cream,
  Garlic Ham, Potato Chips).
- **Toast and button say the same thing (L41):** "Added 3 items", "Updated 2 items" or "Added 1,
  updated 2", with "· Undo" on the button.
- **Holding Enter adds once (L42).** Key auto-repeat no longer flips between add and Undo, and a
  tap right after Undo doesn't add again.

## [0.2.1-alpha] - 2026-11-15 (alpha)

Hotfix for the v0.2.0 Recipes slice (Tester gate on ce512d3). Match review, Swap, "Already on
your list", Add missing and backup/2 later moved to v0.2.3; Cook from my list and Import to v0.2.4.

### Fixed
- **Add all merges into your list (M7).** An ingredient whose product is already an open line
  with the same name, store and unit adds to that line's quantity instead of a second line, so
  two recipes with limes give one Limes line. The line keeps its first recipe link. The toast
  says "Added N, updated M"; Undo removes what was added and puts merged lines back exactly.
  Bought (checked) lines are left alone.
- **A double tap on Add all adds once (M8).** Undo appears where the button was, so taps on it
  are ignored for half a second after the add.
- **Recipe search allows one typo (L35)** in words of 5+ letters, like Shop search: "spagetti",
  "marinera".
- **No stray "null" under the steps (L36)** when a recipe has no source link.
- **Recipes with nothing priced say so (L37):** "2 ingredients not priced at Wegmans #80".
- **"fl oz" (L38)** instead of "floz"/"flozs".
- **Fewer wrong matches (L39).** A one-word ingredient that only describes the product is no
  longer matched: "ice" is not Ice Cream and "garlic" is not Garlic Ham. Pack words at the end
  of a name still count ("Garlic Bulb" is garlic).
- **Warm CTA shadow (L40)** instead of the old green one.

## [0.2.0-alpha] - 2026-11-15 (alpha)

First Recipes slice. Still alpha; recipes and prices are saved household snapshots (encrypted,
opened with the household passphrase), not official checkout prices. Match review, Swap,
"Already on your list", Add missing and backup/2 follow in v0.2.3 (moved from v0.2.1); Cook
from my list and Import in v0.2.4.

### Added
- **Recipes tab** in the middle of the tab bar: List · Shop · Recipes · Favorites · Ads. Stores
  moves to a store button in the app bar (with your store count); the desktop sidebar keeps
  Stores and adds Recipes between Shop and Favorites.
- **Recipe snapshot loader** (`data/recipes.json` + `recipes.enc`, decrypted in the Worker). The
  household passphrase that opens prices opens recipes too; the recipe key is cached separately
  (`aes-recipes`), only the key, never the recipes. With no snapshot the tab says so.
- **Browse**: search (titles and ingredients), 12 category tiles, quick picks (Under 30 min,
  Under $15, 5 ingredients or fewer, Uses my list), 24 cards a page with Show more, and sorts
  Time · Price (low/high) · A–Z · Rating. Rating only appears when a recipe in the results has
  one; Price only once prices are open. The sort is remembered on this device.
- **Recipe cards**: photo (linked from the source, never stored here), time, rating only when
  rated, and the cost range "$12–$21 to buy" (whole packs at your Shop store, pantry basics left
  out), with a star.
- **Recipe detail**: servings stepper starting at your household size, every amount rescaled
  (¼ ½ ¾ ⅓ ⅔), "Buys 2" when you have to buy more than the recipe uses, ≈ price per line,
  "N not priced", the pantry line ("Pantry basics, not added: salt, black pepper"), numbered
  steps with time pills, and a desktop layout with ingredients and steps side by side.
- **Add all to list**: puts the best match for every non-pantry ingredient on your list (the
  ingredient's name when nothing matched), each line showing "for <recipe>"; Undo for 6 s.
- **Favorites › Recipes**: star a recipe to save it; a grid, newest first, unstar with Undo.
  Favorites reads "N staples · N recipes · N meals"; the storage line counts saved recipes.
- **Household size** (⋮ menu, or Change on the Recipes tab), default 3.

### Fixed
- **L34: the Load list pill counted Favorites before the duplicate combine** ("12 Favorites"
  for a file that loads 9). It now counts after the combine.
- The ⋮ menu stays on screen on short desktop windows (it scrolls when taller than the window).

### Notes
- Saved recipes aren't in Save list files until backup/2 (v0.2.1); Load list › Replace keeps
  the saved recipes on this device.

## [0.1.10-alpha] - 2026-11-15 (alpha)

Fix release for the v0.1.9 gate (M6, L32, L33). Still alpha; prices are a saved household
snapshot, not official checkout prices.

### Fixed
- **M6: no more duplicate favorites from the Favorites tab.** Every way of adding or editing a
  staple now uses the same name + store identity as the stars: the Favorites-tab add, the edit
  sheet (a rename or store change into another favorite), the Shop and list stars, and Load list
  merge/replace. Adding one that exists says "Milk is already in your Favorites…" and changes
  nothing.
- **M6: the duplicate clean-up on load is one-time.** The "Combined N duplicate…" notice shows
  once per device, and the copy it names (`shopsmartr:favorites:v1.predupe.bak`) is written once
  and never overwritten. If old duplicates ever turn up again they are combined quietly into a
  timestamped copy (`…predupe.<time>.bak`); only the newest 3 such copies are kept.
- **L32: double-clicking "Save list first" on desktop no longer closes the reopened confirm.**
  Backdrop clicks are ignored while the dialog is arming and for 300 ms after it opens.
- **L33: Favorites wording.** The plural names the Favorites collection ("3 Favorites"); one item
  is "1 favorite" (Load list pill and summary, duplicate notice).
- Stale contrast comment on the filled star (3.8:1 on white; non-text, needs 3:1).

## [0.1.9-alpha] - 2026-11-15 (alpha)

Tomato & Parmesan theme (light + dark), outlined destructive buttons, control outlines now 3:1.
Theme only: no JavaScript changes. Still alpha; prices are a saved household snapshot, not
official checkout prices.

### Changed
- **New colours in both themes** (`tokens.css`): warm white page and Parmesan-cream sections, a
  tomato primary, gold sun and star, crimson-rose danger, store dots retuned for each theme, and
  warm (non-green) shadows. Dark follows the OS setting (or `data-theme="dark"`). Only colour and
  shadow tokens changed; type, spacing, radii and sizing are unchanged.
- **Destructive buttons are outlined, not filled:** a 2px crimson outline on a pale tint (Clear,
  Remove, Load list → Replace), with a trash icon in confirm dialogs. In confirm dialogs Cancel
  is neutral, so only the safe action (tomato fill) and the destructive one carry colour. Windows
  High Contrast keeps the outline.
- The two remaining hard-coded green shadows (total bar and its breakdown) are now warm.
- The browser bar colour follows the theme (`theme-color` `#FFFCF6` light / `#121213` dark).

### Accessibility
- Checked against WCAG 2.2 AA in the rendered app in both themes at 360/390/414/1280 px:
  text at least 4.5:1 (lowest: aisle pill on a checked row, 4.84:1 light / 5.09:1 dark), and
  checkboxes, radios, inputs, the Cancel outline, danger outline, stars, selected chips, store
  dots and focus ring at least 3:1. Control outlines move from about 1.5:1 to 3.1:1 or more.

## [0.1.8-alpha] - 2026-11-15 (alpha)

Small fix release for the Lows from the QA gate on 0.1.7-alpha (d4e65be). Still alpha; prices are
a saved household snapshot, not official checkout prices.

### Changed
- **One favorite identity for Shop and the list (L30).** A favorite is now the normalized name +
  store (the chosen store, else the price's store). The unit is an amount, not part of the
  identity, so "2 lb Mini Apples" starred on the list shows filled on the same Shop result and
  can't be favorited twice. Different stores stay separate. Load list uses the same rule for
  Favorites; list lines still merge on name + unit + store (their quantities add).
- **Old duplicates are combined once (L30).** On load, favorites that are now the same identity
  become one: the first is kept as it was (its qty, unit and store), empty fields are filled from
  the others and different notes are joined. The old set is copied to
  `shopsmartr:favorites:v1.predupe.bak` first, and a notice says how many were combined. If the
  copy can't be written, nothing changes. Meals are never touched. A Replace from an older file
  is combined the same way.
- **"Favorites" is capitalized (L31)** in the remove toast and label on the Favorites tab, the
  empty state, "Add all Favorites to this week's list", the unreadable-data notice, Load list
  messages and the file summary ("4 Favorites"). The singular "favorite" is unchanged.

### Fixed
- **L28:** an open ⋮ or sort menu now sits above the Undo toast, so tapping a menu item always runs
  that item instead of the toast's Undo. The toast stays up and its Undo works once the menu closes.
- **L29:** a double tap on "Save list first" saves once. The reopened confirm ignores taps for
  0.6 s, and Save list ignores a repeat while a save is running or within 0.8 s of the last one.
  A deliberate second save after that still works.

## [0.1.7-alpha] - 2026-11-15 (alpha)

Favorite stars and list actions. Still alpha; prices are a saved household snapshot, not official
checkout prices.

### Added
- **Favorite star** on every Shop result (including "On sale this week") and every list row.
  Outlined = not a favorite; filled = a favorite. Tapping an outlined star adds it to Favorites
  right away. Tapping a filled star asks "Remove <item> from Favorites?" (Cancel / Remove) and
  removes it only on Remove (with an Undo toast). Stars use the same favorite identity as the
  Favorites tab and Load list merge (normalized name + unit + store, the chosen store or else the
  price's store) and stay in sync both ways. 44px targets, `aria-pressed`, "Add/Remove <item>
  to/from Favorites" labels; a star never opens the item sheet or checks the row. The confirm
  dialog keeps focus inside, Esc is Cancel, and focus returns to the star.
- **Check all** in the ⋮ menu beside the existing Uncheck all, with an Undo toast that puts back
  each line's previous done state. Uncheck all now offers the same Undo.

### Changed
- **Clear checked items asks first.** The existing action now opens a confirm that says it can't be
  undone and recommends saving: "Save list first" runs Save list and comes back to the confirm,
  plus Cancel and a destructive Clear. A copy of the list is kept in
  `shopsmartr:beforeClear:v1.bak`; the existing Undo toast is unchanged. Favorites, meals and
  stores are never touched.
- Check all, Uncheck all and Clear checked items are disabled when they'd do nothing
  (including an empty list).

### Fixed
- **L27** – Load list Replace now remembers the file's saveId, so merging the same file later is
  refused ("This file was already loaded on …"); Undo of the Replace forgets it again.

## [0.1.6-alpha] - 2026-11-15 (alpha)

Fixes from the QA gate on 0.1.5-alpha (aca2720). Still alpha; prices are a saved household
snapshot, not official checkout prices.

**Note:** the `v0.1.5-alpha` tag points at 582300d and does **not** include aca2720 (Load list
merge keeps a line done if either copy is done), which was pushed to main after the tag. This
release and its tag include it.

### Fixed
- **M4 – store headers stick again.** The sticky box is now the section's `h2` (it was the button
  inside it, which can't leave its own h2). Headers pin under the mobile app bar (60px) or at the
  top on wide screens while that store's rows scroll, then leave with their section.
- **M5 – no raw error for an amount that can't be priced.** Adding e.g. "5 kg" of a $3.49 each
  item now says "Added Brown Rice Bag (no price for 5 kg)" instead of "Cannot read properties of
  null (reading 'total')". Every `linePrice` consumer handles "no price".
- **L21** – Aisle sort puts Produce first, then natural order (text, then number), no aisle last.
- **L22** – the sort choice is device-only: it isn't written to saved files, and a sort in an
  older (0.1.5) file is ignored on load.
- **L23** – each saved file has a random `saveId`. Merging a file this device already merged, or a
  file saved from this list, warns ("This file was already merged on Nov 15, 2026") and skips;
  Replace is still allowed. Undo of a merge forgets it again.
- **L24** – Load list refuses files over 5 MB (checked before reading) or over 5,000 items, with a
  message that says so.
- **L25** – duplicate ids in a loaded file: exact copies are dropped (and counted in the summary),
  different rows that share an id get new ids, so removing one row never removes another.
- **L26** – desktop sort buttons, the direction toggle and Collapse all are 44px tall.
- Picking the same file twice in Load list works (the file input is reset after each pick).

## [0.1.5-alpha] - 2026-11-15 (alpha)

Store-by-store list, sorting, and saving the list to a file. Fixes the Lows from the 0.1.4-alpha
recheck (4afb575). Still alpha; prices are a saved household snapshot, not official checkout prices.

### Added
- **List grouped by store.** Items are grouped under sticky store headers (keyed by chain + store
  number, so Tops, ALDI and Trader Joe's slot in the same way). Each header shows the store name,
  its address from `stores.json`, the subtotal (or "No prices") and "N left · x/y priced". Headers
  collapse, and each store's collapsed state is remembered on this device. Stores follow the
  Stores-tab order. Unpriced and manual items go under their chosen store, otherwise "Any store",
  which is always last. A list with one store shows no headers, just a faint store line.
  A row shows "● Wegmans price" only when its price comes from a different store than its section.
- **Totals by store.** The grand total stays in the mobile total bar, and a chevron opens the
  per-store breakdown. On wide screens a "Trip by store" card has jump links and the grand total.
  The text export has per-store headers with addresses and subtotals.
- **Aisle on every row** (a pill on the second line), in the text export ("store, aisle") and in
  the CSV Aisle column.
- **Sort** A–Z (case-insensitive), Price (line total, high/low; lines without a price always last),
  or Aisle (natural order: Aisle 2 before Aisle 10; lines without an aisle last), with the name as
  the tiebreaker, applied within each store. On phones it's a 44px chip that opens a menu; on wide
  screens it's a toolbar with a direction toggle and Collapse all. Checking an item never moves
  it. The choice is saved in `shopsmartr:listSort:v1`.
- **Save list / Load list** in the ⋮ menu. Save list writes `shopsmartr-list-YYYY-MM-DD.json`
  (schema `shopsmartr.backup/1`: app version, time, the list, favorites and meals, store picks,
  settings and sort). It never contains the passphrase or any key. It uses the share sheet when
  the browser can share files, otherwise a download. Load list checks the file, shows what's in it,
  and offers Merge (the default; matching name + unit + store lines are combined, quantities add,
  a line done in either copy stays done, newer price kept; anything else is added as a new row) or Replace (red confirm "Replace my list", a 10-second Undo, and a copy of the
  current list in `shopsmartr:beforeLoad:v1.bak`).
- **Save reminder.** "Last saved N days ago — Save list" after 7 days, or "Not saved to a file yet"
  3 days after a list first has items. × hides it for 7 days.
- **Storage status** in the menu ("Kept in this browser only", last saved, and the result of
  `navigator.storage.persist()`).
- New design token `--color-danger-soft` (light and dark).

### Fixed
- **L18** – subsequence and typo matches only come from names and brands. Departments and
  categories match exactly or by prefix only, so "frzn" no longer lists the whole Frozen
  department. A subsequence must also cover at least half the word ("mlk" doesn't match "multipack").
- **L19** – a weight or volume quantity on a package item with no convertible unit price counts
  whole packages from the size (5 kg of a "2 lb bag" = 6 bags, marked ~). If the size can't be read,
  the line shows "No price for 3 lb" and isn't counted in the total.
- **L20** – pressing Enter in the mobile add sheet without picking a suggestion parses the quantity
  and unit like the desktop add bar ("2 lb apples" → apples, 2 lb).

## [0.1.4-alpha] - 2026-11-14 (alpha)

Fixes from the QA gate on 0.1.3-alpha (7c1a626). Still alpha; prices are a saved household
snapshot, not official checkout prices.

### Fixed
- **M2 – line totals respect the unit.** One function (`linePrice` in `src/list.js`) now prices a
  line for the list rows, the running total, the CSV and the text export:
  - sold-by-weight items with a weight quantity use the per-lb price (2 lb at $3.99/lb = $7.98,
    not 2 × the estimated piece price); lb, oz, g and kg convert into each other;
  - package items with a weight or volume quantity use the unit price when it converts (marked ~);
  - when no compatible unit price exists the line shows one package price marked ~ instead of an
    invented number; count quantities ("3", "2 ea", "1 pkg") are a package count.
  - Adding the same product again only merges into a line with the same unit.
- **M3 – typo search against word prefixes.** One edit is allowed against a word or its prefixes
  of length ±1, so "bananna" finds Bananas (ranked at or above Banana Bread). Add-bar suggestions
  use the same matcher.
- **L12** – the struck regular price next to a sale estimate is on the same basis (per estimated
  piece for by-weight items, per line on the list), not the per-lb price.
- **L13** – stricter matching for short words: subsequences need 3+ letters and the same first
  letter (word start), typo matching needs 5+ letters and only runs when nothing matches exactly
  or by prefix. "rice" no longer matches Ice Cream or "price"; "chkn brst" still works.
- **L14** – prices up to $999,999.99 are kept (rows at $1M or more are dropped as bad data);
  money shows thousands separators ($1,234.56); quantities are capped at 9,999.
- **L15** – every form control is 16px on phones, including the Shop store dropdown, so iOS
  Safari no longer zooms on focus.
- **L16** – a damaged price file (bad gzip or JSON after decrypting) now says so ("The price file
  is damaged (gzip)") in the console and on the unlock card instead of "Failed to fetch"; nothing is
  cached for an unreadable file. Note: if the manifest is published ahead of `prices.enc`, the
  browser itself still logs the 404 for that request; the app handles it and stays usable.
- **L17** – the Qty field in the add sheet is at least 44px wide at 360px.
- Shop render is faster: money formatting reuses one number formatter.

## [0.1.3-alpha] - 2026-11-14 (alpha)

Prices move into the shopping flow. Everything below is alpha; prices are a saved household
snapshot, not official checkout prices.

### Added
- **Shop** tab (List · Shop · Favorites · Stores · Ads; shown only when a price feed is published).
  Unlock once with the household passphrase, then:
  - a **store dropdown** listing only stores that have price data (from the feed's `stores[]` and
    the items' chain + store id). The choice is remembered on this device in
    `shopsmartr:shopStore:v1`; if that store leaves the feed, the first available store is used.
  - a **sticky search** under the dropdown that filters as you type (~150 ms debounce), scoped to the
    selected store. Matches names, brands, categories and departments; every word must match as an
    exact word, a prefix, a subsequence ("chkn brst" → chicken breast) or with one typo for words of
    4+ letters ("bananna"). Ranked exact > prefix > subsequence > typo, name > brand > department.
    The clear (×) button empties the box and keeps focus there.
  - department chips and department cards with counts for the selected store, an **On sale this
    week** list built from real sale items (no made-up popularity), 50 results per page with
    "Show more", and a no-results state with "Add “…” without price".
  - an **item sheet** (bottom sheet on phones, dialog on desktop): size, price, Sale badge with the
    regular price struck through, unit price, aisle, store, a quantity stepper and Add to list.
- **Priced list rows**: items added from Shop or a suggestion keep the price, unit price, aisle, SKU
  and the source store (chain, store number) they were added from. Rows show that price and store
  tag; changing the Shop store later never changes them. Adding the same product again bumps the qty.
- **Running total**: sticky bar above the tabs on phones, in the list header on desktop. Est. total
  (all priced items), In cart (checked), Left (unchecked), and how many items are priced/unpriced.
  By-weight items use an estimate (unit price × typical weight) and show "~".
- **Price suggestions** under the add bar (desktop) and in the add sheet (phones): up to 5 matches
  from the selected store plus "Add “…” without price". Arrow keys + Enter pick one; plain Enter
  still adds free text. Same matcher as Shop search.
- CSV export gains Price each, Line total, Estimate, Unit price, Aisle, SKU, Price from and Prices as
  of columns; the text export shows line prices and the totals.
- Price feed envelope **v2** (gzip inside, `aad` binds `z=gzip`) alongside v1, and document schema
  `shopsmartr.prices/2`. Decrypt, gunzip, parse, compact column store and token index run in a
  module Worker (main-thread fallback). Only the key is cached (IndexedDB); the decrypted catalog
  is never stored.

### Changed
- The old price snapshot section on Weekly ads is gone; prices live in Shop.

### Fixed
- L10: export file names use the local date, not the UTC date.
- L11: a list row's quantity stays on the same line as the end of a long name, so a wrapped row
  never starts with "· 1".
- The Favorites Items/Meals tabs and the favorite/meal add inputs are 44 px tall.

## [0.1.2-alpha] - 2026-11-14 (alpha)

Fixes for the v0.1.1 QA recheck (M1, L8, L9).

### Fixed
- M1: long meal names no longer push the page wider than the phone. The meal header is a
  `minmax(0, 1fr) auto` grid, so the name wraps (the full name is also in the button's title) and
  "Add meal" always stays on screen. The `.meals` grid uses `minmax(0, 1fr)`.
- Overflow sweep for similar rows: list and favorite rows wrap long unbroken names; store rows wrap
  long names and addresses; list group headers ellipsize long store names (full name in the
  title); chips ellipsize instead of overflowing; desktop grid columns use `minmax(0, 1fr)`; the
  toast is centred without `translateX`, so a long message wraps and its Undo button stays on screen.
- L8: unreadable favorites are copied to `shopsmartr:favorites:v1.bak` and a notice says so, the same as
  the list. Notices now stack when more than one applies, and favorites saves also warn when the
  browser blocks storage.
- L9: love notes rewritten to be fact-free. 67 notes that assumed kids, pets, a house, places,
  holidays or shared history were replaced, along with the near-duplicates and odd wording from QA.
  Still 321 notes, 102 (32%) with Lauren's name. New tests enforce a banned-word list and a
  word-similarity limit.

## [0.1.1-alpha] - 2026-11-14 (alpha)

Fixes for the v0.1.0 QA gate (low findings L1–L7) plus Favorites and love notes.

### Added
- **Favorites** screen (new tab) with **Items** (weekly staples: add, edit name/qty/unit/store/note,
  remove with Undo, one-tap add to the list, "Add all favorites to this week's list") and **Meals**
  (named groups of items: create, rename, edit items, delete with Undo, one-tap "Add meal").
  Adding skips anything already on the list and unchecked, and a toast gives the counts.
  Model in `src/favorites.js`; saved in `localStorage` (`shopsmartr:favorites:v1`).
- Favorites export: a `== Favorites ==` section in the text export and a separate favorites CSV.
- Phase-2 hook `starRecipe()` that turns a recipe into a meal (not used by the UI yet).
- **Love notes**: a small note from Steven to Lauren at the top of the ⋮ menu, changing each time it
  opens. 321 notes in `src/notes.js`; shuffled no-repeat cycle in `src/lovenotes.js`.
- Favicon and Apple touch icon from Designer's ShopSmartR refresh icon (`favicon.ico`, `icons/`).
- `data/prices.json` price-feed manifest.

### Fixed
- L1: no console errors on load. The app reads `data/prices.json` and only requests `data/prices.enc`
  when the manifest says a feed exists; added the favicon so `/favicon.ico` no longer 404s.
- L2: "Hours & info" link now has a 44 px tall tap target.
- L3: editing an item with no quantity no longer sets it to 1.
- L4: checking an item (and other row actions) keeps keyboard focus on the same control; after a
  remove, focus moves to the next row.
- L5: unreadable saved data is copied to `shopsmartr:v1.bak` and a notice explains it; a notice also
  warns when the browser won't let the list be saved.
- L6: CSV downloads start with a UTF-8 BOM so Excel shows accents and emoji correctly.
- L7: clearing the zip and pressing Enter clears the old results.
- Enter in a sheet's text field now saves instead of closing the sheet (close buttons are no longer
  the form's default submit button).
- `package.json` test script quoting (`npm test` works again).

## [0.1.0-alpha] - 2026-11-14 (alpha)

First phase-1 build.

### Added
- Curated Western NY store directory (`data/stores.json`, as of 2026-11-14): 62 Tops, 11 Wegmans,
  21 ALDI (unconfirmed), 2 Trader Joe's, each with an official store or locator link.
- Census ZCTA centroid table for NY 140xx–149xx zips (`data/zips.json`) and haversine radius search.
- Stores screen: zip, 5/10/25 mi distance, chain filter, multi-select nearby stores.
- Shopping list: add (desktop quick-add bar with "2 lb apples" parsing; mobile add sheet), edit,
  check off (items stay in place, struck through), remove with Undo, quantity/unit, notes, store
  tag, per-store groups and filter, progress banner. Saved in `localStorage`.
- Export menu: CSV download, text download, copy as text, Web Share (where supported),
  uncheck all, clear checked items (with Undo).
- Weekly ads screen linking to each chain's official ad page only.
- Phase-1 design (light default, automatic dark variant via `prefers-color-scheme`).
- Optional encrypted price snapshot (`src/prices.js`), compatible with `decryptJSON` from
  shopsmartr-data: PBKDF2-SHA256 (600k) + AES-GCM-256 with AAD. A one-time passphrase unlock, keys
  cached on the device, a "wrong passphrase" message, and "Forget passphrase". The UI is hidden when
  `data/prices.enc` is absent. No price data or passphrase is in the repo (the test fixture is fake).
- Weekly data-check workflow (`ci/data-check.yml`, Sunday 12:00 UTC): validates the data files and
  runs the tests, with no crawling. Not active until it's moved into `.github/workflows/`.
- Unit tests (`node --test`): zip/radius, list model, quick-add parser, persistence, CSV/text export
  escaping, data schema, price-envelope crypto and unlock flow.
