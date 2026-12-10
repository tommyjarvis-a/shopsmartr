// Wiring: loads data, owns state, routes between screens and connects events to the pure modules.
import { VERSION } from './version.js';
import { lookupZip, storesNear, normalizeZip } from './geo.js';
import { validateStoresDoc, indexById, shownChains, shownStores } from './stores.js';
import { APP_NAME, FILE_STEM, LIVE_URL, isStandalone } from './brand.js';
import * as Icon from './appicon.js';
import * as Th from './themes.js';
import { collectPrefs, writePrefs, PREF_ENTRIES } from './keys.js';
import * as L from './list.js';
import { loadStateWithStatus, saveState, loadShopStore, saveShopStore, loadListSort, saveListSort, loadCollapsed, saveCollapsed, STORAGE_KEY } from './storage.js';
import * as Bk from './backup.js';
import { toCSV, toText, favoritesToCSV, localDateStamp } from './export.js';
import * as F from './favorites.js';
import { NOTES } from './notes.js';
import { nextNote } from './lovenotes.js';
import { loveNotesOn, setLoveNotes } from './appprefs.js';
import * as Prices from './prices.js';
import * as C from './catalog.js';
import { makeDecoder } from './pricefeed.js';
import * as UI from './ui.js';
import { initRecipes, RX_STORE_KEY } from './rx.js';
import * as SW from './storeswitch.js';
import * as Scan from './scan.js';
import * as Imp from './importer.js';
import { getLibrary, photoBackupBytes, formatBytes } from './photos.js';
import { watchTabbar } from './layout.js';
import * as SyncC from './synccrypto.js';
import { createSync, MSG as SYNC_MSG } from './sync.js';
import { stable } from './syncmodel.js';
import { LINK_WORKER_ORIGIN } from './linkfetch.js';
import { convergeImports, twinMoves } from './myrecipes.js';

const el = (id) => document.getElementById(id);
const SCREENS = ['list', 'shop', 'recipes', 'favorites', 'stores'];
/** v0.2.3: old routes that moved. #ads (the removed Ads tab) opens Shop, where the Weekly ads button is. */
const MOVED = { ads: 'shop' };
let rxApi = null;   // v0.2.0 Recipes tab (src/rx.js)
const loaded = loadStateWithStatus();
let state = loaded.state;
const favLoaded = F.loadFavoritesWithStatus();
let favs = favLoaded.favorites;
let favTab = 'items';
let saveWarned = loaded.problem === 'unavailable' || favLoaded.problem === 'unavailable';
let data = { stores: [], chains: {}, byId: {}, zips: {}, asOf: '' };
let nearby = [];
let listSort = loadListSort();        // device-only preference (also written into Save list files)
const collapsed = loadCollapsed();     // section keys collapsed on this device
let backupMeta = Bk.loadMeta();
let storagePersisted = null;
let chainFilter = '';  // '' = all chains (stores screen)

function commit(next) {
  state = next;
  if (!saveState(state)) warnCantSave();
  const focus = focusKey();
  renderAll();
  restoreFocus(focus);
  syncKick();
}

const CANT_SAVE = `This browser isn't letting ${APP_NAME} save, so your list will be lost when you close this page. Back it up to keep a copy.`;
function warnCantSave() {
  if (saveWarned) return;
  saveWarned = true;
  showNotice(CANT_SAVE);
}

function showNotice(text) {
  const box = el('notice-text');
  if ([...box.children].some((p) => p.textContent === text)) return;
  const p = document.createElement('p');
  p.textContent = text;
  box.append(p);
  el('notice').hidden = false;
}

// Re-rendering replaces rows, so remember which row control had focus and put it back (L4).
const FOCUS_HOOKS = ['data-check', 'data-edit', 'data-remove', 'data-pick'];
function focusKey() {
  const a = document.activeElement;
  const row = a?.closest?.('[data-item-id], [data-store-id]');
  if (!row || !row.closest('#list-groups, #store-results')) return null;
  const hook = FOCUS_HOOKS.find((h) => a.hasAttribute(h));
  if (!hook) return null;
  const rows = [...document.querySelectorAll(row.dataset.itemId ? '#list-groups [data-item-id]' : '#store-results [data-store-id]')];
  return { item: row.dataset.itemId, store: row.dataset.storeId, hook, index: rows.indexOf(row) };
}
function restoreFocus(k) {
  if (!k) return;
  const sel = k.item ? `#list-groups [data-item-id="${CSS.escape(k.item)}"]` : `#store-results [data-store-id="${CSS.escape(k.store)}"]`;
  let target = document.querySelector(`${sel} [${k.hook}]`);
  if (!target && k.item) {
    // The row is gone (removed): focus the row that took its place, else the list heading.
    const rows = [...document.querySelectorAll('#list-groups [data-item-id]')];
    const next = rows[Math.min(k.index, rows.length - 1)];
    target = next ? next.querySelector('[data-check]') : el('list-title');
  }
  target?.focus({ preventScroll: true });
}

/** Stores offered on the list: the user's picks plus any store an item still points at. */
function listStores() {
  const ids = new Set([...state.selectedStoreIds, ...state.items.map((i) => i.storeId).filter(Boolean)]);
  return [...ids].map((id) => data.byId[id]).filter(Boolean);
}
/**
 * v0.2.4: stores offered in pickers (add bar, item and favorite sheets): listStores() without hidden
 * chains. `keepId` (the store a line or favorite already has) is always offered so editing never drops it.
 */
function pickerStores(keepId = '') {
  const out = shownStores(listStores());
  if (keepId && !out.some((x) => x.id === keepId) && data.byId[keepId]) out.push(data.byId[keepId]);
  return out;
}
/** The user's picked stores that the app shows (hidden-chain picks are kept in state, untouched). */
const shownPicks = () => shownStores(state.selectedStoreIds.map((id) => data.byId[id]).filter(Boolean));

function origin() {
  return lookupZip(state.zip, data.zips);
}

function withDistance(stores) {
  const o = origin();
  return stores.map((s) => ({ ...s, distanceMi: o ? storesNear([s], o, Infinity)[0].distanceMi : NaN }));
}

function renderAll() {
  renderStoresScreen();
  renderListScreen();
  renderAds();
  renderFavs();
  renderStoreBtn();
}
function renderStoreBtn() {
  const n = shownPicks().length;
  el('store-btn-n').textContent = n ? String(n) : '';
  el('store-btn').setAttribute('aria-label', `My stores: ${n}`);
}

// ---------- Favorites ----------
function commitFavs(next, focus) {
  favs = next;
  if (!F.saveFavorites(favs)) warnCantSave();
  syncKick();
  renderFavs();
  UI.syncStars(favKeys());   // stars on Shop results and list rows follow Favorites everywhere
  rxApi?.syncStars();
  if (focus) document.querySelector(focus)?.focus({ preventScroll: true });
}

function setFavTab(tab, focus = false) {
  favTab = tab;
  for (const b of document.querySelectorAll('[data-fav-tab]')) {
    const on = b.dataset.favTab === tab;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
    if (on && focus) b.focus();
  }
  el('fav-items').hidden = tab !== 'items';
  el('fav-recipes').hidden = tab !== 'recipes';
  el('fav-meals').hidden = tab !== 'meals';
}

function renderFavs() {
  const n = favs.items.length;
  const m = favs.meals.length;
  const rc = (favs.recipes ?? []).length;
  el('favs-meta').textContent = `${n} staple${n === 1 ? '' : 's'} · ${rc} recipe${rc === 1 ? '' : 's'} · ${m} meal${m === 1 ? '' : 's'}`;
  UI.renderFavItems(el('fav-list'), favs.items, data.byId, {
    onEdit: (id) => openFavSheet(null, id),
    onAdd: (id) => addFavsToList(favs.items.filter((i) => i.id === id), favs.items.find((i) => i.id === id)?.name),
    onRemove: removeFavWithUndo,
  });
  el('fav-empty').hidden = n > 0;
  el('fav-add-all').hidden = n === 0;
  UI.renderMeals(el('meal-list'), favs.meals, data.byId, {
    onRename: openMealSheet,
    onAddMeal: (mealId) => { const meal = favs.meals.find((x) => x.id === mealId); if (meal) addFavsToList(meal.items, meal.name); },
    onEditItem: (mealId, id) => openFavSheet(mealId, id),
    onRemoveItem: (mealId, id) => commitFavs(F.removeMealItem(favs, mealId, id)),
    onAddItem: (mealId, text) => {
      const q = L.parseQuick(text);
      try {
        commitFavs(F.addMealItem(favs, mealId, { name: q.name, qty: q.qty, unit: q.unit }), `[data-meal-id="${CSS.escape(mealId)}"] [data-meal-item-form] input`);
        UI.setStatus(el('meal-status'), '');
      } catch (err) { UI.setStatus(el('meal-status'), err.message, 'error'); }
    },
  });
  el('meal-empty').hidden = m > 0;
}

function addFavsToList(items, what = '') {
  const res = F.addFavoritesToList(state, items);
  if (res.added) commit(res.state);
  UI.toast(F.addedMessage(res, items.length === 1 ? '' : what));
}

function removeFavWithUndo(id) {
  const idx = favs.items.findIndex((i) => i.id === id);
  if (idx < 0) return;
  const it = favs.items[idx];
  commitFavs(F.removeFavorite(favs, id));
  UI.toast(`Removed ${it.name} from Favorites`, () => {
    if (favs.items.some((i) => i.id === id)) return;
    const items = [...favs.items];
    items.splice(Math.min(idx, items.length), 0, it);
    commitFavs({ ...favs, items });
  });
}

let favEditing = null; // { mealId, id }
function openFavSheet(mealId, id) {
  const src = mealId ? favs.meals.find((m) => m.id === mealId)?.items : favs.items;
  const it = src?.find((i) => i.id === id);
  if (!it) return;
  favEditing = { mealId, id };
  const form = el('fav-form');
  el('fav-sheet-title').textContent = mealId ? 'Edit meal item' : 'Edit favorite';
  form.elements.name.value = it.name;
  form.elements.qty.value = it.qty ?? '';
  form.elements.unit.value = L.UNITS.includes(it.unit) ? it.unit : '';
  form.elements.notes.value = it.notes ?? '';
  const stores = pickerStores(it.storeId);
  UI.renderRadioChips(el('ff-stores'), 'storeId', [{ value: '', label: 'Any' }, ...stores.map((x) => ({ value: x.id, label: x.name, chain: x.chain }))], it.storeId, () => {});
  UI.setStatus(el('fav-sheet-status'), '');
  el('fav-sheet').showModal();
  form.elements.name.focus();
}

let mealEditing = null;
function openMealSheet(mealId) {
  const meal = favs.meals.find((m) => m.id === mealId);
  if (!meal) return;
  mealEditing = mealId;
  el('meal-form').elements.name.value = meal.name;
  UI.setStatus(el('meal-sheet-status'), '');
  el('meal-sheet').showModal();
  el('meal-form').elements.name.focus();
}

function deleteMealWithUndo(mealId) {
  const idx = favs.meals.findIndex((m) => m.id === mealId);
  if (idx < 0) return;
  const meal = favs.meals[idx];
  commitFavs(F.deleteMeal(favs, mealId));
  UI.toast(`Deleted ${meal.name}`, () => {
    if (favs.meals.some((m) => m.id === mealId)) return;
    const meals = [...favs.meals];
    meals.splice(Math.min(idx, meals.length), 0, meal);
    commitFavs({ ...favs, meals });
  });
}

function bindFavorites() {
  for (const b of document.querySelectorAll('[data-fav-tab]')) {
    b.addEventListener('click', () => setFavTab(b.dataset.favTab));
    b.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const order = ['items', 'recipes', 'meals'];
        setFavTab(order[(order.indexOf(favTab) + (e.key === 'ArrowRight' ? 1 : 2)) % 3], true);
      }
    });
  }
  el('fav-add').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = e.currentTarget.elements.text;
    const q = L.parseQuick(input.value);
    try {
      // M6: same identity check as the stars; an existing favorite is not added a second time.
      commitFavs(F.addFavorite(favs, { name: q.name, qty: q.qty, unit: q.unit }));
      input.value = '';
      UI.setStatus(el('fav-status'), '');
      input.focus();
    } catch (err) {
      UI.setStatus(el('fav-status'), err instanceof F.DuplicateFavoriteError ? `${err.existing.name} is already in your Favorites. Edit it to change the amount.` : err.message, 'error');
    }
  });
  el('fav-add-all').addEventListener('click', () => addFavsToList(favs.items, 'Favorites'));
  el('meal-add').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = e.currentTarget.elements.name;
    try {
      const next = F.createMeal(favs, input.value);
      const id = next.meals[next.meals.length - 1].id;
      input.value = '';
      UI.setStatus(el('meal-status'), '');
      commitFavs(next, `[data-meal-id="${CSS.escape(id)}"] [data-meal-item-form] input`);
    } catch (err) { UI.setStatus(el('meal-status'), err.message, 'error'); }
  });
  el('fav-form').addEventListener('submit', (e) => {
    if (e.submitter?.value === 'cancel') return;
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const patch = { name: f.get('name'), qty: f.get('qty'), unit: f.get('unit'), storeId: f.get('storeId') ?? '', notes: f.get('notes') };
    try {
      const { mealId, id } = favEditing;
      commitFavs(mealId ? F.updateMealItem(favs, mealId, id, patch) : F.updateFavorite(favs, id, patch));
      el('fav-sheet').close();
    } catch (err) {
      UI.setStatus(el('fav-sheet-status'), err instanceof F.DuplicateFavoriteError ? `${err.existing.name} at this store is already in your Favorites. Change the name or store, or edit that one.` : err.message, 'error');
    }
  });
  el('meal-form').addEventListener('submit', (e) => {
    const v = e.submitter?.value;
    if (v === 'cancel') return;
    e.preventDefault();
    if (v === 'delete') { el('meal-sheet').close(); deleteMealWithUndo(mealEditing); return; }
    try {
      commitFavs(F.renameMeal(favs, mealEditing, e.currentTarget.elements.name.value));
      el('meal-sheet').close();
    } catch (err) { UI.setStatus(el('meal-sheet-status'), err.message, 'error'); }
  });
  for (const id of ['fav-sheet', 'meal-sheet']) {
    el(id).addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  }
  el('favs-export').addEventListener('click', downloadFavs);
}

function downloadFavs() {
  UI.download(`${FILE_STEM}-favorites-${stamp()}.csv`, favoritesToCSV(favs, data.byId, { bom: true }), 'text/csv;charset=utf-8');
}

function renderStoresScreen() {
  // v0.2.4: hidden chains (stores.js HIDDEN_CHAINS) are left out of the finder; one shown chain = no chips.
  const chains = shownChains().filter((c) => data.chains[c]);
  if (chainFilter && !chains.includes(chainFilter)) chainFilter = '';
  const chainOpts = chains.length > 1 ? [{ value: '', label: 'All chains' }, ...chains.map((c) => ({ value: c, label: data.chains[c].shortName || data.chains[c].name, chain: c }))] : [];
  UI.renderRadioChips(el('chain-filter'), 'chain', chainOpts, chainFilter, (v) => { chainFilter = v; renderStoresScreen(); });
  el('chain-filter').hidden = chainOpts.length === 0;
  const base = shownStores(nearby.length ? nearby : withDistance(state.selectedStoreIds.map((id) => data.byId[id]).filter(Boolean)));
  const shown = chainFilter ? base.filter((s) => s.chain === chainFilter) : base;
  UI.renderStores(el('store-results'), shown, state.selectedStoreIds, data.chains, onPickStore);
  const n = shownPicks().length;
  el('picked-count').textContent = n ? `${n} selected` : '';
}

