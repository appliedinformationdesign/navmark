// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// background.js — Navmark's background service worker (Chrome MV3, ES module).
// It runs without any Navmark page open and:
//   - seeds default settings on install and backfills new ones on update
//   - keeps each folder's saved order (bookmarkUserOrder<id>) up to date when a
//     bookmark is created, and tells open Navmark pages about bookmark and tab
//     changes (runtime messages: 'bookmarkChanged', 'TAB_CLOSED', ...)
//   - answers 'GET_OPEN_URLS' (open tab addresses for the Recent badges)
//   - adds the right-click menu items (open Navmark, save page/link, search selection)
//   - opens a pinned Navmark tab at browser startup if none is open
import { ensureUsageTrackingStarted, forgetBookmarkUsage } from './utils/usageStats.js';
import { findBookmarksBarId } from './utils/bookmarkRoots.js';
import { withBookmarkOrderLock } from './utils/bookmarkOrder.js';
import {
     ENGINE_STORAGE_KEY,
     DEFAULT_ENGINE_KEY,
     migrateEngineOnUpdate,
     loadEngineKey,
     runWebSearch,
} from './utils/searchEngines.js';
//log('Navmark background service worker loaded');

// ---------------------------------------------------------
// 0. BASIC CONSTANTS & DEBUG FLAGS
// ---------------------------------------------------------

const APP_URL = chrome.runtime.getURL('index.html');
const DEBUG_BOOKMARKS = false; // flip to true when debugging bookmarks.create

const BG_DEV = false; // flip true in dev builds only
// Background-only logging, silent unless BG_DEV is true.
const log = (...a) => BG_DEV && console.log(...a);
const debug = (...a) => BG_DEV && console.debug(...a);
const warn  = (...a) => BG_DEV && console.warn(...a);

// Record the day Navmark started counting bookmark opens on this computer
// (the unused-bookmarks review needs to know how much history it has).
ensureUsageTrackingStarted();


// ---------------------------------------------------------
// 0.5. STRAIGHTEN OUT OPEN FLAGS IN HISTORY DROPDOWN
// ---------------------------------------------------------

let OPEN_URLS_CACHE = [];
let OPEN_URLS_CACHE_TS = 0;

// Remembers the latest list of open tab addresses (answer for GET_OPEN_URLS).
function setOpenUrlsCache(urls) {
  OPEN_URLS_CACHE = Array.isArray(urls) ? urls : [];
  OPEN_URLS_CACHE_TS = Date.now();
}




// ---------------------------------------------------------
// 1. DEBUG HELPERS (OPTIONAL MONKEY PATCH)
// ---------------------------------------------------------

if (DEBUG_BOOKMARKS) {
     patchBookmarksCreate();
}

// Debug only (off): wraps chrome.bookmarks.create to log who creates bookmarks.
function patchBookmarksCreate() {
     if (!chrome?.bookmarks?.create || chrome.bookmarks.__patchedCreate) return;

     const _origCreate = chrome.bookmarks.create;
     // Logs the call and its stack, then calls the real create.
     chrome.bookmarks.create = function patchedCreate(options, cb) {
          const stack = new Error('bookmarks.create caller').stack;
          console.debug('[MONKEY] chrome.bookmarks.create CALLED with:', options, '\n', stack);
          return _origCreate.call(chrome.bookmarks, options, cb);
     };
     chrome.bookmarks.__patchedCreate = true;
}

// ---------------------------------------------------------
// 2. GENERIC HELPERS
// ---------------------------------------------------------

/**
 * Safe wrapper around chrome.runtime.sendMessage that swallows the
 * "Receiving end does not exist" error when no page is listening.
 */
function safeSend(message) {
     try {
          chrome.runtime.sendMessage(message, () => void chrome.runtime.lastError);
     } catch (_) {
          // Service worker may be stopping; ignore.
     }
}

/**
 * Returns an array of URLs for all open tabs.
 */
async function snapshotOpenUrls() {
     const tabs = await chrome.tabs.query({});
     return tabs.map((t) => t.url).filter(Boolean);
}

/**
 * Sends current open tabs to any listening Navmark pages.
 */
function sendOpenTabsUpdate() {
     snapshotOpenUrls().then((urls) => {
          chrome.runtime.sendMessage(
               { type: 'OPEN_TABS_SNAPSHOT', urls },
               () => void chrome.runtime.lastError
          );
     });
}

// ---------------------------------------------------------
// 3. INSTALL / UPDATE DEFAULTS
// ---------------------------------------------------------