function renderListScreen() {
  UI.fillStoreSelects(pickerStores());
  // v0.1.5: one section per store (chain-storeId) in the Stores-tab order, Any store last,
  // each sorted by the device's sort choice. Checking an item never moves it.
  const posOf = feed ? SW.aislePosFn(feed.catalog) : undefined;   // older lines get their store's walk order from the open feed
  const sections = L.storeSections(state.items, data.byId, listSort, state.selectedStoreIds, posOf ? (it) => it.priced?.pos ?? posOf(it) : undefined);
  const t = L.totals(state.items);
  renderShopAt();
  UI.renderList(el('list-groups'), sections, {
    aisleHeads: listSort.by === 'aisle',
    onToggle: (id, checked) => commit(L.toggleItem(state, id, checked)),
    onEdit: (id) => openSheet(id),
    onRemove: removeWithUndo,
    collapsed,
    onCollapse: toggleCollapsed,
    chainName: (c) => data.chains[c]?.shortName || data.chains[c]?.name || c,
    star: (it) => starFor(it),
    emptyText: 'Your list is empty. Add your first item.',
  });
  renderSortControl(state.items.length > 1, sections.length > 1);
  const s = L.summary(state);
  const storeCount = sections.filter((g) => g.key).length;
  el('list-meta').textContent = s.total ? `${s.total} item${s.total === 1 ? '' : 's'} · ${storeCount} store${storeCount === 1 ? '' : 's'}` : 'No items yet';
  // One store: no headers, just a faint store line under the title.
  const one = sections.length === 1 && sections[0].key ? sections[0] : null;
  el('list-store').hidden = !one;
  if (one) {
    el('list-store').dataset.chain = one.chain;
    el('list-store').querySelector('[data-store-name]').textContent = one.name;
    const addr = el('list-store').querySelector('[data-store-addr]');
    addr.replaceChildren();
    if (one.street) {
      const city = one.address.length > one.street.length ? one.address.slice(one.street.length) : '';
      const c = document.createElement('span'); c.className = 'city'; c.textContent = city;
      addr.append(` · ${one.street}`, c);
    }
    el('list-store').title = [one.name, one.address].filter(Boolean).join(' · ');
  }
  UI.renderProgress(s.done, s.total);
  UI.renderTotals(state.items);
  UI.renderTrip(sections, t, jumpToSection);
  renderNudge();
  const mine = withDistance(shownPicks());
  UI.renderStaticChips(el('panel-stores'), mine);
  el('panel-where').textContent = state.zip ? `${state.zip} · within ${state.radiusMi} mi` : 'No zip code yet';
}

// ---------- Store sections: collapse, jump (v0.1.5) ----------
function toggleCollapsed(key) {
  if (collapsed.has(key)) collapsed.delete(key); else collapsed.add(key);
  saveCollapsed(collapsed);
  renderListScreen();
  document.getElementById(`${UI.secId(key === 'any' ? '' : key)}-h`)?.focus({ preventScroll: true });
}
function setAllCollapsed(on) {
  const keys = L.storeSections(state.items, data.byId).map((g) => g.key || 'any');
  for (const k of keys) { if (on) collapsed.add(k); else collapsed.delete(k); }
  saveCollapsed(collapsed);
  renderListScreen();
}
/** Adding an item to a collapsed store expands that store. */
function expandFor(item) {
  const k = item ? (L.storeKeyOf(item) || 'any') : null;
  if (k && collapsed.delete(k)) saveCollapsed(collapsed);
}
function jumpToSection(key) {
  const h = document.getElementById(`${UI.secId(key)}-h`);
  if (!h) return;
  h.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  h.focus({ preventScroll: true });
}

// ---------- List sort (v0.1.5) ----------
const SORT_LABEL = { name: 'A–Z', price: 'Price', aisle: 'Aisle' };
function sortSpoken() {
  if (listSort.by === 'price') return `price, ${listSort.dir === 'desc' ? 'high to low' : 'low to high'}`;
  return listSort.by === 'aisle' ? 'aisle' : 'name, A to Z';
}
function renderSortControl(show, multi) {
  const high = listSort.dir === 'desc';
  // Mobile chip + menu
  el('sort-btn').hidden = !show;
  el('sort-btn-label').textContent = `${SORT_LABEL[listSort.by]}${listSort.by === 'price' ? (high ? ' ↓' : ' ↑') : ''}`;
  el('sort-btn').setAttribute('aria-label', `Sort items: ${sortSpoken()}`);
  for (const b of el('sort-menu').querySelectorAll('[data-sort]')) b.setAttribute('aria-checked', String(b.dataset.sort === listSort.by));
  el('sort-menu-dir').hidden = listSort.by !== 'price';
  for (const b of el('sort-menu-dir').querySelectorAll('[data-dir]')) b.setAttribute('aria-pressed', String(b.dataset.dir === listSort.dir));
  // Desktop toolbar
  el('list-toolbar').hidden = !show;
  for (const b of el('sort-seg').querySelectorAll('[data-sort]')) {
    const on = b.dataset.sort === listSort.by;
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  }
  const dir = el('sort-dir');
  dir.hidden = listSort.by !== 'price';
  dir.querySelector('use').setAttribute('href', high ? '#i-down' : '#i-up');
  dir.querySelector('span').textContent = high ? 'High to low' : 'Low to high';
  dir.setAttribute('aria-label', `Price order: ${high ? 'high to low' : 'low to high'}. Activate to reverse.`);
  const ca = el('collapse-all');
  ca.hidden = !multi;
  const keys = L.storeSections(state.items, data.byId).map((g) => g.key || 'any');
  const allShut = keys.length > 0 && keys.every((k) => collapsed.has(k));
  ca.textContent = allShut ? 'Expand all' : 'Collapse all';
  ca.dataset.all = allShut ? 'collapsed' : 'open';
}
function setSort(next, { announce = true } = {}) {
  listSort = L.cleanSort(next);
  saveListSort(listSort);
  renderListScreen();
  if (announce) el('sort-live').textContent = `Sorted by ${sortSpoken()}`;
}
const sortMenu = () => el('sort-menu');
function openSortMenu() {
  const m = sortMenu();
  const btn = el('sort-btn');
  m.hidden = false;
  const r = btn.getBoundingClientRect();
  const w = m.offsetWidth;
  m.style.setProperty('top', `${Math.round(r.bottom + 6)}px`);
  m.style.setProperty('left', `${Math.round(Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)))}px`);
  btn.setAttribute('aria-expanded', 'true');
  (m.querySelector('[aria-checked="true"]') ?? m.querySelector('.mi')).focus();
}
function closeSortMenu(focusBack = false) {
  if (sortMenu().hidden) return;
  sortMenu().hidden = true;
  el('sort-btn').setAttribute('aria-expanded', 'false');
  if (focusBack) el('sort-btn').focus();
}
function bindSort() {
  el('sort-btn').addEventListener('click', (e) => { e.stopPropagation(); if (sortMenu().hidden) openSortMenu(); else closeSortMenu(true); });
  sortMenu().addEventListener('click', (e) => {
    e.stopPropagation();
    const d = e.target.closest('[data-dir]');
    if (d) { setSort({ by: 'price', dir: d.dataset.dir }); d.focus(); return; }   // direction applies without closing
    const mi = e.target.closest('[data-sort]');
    if (!mi) return;
    setSort({ by: mi.dataset.sort, dir: listSort.dir });
    if (mi.dataset.sort === 'price') { sortMenu().querySelector(`[data-dir="${listSort.dir}"]`)?.focus(); return; }
    closeSortMenu(true);
  });
  sortMenu().addEventListener('keydown', (e) => {
    const items = [...sortMenu().querySelectorAll('.mi, [data-dir]')].filter((x) => x.offsetParent);
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSortMenu(true); }
    if (e.key === 'Tab') closeSortMenu();
  });
  document.addEventListener('click', (e) => { if (!sortMenu().contains(e.target)) closeSortMenu(); });
  // Desktop segmented radiogroup: click, roving tabindex, arrow keys; clicking the active Price reverses.
  const seg = el('sort-seg');
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sort]');
    if (!b) return;
    if (b.dataset.sort === 'price' && listSort.by === 'price') setSort({ by: 'price', dir: listSort.dir === 'desc' ? 'asc' : 'desc' });
    else setSort({ by: b.dataset.sort, dir: listSort.dir });
    seg.querySelector(`[data-sort="${listSort.by}"]`).focus();
  });
  seg.addEventListener('keydown', (e) => {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    const order = L.SORTS;
    const i = order.indexOf(listSort.by);
    const next = order[(i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1) + order.length) % order.length];
    setSort({ by: next, dir: listSort.dir });
    seg.querySelector(`[data-sort="${next}"]`).focus();
  });
  el('sort-dir').addEventListener('click', () => { setSort({ by: 'price', dir: listSort.dir === 'desc' ? 'asc' : 'desc' }); el('sort-dir').focus(); });
  el('collapse-all').addEventListener('click', () => { setAllCollapsed(el('collapse-all').dataset.all !== 'collapsed'); el('collapse-all').focus(); });
  el('tb-toggle').addEventListener('click', (e) => { e.stopPropagation(); UI.toggleBreakdown(); });
  document.addEventListener('click', (e) => { if (!el('tb-break').contains(e.target)) UI.closeBreakdown(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !el('tb-break').hidden) { UI.closeBreakdown(); el('tb-toggle').focus(); } });
}

// ---------- Save list / Load list (v0.1.5) ----------
function renderNudge() {
  if (state.items.length && !backupMeta.firstSeenAt) setMetaQuiet({ ...backupMeta, firstSeenAt: new Date().toISOString() });
  const text = Bk.nudgeText(backupMeta, state.items.length);
  el('save-nudge').hidden = !text;
  if (text) el('save-nudge-text').textContent = text;
}
function setMetaQuiet(next) { backupMeta = next; Bk.saveMeta(backupMeta); }
function setMeta(next) { setMetaQuiet(next); renderNudge(); }

function renderStoreStatus() {
  const warn = saveWarned;
  el('store-status').classList.toggle('warn', warn);
  el('store-status-title').textContent = warn ? 'This browser isn\'t saving your list' : 'Kept in this browser only';
  el('store-status-saved').textContent = warn ? 'Back up to keep a copy.' : Bk.savedLine(backupMeta, state.items.length, Date.now(), (favs.recipes ?? []).length);
  el('storage-status').textContent = Bk.storageText(storagePersisted);
}

async function askPersist() {
  try {
    const sm = navigator.storage;
    if (!sm?.persisted) storagePersisted = null;
    else {
      storagePersisted = await sm.persisted();
      if (!storagePersisted && sm.persist && state.items.length) storagePersisted = await sm.persist();
    }
  } catch { storagePersisted = null; }
  renderStoreStatus();
}

async function saveListNow() {
  // v0.2.4 full backup: list, Favorites, saved recipes, stores and this device's settings (keys.js registry).
  // v0.2.6: imported recipes (shopsmartr:userRecipes:v1) ride along in the backup's userRecipes section.
  const userRecipes = Imp.loadUserRecipes();
  const photoLib = getLibrary(); await photoLib.load();   // v0.4.5: your own recipe photos ride along (base64 JPEG)
  const doc = Bk.makeBackup({ state, favs, shopStore: loadShopStore(), appVersion: VERSION, prefs: collectPrefs(), userRecipes, photos: await photoLib.exportAll(new Set(userRecipes.map((r) => r.id))) });
  const name = Bk.backupFilename(stamp());
  const json = Bk.backupJSON(doc);
  let shared = false;
  try {
    const file = new File([json], name, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: `${APP_NAME} backup` });
      shared = true;
    }
  } catch (err) {
    if (err?.name === 'AbortError') { UI.toast('Backup cancelled'); return null; }
  }
  if (!shared) UI.download(name, json, 'application/json');
  setMeta(Bk.markSaved(backupMeta));
  // L23: a file saved from this list shouldn't be merged back into it (it would double everything).
  Bk.saveMerged(Bk.recordSaveId(Bk.loadMerged(), doc.saveId, 'saved'));
  if (!storagePersisted) askPersist();
  UI.toast(`Backed up · ${name}`);
  return name;
}

/** Save list, guarded against a double tap or a second call while one is in flight (L29). */
const saveList = Bk.makeSaveGuard(saveListNow, { ms: 800, now: () => performance.now() });

let pendingLoad = null;
/** Copy of the list taken just before "Clear checked items" (v0.1.7), parallel to the Replace .bak. */
const CLEAR_BAK_KEY = 'shopsmartr:beforeClear:v1.bak';
function openLoadPicker() {
  const input = el('load-file');
  input.value = '';
  input.click();
}
async function onLoadFile(file) {
  if (!file) return;
  if (file.size > Bk.MAX_BACKUP_BYTES) { UI.toast(Bk.TOO_LARGE_PHOTOS); return; }   // L24: before reading it (parseBackup applies the 5 MB limit to everything but photos)
  let text = '';
  try { text = await file.text(); } catch { UI.toast(Bk.NOT_A_LIST); return; }
  const r = Bk.parseBackup(text);
  if (!r.ok) { UI.toast(r.error); return; }
  pendingLoad = { backup: r.backup, summary: r.summary };
  const sm = r.summary;
  const when = new Date(sm.createdAt);
  el('load-fname').textContent = file.name;
  el('load-fmeta').textContent = `Saved ${when.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} · ${when.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} · v${sm.appVersion}`;
  const pill = (t) => { const x = document.createElement('span'); x.textContent = t; return x; };
  const n = (k, one, v = sm[k]) => `${v} ${one}${v === 1 ? '' : 's'}`;
  el('load-stats').replaceChildren(...[n('items', 'item'), n('listStores', 'store'), `${sm.priced} priced`,
    sm.favorites ? (sm.favorites === 1 ? '1 favorite' : `${sm.favorites} Favorites`) : '', sm.recipes ? n('recipes', 'saved recipe') : '', sm.userRecipes ? n('userRecipes', 'imported recipe') : '', sm.photos ? n('photos', 'photo') : '', sm.meals ? n('meals', 'meal') : '',
    sm.settings ? n('settings', 'setting') : '',
    sm.dropped ? `${sm.dropped} unreadable skipped` : '',
    sm.duplicates ? `${sm.duplicates} duplicate${sm.duplicates === 1 ? '' : 's'} skipped` : ''].filter(Boolean).map(pill));
  const cur = state.items.length;
  const fi = n('items', 'item');
  el('load-fs').hidden = cur === 0;
  el('load-legend').textContent = `What should happen to your current ${cur} item${cur === 1 ? '' : 's'}?`;
  el('load-merge-d').textContent = Bk.mergeText(sm);
  const d = el('load-replace-d');
  const b = document.createElement('b'); b.textContent = `Removes your ${cur} current item${cur === 1 ? '' : 's'}`;
  d.replaceChildren(b, `, then loads the file's ${sm.items}. ${Bk.replaceText(sm)}`);
  el('load-form').elements.mode.value = 'merge';
  pendingLoad.empty = cur === 0;
  pendingLoad.fileItems = fi;
  pendingLoad.repeat = cur === 0 ? null : Bk.repeatMergeText(Bk.loadMerged(), r.backup.saveId);
  syncLoadChoice();
  el('load-sheet').showModal();
  el('load-confirm').focus();
}
function syncLoadChoice() {
  const mode = el('load-form').elements.mode.value;
  for (const c of el('load-form').querySelectorAll('.opt-card')) c.classList.toggle('on', c.dataset.opt === mode);
  const sheet = el('load-sheet');
  sheet.classList.toggle('replace', mode === 'replace');
  const btn = el('load-confirm');
  btn.textContent = pendingLoad?.empty ? `Load ${pendingLoad.fileItems}` : mode === 'replace' ? 'Replace my list' : `Merge ${pendingLoad?.fileItems ?? ''}`;
  btn.classList.toggle('btn-danger', mode === 'replace' && !pendingLoad?.empty);
  btn.classList.toggle('btn-primary', !(mode === 'replace' && !pendingLoad?.empty));
  // L23: merging the same file again is skipped; Replace is still allowed.
  const rep = pendingLoad?.repeat;
  if (rep && mode === 'merge') UI.setStatus(el('load-status'), `${rep}. Merging it again would add its quantities twice, so Merge will skip it. Choose Replace to load it instead.`, 'error');
  else UI.setStatus(el('load-status'), '');
}
function applyLoad(mode) {
  if (!pendingLoad) return;
  if (pendingLoad.empty) mode = 'merge';
  if (mode === 'merge' && pendingLoad.repeat) {
    const msg = `${pendingLoad.repeat}. Nothing changed.`;
    pendingLoad = null;
    el('load-sheet').close();
    UI.toast(msg);
    return;
  }
  const saveId = pendingLoad.backup.saveId;
  const wasEmpty = Boolean(pendingLoad.empty);
  const before = { state, favs, shopStore: loadShopStore(), listSort, prefs: collectPrefs(), userRecipes: Imp.loadUserRecipes() };
  const prefSnap = snapshotPrefs();
  const photoSnap = getLibrary().snapshot();
  if (mode === 'replace') {
    try {
      localStorage.setItem(Bk.PRE_LOAD_BAK_KEY, JSON.stringify({ savedAt: new Date().toISOString(), list: localStorage.getItem(STORAGE_KEY), favorites: localStorage.getItem(F.FAVORITES_KEY) }));
    } catch {
      UI.setStatus(el('load-status'), 'Couldn\'t keep a copy of your current list on this device, so nothing was replaced. Try Merge, or back up first.', 'error');
      return;
    }
  }
  const res = Bk.applyBackup(before, pendingLoad.backup, mode);
  pendingLoad = null;
  const mergedBefore = Bk.loadMerged();
  // L23/L27: remember this file (merged or replaced) so merging it again is refused; Undo forgets it.
  Bk.saveMerged(Bk.recordSaveId(mergedBefore, saveId, mode === 'replace' ? 'replaced' : 'merged'));
  el('load-sheet').close();
  const restore = (x) => {
    // v0.2.6: imported recipes first, so saved-recipe cards that point at them resolve
    if (x.userRecipes) { Imp.saveUserRecipes(x.userRecipes); rxApi?.reloadUser?.(); }
    commitFavs(x.favs);
    if (x.shopStore) {
      saveShopStore(x.shopStore);
      if (feed) { shop.store = C.pickStore(feed.catalog, x.shopStore) ?? shop.store; el('shop-store').value = shop.store; renderShop(); }
    }
    commit(x.state);
  };
  restore(res);
  // v0.4.5: recipe photos. Replace with a photos section swaps this device's; Merge only adds ids it has none for; an old file leaves them.
  if (res.photoMode !== 'keep') getLibrary().load().then(() => getLibrary().importAll(res.photos, res.photoMode)).then(() => rxApi?.reloadPhotos?.());
  else rxApi?.reloadPhotos?.();
  // v0.2.4: settings from the file (Replace: all of them; Merge: only ones this device didn't have).
  const wrote = writePrefs(res.prefs ?? {});
  if (wrote.length) applyPrefsLive();
  const undo = () => { restore(before); Bk.saveMerged(mergedBefore); getLibrary().reset(photoSnap).then(() => rxApi?.reloadPhotos?.()); if (wrote.length) { restorePrefs(prefSnap); applyPrefsLive(); } };
  if (mode === 'replace' || wasEmpty) UI.toast(Bk.restoreToast('replace', mode === 'replace' ? res : { ...res, rxOut: 0 }, wrote.length), undo, 10000);
  else UI.toast(Bk.restoreToast('merge', res, wrote.length), undo);
}
/** Raw values of every settings key, to put back exactly on Undo. */
function snapshotPrefs() {
  const out = {};
  for (const e of PREF_ENTRIES) { try { out[e.key] = localStorage.getItem(e.key); } catch { out[e.key] = null; } }
  return out;
}
function restorePrefs(snap) {
  for (const [k, v] of Object.entries(snap)) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* blocked */ } }
}
/** Re-reads restored settings into the running app. */
function applyPrefsLive() {
  listSort = loadListSort();
  setTheme(Th.loadTheme(), Th.loadMode());
  setAppIcon(Icon.loadAppIcon(), { save: false });
  rxApi?.reloadPrefs?.();
  renderListScreen();
}

function bindSaveLoad() {
  el('save-nudge-save').addEventListener('click', saveList);
  el('save-nudge-hide').addEventListener('click', () => { setMeta(Bk.hideNudge(backupMeta)); el('list-title').focus(); });
  el('load-file').addEventListener('change', (e) => {
    const f = e.currentTarget.files?.[0];
    e.currentTarget.value = '';   // picking the same file again still fires a change
    onLoadFile(f);
  });
  el('load-form').addEventListener('change', syncLoadChoice);
  el('load-form').addEventListener('submit', (e) => {
    e.preventDefault();   // Enter on a radio doesn't confirm; only the button does
    if (e.submitter?.value !== 'ok') return;
    applyLoad(e.currentTarget.elements.mode.value);
  });
  el('load-sheet').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  el('load-sheet').addEventListener('close', () => { pendingLoad = null; });
  askPersist();
}


// ---------- Favorite stars (v0.1.7): Shop results and list rows ----------
const favKeys = () => new Set(favs.items.map(F.favKey));
/** Favorite identity source for a catalog result: name and its store (directory id or chain-store). The unit is not identity (L30). */
function catalogFavSource(it) {
  const f = C.pricedFields(feed.catalog, it, data.byId);
  return { name: it.name, qty: null, unit: '', storeId: f.storeId, priced: f.priced };
}
function starFor(x) {
  return { key: F.favKey(x), on: F.isFavorite(favs, x), onStar: (btn) => toggleStar(x, btn) };
}
async function toggleStar(x, btn) {
  if (!F.isFavorite(favs, x)) {
    commitFavs(F.starFavorite(favs, x));
    UI.toast(`Added ${x.name} to Favorites`);
    btn.focus({ preventScroll: true });
    return;
  }
  const choice = await confirmDialog({
    title: `Remove ${x.name} from Favorites?`,
    body: [state.items.some((i) => F.favKey(i) === F.favKey(x)) ? 'It stays on your list. You can star it again any time.' : 'You can star it again any time.'],
    actions: [{ label: 'Cancel', value: 'cancel', kind: 'secondary' }, { label: 'Remove', value: 'remove', kind: 'danger' }],
    initial: 'cancel',
    returnFocus: btn,
  });
  if (choice !== 'remove') return;
  const before = favs;
  commitFavs(F.unstarFavorite(favs, x));
  UI.toast(`Removed ${x.name} from Favorites`, () => commitFavs(before));
}

// ---------- Confirm dialog (v0.1.7): focus trapped, Esc = Cancel, focus returns to the opener ----------
let confirmResolve = null;
const BACKDROP_GRACE_MS = 300;
/**
 * actions: [{ label, value, kind: 'primary'|'secondary'|'danger' }]. Resolves with the chosen value,
 * or 'cancel' (Esc, backdrop, Cancel). returnFocus gets focus back when it closes.
 */
function confirmDialog({ title, body = [], actions, initial, returnFocus, status = '', armMs = 0 }) {
  const dlg = el('confirm-dlg');
  // armMs (L29): a dialog reopened under the finger ignores taps for a moment, so a double tap
  // on a button doesn't also press the same button of the reopened dialog.
  const armedAt = performance.now() + armMs;
  dlg.dataset.armed = armMs ? 'false' : 'true';
  if (armMs) setTimeout(() => { dlg.dataset.armed = 'true'; }, armMs);
  el('confirm-title').textContent = title;
  el('confirm-body').replaceChildren(...body.map((t) => { const p = document.createElement('p'); if (typeof t === 'string') p.textContent = t; else p.append(...t); return p; }));
  UI.setStatus(el('confirm-status'), status);
  const row = el('confirm-actions');
  row.classList.toggle('three', actions.length > 2);
  row.replaceChildren(...actions.map((a) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `btn btn-${a.kind}`;
    b.dataset.value = a.value;
    b.textContent = a.label;
    b.addEventListener('click', () => { if (performance.now() >= armedAt) finish(a.value); });
    return b;
  }));
  const finish = (v) => {
    if (!confirmResolve) return;
    const r = confirmResolve; confirmResolve = null;
    if (dlg.open) dlg.close();
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    r(v);
  };
  return new Promise((resolve) => {
    confirmResolve = resolve;
    dlg._finish = finish;
    dlg._openedAt = performance.now();
    dlg.showModal();
    (row.querySelector(`[data-value="${initial}"]`) ?? row.querySelector('button')).focus();
  });
}
function bindConfirm() {
  const dlg = el('confirm-dlg');
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); dlg._finish?.('cancel'); });   // Esc = Cancel
  // Backdrop. L32: ignored while the dialog is not armed and for BACKDROP_GRACE_MS after it opens,
  // so the second click of a desktop double-click (the reopened dialog is still sliding in) can't close it.
  dlg.addEventListener('click', (e) => {
    if (e.target !== dlg) return;
    if (dlg.dataset.armed === 'false' || performance.now() - (dlg._openedAt ?? 0) < BACKDROP_GRACE_MS) return;
    dlg._finish?.('cancel');
  });
  // A late 'close' from the previous round must not cancel a dialog that was opened again since.
  dlg.addEventListener('close', () => { if (!dlg.open) dlg._finish?.('cancel'); });
  dlg.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const f = [...dlg.querySelectorAll('button:not([disabled])')].filter((b) => b.offsetParent);
    if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
  });
  el('confirm-form').addEventListener('submit', (e) => e.preventDefault());
}

// ---------- List actions: Check all (new in v0.1.7) beside the existing Uncheck all / Clear checked ----------
function setAllChecked(on) {
  const snap = L.checkedSnapshot(state);
  const n = state.items.filter((i) => i.checked !== on).length;
  if (!n) { UI.toast(on ? 'Everything is already checked' : 'Nothing is checked'); return; }
  commit(on ? L.checkAll(state) : L.uncheckAll(state));
  UI.toast(`${on ? 'Checked' : 'Unchecked'} ${n} item${n === 1 ? '' : 's'}`, () => commit(L.restoreChecked(state, snap)));
}
/**
 * The existing "Clear checked items" action (v0.1.6 and earlier: no confirm, Undo toast).
 * v0.1.7: confirm first with "Save list first" (runs Save list, then comes back here), Cancel and
 * a destructive Clear; keeps a .bak copy; the existing Undo toast is unchanged. Favorites untouched.
 */
async function clearCheckedFlow(opener) {
  let status = '';
  for (;;) {
    const n = state.items.filter((i) => i.checked).length;
    if (!n) { UI.toast('No checked items'); return; }
    const choice = await confirmDialog({
      title: `Clear ${n} checked item${n === 1 ? '' : 's'} from your list?`,
      body: ['This can\'t be undone after you leave the page. Back up first to keep a copy as a file.', 'Favorites, meals and your stores are not changed.'],
      actions: [{ label: 'Back up first', value: 'save', kind: 'primary' }, { label: 'Cancel', value: 'cancel', kind: 'secondary' }, { label: 'Clear', value: 'clear', kind: 'danger' }],
      initial: 'save',
      returnFocus: opener,
      status,
      armMs: status ? 600 : 0,   // reopened right after Save list first (L29)
    });
    if (choice === 'save') { const name = await saveList(); status = name ? `Saved ${name}. You can clear the checked items now.` : ''; continue; }
    if (choice !== 'clear') return;
    try {
      localStorage.setItem(CLEAR_BAK_KEY, JSON.stringify({ savedAt: new Date().toISOString(), list: localStorage.getItem(STORAGE_KEY) }));
    } catch {
      UI.toast('Couldn\'t keep a copy of your list on this device, so nothing was cleared. Back up first.');
      return;
    }
    const before = state.items;
    commit(L.clearChecked(state));
    UI.toast(`Cleared ${n} checked item${n === 1 ? '' : 's'}`, () => commit({ ...state, items: before }));
    return;
  }
}
/** Menu state: Check all / Uncheck all / Clear checked items are disabled when they'd do nothing. */
function syncListActions() {
  const items = state.items;
  const any = items.length > 0;
  const done = items.filter((i) => i.checked).length;
  const set = (action, show, enabled = true) => {
    const b = menu().querySelector(`[data-action="${action}"]`);
    b.hidden = !show;
    if (enabled) b.removeAttribute('aria-disabled'); else b.setAttribute('aria-disabled', 'true');
  };
  set('checkall', true, any && done < items.length);
  set('uncheck', true, done > 0);
  set('clear', true, done > 0);
}

// ---------- Weekly ads (button on Shop) ----------
let adsOpener = null;
function openAds(anchor = el('ads-btn')) {
  const d = el('ads-sheet'); const b = anchor?.isConnected && anchor.offsetParent ? anchor : null;
  if (d.open) return;
  adsOpener = b;
  const pop = window.matchMedia('(min-width: 1024px)').matches;
  d.classList.toggle('pop', pop);
  d.showModal();
  if (pop && b) {
    const r = b.getBoundingClientRect();
    const w = d.offsetWidth; const hgt = d.offsetHeight;
    d.style.left = `${Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))}px`;
    d.style.top = `${Math.max(8, Math.min(r.bottom + 6, window.innerHeight - hgt - 8))}px`;
  } else { d.style.left = ''; d.style.top = ''; }
  el('ads-btn').setAttribute('aria-expanded', String(b === el('ads-btn')));
  d.querySelector('.go, a, button')?.focus();
}
/** v0.2.3: remember how the user is interacting so a tap never leaves a focus ring (see style.css). */
function bindInputModality() {
  const root = document.documentElement;
  const set = (m) => { if (root.dataset.input !== m) root.dataset.input = m; };
  window.addEventListener('pointerdown', () => set('pointer'), true);
  window.addEventListener('keydown', (e) => { if (!e.metaKey && !e.ctrlKey && !e.altKey) set('key'); }, true);
}
function bindAds() {
  const d = el('ads-sheet'); const b = el('ads-btn');
  b.addEventListener('click', () => openAds(b));
  // Outside / backdrop click closes (a click inside the panel's own box doesn't).
  d.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) { d.close(); return; }
    const r = d.getBoundingClientRect();
    if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close();
  });
  d.addEventListener('close', () => { b.setAttribute('aria-expanded', 'false'); const o = adsOpener; adsOpener = null; if (o?.isConnected && o.offsetParent) o.focus({ preventScroll: true }); });
  window.addEventListener('resize', () => { if (d.open) d.close(); });
}