// NOTE: Keep in sync with UI_DEFAULTS in index.js
const DEFAULTS = {
     theme: 'light',
     bgOverrideColor: '#d5c9ffff', // light blue, not currently used
     resumeInLastFolder: true,
     gridColumns: 'auto',
     iconSize: 'large',
     folderPlacement: 'below', // folders below the grid (today's layout); see gridFolders.js
     hideClock: true,
     hideFolderDots: false, // neighbor-folder dots shown by default
     startFolderId: '1', // safe fallback; real value resolved below
     startFolderLabel: 'Bookmarks Bar',
};

// Find the Bookmarks Bar for the start-folder defaults (by folder type, never by name or id).
async function resolveBookmarksBar() {
     const startFolderId = await findBookmarksBarId();
     let startFolderLabel = 'Bookmarks Bar';
     try {
          const [node] = await chrome.bookmarks.get(startFolderId);
          if (node?.title) startFolderLabel = node.title;
     } catch {
          /* keep the default label */
     }
     return { startFolderId, startFolderLabel };
}

// Keys the old paid versions (2.x) stored: Pro flag, saved license, dev override,
// a Pro display choice, and the trial start time. Navmark 3.0+ never reads them.
const OLD_LICENSE_LOCAL_KEYS = ['isProUser', 'proLicense', 'proDevOverride', 'proDisplay'];
const OLD_LICENSE_SYNC_KEYS = ['installTimestamp'];

// Erases the paid version's license and trial data, so no license key is left behind.
// Safe to run on every update: removing a missing key does nothing.
async function removeOldLicenseData() {
     try {
          await chrome.storage.local.remove(OLD_LICENSE_LOCAL_KEYS);
          await chrome.storage.sync.remove(OLD_LICENSE_SYNC_KEYS);
     } catch (err) {
          log('[update] could not remove old license data', err);
     }
}

// On first install, seed default settings (start folder = Bookmarks Bar, DuckDuckGo search);
// on update, backfill missing keys, keep the user's search engine, and erase old license data.
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
     log('🛠️ onInstalled:', reason);

     if (reason === 'install') {
          const resolved = await resolveBookmarksBar();
          const seed = {
               ...DEFAULTS,
               ...resolved,
          };
          await chrome.storage.sync.set(seed);
          // The new-tab page reads the start folder from storage.local, so seed it there too
          // (only if empty, in case a restored profile already has a choice).
          const { defaultFolderId } = await chrome.storage.local.get('defaultFolderId');
          if (!defaultFolderId) {
               await chrome.storage.local.set({ defaultFolderId: resolved.startFolderId });
          }
          // New installs start on the new default web search engine (DuckDuckGo).
          await chrome.storage.local.set({ [ENGINE_STORAGE_KEY]: DEFAULT_ENGINE_KEY });
          log('[install] seeded defaults:', seed);
     } else if (reason === 'update') {
          // Keep existing users on their engine (Google if never chosen); Yahoo -> DuckDuckGo.
          await migrateEngineOnUpdate();
          // Coming from a paid version: erase its license and trial data.
          await removeOldLicenseData();
          // Backfill only missing keys (don’t overwrite user choices)
          const current = await chrome.storage.sync.get(null);
          const patch = {};

          for (const [k, v] of Object.entries(DEFAULTS)) {
               if (!(k in current)) {
                    patch[k] = v;
               }
          }

          if (!('startFolderId' in current)) {
               Object.assign(patch, await resolveBookmarksBar());
          }

          if (Object.keys(patch).length) {
               await chrome.storage.sync.set(patch);
               log('[update] backfilled defaults:', patch);
          }
     }

     // On install/update, send the initial open-tabs update
     sendOpenTabsUpdate();
});

// ---------------------------------------------------------
// 4. BOOKMARK LISTENERS
// ---------------------------------------------------------

// A bookmark was created anywhere: add it to the end of its folder's saved
// Navmark order, then tell open Navmark pages. The lock makes many creates at once
// (Save tabs, "Bookmark all tabs") take turns, so no entry is lost.
chrome.bookmarks.onCreated.addListener(async (id, node) => {
     log('📌 onCreated fired:', node);
     try {
          const key = `bookmarkUserOrder${node.parentId}`;
          await withBookmarkOrderLock(async () => {
               const got = await chrome.storage.local.get(key);
               const arr = Array.isArray(got[key]) ? got[key].slice() : [];

               if (!arr.includes(id)) {
                    arr.push(id); // append at end by default
                    await chrome.storage.local.set({ [key]: arr });
                    debug('[BG upsert after CREATE]', key, arr.length, arr);
               }
          });
     } catch (e) {
          warn('BG upsert failed:', e);
     }

     // Optional: notify UI that something changed
     safeSend({
          type: 'bookmarkChanged',
          action: 'created',
          data: { id, parentId: node.parentId, index: node.index ?? null },
     });
});