function renderAds() {
  const mine = withDistance(shownPicks());
  const rows = mine.length
    ? mine.map((s) => ({
      chain: s.chain, name: s.name, url: data.chains[s.chain].weeklyAd.url, label: data.chains[s.chain].weeklyAd.label,
      meta: [Number.isFinite(s.distanceMi) ? `${s.distanceMi.toFixed(1)} mi` : '', s.address].filter(Boolean).join(' · '),
    }))
    : shownChains().filter((c) => data.chains[c]).map((c) => ({ chain: c, name: data.chains[c].name, url: data.chains[c].weeklyAd.url, label: data.chains[c].weeklyAd.label, meta: data.chains[c].weeklyAd.label }));
  UI.renderAdRows(rows);
}

function onPickStore(id, picked) {
  const ids = picked ? [...state.selectedStoreIds, id] : state.selectedStoreIds.filter((x) => x !== id);
  commit(L.setSelectedStores(state, ids));
}

function radiusValue() {
  return Number(document.querySelector('#radius input:checked')?.value ?? 10);
}

function runSearch({ quiet = false } = {}) {
  const status = el('find-status');
  const zip = normalizeZip(el('zip').value);
  const radiusMi = radiusValue();
  if (!zip) {
    if (quiet) return;
    nearby = [];
    UI.setStatus(status, 'Enter a 5-digit zip code.', 'error');
    commit({ ...state, zip: '' });
    return;
  }
  const o = lookupZip(zip, data.zips);
  if (!o) {
    nearby = [];
    UI.setStatus(status, `Zip ${zip} isn't in ${APP_NAME}'s Western NY list yet.`, 'error');
  } else {
    nearby = storesNear(shownStores(data.stores), o, radiusMi);
    const n = nearby.length;
    UI.setStatus(status, n ? `${n} store${n === 1 ? '' : 's'} within ${radiusMi} mi of ${zip}. Tick the ones you shop at.`
      : `No stores within ${radiusMi} mi of ${zip}. Try a larger distance.`, n ? '' : 'error');
  }
  commit({ ...state, zip, radiusMi });
}

// ---------- Add / edit sheet ----------
let editingId = null;
function openSheet(id = null) {
  const form = el('item-form');
  const it = id ? state.items.find((i) => i.id === id) : null;
  editingId = it ? it.id : null;
  el('sheet-title').textContent = it ? 'Edit item' : 'Add item';
  el('sheet-submit').textContent = it ? 'Save' : 'Add to list';
  form.elements.name.value = it?.name ?? '';
  form.elements.qty.value = it ? (it.qty ?? '') : 1;
  form.elements.unit.value = it && L.UNITS.includes(it.unit) ? it.unit : '';
  form.elements.notes.value = it?.notes ?? '';
  const storeOpts = [{ value: '', label: 'Any' }, ...pickerStores(it?.storeId).map((s) => ({ value: s.id, label: s.name, chain: s.chain }))];
  const current = it ? it.storeId : '';
  UI.renderRadioChips(el('f-stores'), 'storeId', storeOpts, current, () => {});
  UI.setStatus(el('sheet-status'), '');
  el('item-sheet').showModal();
  form.elements.name.focus();
}

function sheetValues(form) {
  const f = new FormData(form);
  return { name: f.get('name'), qty: f.get('qty'), unit: f.get('unit'), storeId: f.get('storeId') ?? '', notes: f.get('notes') };
}

function removeWithUndo(id) {
  const idx = state.items.findIndex((i) => i.id === id);
  if (idx < 0) return;
  const it = state.items[idx];
  commit(L.removeItem(state, id));
  UI.toast(`Removed ${it.name}`, () => {
    if (state.items.some((i) => i.id === id)) return;
    const items = [...state.items];
    items.splice(Math.min(idx, items.length), 0, it);
    commit({ ...state, items });
  });
}

// ---------- Export menu ----------
const menu = () => el('export-menu');
/** Menu rows that are showing (List-only rows are hidden by CSS on other tabs, Export rows when folded). */
const menuItems = () => [...menu().querySelectorAll('.mi')].filter((x) => !x.hidden && x.offsetParent);
function openMenu(btn) {
  const m = menu();
  // v0.4.5: love notes are a setting ("Steve's Wife?", off on a new install). Off: no note line, and no note is picked.
  const loveOn = loveNotesOn();
  el('love-box').hidden = !loveOn;
  if (loveOn) el('love-text').textContent = nextNote(NOTES); else el('love-text').textContent = '';
  syncListActions();
  m.hidden = false;
  const r = btn.getBoundingClientRect();
  const w = m.offsetWidth;
  if (btn.closest('.side-nav')) {   // desktop: the side-nav More opens it beside the nav
    m.style.removeProperty('max-height');
    const hh2 = Math.min(m.offsetHeight, window.innerHeight - 16);
    if (m.offsetHeight > hh2) m.style.setProperty('max-height', `${hh2}px`);
    m.style.setProperty('left', `${Math.round(r.right + 8)}px`);
    m.style.setProperty('top', `${Math.round(Math.max(8, Math.min(r.top - 40, window.innerHeight - hh2 - 8)))}px`);
    document.querySelectorAll('[data-menu-toggle]').forEach((b) => b.setAttribute('aria-expanded', String(b === btn)));
    menuItems()[0]?.focus();
    return;
  }
  // v0.2.0: keep the whole menu on screen (it grew a row): shift it up, and scroll it only if it
  // is taller than the window.
  m.style.removeProperty('max-height');
  const hgt = Math.min(m.offsetHeight, window.innerHeight - 16);
  if (m.offsetHeight > hgt) m.style.setProperty('max-height', `${hgt}px`);
  m.style.setProperty('top', `${Math.round(Math.max(8, Math.min(r.bottom + 6, window.innerHeight - hgt - 8)))}px`);
  m.style.setProperty('left', `${Math.round(Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)))}px`);
  document.querySelectorAll('[data-menu-toggle]').forEach((b) => b.setAttribute('aria-expanded', String(b === btn)));
  menuItems()[0]?.focus();
}
function closeMenu(focusBack = false) {
  if (menu().hidden) return;
  menu().hidden = true;
  const opener = document.querySelector('[data-menu-toggle][aria-expanded="true"]');
  document.querySelectorAll('[data-menu-toggle]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
  if (focusBack && opener) opener.focus();
}

const stamp = () => localDateStamp();
const asText = () => toText(state.items, data.byId, { date: stamp(), favorites: favs, sort: listSort, order: state.selectedStoreIds });

async function menuAction(action) {
  const opener = document.querySelector('[data-menu-toggle][aria-expanded="true"]');
  closeMenu();
  if (action === 'backup') openBackup(opener);
  else if (action === 'settings') openSettings(opener);
  else if (action === 'checkall') setAllChecked(true);
  else if (action === 'uncheck') setAllChecked(false);
  else if (action === 'clear') clearCheckedFlow(opener);
  else if (action === 'about') openAbout(opener);
  else if (action === 'ads') openAds(opener);
  else if (action === 'sharelist') openShare(opener);
}

// ---------- Theme (v0.2.5) ----------
let themeOpener = null;
/** Applies a theme + mode now (no saving here: pick handlers save only what changed, so a backup merge can fill the rest). */
function setTheme(id, mode) {
  const t = Th.cleanTheme(id); const m = Th.cleanMode(mode);
  Th.applyTheme(t, m, { version: VERSION });
  el('theme-sub').textContent = Th.themeName(t);
  syncThemeSheet();
  return t;
}
function themeCard(t) {
  const lab = document.createElement('label');
  lab.className = 'theme-opt';
  lab.dataset.themeId = t.id;
  lab.innerHTML = '<input type="radio" name="theme"><span class="pv" aria-hidden="true"><span class="bar">Aa<i></i></span><span class="card"><s></s><u></u><em></em></span><span class="tab-pv"></span><span class="btn-pv"></span></span><span class="t"><b></b><small></small></span><svg class="tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  lab.querySelector('input').value = t.id;
  lab.querySelector('b').textContent = t.name;
  lab.querySelector('small').textContent = t.desc;
  return lab;
}
/** Checked states + mini previews (drawn in the mode in effect). */
function syncThemeSheet() {
  const list = el('theme-list');
  if (!list.querySelector('.theme-opt')) list.append(...Th.THEMES.map(themeCard));
  const cur = Th.loadTheme(); const mode = Th.loadMode(); const eff = Th.effectiveMode(mode);
  for (const lab of list.querySelectorAll('.theme-opt')) {
    const css = Th.previewStyle(lab.dataset.themeId, eff);
    if (lab.getAttribute('style') !== css) lab.setAttribute('style', css);
    lab.querySelector('input').checked = lab.dataset.themeId === cur;
  }
  for (const r of el('mode-seg').querySelectorAll('input')) r.checked = r.value === mode;
}
function openThemeSheet(opener = null) {
  themeOpener = opener;
  // Previews show each theme's name in its own heading face: tiny subsets (~20 KB for all five), loaded once here.
  if (!document.getElementById('pv-fonts')) {
    const st = document.createElement('style'); st.id = 'pv-fonts'; st.textContent = Th.previewFontCSS(); document.head.append(st);
  }
  syncThemeSheet();
  el('theme-sheet').showModal();
  (el('theme-list').querySelector('input:checked') ?? el('theme-list').querySelector('input')).focus();
}
function bindThemeSheet() {
  el('theme-list').addEventListener('change', (e) => {
    const r = e.target.closest('input[name="theme"]');
    if (!r) return;
    Th.saveTheme(r.value);
    setTheme(r.value, Th.loadMode());
  });
  el('mode-seg').addEventListener('change', (e) => {
    const r = e.target.closest('input[name="mode"]');
    if (!r) return;
    Th.saveMode(r.value);
    setTheme(Th.loadTheme(), r.value);
  });
  // Auto follows the OS: the CSS switches by itself; the previews are redrawn for the new mode.
  try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => syncThemeSheet()); } catch { /* old browser */ }
  el('theme-sheet').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  el('theme-sheet').addEventListener('close', () => { if (themeOpener?.isConnected && themeOpener.offsetParent) themeOpener.focus({ preventScroll: true }); themeOpener = null; });
}

// ---------- App icon (v0.2.4) ----------
let iconOpener = null;
function setAppIcon(id, { save = true } = {}) {
  const clean = Icon.cleanAppIcon(id);
  Icon.applyAppIcon(clean);
  if (save) Icon.saveAppIcon(clean);
  el('appicon-sub').textContent = Icon.appIconName(clean);
  for (const r of el('icon-grid').querySelectorAll('input')) r.checked = r.value === clean;
  return clean;
}
function renderIconGrid() {
  const grid = el('icon-grid');
  const cur = Icon.loadAppIcon();
  grid.replaceChildren(...Icon.APP_ICONS.map(([id, name, sub]) => {
    const lab = document.createElement('label');
    lab.className = 'icon-opt';
    lab.innerHTML = `<input type="radio" name="appicon"><img alt="" width="64" height="64"><span class="nm"></span><span class="ok" aria-hidden="true"><svg class="icon icon-16"><use href="#i-check"/></svg></span>`;
    const input = lab.querySelector('input'); input.value = id; input.checked = id === cur;
    lab.querySelector('img').src = `${Icon.iconDir(id)}icon-64.png`;
    const nm = lab.querySelector('.nm'); nm.textContent = name;
    const sm = document.createElement('small'); sm.textContent = sub; nm.append(sm);
    return lab;
  }));
}
function openIconSheet(opener = null) {
  iconOpener = opener;
  renderIconGrid();
  el('icon-sheet').showModal();
  (el('icon-grid').querySelector('input:checked') ?? el('icon-grid').querySelector('input')).focus();
}
function bindIconSheet() {
  el('icon-grid').addEventListener('change', (e) => {
    const r = e.target.closest('input[name="appicon"]');
    if (!r) return;
    const id = setAppIcon(r.value);
    UI.toast(`App icon: ${Icon.appIconName(id)}. Your home-screen icon changes only if you add the app again.`);
  });
  el('icon-sheet').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  el('icon-sheet').addEventListener('close', () => { if (iconOpener?.isConnected && iconOpener.offsetParent) iconOpener.focus({ preventScroll: true }); iconOpener = null; });
  document.querySelectorAll('[data-backup-now]').forEach((b) => b.addEventListener('click', () => saveList()));
}

// ---------- About (v0.2.4) ----------
let aboutOpener = null;
function openAbout(opener = null) {
  aboutOpener = opener;
  UI.setStatus(el('about-copy-status'), '');
  // Installed home-screen app: links leave the app and open in Safari.
  const standalone = isStandalone();
  el('about-sheet').dataset.standalone = String(standalone);
  for (const a of el('about-sheet').querySelectorAll('a[href^="http"]')) { a.target = '_blank'; a.rel = 'noopener'; }
  el('about-sheet').showModal();
  el('about-copy').focus();
}
/** Copies text: Clipboard API, else select the read-only field and use the old copy command. */
async function copyText(text, input) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall back */ }
  try {
    input.focus(); input.select(); input.setSelectionRange?.(0, text.length);
    return document.execCommand('copy');
  } catch { return false; }
}
/** v0.2.6: the bookmarklet always opens the live app (Safari and the home-screen app share its address). */
function bookmarklet() { return Imp.bookmarkletSource(LIVE_URL); }
function bindAbout() {
  const bm = el('about-bm');
  bm.setAttribute('href', bookmarklet());
  // Inside the app it's only for dragging to the bookmarks bar; a tap here does nothing (and a CSP would block it).
  bm.addEventListener('click', (e) => { e.preventDefault(); UI.setStatus(el('about-bm-status'), 'Drag it to your bookmarks bar, or use Copy bookmark code.'); });
  el('about-bm-copy').addEventListener('click', async () => {
    const code = el('about-bm-code');
    code.value = bookmarklet();
    code.hidden = false;
    const ok = await copyText(code.value, code);
    UI.setStatus(el('about-bm-status'), ok ? 'Bookmark code copied. Paste it as the bookmark\'s address.' : 'Couldn\'t copy. Select the code above and copy it.', ok ? '' : 'error');
    if (!ok) code.hidden = false;
  });
  el('about-copy').addEventListener('click', async () => {
    const ok = await copyText(LIVE_URL, el('about-url'));
    UI.setStatus(el('about-copy-status'), ok ? 'Link copied.' : 'Couldn\'t copy. Press and hold the link to copy it.', ok ? '' : 'error');
    if (ok) UI.toast('Link copied');
  });
  el('about-url').addEventListener('focus', (e) => e.currentTarget.select());
  el('about-sheet').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  el('about-sheet').addEventListener('close', () => { if (aboutOpener?.isConnected && aboutOpener.offsetParent) aboutOpener.focus({ preventScroll: true }); aboutOpener = null; });
}

// ---------- Backup & restore (v0.4.5): one sheet, one file with everything ----------
let backupOpener = null;
/** "About 1.2 MB" for the file Back up everything would write, with its photo count (computed from the stored sizes). */
async function estimateBackup() {
  const out = el('backup-size');
  out.textContent = 'Working out the size…';
  try {
    const lib = getLibrary(); await lib.load();
    const userRecipes = Imp.loadUserRecipes(); const ids = new Set(userRecipes.map((r) => r.id));
    const base = Bk.backupJSON(Bk.makeBackup({ state, favs, shopStore: loadShopStore(), appVersion: VERSION, prefs: collectPrefs(), userRecipes })).length;
    const sizes = lib.ids().filter((id) => ids.has(id)).map((id) => lib.blob(id).size);
    out.textContent = `Backup size: about ${formatBytes(base + photoBackupBytes(sizes))}${sizes.length ? `, including ${sizes.length} recipe ${sizes.length === 1 ? 'photo' : 'photos'}` : ''}.`;
  } catch { out.textContent = ''; }
}
function openBackup(opener = null) {
  backupOpener = opener;
  renderStoreStatus();
  estimateBackup();
  el('backup-sheet').showModal();
  el('backup-sheet').querySelector('[data-bk="save"]').focus();
}
function bindBackup() {
  const sh = el('backup-sheet');
  sh.addEventListener('click', async (e) => {
    if (e.target === sh) { sh.close(); return; }
    const b = e.target.closest('[data-bk]');
    if (!b) return;
    if (b.dataset.bk === 'save') { sh.close(); await saveList(); }
    else if (b.dataset.bk === 'load') { sh.close(); openLoadPicker(); }   // the picker must open from this tap; Merge / Replace follows
  });
  sh.addEventListener('close', () => { if (backupOpener?.isConnected && backupOpener.offsetParent) backupOpener.focus({ preventScroll: true }); backupOpener = null; });
}

// ---------- Settings (v0.4.5): Theme, App icon, Household size and "Steve's Wife?" in one sheet ----------
let settingsOpener = null;
function syncSettings() {
  const hh = rxApi?.servings() ?? 3;
  el('household-sub').textContent = `${hh} ${hh === 1 ? 'person' : 'people'}`;
  el('love-notes-check').checked = loveNotesOn();
}
function openSettings(opener = null) {
  settingsOpener = opener;
  syncSettings();
  el('settings-sheet').showModal();
  el('settings-sheet').querySelector('[data-set]').focus();
}
function bindSettings() {
  const sh = el('settings-sheet');
  sh.addEventListener('click', (e) => {
    if (e.target === sh) { sh.close(); return; }
    const b = e.target.closest('[data-set]');
    if (!b) return;
    if (b.dataset.set === 'theme') openThemeSheet(b);
    else if (b.dataset.set === 'appicon') openIconSheet(b);
    else if (b.dataset.set === 'household') openHousehold(b);
  });
  // checked = love notes on. Hiding only: the saved rotation is never deleted.
  el('love-notes-check').addEventListener('change', (e) => { setLoveNotes(e.target.checked); });
  sh.addEventListener('close', () => { if (settingsOpener?.isConnected && settingsOpener.offsetParent) settingsOpener.focus({ preventScroll: true }); settingsOpener = null; });
}

// ---------- Household size (v0.2.0) ----------
let hhValue = 3;
let hhOpener = null;
function openHousehold(opener = null) {
  hhOpener = opener;
  hhValue = rxApi?.servings() ?? 3;
  el('household-val').textContent = String(hhValue);
  el('household-sheet').showModal();
  el('household-form').querySelector('[type="submit"]').focus();
}
function bindHousehold() {
  const form = el('household-form');
  form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-hh]');
    if (!b) return;
    hhValue = Math.max(1, Math.min(24, hhValue + Number(b.dataset.hh)));
    el('household-val').textContent = String(hhValue);
    for (const x of form.querySelectorAll('[data-hh]')) x.setAttribute('aria-disabled', String((x.dataset.hh === '-1' && hhValue <= 1) || (x.dataset.hh === '1' && hhValue >= 24)));
  });
  form.addEventListener('submit', (e) => {
    if (e.submitter?.value !== 'save') return;
    rxApi?.setServings(hhValue);
    UI.toast(`Recipes now open for ${hhValue} serving${hhValue === 1 ? '' : 's'}`);
  });
  el('household-sheet').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  el('household-sheet').addEventListener('close', () => { hhOpener?.focus?.(); hhOpener = null; });
}

// ---------- Routing ----------
function route() {
  if (SyncC.isPairHash(location.hash)) { takePairHash(); return; }   // v0.5.0: a Share list link opened in this app
  const hash = location.hash.slice(1);
  const want = MOVED[hash.split('/')[0]] ?? hash.split('/')[0];
  let screen = SCREENS.includes(want) ? want : (state.selectedStoreIds.length || state.items.length ? 'list' : 'stores');
  if (screen === 'shop' && feedAvailable === false) screen = 'list';
  UI.setScreen(screen);
  if (screen === 'recipes') rxApi?.show(hash.slice(want.length + 1));
  closeMenu();
  closeSuggest();
  abandonScan();   // M12: drop the camera when the hash route changes, not only when the sheet is closed
  // L49: an old #ads link opens the Weekly ads sheet over Shop (or the list when Shop is hidden),
  // then the address bar is rewritten to the screen shown, so bookmarks and reloads stop saying #ads.
  if (hash.split('/')[0] === 'ads') {
    requestAnimationFrame(() => { openAds(); history.replaceState(history.state, '', `${location.pathname}${location.search}#${screen}`); });
  }
}

function bind() {
  window.addEventListener('hashchange', route);
  el('find-form').addEventListener('submit', (e) => { e.preventDefault(); runSearch(); });
  el('zip').addEventListener('input', () => { if (normalizeZip(el('zip').value)) runSearch({ quiet: true }); });
  el('radius').addEventListener('change', () => runSearch({ quiet: true }));

  el('addbar').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    try {
      const next = L.addItem(state, { ...L.quickInput(form.elements.text.value, form.elements.qty.value, form.elements.unit.value), storeId: form.elements.storeId.value });
      expandFor(next.items[next.items.length - 1]);
      commit(next);
      form.elements.text.value = '';
      form.elements.qty.value = '';
      form.elements.unit.value = '';
      UI.setStatus(el('list-status'), '');
      form.elements.text.focus();
    } catch (err) { UI.setStatus(el('list-status'), err.message, 'error'); }
  });

  el('fab').addEventListener('click', () => openSheet());
  // Close buttons are type=button so Enter in a field submits (saves) instead of closing.
  document.querySelectorAll('dialog [data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
  el('notice-close').addEventListener('click', () => { el('notice').hidden = true; el('notice-text').replaceChildren(); });
  el('item-form').addEventListener('submit', (e) => {
    if (e.submitter?.value === 'cancel') return;
    e.preventDefault();
    const form = e.currentTarget;
    try {
      if (editingId) {
        commit(L.updateItem(state, editingId, sheetValues(form)));
        el('item-sheet').close();
      } else {
        // L20: same quick-add parse as the desktop bar ("2 lb apples" + Enter -> 2 lb of apples).
        const v = sheetValues(form);
        const next = L.addItem(state, { ...v, ...L.quickInput(v.name, v.qty, v.unit) });
        expandFor(next.items[next.items.length - 1]);
        commit(next);
        // Keep the sheet open for the next item (store choice is kept).
        form.elements.name.value = '';
        form.elements.qty.value = 1;
        form.elements.unit.value = '';
        form.elements.notes.value = '';
        UI.setStatus(el('sheet-status'), 'Added. Add another or close.');
        form.elements.name.focus();
      }
    } catch (err) { UI.setStatus(el('sheet-status'), err.message, 'error'); }
  });
  el('item-sheet').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  el('item-sheet').addEventListener('close', () => { editingId = null; });
  el('item-form').addEventListener('click', (e) => {
    const b = e.target.closest('[data-step]');
    if (!b) return;
    const q = el('f-qty');
    const v = Math.max(0, (Number(q.value) || 0) + Number(b.dataset.step));
    q.value = v || '';
  });

  document.querySelectorAll('[data-menu-toggle]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!menu().hidden && b.getAttribute('aria-expanded') === 'true') closeMenu(true); else openMenu(b);
  }));
  menu().addEventListener('click', (e) => {
    const mi = e.target.closest('[data-action]');
    if (!mi) return;
    if (mi.getAttribute('aria-disabled') === 'true') { e.stopPropagation(); return; }   // stays open; nothing to do
    menuAction(mi.dataset.action);
  });
  menu().addEventListener('keydown', (e) => {
    const items = menuItems();
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
    if (e.key === 'Tab') closeMenu();
  });
  document.addEventListener('click', (e) => { if (!menu().contains(e.target)) closeMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(true); });
}

// ---------- Encrypted price feed: Shop, item sheet, suggestions ----------
const PAGE = 50;
const DEBOUNCE_MS = 150;
let priceEnv = null;
let feedAvailable = null;   // null = still checking, then true/false
let pricesReadyResolve;
const pricesReady = new Promise((r) => { pricesReadyResolve = r; });   // settles after the first unlock attempt (cached or locked)
let feed = null;            // { catalog, index } while unlocked; only the key is cached, never the catalog
let feedSet = null;         // v0.3.0: { env, stores, primaryKey, base } from the manifest (stores: [] for a single-store feed)
let switching = false;      // a store switch is loading / running
let decoder = null;
const shop = { store: '', dept: '', q: '', offset: 0 };
const deptMemo = new Map();
const perf = {};
globalThis.__shopsmartrPerf = perf;

const debounce = (fn, ms) => { let t = 0; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

function timedDecode(env, key) {
  const t0 = performance.now();
  return decoder(env, key).then((res) => {
    Object.assign(perf, { ...res.ms, decodeTotal: performance.now() - t0, where: res.where, items: res.catalog.n });
    return res;
  });
}

function storeOptionLabel(s) {
  return s.name && s.name !== `${s.chain} #${s.storeId}` ? `${s.label} · ${s.name}` : s.label;
}

function showShop(result) {
  feed = result;
  deptMemo.clear();
  el('shop-locked').hidden = Boolean(result);
  el('shop-open').hidden = !result;
  closeSuggest();
  if (!result) return;
  const t0 = performance.now();
  const stores = C.priceStores(feed.catalog);
  shop.store = C.pickStore(feed.catalog, loadShopStore()) ?? '';
  // v0.3.0: with several store files the picker lists every store of the manifest; each switch loads that store's file.
  const offered = SW.offeredStores(feedSet, data.byId);
  el('shop-store').replaceChildren(...(offered.length
    ? offered.map((o) => { const op = new Option(`${C.storeLabel({ chain: o.key.split(':')[0], storeId: o.key.split(':')[1] })} · ${o.name}${o.pending ? ` (${SW.PENDING_HINT})` : ''}`, o.key); op.disabled = o.pending; return op; })
    : stores.map((st) => new Option(storeOptionLabel(st), st.key))));
  el('shop-store').value = shop.store;
  renderShopAt();
  const when = Date.parse(feed.catalog.asOf);
  el('shop-asof').textContent = Number.isFinite(when) ? `Prices as of ${new Date(when).toLocaleString()}.` : '';
  renderShop();
  perf.firstRender = performance.now() - t0;
  perf.readyAt = performance.now();
}

function storeDepts() {
  if (!deptMemo.has(shop.store)) deptMemo.set(shop.store, C.storeDepartments(feed.catalog, shop.store));
  return deptMemo.get(shop.store);
}

function renderShop({ keepScroll = true } = {}) {
  if (!feed) return;
  const t0 = performance.now();
  const { catalog: cat, index } = feed;
  const cur = C.priceStores(cat).find((st) => st.key === shop.store);
  const sub = el('shop-sub');
  sub.dataset.chain = cur?.chain ?? '';
  sub.lastElementChild.textContent = cur ? storeOptionLabel(cur) : 'No store prices';
  const depts = storeDepts();
  if (shop.dept && !depts.some((d) => d.name === shop.dept)) shop.dept = '';
  UI.renderDeptChips(el('shop-depts'), depts, shop.dept, (d) => { shop.dept = d; shop.offset = 0; renderShop(); });
  const q = shop.q.trim();
  const idle = !q && !shop.dept;
  el('shop-idle').hidden = !idle;
  const open = (i, btn) => openShopSheet(i, btn);
  if (idle) {
    const n = cur?.count ?? 0;
    el('shop-meta').textContent = `${n.toLocaleString('en-US')} items · ${depts.length} department${depts.length === 1 ? '' : 's'}`;
    el('shop-dept-grid').replaceChildren(...depts.map((d) => UI.deptCard(d, (name) => { shop.dept = name; shop.offset = 0; renderShop(); })));
    const sale = C.onSale(cat, index, shop.store, 6);
    el('shop-sale').hidden = sale.length === 0;
    el('shop-sale-list').replaceChildren(...sale.map((it) => UI.catRow(it, open, starFor(catalogFavSource(it)))));
    el('shop-results').hidden = true;
    el('shop-more').hidden = true;
    el('shop-empty').hidden = true;
    perf.lastRender = performance.now() - t0;
    return;
  }
  const r = C.search(cat, index, q, { store: shop.store, department: shop.dept, offset: shop.offset, limit: PAGE });
  const tSearch = performance.now() - t0;
  el('shop-results').hidden = r.total === 0;
  el('shop-results').replaceChildren(...r.items.map((it) => UI.catRow(it, open, starFor(catalogFavSource(it)))));
  const end = r.offset + r.items.length;
  const where = shop.dept ? ` in ${shop.dept}` : '';
  el('shop-meta').textContent = r.total === 0 ? ''
    : q && r.total <= PAGE ? `${r.total} result${r.total === 1 ? '' : 's'} for “${q}”${where}`
      : `Showing ${r.offset + 1}–${end} of ${r.total.toLocaleString('en-US')}${q ? ` for “${q}”` : ''}${where}`;
  const more = el('shop-more');
  const left = r.total - end;
  more.hidden = left <= 0 && r.offset === 0;
  more.textContent = left > 0 ? `Show more (${left.toLocaleString('en-US')})` : 'Back to the first results';
  more.dataset.next = left > 0 ? String(end) : '0';
  el('shop-empty').hidden = r.total > 0;
  if (r.total === 0) {
    el('shop-empty-title').textContent = q ? `No items match “${q}”` : 'No items here';
    el('shop-empty-add').textContent = `Add “${q}” without price`;
    el('shop-empty-add').hidden = !q;
    el('shop-empty-clear').hidden = !q;
  }
  if (!keepScroll) el('shop-open').scrollIntoView?.({ block: 'start' });
  perf.lastSearch = tSearch;
  perf.lastRender = performance.now() - t0;
}

let sheetItem = null;
let sheetQty = 1;
let sheetOpener = null;
function openShopSheet(idx, opener) {
  if (!feed) return;
  const it = C.getItem(feed.catalog, idx);
  sheetItem = it;
  sheetQty = 1;
  sheetOpener = opener ?? null;
  el('ci-title').textContent = it.name;
  el('ci-size').textContent = it.size ?? '';
  const price = el('ci-price');
  price.textContent = UI.itemPriceText(it);
  price.classList.toggle('price-sale', it.onSale);
  el('ci-sale').hidden = !it.onSale;
  el('ci-was').textContent = it.onSale && it.regularPrice ? L.priceText(C.regularEach(it), it.soldByWeight) : '';
  el('ci-unit').textContent = [it.soldByWeight ? `${it.unitPriceText ?? ''}, estimated for ${it.approxWeightLb ?? 1} lb` : it.unitPriceText].filter(Boolean).join('');
  el('ci-aisle').textContent = [it.aisle, it.department].filter(Boolean).join(' · ');
  el('ci-store').textContent = C.storeLabel(it);
  el('ci-qty').textContent = '1';
  el('shop-sheet').showModal();
  el('ci-add').focus();
}

/** Adds a catalog item; merges into an unchecked line for the same product from the same store. */
function addPriced(it, qty = 1, unit = '') {
  try { return addPricedOrThrow(it, qty, unit); } catch (err) { return err.message; }
}
function addPricedOrThrow(it, qty, unit) {
  const f = C.pricedFields(feed.catalog, it, data.byId);
  const u = L.normUnit(unit) || unit;
  const same = state.items.find((x) => !x.checked && x.priced && x.priced.sku === f.priced.sku && x.priced.chain === f.priced.chain
    && x.priced.storeNo === f.priced.storeNo && (L.normUnit(x.unit) || x.unit) === u);
  if (same) {
    const n = Math.min(L.MAX_QTY, Math.round(((same.qty ?? 1) + qty) * 1000) / 1000);
    commit(L.updateItem(state, same.id, { qty: n }));
    return `${it.name}: now ${L.formatQty({ qty: n, unit: same.unit })} on your list`;
  }
  const next = L.addItem(state, { name: it.name, qty, unit, storeId: f.storeId, priced: f.priced });
  expandFor(next.items[next.items.length - 1]);
  commit(next);
  return L.addedText(next.items[next.items.length - 1]);
}

/** v0.4.2: Recent scans for an empty add field, resolved against the open store file (gone codes are left out). */
function recentScans() { return feed ? Scan.recentItems(Scan.loadHistory(), feed.catalog, shop.store) : []; }

// ----- combobox suggestions (add bar + mobile add sheet), shared matcher -----
const combos = [];
function closeSuggest() { for (const c of combos) c.close(); }

function bindSuggest(input, box, { onPick, onCustom, recent = null }) {
  let items = [];
  let active = -1;
  let text = '';
  const opts = () => [...box.children];
  function close() {
    box.hidden = true;
    box.replaceChildren();
    items = [];
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }
  function setActive(i) {
    const o = opts();
    active = i;
    o.forEach((n, k) => n.setAttribute('aria-selected', String(k === i)));
    if (i >= 0) { input.setAttribute('aria-activedescendant', o[i].id); o[i].scrollIntoView?.({ block: 'nearest' }); } else input.removeAttribute('aria-activedescendant');
  }
  function update() {
    text = L.parseQuick(input.value).name.trim();
    if (!feed || document.activeElement !== input) { close(); return; }
    if (recent && !input.value.trim()) {
      // v0.4.2: an empty field shows the last verified scans (newest first), with the same options as typing.
      items = recent();
      if (!items.length) { close(); return; }
      box.replaceChildren(...items.map((it, i) => UI.sugOption(it, `${box.id}-${i}`)));
      box.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      setActive(-1);
      return;
    }
    const t0 = performance.now();
    items = C.suggest(feed.catalog, feed.index, text, { limit: 5, store: shop.store });
    perf.lastSuggest = performance.now() - t0;
    if (!items.length) { close(); return; }
    box.replaceChildren(...items.map((it, i) => UI.sugOption(it, `${box.id}-${i}`)), UI.customOption(text, `${box.id}-custom`));
    box.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    setActive(-1);
  }
  function choose(i) {
    const it = items[i];
    const raw = input.value;
    close();
    if (it) onPick(it, raw); else onCustom(raw);
  }
  const later = debounce(update, DEBOUNCE_MS);
  input.addEventListener('input', later);
  if (recent) input.addEventListener('focus', () => { if (!input.value.trim()) update(); });
  input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) close(); }, 0));
  input.addEventListener('keydown', (e) => {
    if (box.hidden) return;
    const n = opts().length;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((active + 1) % n); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active <= 0 ? n - 1 : active - 1); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(active); }
  });
  box.addEventListener('pointerdown', (e) => e.preventDefault());   // keep focus in the input
  box.addEventListener('click', (e) => { const o = e.target.closest('[role="option"]'); if (o) choose(opts().indexOf(o)); });
  const c = { close };
  combos.push(c);
  return c;
}