// Purpose: tell open Navmark pages a bookmark was removed, and drop its open counts.
chrome.bookmarks.onRemoved.addListener((id, removeInfo) => {
     forgetBookmarkUsage(removeInfo?.node, id);
     safeSend({
          type: 'bookmarkChanged',
          action: 'removed',
          data: {
               id,
               parentId: removeInfo.parentId,
               index: removeInfo.index,
          },
     });
});

// A bookmark was renamed or its URL changed: tell open Navmark pages.
chrome.bookmarks.onChanged.addListener((id, changeInfo) => {
     safeSend({
          type: 'bookmarkChanged',
          action: 'changed',
          data: {
               id,
               title: changeInfo.title ?? null,
               url: changeInfo.url ?? null,
          },
     });
});

// A bookmark was moved: tell open Navmark pages (they update their grids).
chrome.bookmarks.onMoved.addListener((id, moveInfo) => {
     safeSend({
          type: 'bookmarkChanged',
          action: 'moved',
          data: { id, moveInfo }, // { parentId, oldParentId, index, oldIndex }
     });
});

// ---------------------------------------------------------
// 5. TAB LISTENERS
// ---------------------------------------------------------

// Tab opened or closed or changed address: tell open Navmark pages so the Tabs and
// Recent dropdowns can refresh. (No page listens for 'tabUpdate' any more.)
chrome.tabs.onCreated.addListener(() => {
     safeSend({ type: 'tabUpdate' });
});

chrome.tabs.onRemoved.addListener(() => {
     safeSend({ type: 'tabUpdate' });
     safeSend({ type: 'TAB_CLOSED' });
     sendOpenTabsUpdate();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
     if (changeInfo.url) {
          safeSend({
               type: 'TAB_URL_CHANGED',
               tabId,
               url: changeInfo.url,
          });
          sendOpenTabsUpdate();
     }
});

chrome.tabs.onReplaced.addListener(() => {
     safeSend({ type: 'TAB_REPLACED' });
     sendOpenTabsUpdate();
});

// ---------------------------------------------------------
// 6. STARTUP BEHAVIOR
// ---------------------------------------------------------

// On browser startup, make sure there is exactly one pinned Navmark tab.
// Chrome's own startup tab is a new tab, which Navmark shows (it reports as
// chrome://newtab/, not as index.html). If there's no pinned Navmark tab yet,
// that startup tab is pinned instead of opening a second one; only when there
// is no Navmark tab at all is a new pinned one created.
chrome.runtime.onStartup.addListener(() => {
     ensurePinnedNavmarkTab().catch((err) => console.warn('[startup] pinned tab failed', err));
});

// Pins an existing Navmark tab, or opens a pinned one in the background, unless
// a pinned Navmark tab is already there (for example restored by Chrome).
async function ensurePinnedNavmarkTab() {
     // Chrome may still be opening its startup windows: wait briefly for a tab.
     for (let i = 0; i < 6 && (await chrome.tabs.query({})).length === 0; i++) {
          await new Promise((r) => setTimeout(r, 500));
     }

     // New tabs show Navmark only while "Use Navmark on new tabs" is on.
     const { useTabmarkOnNewTab = true } = await chrome.storage.sync.get('useTabmarkOnNewTab');
     const isNavmarkTab = (t) => {
          const url = t.url || t.pendingUrl || '';
          if (url.startsWith(APP_URL)) return true;
          return useTabmarkOnNewTab && /^(chrome|edge):\/\/newtab\/?$/.test(url);
     };

     const navmarkTabs = (await chrome.tabs.query({})).filter(isNavmarkTab);
     if (navmarkTabs.some((t) => t.pinned)) return; // already there

     if (navmarkTabs.length) {
          await chrome.tabs.update(navmarkTabs[0].id, { pinned: true }); // pin the startup tab
          return;
     }

     // ?source=startup makes the page show Navmark even if new tabs don't use it.
     await chrome.tabs.create({ url: `${APP_URL}?source=startup`, pinned: true, active: false });
}

// ---------------------------------------------------------
// 7. ACTION (TOOLBAR ICON) HANDLER
// ---------------------------------------------------------

// Toolbar button click opens Navmark. Note: manifest.json gives the button a pop-up
// (popup.html), and Chrome doesn't send this event when a pop-up is set.
chrome.action.onClicked.addListener(() => {
     chrome.tabs.create({ url: APP_URL });
});