function bindShop() {
  const search = el('shop-q');
  const run = debounce(() => { shop.offset = 0; renderShop(); }, DEBOUNCE_MS);
  search.addEventListener('input', () => {
    shop.q = search.value;
    el('shop-clear').hidden = !search.value;
    run();
  });
  el('shop-search-form').addEventListener('submit', (e) => { e.preventDefault(); shop.q = search.value; shop.offset = 0; renderShop(); });
  const clear = () => { search.value = ''; shop.q = ''; shop.offset = 0; el('shop-clear').hidden = true; renderShop(); search.focus(); };
  el('shop-clear').addEventListener('click', clear);
  el('shop-empty-clear').addEventListener('click', clear);
  el('shop-empty-add').addEventListener('click', () => {
    const q = L.parseQuick(shop.q);
    try { commit(L.addItem(state, { name: q.name, qty: q.qty, unit: q.unit })); UI.toast(`Added ${q.name} without a price`); } catch (err) { UI.toast(err.message); }
  });
  el('shop-store').addEventListener('change', async (e) => {
    const want = e.currentTarget.value;
    if (SW.offeredStores(feedSet, data.byId).length) {
      // v0.3.0: one store at a time. Picking another store here is the same switch as "Shop at" on the list.
      const ok = await switchToStore(want);
      e.currentTarget.value = shop.store;
      if (ok) shop.offset = 0;
      return;
    }
    shop.store = want;
    saveShopStore(shop.store);
    shop.offset = 0;
    renderShop();
  });
  el('shop-more').addEventListener('click', (e) => {
    shop.offset = Number(e.currentTarget.dataset.next) || 0;
    renderShop({ keepScroll: false });
    el('shop-results').querySelector('.cat-row')?.focus({ preventScroll: true });
  });
  el('shop-depts').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const chips = [...el('shop-depts').children];
    const i = chips.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    const next = chips[(i + (e.key === 'ArrowRight' ? 1 : -1) + chips.length) % chips.length];
    shop.dept = next.dataset.dept; shop.offset = 0; renderShop();
    el('shop-depts').querySelector(`[data-dept="${CSS.escape(shop.dept)}"]`)?.focus();
  });
  el('shop-form').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ci-step]');
    if (!b) return;
    sheetQty = Math.min(99, Math.max(1, sheetQty + Number(b.dataset.ciStep)));
    el('ci-qty').textContent = String(sheetQty);
  });
  el('shop-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!sheetItem || !feed) return;
    const msg = addPriced(sheetItem, sheetQty);
    el('shop-sheet').close();
    UI.toast(msg);
  });
  el('shop-sheet').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  el('shop-sheet').addEventListener('close', () => { sheetItem = null; sheetOpener?.focus?.({ preventScroll: true }); sheetOpener = null; });

  // Add bar (desktop) and the add sheet's Item field (mobile) share the matcher.
  const addbar = el('addbar');
  bindSuggest(el('quick-name'), el('quick-sug'), {
    onPick: (it, raw) => {
      const q = L.parseQuick(raw);
      const typed = addbar.elements.qty.value;
      const msg = addPriced(it, q.qty ?? (Number(typed) > 0 ? Number(typed) : 1), q.unit || '');
      addbar.elements.text.value = ''; addbar.elements.qty.value = ''; addbar.elements.unit.value = '';
      UI.setStatus(el('list-status'), '');
      el('quick-name').focus();
      UI.toast(msg);
    },
    onCustom: () => addbar.requestSubmit(),
    recent: recentScans,
  });
  const form = el('item-form');
  bindSuggest(el('f-name'), el('sheet-sug'), {
    onPick: (it, raw) => {
      const q = L.parseQuick(raw);
      const msg = addPriced(it, q.qty ?? (Number(form.elements.qty.value) > 0 ? Number(form.elements.qty.value) : 1), q.unit || '');
      form.elements.name.value = ''; form.elements.qty.value = 1; form.elements.unit.value = ''; form.elements.notes.value = '';
      UI.setStatus(el('sheet-status'), `${msg}. Add another or close.`);
      el('f-name').focus();
    },
    onCustom: () => form.requestSubmit(el('sheet-submit')),
    recent: recentScans,
  });
}

// L16: say what actually went wrong (a damaged file is not a network problem).
function feedProblem(err) {
  if (err instanceof Prices.FeedFormatError) return `${err.message}; it can't be read until the next refresh is published.`;
  return `the price snapshot couldn't be opened (${err?.name || 'Error'}: ${err?.message || err}).`;
}
function unlockError(err) {
  if (err instanceof Prices.WrongPassphraseError) return 'Wrong passphrase. Please try again.';
  if (err instanceof Prices.FeedFormatError) return 'The price snapshot file is damaged, so it can\'t be opened. Try again after the next price refresh.';
  return 'Could not unlock the price snapshot.';
}


// ---------- v0.3.0: several stores, "Shop at" ----------
class PendingStoreError extends Error { constructor(key) { super('Prices for ' + key + ' are not published yet'); this.name = 'PendingStoreError'; } }
/** Opens one store's file from the key cache (no prompt). Returns { catalog, index } or null when a passphrase is needed. */
async function openStoreFeed(key) {
  if (feedSet?.stores?.find((s) => s.key === key)?.pending) throw new PendingStoreError(key);   // v0.5.1: nothing to fetch yet
  const env = !key || key === feedSet?.primaryKey ? priceEnv : await Prices.loadStoreEnvelope(feedSet, key);
  if (!env) throw new Error(`The price file for ${key} is missing`);
  return Prices.unlockWithCache(env, undefined, undefined, timedDecode, Prices.slotFor(feedSet, key));
}
/** The store this device last used, falling back to the primary file's store if its file can't be opened. */
async function openStartStore() {
  const want = SW.startKey(feedSet, loadShopStore());
  if (want && want !== feedSet?.primaryKey) {
    try { const res = await openStoreFeed(want); if (res) return res; } catch { /* fall back to the primary store below */ }
    saveShopStore(feedSet.primaryKey);
  }
  return Prices.unlockWithCache(priceEnv, undefined, undefined, timedDecode);
}

function renderShopAt() {
  const offered = SW.offeredStores(feedSet, data.byId);
  const box = el('shopat');
  box.hidden = offered.length === 0;
  if (!offered.length) return;
  const cur = (feed ? shop.store : SW.startKey(feedSet, loadShopStore())) || offered[0].key;
  const o = offered.find((x) => x.key === cur) ?? offered[0];
  el('shopat-label').textContent = o.short;
  el('shopat-btn').setAttribute('aria-label', `Shop at ${o.name}. Change store`);
  el('shopat-btn').setAttribute('aria-busy', String(switching));
}
const shopAtMenu = () => el('shopat-menu');
function closeShopAt(focusBack = false) {
  if (shopAtMenu().hidden) return;
  shopAtMenu().hidden = true;
  el('shopat-btn').setAttribute('aria-expanded', 'false');
  if (focusBack) el('shopat-btn').focus();
}
function openShopAt() {
  if (switching) return;
  if (!feed) { blockedSwitch(); return; }
  const offered = SW.offeredStores(feedSet, data.byId);
  const svg = (id, cls) => { const x = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); x.setAttribute('class', cls); x.setAttribute('aria-hidden', 'true'); const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', `#${id}`); x.append(u); return x; };
  el('shopat-items').replaceChildren(...offered.map((o) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'mi'; b.setAttribute('role', 'menuitemradio'); b.dataset.storeKey = o.key;
    b.setAttribute('aria-checked', String(o.key === shop.store));
    const t = document.createElement('span');
    const n = document.createElement('span'); n.textContent = o.name;
    t.append(n);
    if (o.hint) { const h = document.createElement('span'); h.className = 'hint'; h.textContent = o.hint; t.append(h); }
    b.append(t, svg('i-check', 'icon icon-18 tick'));
    return b;
  }));
  const m = shopAtMenu();
  m.hidden = false;
  const btn = el('shopat-btn');
  const r = btn.getBoundingClientRect();
  const w = m.offsetWidth;
  m.style.setProperty('top', `${Math.round(r.bottom + 6)}px`);
  m.style.setProperty('left', `${Math.round(Math.max(8, Math.min(window.innerWidth - w - 8, r.left)))}px`);
  btn.setAttribute('aria-expanded', 'true');
  (m.querySelector('[aria-checked="true"]') ?? m.querySelector('.mi')).focus();
}
function blockedSwitch() {
  UI.setStatus(el('list-status'), SW.UNLOCK_TO_SWITCH, 'error');
  UI.toast(SW.UNLOCK_TO_SWITCH);
  location.hash = '#shop';
}
function bindShopAt() {
  el('shopat-btn').addEventListener('click', (e) => { e.stopPropagation(); if (shopAtMenu().hidden) openShopAt(); else closeShopAt(true); });
  shopAtMenu().addEventListener('click', async (e) => {
    e.stopPropagation();
    const mi = e.target.closest('[data-store-key]');
    if (!mi) return;
    closeShopAt(true);
    if (mi.dataset.storeKey !== shop.store) await switchToStore(mi.dataset.storeKey);
  });
  shopAtMenu().addEventListener('keydown', (e) => {
    const items = [...shopAtMenu().querySelectorAll('.mi')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeShopAt(true); }
    if (e.key === 'Tab') closeShopAt();
  });
  document.addEventListener('click', (e) => { if (!shopAtMenu().contains(e.target)) closeShopAt(); });
}

/**
 * Switches the whole app to another store: loads that store's prices, moves every store-tagged line to it (re-priced
 * and re-aisled by SKU; lines it doesn't carry are flagged, not dropped), and remembers the store for the Shop view
 * and recipes. Needs the prices unlocked. Returns true when the switch happened. Undo restores everything.
 */
async function switchToStore(key) {
  UI.setStatus(el('list-status'), '');
  if (switching || !key || key === shop.store) return false;
  if (!feed) { blockedSwitch(); return false; }
  switching = true;
  renderShopAt();
  try {
    let res = null;
    try { res = await openStoreFeed(key); } catch (err) {
      console.warn(`store switch: ${err?.message || err}`);
      UI.toast(err instanceof PendingStoreError ? SW.pendingText(SW.storeName(key, data.byId)) : `Couldn't open the prices for ${SW.storeName(key, data.byId)}. Your list is unchanged.`);
      return false;
    }
    if (!res) { blockedSwitch(); return false; }
    const name = SW.storeName(key, data.byId);
    const look = C.storeLookup(res.catalog, key, data.byId);
    if (!look) { UI.toast(`${name} isn't in its price file. Your list is unchanged.`); return false; }
    const target = { ...look, name };
    const prev = { state, feed, choice: SW.readStoreChoice(localStorage), from: shop.store };
    const done = L.switchStore(state, target);
    SW.saveBeforeSwitch(localStorage, { from: prev.from, to: key });
    saveShopStore(key);
    try { localStorage.setItem(RX_STORE_KEY, key); } catch { /* device-only */ }
    rxApi?.reloadPrefs();
    shop.dept = ''; shop.offset = 0;
    showShop(res);
    commit(done.state);
    rxApi?.render();
    UI.toast(L.switchedText(SW.shortName(name), done.counts), () => {
      SW.writeStoreChoice(localStorage, prev.choice);
      rxApi?.reloadPrefs();
      showShop(prev.feed);
      commit(prev.state);
      rxApi?.render();
    }, 12000);
    return true;
  } finally { switching = false; renderShopAt(); }
}