// ---------------------------------------------------------
// 8. MESSAGE HANDLERS
// ---------------------------------------------------------

 // Answers 'GET_OPEN_URLS' right away from the cache, then refreshes the cache.
 // Note: the cache is empty until the first refresh, so the first answer after the
 // service worker starts can be an empty list.
 chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'GET_OPEN_URLS') {
    log('[bg] GET_OPEN_URLS received', msg.requestId);

    // ✅ respond immediately to beat the "unhandled" responder
    sendResponse({
      ok: true,
      urls: OPEN_URLS_CACHE,
      ts: OPEN_URLS_CACHE_TS,
      requestId: msg.requestId,
      responder: 'bg:GET_OPEN_URLS(sync-cache)'
    });

    // optional: refresh cache in the background (no sendResponse here)
    snapshotOpenUrls()
      .then((urls) => {
        setOpenUrlsCache(urls);
      })
      .catch((err) => console.warn('[bg] snapshotOpenUrls refresh failed', err));

    return; // no need return true because we responded sync
  }
});



// ---------------------------------------------------------
// 9. DROPDOWN MENU OPTIONS
// ---------------------------------------------------------

// Creates Navmark's right-click menu items (once, on install or update).
chrome.runtime.onInstalled.addListener(() => {
     // 1) Open dashboard from anywhere
     chrome.contextMenus.create({
          id: 'open-dashboard',
          title: 'Open Navmark Dashboard',
          contexts: ['all'],
     });

     // 2) Bookmark the current page
     chrome.contextMenus.create({
          id: 'bookmark-page',
          title: 'Save this page to Navmark',
          contexts: ['page'],
     });

     // 3) Bookmark a link without opening it
     chrome.contextMenus.create({
          id: 'bookmark-link',
          title: 'Save this link to Navmark',
          contexts: ['link'],
     });

     // 4) Search highlighted text with user’s chosen engine
     chrome.contextMenus.create({
          id: 'search-selection',
          title: 'Search selection with Navmark engine',
          contexts: ['selection'],
     });
});

// Handles Navmark's right-click menu items (open dashboard, save page/link, search selection).
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
     //log('[Navmark] context menu clicked:', info, tab);

     if (info.menuItemId === 'open-dashboard') {
          //log('[Navmark] open-dashboard chosen');
          return openOrFocusDashboard();
     }

     if (info.menuItemId === 'bookmark-page') {
          //log('[Navmark] bookmark-page chosen, tab:', tab);
          if (tab?.url) {
               return quickBookmark(tab.title || tab.url, tab.url);
          }
          //console.warn('[Navmark] bookmark-page: no tab.url!');
          return;
     }

     if (info.menuItemId === 'bookmark-link') {
          //log('[Navmark] bookmark-link chosen, linkUrl:', info.linkUrl);
          if (info.linkUrl) {
               return quickBookmark(info.linkUrl, info.linkUrl);
          }
          //console.warn('[Navmark] bookmark-link: no linkUrl!');
          return;
     }

     if (info.menuItemId === 'search-selection' && info.selectionText) {
         //log('[Navmark] search-selection chosen, text:', info.selectionText);
          const engine = await loadEngineKey();
          return runWebSearch(engine, info.selectionText);
     }
});

// A second 'GET_OPEN_URLS' listener that answers with a fresh list. Its answer is
// ignored because the listener above has already replied (see the cleanup notes).
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
     if (msg?.type === 'GET_OPEN_URLS') {
          log('[bg] GET_OPEN_URLS received');

          snapshotOpenUrls()
               .then((urls) => {
                    log('[bg] replying with', urls.length, 'urls');
                    sendResponse({ ok: true, urls });
               })
               .catch((err) => {
                    console.warn('[bg] GET_OPEN_URLS failed:', err);
                    sendResponse({ ok: false, error: String(err) });
               });

          return true;
     }
});

// Switches to an open Navmark tab, or opens one (right-click "Open Navmark Dashboard").
async function openOrFocusDashboard() {
     const url = chrome.runtime.getURL('index.html');

     const tabs = await chrome.tabs.query({});
     const existing = tabs.find((t) => t.url === url);

     if (existing) {
          await chrome.tabs.update(existing.id, { active: true });
          await chrome.windows.update(existing.windowId, { focused: true });
     } else {
          await chrome.tabs.create({ url });
     }
}

// Folder for quick bookmarks: the user's default start folder, else the Bookmarks Bar.
async function getDefaultFolderId() {
     const { defaultFolderId } = await chrome.storage.local.get('defaultFolderId');
     return defaultFolderId || (await findBookmarksBarId());
}

// Saves a page or link as a bookmark in the start folder (right-click menu).
// Does nothing without a URL.
async function quickBookmark(title, url) {
     if (!url) {
          console.warn('[Navmark] quickBookmark called without a URL:', { title, url });
          return;
     }

     try {
          const parentId = await getDefaultFolderId();
          const bookmark = await chrome.bookmarks.create({
               parentId,
               title: title || url,
               url,
          });
          log('[Navmark] quickBookmark created:', bookmark);
     } catch (err) {
          console.error('[Navmark] quickBookmark failed:', err, { title, url });
     }
}