// ---------- v0.4.0: Scan a barcode ----------
let scanner = null;        // the running camera (scanner.js), while the scan sheet is open
let scanBusy = false;      // a scan is being looked up / asked about
let scanSession = null;    // v0.4.2: the viewfinder state machine (scan.js createScanSession) while the sheet is open
let scanAudio = null;      // v0.4.2: AudioContext for the lock ding, created/resumed in the Scan tap
let bumpUndo = null;       // L64: { id, qty, checked } from the last uncheck, kept through later bumps of the same line
const elsewhere = new Map();   // store key -> compact UPC lookup of another store's file (built on a miss, kept for the session)
const isDesk = () => matchMedia('(min-width: 768px)').matches;

function scanHint(text, kind = '') { UI.setStatus(el('scan-hint'), text, kind); }
function scanGuide(st) { const g = document.querySelector('#scan-sheet .scan-guide'); if (g) g.dataset.state = st; }
function stopScanner() {
  try { scanSession?.stop(); } catch { /* already stopped */ }
  scanSession = null;
  try { scanner?.stop(); } catch { /* already stopped */ }
  scanner = null;
  scanGuide('red');
  const torch = el('scan-torch');
  if (torch) { torch.hidden = true; torch.setAttribute('aria-pressed', 'false'); }
}

/** Close the scan sheet and end the camera (torch off, tracks stopped) so a later Scan starts clean. */
function abandonScan() {
  const dlg = el('scan-sheet');
  if (dlg?.open) dlg.close();   // the close listener calls stopScanner
  else stopScanner();
}

async function openScan() {
  if (scanBusy) return;
  if (!feed) { UI.toast(Scan.SCAN_LOCKED); location.hash = '#shop'; return; }
  scanAudio = Scan.primeAudio(scanAudio);   // inside the tap, before any await, so the ding may play later
  const dlg = el('scan-sheet');
  scanGuide('red');
  scanHint('Starting the camera…');
  el('scan-torch').hidden = true; el('scan-torch').setAttribute('aria-pressed', 'false');
  dlg.showModal();
  try {
    const { startScanner } = await import('./scanner.js');
    if (!dlg.open) return;
    let sess = null;
    // v0.5.0: a QR code read goes to the Share list check, never into the product scan session.
    const cam = await startScanner(el('scan-video'), { view: dlg.querySelector('.scan-view'), onFrame: (r) => { if (r?.format === 'qr_code') { sess?.frame(null); onScannedQr(r.text); return; } sess?.frame(r); } });
    if (!dlg.open) { cam.stop(); return; }
    scanner = cam;
    el('scan-torch').hidden = !scanner.torch;   // torch only where the camera offers one
    // v0.4.2: red until the same code is read twice AND found in a store file (green); orange when it's read
    // but not trusted. The camera stays open until green is accepted (tap or ~3 s), Close, or M12 (hide/route).
    sess = scanSession = Scan.createScanSession({
      store: 'Wegmans',
      resolve: resolveScan,
      onState: (s) => { if (scanSession !== sess) return; scanGuide(s.state); scanHint(s.hint); },
      onPending: () => { if (scanSession === sess) scanHint(Scan.CHECKING_HINT); },
      onLock: () => { Scan.buzz(); Scan.ding(scanAudio); },
      onAccept: (gtin) => { if (scanSession === sess) acceptScan(gtin); },
    });
  } catch (err) {
    const { cameraError } = await import('./scanner.js').catch(() => ({ cameraError: () => 'Couldn\'t start the camera' }));
    scanHint(cameraError(err), 'error');
  }
}

/** v0.4.2: is a scanned code in a store file? The selected store first, then the others (the same search as handleScan). */
function resolveScan(gtin) {
  if (!feed) return null;
  const hit = Scan.findProduct(feed.catalog, gtin, shop.store);
  if (hit) return { name: hit.item.name, where: 'here' };
  if ((feedSet?.stores?.length ?? 0) < 2) return null;
  return lookupElsewhere(gtin).then((o) => (o ? { name: o.name, where: 'elsewhere' } : null), () => null);
}

/** Green was accepted: remember it for Recent scans, close the camera and do what a scan does. */
function acceptScan(gtin) {
  try { Scan.saveHistory(Scan.pushHistory(Scan.loadHistory(), gtin)); } catch { /* storage blocked: no recents */ }
  const dlg = el('scan-sheet');
  if (dlg.open) dlg.close();   // the close listener stops the camera
  handleScan(gtin);
}

/** Another store's file, decoded once into a small UPC lookup (names and SKUs only). */
async function lookupElsewhere(gtin) {
  for (const s of feedSet?.stores ?? []) {
    if (s.key === shop.store) continue;
    let look = elsewhere.get(s.key);
    if (!look) {
      try { const res = await openStoreFeed(s.key); if (!res) continue; look = Scan.compactLookup(res.catalog); elsewhere.set(s.key, look); } catch { continue; }
    }
    const hit = look.find(gtin);
    if (hit) return hit;
  }
  return null;
}

/** The catalog row of a priced list line's SKU at the selected store (for the "same kind of product" check). */
function productOfLine(line) {
  const key = `${line.priced?.chain}:${line.priced?.storeNo}`;
  const idx = C.skuIndex(feed.catalog, key);
  const i = idx?.get(String(line.priced?.sku));
  return i === undefined ? null : C.getItem(feed.catalog, i);
}

function bumpLine(line, name) {
  const b = Scan.scanBump(line, name);
  bumpUndo = Scan.bumpUndoTarget(line, b, bumpUndo);
  commit(L.updateItem(state, line.id, b.patch));
  const undo = bumpUndo;
  UI.toast(b.toast, undo ? () => {
    if (undo.id === line.id) { commit(L.updateItem(state, line.id, { qty: undo.qty, checked: undo.checked })); bumpUndo = null; }
  } : null, undo ? 8000 : undefined);
}

/** Replace keeps the line's quantity, unit, notes, recipe link and place in the list; Undo puts the old line back. */
function replaceLine(old, input) {
  // L63: a scan replace of a checked similar line unchecks it (Undo puts the old line back, checked and all).
  const fresh = { id: old.id, ...L.cleanItemInput({ ...input, qty: old.qty, unit: old.unit, notes: old.notes, recipe: old.recipe, covers: old.covers }), checked: false };
  expandFor(fresh);
  commit({ ...state, items: state.items.map((it) => (it.id === old.id ? fresh : it)) });
  UI.toast(`Replaced ${old.name} with ${fresh.name}`, () => {
    commit({ ...state, items: state.items.map((it) => (it.id === old.id ? old : it)) });
  }, 8000);
}

async function askReplace(line, product) {
  return confirmDialog({
    title: `Replace '${line.name}' with '${product}'?`,
    actions: [{ label: 'Add separately', value: 'add', kind: 'secondary' }, { label: 'Replace', value: 'replace', kind: 'primary' }],
    initial: 'replace', returnFocus: isDesk() ? el('scan-btn') : el('scan-fab'),
  });
}

async function handleScan(gtin) {
  if (!feed || scanBusy) return;
  scanBusy = true;
  try {
    const key = shop.store;
    const hit = Scan.findProduct(feed.catalog, gtin, key);
    if (hit) { await scannedHere(hit.item); return; }
    // v0.4.2: only codes found during the scan are accepted, and other stores' lookups are cached by then.
    const other = await lookupElsewhere(gtin);
    if (other) { scannedElsewhere(other, key); return; }
    UI.toast(Scan.UNKNOWN_CODE);   // the feed changed under an accepted scan (rare); nothing is added
  } finally { scanBusy = false; }
}

/** The scanned product is sold at the selected store: bump, ask to replace a similar line, or add it priced. */
async function scannedHere(it) {
  const f = C.pricedFields(feed.catalog, it, data.byId);
  const same = Scan.sameProductLine(state.items, { sku: it.sku, chain: it.chain, storeNo: it.storeId, storeKey: shop.store });
  if (same) { bumpLine(same, it.name); return; }
  const sim = Scan.similarLine(state.items, it, productOfLine);
  if (sim) {
    const pick = await askReplace(sim, it.name);
    if (pick === 'cancel') return;
    if (pick === 'replace') { replaceLine(sim, { name: it.name, storeId: f.storeId, priced: f.priced }); return; }
  }
  const next = L.addItem(state, { name: it.name, qty: 1, unit: '', storeId: f.storeId, priced: f.priced });
  expandFor(next.items[next.items.length - 1]);
  commit(next);
  UI.toast(L.addedText(next.items[next.items.length - 1]));
}

/** Known product, but not in the selected store's file: add it flagged "Not sold at <store>" (no price). */
function scannedElsewhere(p, key) {
  const [chain, storeNo] = key.split(':');
  const storeName = SW.storeName(key, data.byId);
  const same = Scan.sameProductLine(state.items, { sku: p.sku, chain, storeNo, storeKey: key });
  if (same) { bumpLine(same, p.name); return; }
  const next = L.addItem(state, { name: p.name, qty: 1, unit: '', storeId: data.byId[SW.dirIdOf(key)] ? SW.dirIdOf(key) : '',
    noMatch: { storeKey: key, storeNo, chain, store: storeName, sku: p.sku, was: null } });
  expandFor(next.items[next.items.length - 1]);
  commit(next);
  UI.toast(`${p.name}: ${L.noMatchText(next.items[next.items.length - 1])}`);
}

function bindScan() {
  el('scan-btn').addEventListener('click', openScan);
  el('scan-fab').addEventListener('click', openScan);
  const dlg = el('scan-sheet');
  dlg.addEventListener('close', stopScanner);
  // v0.4.2: tap the camera view while the guide is green to add it now (the torch button keeps its own job).
  dlg.querySelector('.scan-view').addEventListener('click', (e) => {
    if (e.target.closest('#scan-torch')) return;
    scanSession?.accept();
  });
  // L67: Enter/Space on the sheet while green accepts now, and does not activate Close (which would drop the lock).
  dlg.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (scanSession?.state !== 'green') return;
    e.preventDefault(); e.stopPropagation();
    scanSession.accept();
  }, true);
  el('scan-torch').addEventListener('click', async () => {
    const b = el('scan-torch'); const on = b.getAttribute('aria-pressed') !== 'true';
    if (await scanner?.setTorch(on)) b.setAttribute('aria-pressed', String(on));
  });
  // The mobile Scan pill sits just left of "Add item", whatever that button's width is in the current theme/font.
  const fab = el('fab');
  const fit = () => { if (fab.offsetWidth) document.body.style.setProperty('--fab-add-w', `${fab.offsetWidth}px`); };
  try { new ResizeObserver(fit).observe(fab); } catch { /* old browser: the CSS fallback width is used */ }
  fit();
  // Bound once (not per open) so the listeners can't stack. startScanner also watches these and
  // unsubscribes in stop(); the app's job is to close the sheet and reset the button state.
  document.addEventListener('visibilitychange', () => { if (document.hidden) abandonScan(); });
  window.addEventListener('pagehide', abandonScan);
}

async function initPrices() {
  bindShop();
  bindShopAt();
  bindScan();
  el('unlock-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = el('unlock-pass');
    const btn = el('unlock-btn');
    btn.disabled = true;
    UI.setStatus(el('unlock-status'), 'Unlocking…');
    const t0 = performance.now();
    try {
      const res = await unlockWithPass(input.value);
      perf.unlockTotal = performance.now() - t0;
      input.value = '';
      UI.setStatus(el('unlock-status'), '');
      perf.usable = performance.now() - t0;
      el('shop-q').focus({ preventScroll: true });
    } catch (err) {
      input.value = '';
      input.focus();
      UI.setStatus(el('unlock-status'), unlockError(err), 'error');
      if (!(err instanceof Prices.WrongPassphraseError)) console.warn(`price feed: ${feedProblem(err)}`);
    } finally { btn.disabled = false; }
  });
  el('prices-forget').addEventListener('click', async () => {
    await Prices.forgetKeys();
    showShop(null);
    UI.setStatus(el('unlock-status'), 'Passphrase forgotten on this device.');
  });
  feedSet = await Prices.loadFeedSet();
  priceEnv = feedSet?.env ?? null;
  feedAvailable = Boolean(priceEnv);
  renderShopAt();   // v0.3.0: the manifest is read after the first paint, so show the Shop at chip now
  document.querySelectorAll('[data-needs-feed]').forEach((n) => { n.hidden = !feedAvailable; });
  try {
    if (!feedAvailable) { route(); return; }
    decoder = makeDecoder();
    route();
    const t0 = performance.now();
    try {
      const res = await openStartStore();
      if (res) { showShop(res); perf.usable = performance.now() - t0; perf.cached = true; rxApi?.render(); } else showShop(null);
    } catch (err) {
      console.warn(`price feed: ${feedProblem(err)}`);
      showShop(null);
      UI.setStatus(el('unlock-status'), unlockError(err), 'error');
    }
  } finally { pricesReadyResolve?.(); }
}

/** Unlock the price snapshot with a typed passphrase (Shop form and the pairing prompt). Throws on failure. */
async function unlockWithPass(pass) {
  let res = await Prices.unlockWithPassphrase(priceEnv, pass, undefined, undefined, timedDecode);
  const want = SW.startKey(feedSet, loadShopStore());
  if (want && want !== feedSet.primaryKey) res = (await openStartStore().catch(() => null)) ?? res;
  UI.setStatus(el('list-status'), '');   // clears a stale "Unlock prices to switch"
  showShop(res);
  rxApi?.retryCache();   // same household passphrase: the recipes open too
  return res;
}

// ---------- v0.5.0: Share list (list + recipe sync between phones) ----------
// Pairing: ⋮ › Share list shows a QR code holding the list id, the 256-bit key and the write token, all in the link's
// #fragment. The other phone reads it with the Scan button. The sync engine (src/sync.js) does the rest.
const appUrls = () => [LIVE_URL, `${location.origin}${location.pathname}`];
let sync = null;
let syncSt = { state: 'off' };
let applyingRemote = false;
let shareOpener = null;
let shareQrOpen = false;
let shareQrDrawn = '';
let pairBusy = false;
let heldPair = null;       // in-memory only (never localStorage / sessionStorage / IndexedDB)
let unlockResolve = null;  // the open pairing-unlock sheet
function syncKick() { if (!applyingRemote) sync?.kick(); }
const syncLocal = () => ({ items: state.items, userRows: Imp.loadUserRecipes(), savedRows: favs.recipes ?? [] });
/** The merged view from the other phone -> this phone's stores (only what differs; photos are moved, never sent). */
function applySynced({ items, userRows, savedRows, moves = [] }) {
  applyingRemote = true;
  try {
    if (stable(items) !== stable(state.items)) {
      state = { ...state, items };
      if (!saveState(state)) warnCantSave();
      const focus = focusKey(); renderAll(); restoreFocus(focus);
    }
    let recipes = false;
    if (stable(userRows) !== stable(Imp.loadUserRecipes())) { Imp.saveUserRecipes(userRows); recipes = true; }
    if (stable(savedRows) !== stable(favs.recipes ?? [])) commitFavs({ ...favs, recipes: savedRows });
    if (moves.length) movePhotos(moves).finally(() => { rxApi?.reloadPhotos?.(); rxApi?.reloadUser?.(); });
    else if (recipes) rxApi?.reloadUser?.();
  } finally { applyingRemote = false; }
}
/** A recipe twin merged away by sync: its on-device photo moves to the surviving recipe (when that has none). */
async function movePhotos(moves) {
  const lib = getLibrary();
  try { await lib.load(); } catch { return; }
  for (const { from, to } of moves) {
    if (!lib.has(from)) continue;
    if (!lib.has(to)) await lib.set(to, lib.blob(from));
    await lib.remove(from);
  }
}
function syncAgo(ms) {
  if (!ms) return '';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  return `at ${new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}
/** The sheet's one-line state and its color. */
function shareStateText(s) {
  const others = Math.max(0, (s.devices || 0) - 1);
  const paired = others > 0;
  const waiting = 'Waiting for the other phone to scan this code';
  switch (s.state) {
    case 'ok': return paired ? [`Synced with ${others === 1 ? 'your other phone' : `${others} other phones`} · ${syncAgo(s.lastSync)}`, 'ok'] : [waiting, 'waiting'];
    case 'syncing': case 'idle': return paired ? ['Syncing…', 'syncing'] : [waiting, 'waiting'];
    case 'offline': return [`${s.message}${s.pending ? ` (${s.pending} waiting)` : ''}`, 'offline'];
    case 'off': return ['Not shared', 'off'];
    default: return [s.message || SYNC_MSG.unavailable, s.state];
  }
}
function onSyncStatus(s) {
  const was = syncSt.state;
  syncSt = s;
  const sub = el('share-sub');
  if (sub) sub.textContent = s.closed ? 'Stopped' : s.paired ? 'On' : '';
  if (s.state !== was && (s.state === 'closed' || s.state === 'full' || s.state === 'bad_token') && !el('share-sheet')?.open) UI.toast(s.message, undefined, 8000);
  if (el('share-sheet')?.open) renderShare();
}
function renderShare() {
  const s = syncSt; const p = sync?.pairing();
  const [text, kind] = shareStateText(s);
  el('share-state-text').textContent = text;
  el('share-state').dataset.state = kind;
  const paired = (s.devices || 0) > 1;
  const showQr = !!p && (!paired || shareQrOpen);
  el('share-qr-box').hidden = !showQr;
  el('share-lead').hidden = !showQr;
  el('share-show').hidden = !p || showQr;
  el('share-show').setAttribute('aria-expanded', String(showQr));
  el('share-rekey').hidden = !s.paired || !!s.closed;   // a stopped pairing: scan the other phone's new code instead
  el('share-stop').hidden = !s.paired;
  if (showQr) {
    const url = SyncC.pairingUrl(`${location.origin}${location.pathname}`, p);
    if (url !== shareQrDrawn) {
      shareQrDrawn = url;
      import('./qr.js').then(({ drawQr }) => drawQr(el('share-qr'), url)).catch(() => { el('share-state-text').textContent = 'Couldn\'t draw the code. Close this and try again.'; });
    }
  }
}
/** True once prices are unlocked. Waits for the first unlock attempt (cached key or still locked). */
async function requireUnlock(kind) {
  await pricesReady;
  if (feed) return true;
  if (!priceEnv) {
    UI.toast(kind === 'share' ? 'A price snapshot is needed to share a list.' : 'A price snapshot is needed to sync with the other phone.');
    return false;
  }
  return promptUnlock(kind);
}
/** A dedicated passphrase sheet (Cancel / Unlock). Cancel, Esc, Close or a failed unlock besides a typo discards nothing here — the caller does. */
function promptUnlock(kind) {
  const dlg = el('pair-unlock-sheet');
  if (!dlg) return Promise.resolve(false);
  el('pair-unlock-title').textContent = kind === 'share' ? 'Unlock prices to share your list' : 'Unlock prices to sync';
  el('pair-unlock-lead').textContent = kind === 'share'
    ? 'To share your list with another phone, unlock your household prices first.'
    : 'To sync with the other phone, unlock your household prices first.';
  const input = el('pair-unlock-pass');
  const status = el('pair-unlock-status');
  const btn = el('pair-unlock-btn');
  input.value = '';
  UI.setStatus(status, '');
  if (dlg.open && unlockResolve) return new Promise((r) => { const prev = unlockResolve; unlockResolve = (ok) => { prev(ok); r(ok); }; });
  return new Promise((resolve) => {
    unlockResolve = (ok) => {
      const r = resolve; unlockResolve = null; resolve = null;
      if (dlg.open) dlg.close();
      r?.(ok);
    };
    if (!dlg.open) dlg.showModal();
    input.focus({ preventScroll: true });
  });
}
function finishUnlockPrompt(ok) { unlockResolve?.(ok); }
function bindPairUnlock() {
  const dlg = el('pair-unlock-sheet');
  if (!dlg) return;
  const form = el('pair-unlock-form');
  const input = el('pair-unlock-pass');
  const status = el('pair-unlock-status');
  const btn = el('pair-unlock-btn');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    btn.disabled = true;
    UI.setStatus(status, 'Unlocking…');
    try {
      await unlockWithPass(input.value);
      input.value = '';
      UI.setStatus(status, '');
      finishUnlockPrompt(true);
    } catch (err) {
      input.value = '';
      input.focus({ preventScroll: true });
      UI.setStatus(status, unlockError(err), 'error');
      if (!(err instanceof Prices.WrongPassphraseError)) {
        if (!(err instanceof Prices.FeedFormatError)) console.warn(`price feed: ${feedProblem(err)}`);
        finishUnlockPrompt(false);   // a real failure: discard the held pairing
      }
    } finally { btn.disabled = false; }
  });
  const cancel = () => finishUnlockPrompt(false);
  el('pair-unlock-cancel').addEventListener('click', cancel);
  dlg.querySelector('[data-close]').addEventListener('click', cancel);
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); cancel(); });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) cancel(); });
  dlg.addEventListener('close', () => { if (!dlg.open) finishUnlockPrompt(false); });
}

async function openShare(opener = null) {
  if (!sync) return;
  const dlg = el('share-sheet');
  if (dlg.open) return;
  if (!(await requireUnlock('share'))) return;   // no QR, no new pairing, until prices are unlocked
  shareOpener = opener; shareQrOpen = false;
  await sync.share();
  dlg.showModal();
  renderShare();
  dlg.querySelector('[data-close]').focus({ preventScroll: true });
}
async function rekeyFlow() {
  if (!(await requireUnlock('share'))) return;
  const v = await confirmDialog({
    title: 'Make a new QR code?',
    body: ['The other phone stops syncing until it scans the new code. Your list and recipes stay on both phones.', 'Use this if someone else saw the code, or when you replace a phone.'],
    actions: [{ label: 'Cancel', value: 'cancel', kind: 'secondary' }, { label: 'New QR code', value: 'rekey', kind: 'primary' }],
    initial: 'cancel', returnFocus: el('share-rekey'),
  });
  if (v !== 'rekey') return;
  shareQrOpen = true;
  await sync.rekey();
  renderShare();
  UI.toast('New QR code made. Scan it on the other phone to keep syncing.');
}
async function stopFlow() {
  const v = await confirmDialog({
    title: 'Stop syncing on this phone?',
    body: ['Your list and recipes stay on this phone. The other phone keeps its own copy.', 'To sync again, scan a Share list code with this phone.'],
    actions: [{ label: 'Cancel', value: 'cancel', kind: 'secondary' }, { label: 'Stop syncing', value: 'stop', kind: 'danger' }],
    initial: 'cancel', returnFocus: el('share-stop'),
  });
  if (v !== 'stop') return;
  await sync.stop();
  shareQrDrawn = '';
  if (el('share-sheet').open) el('share-sheet').close();
  UI.toast('Stopped syncing on this phone');
}
/** A scanned (or opened) Share list code: ask, then join. */
async function offerJoin(p) {
  if (!sync || pairBusy) return;
  pairBusy = true;
  try {
    if (!(await requireUnlock('join'))) { heldPair = null; return; }
    p = p || heldPair;
    heldPair = null;
    if (!p) return;
    const cur = sync.pairing();
    if (cur && cur.listId === p.listId && cur.key === p.key) { UI.toast('This phone already syncs with that list'); return; }
    const body = ['Your list and My Recipes on this phone are combined with the other phone\'s, and stay in sync from now on.', 'Photos you took stay on this phone.'];
    if (cur) body.push('This phone stops syncing with the list it shares now.');
    const v = await confirmDialog({ title: 'Sync with the other phone?', body, actions: [{ label: 'Cancel', value: 'cancel', kind: 'secondary' }, { label: 'Sync', value: 'join', kind: 'primary' }], initial: 'cancel' });
    if (v !== 'join') return;
    await sync.join(p);
    shareQrDrawn = '';
    await openShare(null);
  } finally { pairBusy = false; }
}
/** The Scan camera read a QR code. A Share list code joins; anything else is ignored with a hint. */
function onScannedQr(text) {
  const p = SyncC.parsePairing(text, appUrls());
  if (!p) { scanHint('That QR code isn\'t a Share list code.'); return; }
  if (pairBusy) return;
  Scan.buzz();
  abandonScan();
  offerJoin(p);
}
/** #pair=… in the address (the code opened as a link): the secret leaves the address bar and history at once. */
function takePairHash() {
  const href = location.href;
  history.replaceState(history.state, '', `${location.pathname}${location.search}`);   // always, even if still locked
  const p = SyncC.parsePairing(href, appUrls());
  route();
  if (!p) { heldPair = null; return; }
  heldPair = p;   // memory only, until unlock succeeds or the user cancels
  if (sync) offerJoin(p);
}
function bindShare() {
  bindPairUnlock();
  const dlg = el('share-sheet');
  dlg.querySelector('[data-close]').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('close', () => { if (shareOpener?.isConnected && shareOpener.offsetParent) shareOpener.focus({ preventScroll: true }); shareOpener = null; });
  el('share-show').addEventListener('click', () => { shareQrOpen = true; renderShare(); el('share-qr')?.focus?.(); });
  el('share-rekey').addEventListener('click', rekeyFlow);
  el('share-stop').addEventListener('click', stopFlow);
}
function initSync() {
  bindShare();
  sync = createSync({
    origin: LINK_WORKER_ORIGIN, getLocal: syncLocal, applyLocal: applySynced, onStatus: onSyncStatus,
    clean: { item: (r) => ({ id: r.id, ...L.cleanItemInput(r), checked: Boolean(r.checked) }), user: (r) => Imp.cleanUserRecipe(r), saved: (r) => F.cleanSavedRecipe(r) },
    converge: convergeImports, twins: twinMoves,
  });
  Imp.onUserRecipesSaved(syncKick);
  sync.start(window);
  if (heldPair) sync.ready.then(() => { if (heldPair) offerJoin(heldPair); });
}

async function init() {
  document.querySelectorAll('[data-version]').forEach((n) => { n.textContent = `v${VERSION}`; });
  document.querySelectorAll('[data-version-plain]').forEach((n) => { n.textContent = VERSION; });
  setTheme(Th.loadTheme(), Th.loadMode());
  setAppIcon(Icon.loadAppIcon(), { save: false });
  UI.fillUnitSelects();
  bind();
  bindFavorites();
  bindSaveLoad();
  bindSort();
  bindConfirm();
  bindHousehold();
  bindBackup();
  bindSettings();
  bindAds();
  bindThemeSheet();
  bindIconSheet();
  bindAbout();
  bindInputModality();
  initSync();
  rxApi = initRecipes({
    getState: () => state, commit, getFavs: () => favs, commitFavs: (next) => commitFavs(next),
    getFeed: () => feed, getShopStore: () => shop.store, directory: () => data.byId,
    toast: (t, undo, ms) => UI.toast(t, undo, ms), openHousehold: () => openHousehold(),
    openFavRecipes: () => setFavTab('recipes'), onChange: () => {},
    openAbout: (opener) => { openAbout(opener); requestAnimationFrame(() => el('about-import')?.scrollIntoView({ block: 'start' })); },
    openShopSearch: (q, storeKey) => {
      if (!feed) { location.hash = '#shop'; return; }
      if (storeKey && C.priceStores(feed.catalog).some((st) => st.key === storeKey)) { shop.store = storeKey; el('shop-store').value = storeKey; saveShopStore(storeKey); }
      shop.q = q; shop.dept = ''; shop.offset = 0;
      el('shop-q').value = q; el('shop-clear').hidden = !q;
      location.hash = '#shop';
      renderShop({ keepScroll: false });
      el('shop-q').focus({ preventScroll: true });
    },
    onRecipesUnlocked: async () => {
      if (feed || !priceEnv) return;
      try { const res = await openStartStore(); if (res) { showShop(res); rxApi.render(); } } catch { /* prices keep their own lock */ }
    },
  });
  try {
    const [storesDoc, zipsDoc] = await Promise.all([
      fetch('data/stores.json').then((r) => r.json()),
      fetch('data/zips.json').then((r) => r.json()),
    ]);
    const problems = validateStoresDoc(storesDoc);
    if (problems.length) console.warn('stores.json problems:', problems);
    data = { stores: storesDoc.stores, chains: storesDoc.chains, byId: indexById(storesDoc.stores), zips: zipsDoc.zips, asOf: storesDoc.asOf };
    document.querySelectorAll('[data-asof]').forEach((t) => { t.textContent = storesDoc.asOf; t.dateTime = storesDoc.asOf; });
  } catch (err) {
    UI.setStatus(el('find-status'), 'Could not load the store list. Please reload.', 'error');
    console.error(err);
  }
  el('zip').value = state.zip;
  const r = document.querySelector(`#radius input[value="${state.radiusMi}"]`) || document.querySelector('#radius input[value="10"]');
  r.checked = true;
  watchTabbar();
  route();
  if (state.zip) runSearch({ quiet: true }); else renderAll();
  initPrices();
  if (loaded.problem === 'unreadable') {
    showNotice(`Your saved list couldn't be read, so ${APP_NAME} started a new one.${loaded.backedUp ? ' A copy of the old data was kept in this browser (shopsmartr:v1.bak).' : ''}`);
  }
  if (favLoaded.notice) {
    showNotice(`Combined ${favLoaded.merged === 1 ? '1 duplicate favorite' : `${favLoaded.merged} duplicate Favorites`}: the same item at the same store is now one favorite, whatever the amount. A copy of the old set was kept in this browser (${F.FAVORITES_DEDUPE_BAK_KEY}).`);
  }
  if (favLoaded.problem === 'unreadable') {
    showNotice(`Your saved Favorites couldn't be read, so ${APP_NAME} started a new set.${favLoaded.backedUp ? ' A copy of the old data was kept in this browser (shopsmartr:favorites:v1.bak).' : ''}`);
  }
  if (loaded.problem === 'unavailable' || favLoaded.problem === 'unavailable') showNotice(CANT_SAVE);
}

init();
