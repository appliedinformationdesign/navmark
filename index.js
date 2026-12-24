// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// index.js — the main Navmark page (index.html: the new tab page).
//
// Everything you see on the new tab page is driven from here: the top bar
// (clock, the Bookmarks / Folders / Tabs / Recent search pills and their
// dropdowns, web search, the Settings menu), the breadcrumb and neighbor-folder
// dots, the bookmark grid and folder cards, drag and drop, and the bookmark
// pop-ups (hover pop-up, Bookmark Manager, Add New Bookmark, Add Folder).
//
// Rough map, top to bottom (search for these names to jump there):
//   - imports, global constants and shared state (`let currentFolderId`, ...)
//   - scroll lock, Esc router, drag auto-scroll, dragSettled
//   - reflowGridFromOrder: re-lay the grid after a reorder
//   - Dropdowns manager (used by Tabs), ensureDropdownHeader (shared header)
//   - setup functions, mapChromeTreeToFolderTree (Chrome tree -> Navmark tree)
//   - renderFolderView: draws a folder's page; renderBookmarkCard, renderFolderCard
//   - hover pop-up (buildPreview), drag and drop (bindDragAndDrop, bindGridGapDrops)
//   - renderBreadcrumb, renderSiblingNav (neighbor-folder dots), grid columns
//   - Add Folder pop-up, Bookmark Manager / Add New Bookmark (showBookmarkModal)
//   - URL checking (normalizeUrlForBookmark), export, folder pickers
//   - search dropdowns: findBookmarks, findTabs (+ Save and Close Tabs),
//     findHistorySearch (Recent), findFolders
//   - web search (initSearchEnginesUI), Settings menu (initHelpMenuUI)
//   - Navmark dialogs (navmarkConfirm, navmarkAlert, nmNotice)
//   - startup: guardNewTabThenBoot -> loadConfigThenBoot -> onReady
//
// Some modules hold their own parts: folderList.js (folder quick list),
// gridFolders.js (folders inside the grid), settingsPanel.js / settingsForm.js
// (Settings), clickHistory.js (My Bookmark Use), aipublic.js (Discover), and
// utils/ (search engines, theme, Bookmarks Bar lookup, usage counts, drag scroll).
//
// Storage keys used here include bookmarkUserOrder<folderId> (local: the drag
// order of a folder, which Navmark keeps; Chrome's own order is not changed),
// markedBookmarks (local: selected bookmarks) and the settings in storage.sync.
//
// Note: this file is large and has older code left in it. Anything described in
// a comment as "not called", "leftover" or "old" is unused; see the Code quality
// log in the plan doc before relying on it.
// @ts-check
// above: encourage VScode to highlight unattached function calls
// Navmark

import { openPublicAIModal } from './aipublic.js';
import { openSettingsPanel } from './settingsPanel.js';
import { openClickHistory } from './clickHistory.js';
import { initFolderManager, showFolderManager } from './folderManager.js';
import {
     recordBookmarkOpens,
     getBookmarkUsage,
     summarizeUsage,
     // usageStatsHtml, // hover Opens | Per week | Since last strip: consider for future implementation (see usageStripFor)
     lastOpenedLineHtml,
     // usageLineHtml, // Bookmark Manager usage line: consider for future implementation (see usageLineFor)
     getRecordingState,
     MODE_KEY,
} from './utils/usageStats.js';
import { applyThemeSetting, followSystemTheme } from './utils/theme.js';
import {
     ENGINE_STORAGE_KEY,
     availableEngines,
     engineIconUrl,
     getEngine,
     loadEngineKey,
     runWebSearch,
} from './utils/searchEngines.js';
import {
     findBookmarksBarId,
     pickBookmarksBar,
     rememberRootFolders,
     rootFolderSuffix,
     rootFolderOrigin,
     isHiddenRootFolder,
} from './utils/bookmarkRoots.js';
import { applyStoredBackground, watchBackgroundChanges } from './settingsForm.js';
import {
     initFolderList,
     toggleFolderList,
     closeFolderList,
     isFolderListOpen,
     FOLDER_LIST_PANEL_ID,
} from './folderList.js';
import {
     initGridFolders,
     loadFolderPlacement,
     foldersInGrid,
     foldersBelow,
     arrangeGridFolders,
     moveInGrid,
     moveGroup,
     dropZone,
     findGridGap,
     showGapLine,
} from './gridFolders.js';

//-- global CONST DEFINITIONS HERE --
const folderGrid = document.getElementById('folder-grid');
const bookmarkGrid = document.getElementById('bookmark-grid');
const IGNORE_ARTICLES = /^(the|a|an)\s+/i; //for sibling sort
// Title helpers for sorting the neighbor-folder dots A to Z: cleanTitle gives
// "Untitled" for empty names; sortKey also drops a leading "The", "A" or "An".
const cleanTitle = (t) => t?.trim() || 'Untitled'; //sibling sort
const sortKey = (t) => cleanTitle(t).replace(IGNORE_ARTICLES, '').toLowerCase(); //sibling sort
const navContainerId = 'sibling-nav-bar'; //sibling sort race condition prevent
const navHostId = 'sibling-nav-host'; // sibling sort race condition prevent
// Optional: one fast collator for consistent A→Z
const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

const DEV = localStorage.DEV_LOGS === '1';

// Developer logging: these print only when localStorage.DEV_LOGS is '1',
// so normal users see a quiet console. log, debug and warn mirror console.*.
const log = (...a) => DEV && console.log(...a);
const debug = (...a) => DEV && console.debug(...a);
const warn = (...a) => DEV && console.warn(...a); // optional for noisy warns

const __createdSeen = new Map(); // id -> timestamp for bookmark creation
const CREATED_TTL_MS = 2500; // for bookmark creation

// Legacy storage key (keep for backwards compatibility)
const KEY_USE_NAVMARK_ON_NEW_TAB = 'useTabmarkOnNewTab';

// Shared defaults - for user choice of new tab function
const DEFAULT_SETTINGS = { [KEY_USE_NAVMARK_ON_NEW_TAB]: true };

// ========= screen lock while dropdown open =============
// Global dropdown scroll-lock manager// Global dropdown scroll-lock manager
(() => {
     if (window.__dropdownLockManager) return;

     let activeLocks = 0;

     // Adds the CSS class that stops the page behind a dropdown from scrolling.
     function applyLock() {
          document.documentElement.classList.add('dropdown-lock');
          document.body.classList.add('dropdown-lock');
     }

     // Removes the scroll-stop class so the page scrolls again.
     function clearLock() {
          document.documentElement.classList.remove('dropdown-lock');
          document.body.classList.remove('dropdown-lock');
     }

     // Counts one more open dropdown; the first one turns the scroll lock on.
     function lock() {
          activeLocks++;
          log('[lock] +1 →', activeLocks); // use log for now
          if (activeLocks === 1) applyLock();
     } //lock background scroll

     // Counts one dropdown closing; the lock comes off when none are left open.
     function unlock() {
          if (activeLocks > 0) activeLocks--;
          log('[lock] -1 →', activeLocks);
          if (activeLocks === 0) clearLock();
     } //unlock background scroll when dropdown closes

     // Forgets all locks at once (used when the page is hidden or unloaded).
     function reset() {
          activeLocks = 0;
          clearLock();
     }

     // Safety: if the page is being hidden/unloaded, don't leave the lock on
     window.addEventListener('beforeunload', reset);
     document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'hidden') reset();
     });

     window.__dropdownLockManager = { lock, unlock, reset };
})();

/**
 * Ensure a selected row is visible inside a scroll container, with a buffer
 * so it doesn't get tucked under the header or stuck on the very bottom.
 *
 * @param {Object} opts
 * @param {HTMLElement} opts.container - The scrolling container element
 * @param {string} opts.rowSelector    - CSS selector for individual result rows
 * @param {number} opts.selectedIndex  - Index of currently selected row
 * @param {number} [opts.bufferRows=1] - How many row-heights to keep as margin
 */
function ensureSelectedVisible({ container, rowSelector, selectedIndex, bufferRows = 1 }) {
     if (!container) return;

     const rows = container.querySelectorAll(rowSelector);
     if (!rows.length) return;
     if (selectedIndex < 0 || selectedIndex >= rows.length) return;

     const el = rows[selectedIndex];
     const rowHeight = el.offsetHeight || 0;

     const elTop = el.offsetTop;
     const elBottom = elTop + rowHeight;

     const viewTop = container.scrollTop;
     const viewBottom = viewTop + container.clientHeight;

     const topBuffer = bufferRows * rowHeight;
     const bottomBuffer = bufferRows * rowHeight;

     // If it's too close to / above the top, scroll up, leaving a buffer.
     if (elTop < viewTop + topBuffer) {
          const targetTop = elTop - topBuffer;
          container.scrollTop = Math.max(targetTop, 0);
          return;
     }

     // If it's too close to / below the bottom, scroll down, leaving a buffer.
     if (elBottom > viewBottom - bottomBuffer) {
          const targetTop = elBottom - container.clientHeight + bottomBuffer;
          container.scrollTop = Math.max(targetTop, 0);
          return;
     }
}

// ======= ORDER & GRID DEBUG =======
window.__DBG = {
     enabled: true, // flip to false to silence logs
     last: {},

     // Chrome's canonical children order (by native index)
     async chromeChildIds(folderId) {
          try {
               const kids = await new Promise((res) =>
                    chrome.bookmarks.getChildren(String(folderId), res)
               );
               return kids.map((k) => k.id);
          } catch (e) {
               console.warn('chromeChildIds error', e);
               return [];
          }
     },

     // User order (what drag/drop should persist/use)
     async userOrder(folderId) {
          const key = `bookmarkUserOrder${String(folderId)}`;
          const obj = await chrome.storage.local.get(key);
          return Array.isArray(obj[key]) ? obj[key].slice() : [];
     },

     // IDs the grid currently shows (what the user sees)
     domIds() {
          const grid = document.querySelector('#bookmark-grid');
          if (!grid) return [];
          return [...grid.querySelectorAll('.bookmark-card[data-bmid]')].map(
               (el) => el.dataset.bmid
          );
     },

     // One shot: fetch all three vectors, compare, and log
     async logState(tag, folderId) {
          if (!this.enabled) return;
          const [chromeIds, userIds] = await Promise.all([
               this.chromeChildIds(folderId),
               this.userOrder(folderId),
          ]);
          const domIds = this.domIds();

          const missingInUser = chromeIds.filter((x) => !userIds.includes(x));
          const missingInDom = userIds.filter((x) => !domIds.includes(x));
          const extrasInDom = domIds.filter((x) => !userIds.includes(x));

          const delta = {
               len: { chrome: chromeIds.length, user: userIds.length, dom: domIds.length },
               missingInUser, // Chrome has these, user-order lacks them
               missingInDom, // user-order has these, DOM lacks them  👈 common cause of vanish
               extrasInDom, // DOM shows cards not present in user-order
          };

          if (DEV) {
               console.groupCollapsed(`[DBG] ${tag}  folder=${folderId}`);
               console.log('chromeIds (native):', chromeIds);
               console.log('userOrder (stored):', userIds);
               console.log('domIds   (grid):   ', domIds);
               console.log('delta:', delta);
               console.groupEnd();
          }

          // keep last snapshot for quick manual comparison
          this.last = { tag, folderId, chromeIds, userIds, domIds, delta };
     },

     // Quick assert that a given id exists everywhere
     async assertPresence(id, folderId, label = '') {
          const [chromeIds, userIds] = await Promise.all([
               this.chromeChildIds(folderId),
               this.userOrder(folderId),
          ]);
          const domIds = this.domIds();
          if (DEV) console.log(`[DBG] presence ${label} id=${id}`, {
               inChrome: chromeIds.includes(String(id)),
               inUser: userIds.includes(String(id)),
               inDOM: domIds.includes(String(id)),
          });
     },
};

///////////////////////////////////////////////////////////////////////////////////
//click on scrim to close a dropdown
const scrim = document.getElementById('dropdown-scrim');
scrim?.addEventListener('pointerdown', () => window.__closeAIModal?.());

///get scrim to cover entire width
(function setScrollbarWidthVar() {
     const sbw = window.innerWidth - document.documentElement.clientWidth;
     document.documentElement.style.setProperty('--sbw', `${sbw}px`);
})();

////////////////////////////////////////////////////////////////////////////////////

//manage favicon toggle
let USE_FAVICON_SERVICE = true;

chrome.storage.sync.get({ useFaviconService: true }, (items) => {
     USE_FAVICON_SERVICE = !!items.useFaviconService;
});

// Site icons toggled in Settings (this tab or another): redraw the grid with the new icons
chrome.storage.onChanged.addListener((changes, area) => {
     if (area !== 'sync' || !changes.useFaviconService) return;
     USE_FAVICON_SERVICE = changes.useFaviconService.newValue !== false;
     if (currentFolderId) refreshBookmarkTreeAndRender(currentFolderId);
});

// The one place that picks a card or list icon: Google's site icon for http(s)
// pages, or a letter icon when Site icons is off or the address isn't a web page.
function getInitialIconSrc(title, url) {
     const label = title || url || '?';

     if (!url || !USE_FAVICON_SERVICE) {
          return generateLetterIcon(label);
     }

     try {
          const u = new URL(url);

          // ✅ Only use favicon service for real web pages
          if (u.protocol !== 'http:' && u.protocol !== 'https:') {
               return generateLetterIcon(label);
          }

          return `https://www.google.com/s2/favicons?sz=48&domain=${u.hostname}`;
     } catch (e) {
          console.warn('Invalid URL while generating favicon:', url, e);
          return generateLetterIcon(label);
     }
}

//initial status for create bookmark modal
window.__bmReturn = 'none';

/**
 * syncUserOrderWithChrome(folderId, options?)
 * Repairs Navmark's saved drag order for one folder so it matches the bookmarks
 * Chrome really has there. Keeps the user's order for bookmarks that still exist,
 * drops ones that were deleted or moved away, removes duplicates, and adds new
 * bookmarks at the end. (appendMode 'end' and 'chrome' currently do the same thing.)
 *
 * @param {string|number} folderId
 * @param {Object} [opts]
 * @param {'end'|'chrome'} [opts.appendMode='end']  Where new ids go (both modes append today).
 * @param {boolean} [opts.write=true]  If false, returns the repaired array without saving it.
 * @param {boolean} [opts.log=false]   If true, prints what changed to the console.
 * @returns {Promise<{before: string[], after: string[], added: string[], removed: string[], deduped: string[]}>}
 */
function syncUserOrderWithChrome(folderId, opts = {}) {
     // Inside the order lock so a repair can't overwrite a bookmark the background
     // is adding at the same moment (utils/bookmarkOrder.js).
     return withBookmarkOrderLock(() => syncUserOrderWithChromeNow(folderId, opts));
}

// The repair work for syncUserOrderWithChrome; call only inside the order lock.
async function syncUserOrderWithChromeNow(folderId, opts = {}) {
     const { appendMode = 'end', write = true, log = false } = opts;
     const fid = String(folderId);
     const key = `bookmarkUserOrder${fid}`;

     // 1) Live Chrome bookmark children for this folder (bookmarks only)
     const children = await new Promise((res) => chrome.bookmarks.getChildren(fid, res));
     const chromeIds = children.filter((n) => !!n.url).map((n) => n.id);
     const chromeSet = new Set(chromeIds);

     // 2) Current user order (may be missing, contain dupes, or stale IDs)
     const got = await chrome.storage.local.get(key);
     const before = Array.isArray(got[key]) ? got[key].slice() : [];

     // 3) De-duplicate user order while preserving first occurrence
     const seen = new Set();
     const deduped = [];
     for (const id of before) {
          if (!seen.has(id)) {
               seen.add(id);
               deduped.push(id);
          }
     }

     // 4) Drop IDs that no longer exist as bookmarks in this folder
     const kept = deduped.filter((id) => chromeSet.has(id));

     // 5) Determine new IDs that Chrome has but user order lacks
     const keptSet = new Set(kept);
     const missing = chromeIds.filter((id) => !keptSet.has(id));

     // 6) Compose the repaired array (preserve kept user order; append missing)
     let after;
     if (appendMode === 'chrome') {
          // Kept (user order) + the remaining Chrome children in Chrome's native order
          after = kept.concat(missing);
     } else {
          // 'end' — same as above today, but we could change policy later if desired
          after = kept.concat(missing);
     }

     // 7) Persist if changed
     const changed = after.length !== before.length || after.some((id, i) => id !== before[i]);
     if (changed && write) {
          await chrome.storage.local.set({ [key]: after });
     }

     if (log) {
          const removed = deduped.filter((id) => !chromeSet.has(id));
          console.debug('[syncUserOrderWithChrome]', {
               folderId: fid,
               beforeLen: before.length,
               afterLen: after.length,
               keptLen: kept.length,
               added: missing,
               removed,
               changed,
          });
     }

     return {
          before,
          after,
          added: missing,
          removed: deduped.filter((id) => !chromeSet.has(id)),
          deduped,
     };
}
////////////end syncUserOrderWithChrome(folderId, options?)

// sweep occasionally (optional) //related to bookmark creation
setInterval(() => {
     const now = Date.now();
     for (const [id, t] of __createdSeen) if (now - t > CREATED_TTL_MS) __createdSeen.delete(id);
}, 5000);

// True if this bookmark id was already seen being created in the last 2.5 seconds
// (and records it if not). Stops one new bookmark from being handled twice.
function seenCreated(id) {
     const now = Date.now();
     const last = __createdSeen.get(id) || 0;
     if (now - last < CREATED_TTL_MS) return true;
     __createdSeen.set(id, now);
     return false;
}

//////////////////////////////////////////////////////////
//The single global desciion-maker for ESC - esc router
//Only one document-level keydown listener for Escape that clears selections. (This router.)
// All dropdown open detection includes:
// manager _state.panel, OR
// computedStyle display for each dropdown id
// The router checks "search text exists" using element ids, not activeElement focus.
(function installEscRouter() {
     if (window.__navmarkEscRouterInstalled) return;
     window.__navmarkEscRouterInstalled = true;

     document.addEventListener(
          'keydown',
          (e) => {
               if (e.key !== 'Escape') return;

               // 1) Modal wins
               if (window.modalOpen) {
                    // let existing modal ESC handler close it
                    return;
               }

               // 1b) Folder quick list: Esc just closes it
               if (isFolderListOpen()) {
                    closeFolderList();
                    e.preventDefault();
                    e.stopPropagation();
                    return;
               }

               // 2) Dropdowns win over selection
               if (isAnyDropdownOpenRobust()) {
                    // If ANY of the search inputs has text, clear it and keep dropdown open.
                    // (Do not rely on activeElement; focus can be on buttons inside dropdown.)
                    const candidates = [
                         '#bookmark-search-input',
                         '#find-folders',
                         '#tab-switcher-bar',
                         '#tab-history-bar',
                         '#web-search-input',
                    ];

                    for (const sel of candidates) {
                         const el = document.querySelector(sel);
                         if (!el) continue;

                         const val = (el.value || '').trim();
                         if (!val) continue;

                         // Clear and notify listeners
                         el.value = '';
                         el.dispatchEvent(new Event('input', { bubbles: true }));

                         // Optional: keep focus in the same field if it was active
                         // (or just focus the one we cleared)
                         try {
                              el.focus({ preventScroll: true });
                         } catch {}
                         try {
                              el.select?.();
                         } catch {}

                         e.preventDefault();
                         e.stopPropagation();
                         return;
                    }

                    // No query text anywhere => ESC does nothing while a dropdown is open
                    e.preventDefault();
                    e.stopPropagation();
                    return;
               }

               // 2b) Settings panel open: its own Esc closes it; keep the selection
               if (document.getElementById('settings-panel')?.hidden === false) return;

               // 3) No dropdown open => ESC clears selection (bookmarks and folders)
               if (document.querySelector(SELECTED_CARDS)) {
                    clearAllMarkedBookmarks();
                    e.preventDefault();
                    e.stopPropagation();
               }
          },
          true
     );
})();
////////////////////////////////////end new Esc handler

///////////////////////////////////
// -- Global State (mutable/shared across functions) --
let _siblingNavRenderToken = 0; //sibling sort
let ui; //make this global so assignment in onReady available everywhere.
let bookmarkMap = new Map();
let bookmarksTree;
let currentFolderId = null;
let currentFolder = null;
let addBookmarkModal = null; // --- Add Bookmark Modal Logic ---
let currentDraggedBookmarkId = null; //setting global to fix doublebookmark grid
let currentDraggedFolderId = null; // folder card being dragged (for the grid gap line)
let currentDragGroup = null; // ids being dragged together (selected bookmarks and folders), or null
let lastRenderTime = 0;
let lastRenderId = null; ///////// Smart renderFolderView Trace Snippet

// ⬅️ put near other globals
let tabInput = null;
let tabDropdown = null;

let BOOTING = true;
let closeHistoryDropdown = null;

let renderQueue = Promise.resolve(); // serializes renders

//new faster bookmark dropdown
let __bmIndex = null; // flat, precomputed bookmark index
let __bmIndexDirty = true; // invalidate on changes
let __lastResults = []; // for instant show on focus

const BRANDING_ID = 'root-branding';

// Logo for the empty top-level folder. Two bundled copies (light and dark text);
// CSS shows the one that matches the current theme, so switching themes needs no redraw.
const BRANDING_IMG_LIGHT_URL = chrome.runtime.getURL('icons/BrandingPlate-light.png');
const BRANDING_IMG_DARK_URL = chrome.runtime.getURL('icons/BrandingPlate-dark.png');

// Click target is hard-coded; changing it requires an extension update:
const BRANDING_LINK = '';

// Insert the Navmark logo at the top of the bookmark section (top-level folder only).
function showRootBranding() {
     const section = document.getElementById('bookmark-section');
     if (!section) return;

     // avoid duplicates
     if (section.querySelector('#' + BRANDING_ID)) return;

     const wrapper = document.createElement('div');
     wrapper.id = BRANDING_ID;

     const frame = document.createElement('div');
     frame.className = 'brand-frame';

     // One image per theme; CSS hides the other
     const imgs = [
          [BRANDING_IMG_LIGHT_URL, 'brand-for-light'],
          [BRANDING_IMG_DARK_URL, 'brand-for-dark'],
     ].map(([src, cls]) => {
          const img = document.createElement('img');
          img.src = src;
          img.alt = 'Navmark Start Page by Applied Information Design';
          img.className = cls;
          img.decoding = 'async';
          return img;
     });

     let holder = frame;
     if (BRANDING_LINK) {
          const a = document.createElement('a');
          a.href = BRANDING_LINK;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.ariaLabel = 'Learn more';
          frame.appendChild(a);
          holder = a;
     }
     imgs.forEach((img) => holder.appendChild(img));

     wrapper.appendChild(frame);
     section.insertBefore(wrapper, section.firstChild);
}

// Removes the Navmark logo from the top-level page, if it is showing.
function hideRootBranding() {
     const node = document.getElementById(BRANDING_ID);
     if (node && node.parentNode) node.parentNode.removeChild(node);
}

// Shows the Navmark logo only on the empty top level (the invisible root folder),
// and hides the empty grid there so it takes no space; hides the logo everywhere else.
function updateRootBrandingGuard(currentFolderId) {
     const grid = document.getElementById('bookmark-grid');
     const hasBookmarks = !!(grid && grid.children && grid.children.length > 0);

     const isRoot =
          currentFolderId === 0 ||
          currentFolderId === '0' ||
          currentFolderId === 'root' ||
          currentFolderId === 'Top' ||
          (bookmarksTree && String(currentFolderId) === String(bookmarksTree.id));

     if (isRoot && !hasBookmarks) {
          // hide the empty grid so it doesn't reserve space
          if (grid) grid.style.display = 'none';
          showRootBranding();
     } else {
          if (grid) grid.style.display = ''; // restore default (grid/flex/etc.)
          hideRootBranding();
     }
}

///end branding section

//----------------------------------------------------
//-- BOOKMARK DRAG SCROLLING
//----------------------------------------------------

import { createDragAutoScroller } from './utils/dragScroller.js';
import { withBookmarkOrderLock } from './utils/bookmarkOrder.js';
import { openLink, openLinks } from './utils/openLink.js';
import { matchQueryWords, wordsOf, plainWordsRank, filterByRank } from './utils/searchMatch.js';

const dragAutoScroll = createDragAutoScroller({
     edgePx: 100,
     maxSpeed: 15,
     minSpeed: 3,
     // If we scroll a div instead of the window, return that element here:
     // getScrollTarget: () => document.querySelector("#bookmark-grid-scroll"),
});

//feed pointer updates globally (capture) + start/stop globally
//override chrome native scroll
(function bindGlobalDragAutoScroll() {
     if (window.__navmarkDragAutoScrollBound) return;
     window.__navmarkDragAutoScrollBound = true;

     document.addEventListener(
          'dragover',
          (e) => {
               // ensures dragover fires consistently across the whole window
               e.preventDefault();
               dragAutoScroll.updatePointer(e);
          },
          true // capture: works even over topbars / overlays
     );

     document.addEventListener('dragstart', () => dragAutoScroll.start(), true);
     document.addEventListener('dragend', () => dragAutoScroll.stop(), true);
     document.addEventListener('drop', () => dragAutoScroll.stop(), true);
     window.addEventListener('blur', () => dragAutoScroll.stop(), true);
})();

// ---------------------------------------------------------------------------
// Let a drag finish before the grid is redrawn.
// A drop used to redraw the grid right away, removing the card being dragged
// while Chrome was still finishing the drag. Chrome then never sends that card
// its "dragend", and twice (Dec 15) Chrome's drag images stopped working on
// every page until a restart. Redraws now wait for dragend (or 500 ms at most).
// ---------------------------------------------------------------------------
let pageDragActive = false;
let dragEndWaiters = [];

(function bindDragFinishTracking() {
     document.addEventListener('dragstart', () => (pageDragActive = true), true);
     document.addEventListener(
          'dragend',
          () => {
               pageDragActive = false;
               const waiters = dragEndWaiters;
               dragEndWaiters = [];
               waiters.forEach((done) => done());
          },
          true
     );
})();

// Resolves once no drag started on this page is still in progress (dragend has
// fired), or after maxMs if dragend never comes. Call before removing cards.
function dragSettled(maxMs = 500) {
     if (!pageDragActive) return Promise.resolve();
     return new Promise((resolve) => {
          const timer = setTimeout(() => {
               pageDragActive = false; // dragend was lost; don't make later redraws wait
               dragEndWaiters = dragEndWaiters.filter((d) => d !== done);
               resolve();
          }, maxMs);
          // Called when dragend arrives: cancels the 500 ms fallback timer and lets the redraw go ahead.
          function done() {
               clearTimeout(timer);
               resolve();
          }
          dragEndWaiters.push(done);
     });
}

//----------------------------------------------------
//--END BOOKMARK DRAG SCROLLING
//----------------------------------------------------

// Marks the bookmark search index and the cached tree as out of date, so the next
// search rebuilds them. Called whenever bookmarks are added, removed, moved or renamed.
function markBookmarksDirty() {
     __bmIndexDirty = true;
     // also invalidate the tree snapshot so paths are correct
     window.bookmarksTree = null;
}

const KEY_HIDE_CLOCK = 'hideClock';
const KEY_HIDE_FOLDER_DOTS = 'hideFolderDots';

//for first installation - starting points for good user experience
//Change defaults in background.js only; copy here when changing version."

const UI_DEFAULTS = {
     theme: 'light',
     bgOverrideColor: '#6b0015',
     resumeInLastFolder: true,
     gridColumns: 'auto',
     iconSize: 'large',
     folderPlacement: 'below',
     hideClock: true,
     hideFolderDots: false,
     startFolderId: '1',
     startFolderLabel: 'Bookmarks Bar',
};

// Container holding the current folder's tiles
const gridEl = () => document.getElementById('bookmark-grid');

// Find a tile by bookmark id (each tile needs data-bmid="<id>")
const tileById = (id) => gridEl()?.querySelector(`[data-bmid="${CSS.escape(String(id))}"]`);

// Re-lay the bookmark grid in a new order (after a drag to reorder), reusing the
// cards already on screen. Holds the page's scroll position while it works.
async function reflowGridFromOrder(folderId, orderOpt) {
     await dragSettled(); // never pull the dragged card out mid-drag
     const scrollHold = holdPageScroll();
     try {
          await reflowGridFromOrderInner(folderId, orderOpt);
     } finally {
          scrollHold.release();
     }
}

// The work of reflowGridFromOrder. Cards move into a fragment one by one and the
// loop can pause for bookmark lookups, so the grid is briefly empty (hence the hold).
async function reflowGridFromOrderInner(folderId, orderOpt) {
     const key = `bookmarkUserOrder${folderId}`;
     let order = orderOpt;

     if (!order) {
          const got = await chrome.storage.local.get(key);
          order = Array.isArray(got[key]) ? got[key] : [];
     }

     const grid = gridEl();
     if (!grid) return;

     const existing = new Map(
          [...grid.querySelectorAll('.bookmark-card[data-bmid]')].map((el) => [el.dataset.bmid, el])
     );

     const frag = document.createDocumentFragment();

     for (const id of order) {
          let el = existing.get(String(id));
          if (!el) {
               try {
                    const nodes = await chrome.bookmarks.get(String(id));
                    const node = nodes?.[0];

                    // 🚫 Skip non-bookmark nodes early
                    if (!node || !node.url) {
                         debug?.('reflowGridFromOrder: skipping non-URL node', node);
                         continue;
                    }

                    const newEl = renderBookmarkCard(node); // no auto-append
                    if (!(newEl instanceof Element)) {
                         console.warn('renderBookmarkCard returned non-element for', id, newEl);
                         continue;
                    }

                    newEl.dataset.bookmarkId = String(id);
                    newEl.dataset.bmid = String(id);
                    el = newEl;
               } catch (err) {
                    console.warn('reflowGridFromOrder: error rebuilding tile', id, err);
                    continue;
               }
          }

          if (el) {
               frag.appendChild(el);
          }
     }

     const ghost = grid.querySelector('.add-refresh-bookmark');
     const folderGhost = grid.querySelector('.add-folder-ghost');
     grid.innerHTML = '';
     grid.appendChild(frag);
     if (ghost) grid.appendChild(ghost);
     if (folderGhost) grid.appendChild(folderGhost);

     await arrangeGridFolders(); // put folder cards back, if they're shown in the grid
}

// Insert/Move a child element to a specific index within the grid
function insertAtIndex(parent, child, idx) {
     const kids = parent.children;
     if (!kids || idx >= kids.length) parent.appendChild(child);
     else parent.insertBefore(child, kids[idx]);
}

chrome.runtime.onMessage.addListener(async (msg, sender, sendResponse) => {
     if (msg.type !== 'bookmarkChanged') return;
     const { action, data } = msg;

     if (action === 'moved') {
          const { id, moveInfo } = data;
          const curFolder = currentFolderId; //  current folder view id
          const grid = gridEl(); // helper // Container holding the current folder's tiles

          //Case A) reorder within current folder — same parent before & after
          if (moveInfo.parentId === curFolder && moveInfo.oldParentId === curFolder) {
               if (!grid) return;

               const key = `bookmarkUserOrder${curFolder}`;
               const got = await chrome.storage.local.get(key);
               let order = Array.isArray(got[key]) ? got[key].slice() : [];

               // remove old position if present
               const from = order.indexOf(id);
               if (from > -1) order.splice(from, 1);

               // insert at new index (clamped)
               const to = Math.max(0, Math.min(moveInfo.index, order.length));
               if (!order.includes(id)) order.splice(to, 0, id);

               await chrome.storage.local.set({ [key]: order });
               await reflowGridFromOrder(curFolder, order);
               return;
          }

          // B) moved INTO current folder
          if (moveInfo.parentId === curFolder) {
               // upsert at target index, then reflow
               const key = `bookmarkUserOrder${curFolder}`;
               const got = await chrome.storage.local.get(key);
               let order = Array.isArray(got[key]) ? got[key].slice() : [];
               // ensure it's not duplicated
               order = order.filter((x) => x !== id);
               const to = Math.max(0, Math.min(moveInfo.index, order.length));
               order.splice(to, 0, id);
               await chrome.storage.local.set({ [key]: order });
               await reflowGridFromOrder(curFolder, order);
               return;
          }

          // C) moved OUT of current folder
          if (moveInfo.oldParentId === curFolder) {
               const key = `bookmarkUserOrder${curFolder}`;
               const got = await chrome.storage.local.get(key);
               const order = (Array.isArray(got[key]) ? got[key] : []).filter((x) => x !== id);
               await chrome.storage.local.set({ [key]: order });
               tileById(id)?.remove();
               return;
          }

          // D) moved elsewhere — no-op
          return;
     }

     //debug
     //await __DBG.logState('router:created (before add)', currentFolderId);
     if (action === 'created') {
          if (data.parentId !== currentFolderId) return;
          // ensure first-drag won't drop the new id
          try {
               await upsertBookmarkUserOrder(currentFolderId, data.id, data.index);
          } catch {}
          addBookmarkCardToGrid(data.id, data.index);

          //debug
          await __DBG.logState('router:created (after add)', currentFolderId);

          return;
     }

     if (action === 'removed') {
          tileById(data.id)?.remove();
          return;
     }

     // 'changed' (title/URL edits) is handled by setupMessageRouterHandlers
     // via updateBookmarkCardInGrid.
});

/////////////////////////////////////////////
// =====  Dropdown Manager   =====
(() => {
     if (window.Dropdowns) return; // don't install twice
     const state = { panel: null, toggle: null };

     // True when the last press began inside the open panel or its toggle.
     // A press that starts inside and is released outside (for example pressing
     // the X and dragging off) makes the browser send a 'click' to the page
     // outside; that click must not count as "clicked outside, close".
     let pressStartedInside = false;

     // Opens a dropdown panel (closing any other one first), marks its button
     // expanded, and turns on the page scroll lock.
     function open(toggleEl, panelEl) {
          if (state.panel && state.panel !== panelEl) close();
          state.panel = panelEl;
          state.toggle = toggleEl || null;
          panelEl.classList.add('open');
          panelEl.style.display = 'block';
          toggleEl?.setAttribute?.('aria-expanded', 'true');

          window.__dropdownLockManager?.lock();
     }

     // Closes the open dropdown, notes the time (so a click that closed it doesn't also
     // clear the bookmark selection), and releases the scroll lock.
     function close() {
          if (!state.panel) return;

          // stamp: a dropdown just closed (used to suppress selection clear)
          window.__dropdownJustClosedAt = Date.now();

          state.panel.classList.remove('open');
          state.panel.style.display = 'none';
          state.toggle?.setAttribute?.('aria-expanded', 'false');
          state.panel = null;
          state.toggle = null;

          window.__dropdownLockManager?.unlock();
     }

     // True if this panel is the dropdown the manager currently has open.
     function isOpen(panelEl) {
          return !!state.panel && state.panel === panelEl;
     }

     // --- Outside-click closer with inside-shield (capture) ---
     document.addEventListener(
          'pointerdown',
          (e) => {
               // ⬇⬇⬇ IMPORTANT: ignore while modal is open
               if (window.modalOpen) {
                    return;
               }

               const p = state.panel;
               if (!p) {
                    pressStartedInside = false;
                    return;
               }

               const path = e.composedPath ? e.composedPath() : [];
               const inside = path.includes(p) || (state.toggle && path.includes(state.toggle));
               pressStartedInside = !!inside;

               if (inside) {
                    // shield clicks inside the open panel from *other* outside-closers
                    e.stopPropagation();
                    return;
               }
               close();
          },
          true
     );

     // Mirror for 'click' (some legacy code listens on click)
     document.addEventListener(
          'click',
          (e) => {
               // ⬇⬇⬇ ignore while modal open
               if (window.modalOpen) {
                    return;
               }

               const p = state.panel;
               if (!p) return;

               // press began inside, released outside: not an outside click
               if (pressStartedInside) {
                    pressStartedInside = false;
                    return;
               }

               const path = e.composedPath ? e.composedPath() : [];
               const inside = path.includes(p) || (state.toggle && path.includes(state.toggle));

               if (inside) {
                    e.stopPropagation();
                    return;
               }
               close();
          },
          true
     );

     // Touchstart shield (passive to avoid warnings)
     document.addEventListener(
          'touchstart',
          (e) => {
               // ⬇⬇⬇ ignore while modal open
               if (window.modalOpen) {
                    return;
               }

               const p = state.panel;
               if (!p) return;

               const path = e.composedPath ? e.composedPath() : [];
               const inside = path.includes(p) || (state.toggle && path.includes(state.toggle));
               if (inside) {
                    e.stopPropagation();
                    return;
               }
               // outside-close will be handled by pointerdown/click
          },
          { capture: true, passive: true }
     );

     // ESC to close (but ignore while modal open)

     document.addEventListener('keydown', (e) => {
          if (window.modalOpen) {
               return;
          }
          if (e.key === 'Escape') close();
     });

     window.Dropdowns = { open, close, isOpen, _state: state };
})();

window.__DBG_LOG_LISTENERS__ = false;

if (window.__DBG_LOG_LISTENERS__) {
     (() => {
          const oldAdd = EventTarget.prototype.addEventListener;
          // Debug only (off): wraps addEventListener to log who adds page-wide click/pointer listeners.
          EventTarget.prototype.addEventListener = function (type, listener, opts) {
               const isDoc = this === document || this === window;
               if (isDoc && /^(pointerdown|mousedown|click|touchstart)$/.test(type)) {
                    console.debug(
                         '[listener]',
                         type,
                         'on',
                         this === document ? 'document' : 'window',
                         '\nby:\n',
                         new Error().stack
                    );
               }
               return oldAdd.call(this, type, listener, opts);
          };
     })();
}

// Returns the Recent dropdown panel element.
function getHistoryDropdownEl() {
     return document.getElementById('tab-history-dropdown');
}

// load VERY early, before index.js logic: Handle Firefox (browser) versus Chrome (chrome)
if (typeof window.browser !== 'undefined' && typeof window.chrome === 'undefined') {
     window.chrome = window.browser;
}

// Opens a bookmark in a new tab, or shows the "can't open this link" pop-up if the
// browser blocks it. Pass the bookmark id so the open is counted for My Bookmark Use.
async function openBookmarkUrl(u, bookmarkId) {
     if (bookmarkId != null) recordBookmarkOpens(bookmarkId);
     return openLink(u);
}

// Old name kept for existing callers: opens the Add New Bookmark pop-up prefilled
// with a tab's title and URL, suggesting the last open or start folder.
// Returns right away; it does not wait for Save or Cancel.
async function openTabToBookmarkModal({ title = '', url = '', suggestedFolderId, onCancel } = {}) {
     // Keep the return context logic if we still use it elsewhere
     if (window.__bmReturn !== 'tabs' && window.__bmReturn !== 'history') {
          window.__bmReturn = 'none';
     }

     // Mimic our old default-folder behavior (optional)
     const { lastOpenFolderId, defaultFolderId } = await chrome.storage.local.get([
          'lastOpenFolderId',
          'defaultFolderId',
     ]);

     const defFolder = String(
          suggestedFolderId || lastOpenFolderId || defaultFolderId || currentFolderId || '1'
     );

     // Open the new unified modal
     await showBookmarkModal({
          mode: 'create',
          title,
          url,
          suggestedFolderId: defFolder,
     });

     // If you *need* a promise resolution like before, you'll need a callback/event
     // from wireCreateMode when Save/Cancel happens. Minimal safe default:
     return { action: 'opened' };
}

// Gives any dropdown panel the shared header: title, keyboard hints, round × close
// button, and a scrolling body that the panel's rows move into. Safe to call again.
// Note: the header swallows clicks (code quality log #26), so header buttons are
// wired with page-level listeners elsewhere.
function ensureDropdownHeader(panel, titleText = '', onClose) {
     if (!panel) return null;

     // ---- 1) Ensure header element ----------------------------------------
     let header = panel.querySelector('.dropdown-header');
     if (!header) {
          header = document.createElement('div');
          header.className = 'dropdown-header';
          // Make sure header is the first child
          panel.insertBefore(header, panel.firstChild);
     }

     //---1A stop propogation on the header
     // Prevent header clicks from being interpreted as "outside click" closers

     // ---1A keep input focused when clicking header (prevents blur-close)
     if (!header.dataset.keepFocusOnHeader) {
          header.dataset.keepFocusOnHeader = '1';

          // Stops a click on the header from taking focus away from the search box.
          const keepFocus = (e) => {
               // Let the X button behave normally
               if (e.target.closest('.dropdown-close-btn')) return;

               // Prevent the click from stealing focus away from the input
               e.preventDefault();
          };

          // pointerdown covers mouse + touch + pen (more reliable than mousedown alone)
          header.addEventListener('pointerdown', keepFocus, true);
          header.addEventListener('mousedown', keepFocus, true); // safe extra for older cases
     }
     ///////////////////////////// 1a

     if (!header.dataset.noCloseBubble) {
          header.dataset.noCloseBubble = '1';

          header.addEventListener(
               'mousedown',
               (e) => {
                    // Allow the X button to work normally
                    if (e.target.closest('.dropdown-close-btn')) return;
                    e.stopPropagation();
               },
               true
          ); // capture

          header.addEventListener(
               'click',
               (e) => {
                    if (e.target.closest('.dropdown-close-btn')) return;
                    e.stopPropagation();
               },
               true
          ); // capture
     }

     // ---- 2) Ensure title span --------------------------------------------
     let titleSpan = header.querySelector('.dropdown-title');
     if (!titleSpan) {
          titleSpan = document.createElement('span');
          titleSpan.className = 'dropdown-title';
          header.appendChild(titleSpan);
     }
     if (titleText) {
          titleSpan.textContent = titleText;
     }

     // ---- 2b) Ensure header extras slot ( for tabs control ) ----------------------
     let extras = header.querySelector('.dropdown-extras');
     if (!extras) {
          extras = document.createElement('div');
          extras.className = 'dropdown-extras';
          header.appendChild(extras);

          //test
          log('[tabs] extras found?', !!extras, extras);
     }
     panel.__dropdownExtras = extras;
     // end 2b)

     // ---- 3) Ensure keyboard hint keycaps ---------------------------------
     let keyHints = header.querySelector('.dropdown-key-hints');
     if (!keyHints) {
          keyHints = document.createElement('div');
          keyHints.className = 'dropdown-key-hints';
          keyHints.setAttribute('aria-hidden', 'true');
          header.appendChild(keyHints);
     }
     keyHints.innerHTML = `
          <span class="keycap keycap-arrow">▲</span>
          <span class="keycap keycap-arrow">▼</span>
          <span class="keycap keycap-enter">⏎</span>
          <span class="keycap">Tab</span>
          <span class="keycap">Esc</span>
     `;

     // ---- 3b) Ensure close button (circle X) ------------------------------
     let closeBtn = header.querySelector('.dropdown-close-btn');
     if (!closeBtn) {
          closeBtn = document.createElement('button');
          closeBtn.type = 'button';
          closeBtn.className = 'dropdown-close-btn';
          // No tooltip: a red × is understood; screen readers still get the label.
          closeBtn.setAttribute('aria-label', 'Close');

          closeBtn.innerHTML = `
               <span class="dropdown-close-icon" aria-hidden="true">×</span>
               <span class="sr-only">Close dropdown</span>
          `;

          header.appendChild(closeBtn);
     }

     // If a close handler is provided, wire it once.
     // The X works the same in every dropdown: it never takes keyboard focus
     // (so pressing, dragging off and releasing changes nothing), and a real
     // click closes the dropdown and leaves its search box, just like clicking
     // elsewhere on the page. The next Tab continues from that search box.
     if (typeof onClose === 'function' && !closeBtn.dataset.wiredClose) {
          closeBtn.dataset.wiredClose = '1';
          closeBtn.tabIndex = -1;
          // Keeps the × from taking keyboard focus when pressed.
          const noFocus = (e) => e.preventDefault();
          closeBtn.addEventListener('pointerdown', noFocus);
          closeBtn.addEventListener('mousedown', noFocus);
          // What the × does: run the dropdown's close handler, take focus out of its
          // search box, and remember that box so the next Tab continues from it.
          closeBtn.__navmarkClose = (e) => {
               const owner = findInputOwning(panel);
               onClose(e);
               if (owner && document.activeElement === owner) owner.blur();
               window.__navmarkLastDismissedInput = owner;
          };
          closeBtn.addEventListener('click', (e) => closeBtn.__navmarkClose(e));
     }

     // ---- 4) Ensure body / scroll container -------------------------------
     let body = panel.querySelector('.dropdown-body');
     if (!body) {
          body = document.createElement('div');
          body.className = 'dropdown-body';

          // Move all existing children except header/body into the body
          const children = Array.from(panel.children);
          for (const child of children) {
               if (child !== header && child !== body) {
                    body.appendChild(child);
               }
          }

          panel.appendChild(body);
     }

     return body;
}

// message router setup /////////////////////////////////////////
import { setupMessageRouter } from './messageRouter.js';

//---Setup Functions 1 to 7---
//1a
// Apply a saved theme setting ('light', 'dark' or 'system') to this page.
function applyTheme(theme) {
     applyThemeSetting(theme);
}

//1b
// Read the saved theme and apply it; 'system' keeps following the computer.
function applyStoredTheme() {
     chrome.storage.sync.get('theme', ({ theme }) => {
          applyTheme(theme || 'light');
     });
     followSystemTheme();
}

// Applies the saved Grid columns setting once at startup.
function setupGridLayout() {
     chrome.storage.sync.get(['gridColumns'], ({ gridColumns }) => {
          applyGridColumns(gridColumns);
     });
}

// Handles a bookmark moved while Navmark is open: reorders the card, adds it if
// it arrived in this folder, or removes it if it left. Called by the message router.
function handleBookmarkMoved({ id, parentId, oldParentId, index, oldIndex }) {
     const cur = typeof currentFolder === 'object' ? currentFolder.id : currentFolder;

     // reorder within current folder
     if (parentId === cur && oldParentId === cur) {
          const grid = gridEl(); // Container holding the current folder's tiles
          const el = cardById(id);
          if (grid && el) insertAtIndex(grid, el, index);
          return;
     }

     // moved into the current folder → add one card
     if (parentId === cur && oldParentId !== cur) {
          addBookmarkCardToGrid(id, index);
          return;
     }

     // moved out of the current folder → remove one card
     if (oldParentId === cur && parentId !== cur) {
          cardById(id)?.remove();
     }
}

//TEMP HERE THEN MOVE UP
const _addingNow = new Set();
// Adds one bookmark card to the grid (at insertIndex, or before the Add ghost)
// without redrawing the whole page. Skips folders, cards already shown (checked
// again after the async lookup), and repeat calls while the same id is being added.
function addBookmarkCardToGrid(bookmarkId, insertIndex) {

     if (_addingNow.has(bookmarkId)) return;
     _addingNow.add(bookmarkId);

     const grid = gridEl();
     if (!grid) {
          _addingNow.delete(bookmarkId);
          return;
     }

     if (grid.querySelector(`[data-bookmark-id="${bookmarkId}"], [data-bmid="${bookmarkId}"]`)) {
          _addingNow.delete(bookmarkId);
          return;
     }

     chrome.bookmarks.get(bookmarkId, (nodes) => {
          const node = nodes?.[0];

          // 🚫 Skip folder / non-bookmark nodes
          if (!node || !node.url) {
               debug?.('addBookmarkCardToGrid: skipping non-URL node', node);
               _addingNow.delete(bookmarkId);
               return;
          }

          // A full folder redraw may have drawn this card while we waited for Chrome
          // (happens when many bookmarks are saved at once): don't add a second copy.
          if (cardById(bookmarkId)) {
               _addingNow.delete(bookmarkId);
               return;
          }

          const cardEl = typeof renderBookmarkCard === 'function' ? renderBookmarkCard(node) : null;

          if (!(cardEl instanceof Element)) {
               console.warn('renderBookmarkCard returned non-element for', node.id, cardEl);
               _addingNow.delete(bookmarkId);
               return;
          }

          cardEl.dataset.bookmarkId = String(node.id);
          cardEl.dataset.bmid = String(node.id);

          cardEl.classList.add('bookmark-card');

          const ghost = grid.querySelector('.add-refresh-bookmark');

          if (typeof insertIndex === 'number') {
               insertAtIndex(grid, cardEl, insertIndex);
          } else if (ghost) {
               grid.insertBefore(cardEl, ghost);
          } else {
               grid.appendChild(cardEl);
          }

          _addingNow.delete(bookmarkId);
          if (foldersInGrid()) arrangeGridFolders(); // keep folders at their places
     });
}

//5
//the event-driven update layer

let __routerBound = false;
// Connects Navmark's handlers to the message router (messageRouter.js): bookmark
// created/moved/removed/changed, theme and grid-column changes. Runs once.
// Note: a separate chrome.runtime.onMessage listener near the top of this file
// also reacts to 'bookmarkChanged' moves and creates (see the cleanup notes).
function setupMessageRouterHandlers() {
     if (__routerBound) return;
     __routerBound = true;


     setupMessageRouter({
          // A bookmark changed somewhere in Chrome: update just the affected card when
          // possible, or redraw the folder after a delete.
          onBookmarkChange: (action, data) => {
               __bmIndexDirty = true; //for fast ached index

               const cur = typeof currentFolder === 'object' ? currentFolder.id : currentFolder;

               if (action === 'moved') {
                    handleBookmarkMoved({
                         id: data.id,
                         parentId: data.moveInfo?.parentId,
                         oldParentId: data.moveInfo?.oldParentId,
                         index: data.moveInfo?.index,
                         oldIndex: data.moveInfo?.oldIndex,
                    });
                    return;
               }

               // keep refresh for deletes in the current folder
               const deletedFromFolder = data?.parentId || data?.removeInfo?.parentId;
               if (action === 'removed' && deletedFromFolder === cur) {
                    refreshBookmarkTreeAndRender(cur, 'msg:removed');
                    return;
               }

               // created → surgical add (only if it's the current folder)
               if (action === 'created' && data?.parentId === cur) {
                    if (seenCreated(data.id)) {
                         if (DEV) console.debug('[created] dedup hit, skipping insert for', data.id);
                         return;
                    }

                    debug('[router] created → addBookmarkCardToGrid', data.id, data.index);

                    addBookmarkCardToGrid(data.id, data.index ?? undefined);
                    return;
               }

               // changed → surgical update
               if (action === 'changed') {
                    updateBookmarkCardInGrid(data.id, { title: data.title, url: data.url });
                    return;
               }
          },

          onThemeChange: (theme) => applyTheme(theme),

          // Settings changed in another Navmark page: re-apply the grid columns.
          onSettingsChange: (newSettings) => {
               if (newSettings.gridColumns) applyGridColumns(newSettings.gridColumns);
          },

          // and these are added to satisfy the router type
          onBgColorUpdate: () => {},
          onBgColorReset: () => {},
          onOther: () => {},
     });
}


//END SETUP FUNCTIONS

// --------------------
// ✅ BOOKMARK TREE HELPERS
// --------------------

// Convert a chrome.bookmarks node into Navmark's folder tree. When given the
// invisible root, also refreshes the duplicate top-level folder labels.
function mapChromeTreeToFolderTree(chromeNode) {
     if (chromeNode && !chromeNode.parentId) {
          // Root: refresh duplicate labels and drop empty this-computer-only twins
          rememberRootFolders(chromeNode);
          chromeNode = {
               ...chromeNode,
               children: (chromeNode.children || []).filter((c) => !isHiddenRootFolder(c.id)),
          };
     }

     return {
          id: chromeNode.id,
          title: chromeNode.title,
          index: chromeNode.index,

          // Process child folders
          folders: (chromeNode.children || [])
               .filter((childNode) => childNode.url === undefined) // Folders have no .url
               .map(mapChromeTreeToFolderTree), // Recursively map folders

          // Process child bookmarks
          bookmarks: (chromeNode.children || [])
               .filter((childNode) => childNode.url !== undefined)
               .map((bookmarkNode) => ({
                    id: bookmarkNode.id,
                    title: bookmarkNode.title,
                    url: bookmarkNode.url,
                    index: bookmarkNode.index,
               })),

          // Count of subfolders and bookmarks
          folderCount: (chromeNode.children || []).filter(
               (childNode) => childNode.url === undefined
          ).length,
          bookmarkCount: (chromeNode.children || []).filter(
               (childNode) => childNode.url !== undefined
          ).length,
     };
}

// Returns the list of folders from the root down to targetFolder (for the
// breadcrumb), or [] if it isn't found. Searches Navmark's folder tree.
function computePathToFolder(targetFolder, rootFolder) {
     if (!targetFolder || !rootFolder) return [];

     const path = [];

     // Depth-first search that keeps the current path; true once the target is found.
     function recurse(folder) {

          path.push(folder);
          if (folder.id === targetFolder.id) {
               return true;
          }
          if (folder.folders) {
               for (const subfolder of folder.folders) {
                    if (recurse(subfolder)) return true;
               }
          }
          path.pop();

          return false;
     }

     const found = recurse(rootFolder);
     return found ? path : [];
}

// Saves a folder's bookmark order (list of ids) to local storage.
function saveFolderOrder(folderId, orderArray) {
     const key = `bookmarkUserOrder${folderId}`;
     const data = {};
     data[key] = orderArray;
     return chrome.storage.local.set(data);
}

// Returns the folder node if it exists, else null
async function getFolderNodeById(id) {
     try {
          if (!id) return null;
          const subtrees = await chrome.bookmarks.getSubTree(String(id));
          const node = subtrees?.[0];
          return node && node.url === undefined ? node : null; // ensure it's a folder
     } catch {
          return null;
     }
}

// --------------------
// ✅ THEME SETUP
// --------------------

//THEME SELECTOR
// Apply the saved theme as early as possible (see utils/theme.js).
applyStoredTheme();

// True if the Bookmarks, Folders, Tabs or Recent dropdown is showing (checks their
// display style). One of three similar checks (code quality log #14).
function anyDropdownOpen() {
     return [
          'bookmark-search-dropdown',
          'tab-switcher-dropdown',
          'folder-search-dropdown',
          'tab-history-dropdown',
     ].some((id) => document.getElementById(id)?.style.display === 'block');
}

// Measures where dropdowns should sit under the top bar. While one is open, a
// resize or scroll re-measures only its left edge and width, never its top: an
// open dropdown stays put and the page scrolls behind it (all four dropdowns
// behave like Recent always did).
function initDropdownAnchoring() {
     updateDropdownAnchorVars(); // first measurement

     // Keeps an open dropdown lined up left and right with the breadcrumb.
     const onViewportChange = () => {
          if (anyDropdownOpen()) updateDropdownAnchorVars(undefined, { horizontalOnly: true });
     };
     window.addEventListener('resize', onViewportChange, { passive: true });
     window.addEventListener('scroll', onViewportChange, { passive: true });
}

// --------------------
// ✅ DOM UTILITY COLLECTORS
// --------------------
// Looks up the page's main elements once and returns them by name (stored in the
// global `ui`).
function collectUIElements() {
     return {
          breadcrumbDiv: document.getElementById('breadcrumb'),
          bookmarkGrid: document.getElementById('bookmark-grid'),
          folderGrid: document.getElementById('folder-grid'),
     };
}

// The selected cards that go along when the card with this id is dragged:
// every selected bookmark and folder on the page, in page order (a folder shown
// twice in "Both" counts once). Null unless that card is selected and at least
// one other card is too.
function dragGroupFor(draggedId) {
     const ids = [];
     document.querySelectorAll(SELECTED_CARDS).forEach((el) => {
          const id = String(el.dataset.bookmarkId || el.dataset.folderId || '');
          if (id && !ids.includes(id)) ids.push(id);
     });
     return ids.length > 1 && ids.includes(String(draggedId)) ? ids : null;
}

// Starts a group drag: the ids travel as 'application/x-bookmark-ids' (bookmark
// and folder ids alike), the cards dim, and one stacked drag image shows the count.
function startGroupDrag(e, ids) {
     currentDragGroup = ids;
     e.dataTransfer.setData('application/x-bookmark-ids', JSON.stringify(ids));
     ids.forEach((id) => {
          const sel = `.bookmark-card[data-bookmark-id="${CSS.escape(id)}"], .grid-folder[data-folder-id="${CSS.escape(id)}"]`;
          document.querySelectorAll(sel).forEach((el) => el.classList.add('drag-selected'));
     });
     if (activeDragGhost) activeDragGhost.remove();
     // With folders below A to Z, a grid drop moves only the bookmarks, so the
     // drag image shows the two counts apart ("4 ☆ / 3 📁") when both are in the group.
     let split = null;
     if (!foldersInGrid()) {
          const folders = ids.filter((id) => document.querySelector(`.grid-folder[data-folder-id="${CSS.escape(id)}"]`)).length;
          if (folders && folders < ids.length) split = { bookmarks: ids.length - folders, folders };
     }
     activeDragGhost = buildMultiDragGhost(ids.length, split);
     try {
          e.dataTransfer.setDragImage(activeDragGhost, 80, 80);
     } catch {}
}

// Clears everything a group drag left behind (dimmed cards, drag image).
function endGroupDrag() {
     currentDragGroup = null;
     document.querySelectorAll('.drag-selected').forEach((el) => el.classList.remove('drag-selected'));
     document.querySelectorAll('.drag-ghost-multi').forEach((el) => el.remove());
     activeDragGhost = null;
}

// --------------------
// Multi bookmark drag and drop
//Build a multi-drag preview (stack + badge)
// --------------------
// Builds the drag image shown when several selected bookmarks are dragged
// together: stacked cards with the total count in the middle, or, when `split`
// = { bookmarks, folders } is given, a star line and a folder line with each count.
function buildMultiDragGhost(count, split = null) {
     const n = Math.max(1, Number(count) || 1);

     const wrap = document.createElement('div');
     wrap.className = 'drag-ghost-multi';

     // Show up to 3 stacked layers for depth (optional)
     const layers = Math.min(10, n);
     for (let i = layers - 1; i >= 0; i--) {
          const layer = document.createElement('div');
          layer.className = 'ghost-layer';
          layer.style.transform = `translate(${i * 6}px, ${i * 6}px)`;
          wrap.appendChild(layer);
     }

     // Big centered total count (NOT count-1)
     const countEl = document.createElement('div');
     countEl.className = 'ghost-count';
     if (split) {
          // Same star and folder shapes as the Compact folder-card counts (compactCountHtml).
          const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>';
          const FOLDER = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5h6l2 2h10v10.5H3z"/></svg>';
          countEl.classList.add('ghost-count-split');
          countEl.innerHTML = `<div>${STAR}${Number(split.bookmarks)}</div><div>${FOLDER}${Number(split.folders)}</div>`;
     } else {
          countEl.textContent = String(n);
     }
     wrap.appendChild(countEl);

     document.body.appendChild(wrap);
     return wrap;
}

// --------------------
// ✅ GRID & RENDER LOGIC
// --------------------
////////////////////////////////////////////////////////////////////
// Render folder view //////////////////////////////////////////////
////////////////////////////////////////////////////////////////////

// Draw a folder's page: breadcrumb, sibling nav, bookmark grid and folder row.
// Called on every folder change and after edits; same-folder redraws keep the scroll.
async function renderFolderView(targetFolder, parentFolder = null) {
     // Resolve the folder we're actually rendering
     const folderId = String(targetFolder?.id);
     if (!folderId) return;
     await dragSettled(); // never pull the dragged card out mid-drag

     // Re-rendering the folder already on screen (after a drop, delete, rename…)
     // keeps the page where it was instead of jumping back to the top.
     const scrollHold = String(currentFolderId) === folderId ? holdPageScroll() : null;
     try {
          await renderFolderViewInner(targetFolder, parentFolder, folderId);
     } finally {
          scrollHold?.release();
     }
}

// Keep the page's scroll position across a re-render that empties and refills
// the grids. While the grids are empty the page gets short and the browser
// snaps the scroll to the top, so we pin the page's height until the new
// content is in, then put the scroll back and unpin.
let scrollHoldCount = 0;
let scrollHoldPrevMinHeight = '';
// Pins the page height and remembers the scroll (see the note above).
// Returns a handle whose release() undoes the hold. Holds can nest; the page height
// is unpinned only when the last one is released.
function holdPageScroll() {
     const root = document.documentElement;
     const x = window.scrollX;
     const y = window.scrollY;
     if (scrollHoldCount++ === 0) {
          scrollHoldPrevMinHeight = root.style.minHeight;
          root.style.minHeight = `${root.scrollHeight}px`;
     }
     let released = false;
     return {
          // Unpins the page height (when this is the last hold) and puts the scroll back.
          release() {
               if (released) return;
               released = true;
               if (--scrollHoldCount === 0) root.style.minHeight = scrollHoldPrevMinHeight;
               window.scrollTo(x, y); // the browser clamps if the page got shorter
          },
     };
}

// The work of renderFolderView: saves the current folder, repairs its saved order,
// then draws the breadcrumb, neighbor-folder dots, bookmark cards, folder cards and
// the Add ghosts. Called only through renderFolderView, which handles the scroll hold.
async function renderFolderViewInner(targetFolder, parentFolder, folderId) {
     // Update globals *before* any logic that depends on them
     currentFolder = targetFolder;
     currentFolderId = folderId;

     // Persist last open folder (optional)
     if (!BOOTING) {
          chrome.storage.local.set({ lastOpenFolderId: currentFolderId });
     }

     // Clean up after deletions of bookmarks
     await syncUserOrderWithChrome(currentFolderId, { log: false });

     const now = Date.now();

     // Suppress rapid duplicates
     if (
          targetFolder?.id === lastRenderId &&
          now - lastRenderTime < 100 &&
          targetFolder.id === currentFolder?.id
     ) {
          if (DEV)
               console.warn(
                    `⏱️ Suppressing duplicate render of folder ${targetFolder.id} within ${
                         now - lastRenderTime
                    }ms`
               );
          return;
     }
     lastRenderTime = now;
     lastRenderId = targetFolder.id;

     // Folder section heading
     const folderHeader = document.getElementById('folder-section-label');
     const isRoot = targetFolder.id === bookmarksTree.id;

     if (folderHeader) {
          if (isRoot) {
               folderHeader.textContent = 'Top Level Folders';
          } else {
               const name = (targetFolder.title || '').trim() || '(no name)';
               folderHeader.textContent = `Folders in ${name} · A to Z`;
          }
     }

     if (!folderGrid || !bookmarkGrid) return;

     // Where folders show (Settings → Folders): below, in the grid, or both
     await loadFolderPlacement();
     // Folders only in the grid: the whole "Folders in …" section is hidden
     const showBelow = foldersBelow();
     const folderSection = document.getElementById('folder-section');
     if (folderSection) folderSection.style.display = showBelow ? '' : 'none';

     // Clear UI
     folderGrid.innerHTML = '';
     bookmarkGrid.innerHTML = '';

     // Breadcrumbs / siblings
     await renderBreadcrumb(targetFolder, bookmarksTree);
     await renderSiblingNav(targetFolder, parentFolder);

     // ---- USER-ORDER-FIRST CHANGES BEGIN ----

     // 1) Get stored user order for this folder
     let orderedBookmarkIds = await getUserDefinedBookmarkOrder(folderId);

     // 2) If no stored order yet, seed it directly from Chrome (fresh children)
     if (!Array.isArray(orderedBookmarkIds) || orderedBookmarkIds.length === 0) {
          const children = await new Promise((res) =>
               chrome.bookmarks.getChildren(String(currentFolderId), res)
          );
          // only bookmarks (have url)
          orderedBookmarkIds = children.filter((n) => !!n.url).map((n) => n.id);

          const seedKey = `bookmarkUserOrder${currentFolderId}`;
          await chrome.storage.local.set({ [seedKey]: orderedBookmarkIds });
          debug('[renderFolderView] seeded user order from Chrome children', {
               folderId: currentFolderId,
               count: orderedBookmarkIds.length,
               ids: orderedBookmarkIds,
          });
     }

     // 3) Resolve bookmark nodes strictly in stored order
     const orderedBookmarks = await Promise.all(
          orderedBookmarkIds.map(async (id) => {
               try {
                    const results = await chrome.bookmarks.get(String(id));
                    return results?.[0] || null;
               } catch {
                    return null;
               }
          })
     ).then((arr) =>
          // only real bookmarks
          arr.filter((node) => node && node.url)
     );

     // keep targetFolder.bookmarks current as a convenience
     targetFolder.bookmarks = orderedBookmarks;

     // ---- USER-ORDER-FIRST CHANGES END ----

     // Sort subfolders alphabetically
     const sortedFolders = [...(targetFolder.folders || [])].sort((a, b) =>
          (a.title || '').localeCompare(b.title || '')
     );

     // Render subfolders
     for (const subfolder of sortedFolders) {
          const folderCard = renderFolderCard(subfolder);
          folderGrid.appendChild(folderCard);
     }

     // Empty the grid again: while this redraw was waiting above, a "bookmark
     // created" message may have added cards here, which would show twice.
     bookmarkGrid.innerHTML = '';

     // Render bookmarks in user-defined order
     for (const b of targetFolder.bookmarks) {
          // renderBookmarkCard now returns null for non-bookmarks; extra guard anyway
          if (!b || !b.url) continue;

          const card = renderBookmarkCard(b); // no auto-append
          if (!card) continue;

          // renderBookmarkCard already:
          //  - sets className = 'bookmark-card'
          //  - sets dataset.bmid & data-bookmark-id
          //  - binds click/context/drag handlers
          // so we just append:
          bookmarkGrid.appendChild(card);
     }

     // Add ghost card (except on root)
     if (currentFolderId !== bookmarksTree.id) {
          const addCard = createAddBookmarkCard();

          // Opens the Add New Bookmark pop-up for the folder being shown.
          const openGhostModal = () =>
               openTabToBookmarkModal({
                    title: '',
                    url: '',
                    suggestedFolderId: String(currentFolderId || '1'),
               });

          addCard.addEventListener('click', openGhostModal);

          addCard.addEventListener('contextmenu', (e) => {
               e.preventDefault(); // kill browser context menu
               e.stopPropagation(); // don't let anything else treat it as a contextmenu
               openGhostModal(); // do the same thing as click
          });

          bookmarkGrid.appendChild(addCard);
     }

     // Add Folder ghost card goes where the folders are: last in the grid when
     // folders are in the grid, otherwise last in the folder row below.
     if (currentFolderId !== bookmarksTree.id) {
          (foldersInGrid() ? bookmarkGrid : folderGrid).appendChild(createAddFolderCard());
     }

     await arrangeGridFolders(); // folder cards into the grid, if that setting is on

     updateRootBrandingGuard(folderId); // insert branding element if at top folder
}

// Ghost card that adds a folder to the folder being shown: a dashed file-folder
// outline, full card height, with a plus and a folder icon (where the Add
// Bookmark card has its star): the folder counterpart of the Add Bookmark card.
// Styles: css/grid-folders.css.
function createAddFolderCard() {
     const card = document.createElement('div');
     card.className = 'add-folder-ghost';
     card.title = 'Add a folder here';
     card.setAttribute('role', 'button');
     // The dashed outline is one SVG path (tab + body), so the dashes run
     // around the folder shape without a seam where the tab meets the body.
     card.innerHTML = `
        <div class="afg-shape">
            <svg class="afg-outline" viewBox="0 0 100 120" preserveAspectRatio="none" aria-hidden="true">
                <path vector-effect="non-scaling-stroke"
                      d="M1 12 V5 Q1 1 5 1 H38 Q42 1 44 5 L46 10 H95 Q99 10 99 14 V115 Q99 119 95 119 H5 Q1 119 1 115 Z"/>
            </svg>
            <div class="afg-body">
                <div class="add-bm-icon-row">
                    <svg class="add-bm-plus" width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <path d="M11 11V5h2v6h6v2h-6v6h-2v-6H5v-2z"/>
                    </svg>
                    <svg class="add-bm-star afg-folder" width="16" height="16" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true">
                        <path d="M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h240l80 80h320q33 0 56.5 23.5T880-640H447l-80-80H160v480l96-320h684L837-217q-8 26-29.5 41.5T760-160H160Zm84-80h516l72-240H316l-72 240Zm0 0 72-240-72 240Zm-84-400v-80 80Z"/>
                    </svg>
                </div>
                <span class="afg-label">Add Folder</span>
            </div>
        </div>`;
     // Opens the Add Folder pop-up next to this ghost card.
     const open = (e) => {
          e.preventDefault();
          e.stopPropagation();
          openAddFolderModal(card);
     };
     card.addEventListener('click', open);
     card.addEventListener('contextmenu', open); // same as Add Bookmark: right-click does the same
     return card;
}

// Outline star, the same shape as Chrome's address-bar bookmark star.
// Google Material Symbols "star" (outlined, weight 400), Apache License 2.0.
const STAR_OUTLINE_VIEWBOX = '0 -960 960 960';
const STAR_OUTLINE_PATH = 'm323-245 157-94 157 95-42-178 138-120-182-16-71-168-71 167-182 16 138 120-42 178Zm-90 125 65-281L80-590l288-25 112-265 112 265 288 25-218 189 65 281-247-149-247 149Zm247-355Z';
const STAR_OUTLINE_SVG = `<svg class="bm-title-star" viewBox="${STAR_OUTLINE_VIEWBOX}" aria-hidden="true"><path d="${STAR_OUTLINE_PATH}"/></svg>`;

// Builds the dashed "Add Bookmark" ghost card (plus sign and outline star) that
// sits at the end of the grid. The click handler is added by the caller.
function createAddBookmarkCard() {
     const addCard = document.createElement('div');
     addCard.className = 'add-refresh-bookmark';
     // Hover tip: point new users at Chrome's own address-bar star
     addCard.title = 'Add a bookmark here.\nTip: you can also click the ☆ star in the address bar to bookmark the page you are on.';

     // Build an SVG icon with a single filled <path>
     const makeSvg = (pathD, titleText, size = 24, viewBox = '0 0 24 24') => {
          const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          svg.setAttribute('width', String(size));
          svg.setAttribute('height', String(size));
          svg.setAttribute('viewBox', viewBox);
          svg.setAttribute('fill', 'currentColor');
          svg.setAttribute('aria-hidden', 'true');
          if (titleText) {
               const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
               title.textContent = titleText;
               svg.appendChild(title);
          }
          const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          path.setAttribute('d', pathD);
          svg.appendChild(path);
          return svg;
     };

     // ✚ Plus — communicates "add"
     const plusSvg = makeSvg('M11 11V5h2v6h6v2h-6v6h-2v-6H5v-2z', null, 28);
     // ☆ Outline star: same shape as Chrome's address-bar bookmark star
     const starSvg = makeSvg(STAR_OUTLINE_PATH, null, 16, STAR_OUTLINE_VIEWBOX); // no <title>: keeps the card's hover tip

     const iconRow = document.createElement('div');
     iconRow.className = 'add-bm-icon-row';
     plusSvg.classList.add('add-bm-plus');
     starSvg.classList.add('add-bm-star');
     iconRow.appendChild(plusSvg);
     iconRow.appendChild(starSvg);

     const label = document.createElement('div');
     label.className = 'add-bm-label';
     label.textContent = 'Add Bookmark';

     addCard.appendChild(iconRow);
     addCard.appendChild(label);
     return addCard;
}

// Applies the saved background color or image (the code lives in settingsForm.js,
// shared with the Settings page). Runs before the page is drawn.
function loadBackgroundTheme() {
     applyStoredBackground();
}
watchBackgroundChanges();

// Builds one bookmark card: favicon (or letter icon), title, select box and pencil,
// then wires click-to-open, right-click manager, drag and drop, and the hover pop-up.
// Returns the card; it is appended to bookmarkGrid only if one is passed in.
function renderBookmarkCard(b, bookmarkGrid) {
     if (!b || !b.id || !b.url) {
          return null;
     }

     const card = document.createElement('div');
     card.className = 'bookmark-card';
     card.setAttribute('draggable', 'true');
     card.setAttribute('data-bookmark-id', b.id);

     card.setAttribute(
          'aria-label',
          b.title ? `${b.title} (${new URL(b.url).hostname})` : new URL(b.url).hostname
     );

     card.dataset.bmid = b.id;
     //card.title = b.url || '';

     // Site icon or letter icon (honors the Site icons setting).
     const finalIcon = getInitialIconSrc(b.title, b.url);

     card.innerHTML = `
  <div class="bookmark-favicon-title">
    <div class="bookmark-favicon-row">
      <div class="favicon-only">
        <img src="${escapeHtml(finalIcon)}" alt="Favicon" class="bookmark-favicon" />
      </div>

      <div class="two-bookmark-controls">
        <button class="bookmark-mark-btn" title="Select" aria-checked="false"></button>
        <div class="bookmark-edit-icon" title="Edit">✎</div>
      </div>
    </div>

    <div class="bookmark-title-area">
      <div class="bookmark-title">${escapeHtml(b.title)}</div>
    </div>
  </div>
`;

     card.addEventListener('mouseenter', () =>
          updateNameTooltip(card, card.querySelector('.bookmark-title'), b.title || b.url, hideHovercard)
     );

     const editIcon = card.querySelector('.bookmark-edit-icon');
     if (editIcon) {
          editIcon.addEventListener('click', (e) => {
               e.stopPropagation();
               showBookmarkModal(b, e);
          });
     }

     ///INERT RIGHT CLICK FOR ADD BOOKMARK CREATE BOOKMARK FUNCTION

     const img = card.querySelector('.bookmark-favicon');
     img.setAttribute('draggable', 'false');

     // 🔧 Optional: if we're not using remote favicons, we can skip the
     // globe-detection logic entirely.
     if (USE_FAVICON_SERVICE) {
          // A 16x16 favicon is Google's generic globe: swap it for a letter icon.
          img.onload = () => {
               if (img.naturalWidth === 16 && img.naturalHeight === 16) {
                    getCachedOrGeneratedLetterIcon(b.id, b.title).then((icon) => {
                         img.src = icon;
                    });
               }
          };

          // The favicon failed to load: use a letter icon instead.
          img.onerror = () => {
               if (DEV) console.warn('❌ Favicon failed to load — using letter icon');
               getCachedOrGeneratedLetterIcon(b.id, b.title).then((icon) => {
                    img.src = icon;
               });
          };
     }

     if (bookmarkGrid) {
          bookmarkGrid.appendChild(card);
     }

     bindMarkToggle(card, b);
     bindOpenOnClick(card, b);
     bindContextMenu(card, b);
     bindDragAndDrop(card, b);

     bindHoverPopup(card, () => hideHovercard, () => buildPreview(b, card));

     return card;
}

// Returns a letter icon for a bookmark, reusing one saved in local storage while
// the title's first letter is unchanged. Saved icons are never cleaned up.
async function getCachedOrGeneratedLetterIcon(bookmarkId, title) {
     const first = (title.trim()[0] || 'A').toUpperCase();

     return new Promise((resolve) => {
          const key = `letterIcon_${bookmarkId}`;
          const metaKey = `letterIcon_meta_${bookmarkId}`;

          chrome.storage.local.get([key, metaKey], (res) => {
               const cached = res[key];
               const meta = res[metaKey];

               if (cached && meta && meta.firstLetter === first) {
                    // ✅ still valid for this title
                    resolve(cached);
                    return;
               }

               // ❌ missing or stale → regenerate
               const dataUrl = generateLetterIcon(title);
               chrome.storage.local.set(
                    {
                         [key]: dataUrl,
                         [metaKey]: { firstLetter: first },
                    },
                    () => resolve(dataUrl)
               );
          });
     });
}

// Draws a square icon with the title's first letter on a color picked from that
// letter (same letter, same color) and returns it as a data: URL image.
function generateLetterIcon(title, size = 48) {

     const canvas = document.createElement('canvas');
     canvas.width = size;
     canvas.height = size;
     const ctx = canvas.getContext('2d');

     const firstLetter = (title.trim()[0] || 'A').toUpperCase();
     const hue = (firstLetter.charCodeAt(0) * 137) % 360;

     ctx.fillStyle = `hsl(${hue}, 60%, 65%)`;
     ctx.fillRect(0, 0, size, size);

     ctx.fillStyle = 'white';
     ctx.font = `bold ${size * 0.6}px sans-serif`;
     ctx.textAlign = 'center';
     ctx.textBaseline = 'middle';
     ctx.fillText(firstLetter, size / 2, size / 2);

     return canvas.toDataURL();
}

// Wires a card's round select box (and Ctrl/Cmd-click) to mark or unmark the
// bookmark for group actions. Marks are saved in local storage ('markedBookmarks').
// Note: the select box click flips the mark in two places (see cleanup notes).
function bindMarkToggle(card, b) {
     const markBtn = card.querySelector('.bookmark-mark-btn');

     chrome.storage.local.get(['markedBookmarks'], ({ markedBookmarks }) => {
          const isMarked = markedBookmarks && markedBookmarks[b.id];
          updateMarkedUI(isMarked);
     });

     markBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          e.preventDefault();
          toggleMarked();

          chrome.storage.local.get(['markedBookmarks'], ({ markedBookmarks }) => {
               const newMarked = { ...markedBookmarks };
               const currentlyMarked = newMarked && newMarked[b.id];
               if (currentlyMarked) {
                    delete newMarked[b.id];
               } else {
                    newMarked[b.id] = true;
               }
               chrome.storage.local.set({ markedBookmarks: newMarked }, () => {
                    updateMarkedUI(!currentlyMarked);
               });
          });
     });

     card.addEventListener(
          'click',
          (e) => {
               // Ctrl on Windows/Linux, Cmd on Mac -
               // ctl click to select bookmark or unselect bookmark
               if (e.ctrlKey || e.metaKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    toggleMarked();
               }
          },
          true
     );

     // Shows or hides the check mark and the selected outline on this card.
     function updateMarkedUI(marked) {
          if (marked) {
               card.classList.add('bookmark-marked');
               markBtn.setAttribute('aria-checked', 'true');
               markBtn.innerHTML = '✔';
          } else {
               card.classList.remove('bookmark-marked');
               markBtn.setAttribute('aria-checked', 'false');
               markBtn.innerHTML = '';
          }
     }

     // Flips this bookmark's saved mark and updates the card to match.
     function toggleMarked() {
          chrome.storage.local.get(['markedBookmarks'], ({ markedBookmarks }) => {
               const newMarked = { ...(markedBookmarks || {}) };
               const currentlyMarked = !!newMarked[b.id];

               if (currentlyMarked) delete newMarked[b.id];
               else newMarked[b.id] = true;

               chrome.storage.local.set({ markedBookmarks: newMarked }, () => {
                    updateMarkedUI(!currentlyMarked);
               });
          });
     }
}

// Clicking a grid bookmark card opens it in a new tab (and counts the open).
function bindOpenOnClick(card, b) {
     card.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (b.url) openBookmarkUrl(b.url, b.id);
     });
}

// Right-clicking a bookmark card opens the Bookmark Manager pop-up instead of the browser menu.
function bindContextMenu(card, b) {
     card.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          showBookmarkModal(b, e); // the modal system
     });
}

let activeDragGhost = null;

// Makes a bookmark card draggable and a drop target. Dragging one card reorders it;
// dragging several selected cards carries all their ids (to drop on a folder).
// A folder card dropped here takes this card's place when folders are in the grid.
function bindDragAndDrop(card, b) {
     card.setAttribute('draggable', 'true');

     // DRAG START
     card.addEventListener('dragstart', (e) => {
          

          // --- Hovercard: kill + suppress during drag ---
          suppressHoverPreview = true;

          cancelPreview();
          // ------------------------------------------------

          document
               .querySelectorAll('.drag-ghost-multi, .bookmark-card.drag-ghost')
               .forEach((el) => el.remove());
          document
               .querySelectorAll('.bookmark-card.drag-selected')
               .forEach((el) => el.classList.remove('drag-selected'));

          e.stopPropagation();
          e.dataTransfer.effectAllowed = 'move';

          const draggedId = String(b.id);

          // ✅ CRITICAL: reorder relies on this
          currentDraggedBookmarkId = draggedId;

          // Selected bookmarks and folders go together (dragGroupFor)
          const group = dragGroupFor(draggedId);

          // mark multi state so drop handler can avoid reorder
          card.dataset.dragMode = group ? 'multi' : 'single';

          if (group) {
               // multi: no text/plain (reduces Chrome's dotted "text drag" box)
               startGroupDrag(e, group);
          } else {
               // ✅ single: keep text/plain for reorder / compatibility
               e.dataTransfer.setData('text/plain', draggedId);

               const ghost = card.cloneNode(true);
               ghost.classList.add('drag-ghost');
               document.body.appendChild(ghost);

               const rect = ghost.getBoundingClientRect();
               const hotX = Math.max(1, Math.round(rect.width / 2));
               const hotY = Math.max(1, Math.round(rect.height / 2));

               try {
                    e.dataTransfer.setDragImage(ghost, hotX, hotY);
               } catch {}

               requestAnimationFrame(() => ghost.remove());
               card.classList.add('drag-origin');
          }

          dragAutoScroll.start();
     });

     // DRAG END
     card.addEventListener('dragend', (e) => {
          e.stopPropagation();

          // --- Hovercard: re-enable after drag ---
          suppressHoverPreview = false;
          // ---------------------------------------

          card.classList.remove('dragging', 'drag-over', 'drag-origin');
          currentDraggedBookmarkId = null;
          delete card.dataset.dragMode;

          document.querySelectorAll('.bookmark-card.drag-ghost').forEach((el) => el.remove());
          endGroupDrag();

          dragAutoScroll.stop();
     });

     // DRAG OVER
     card.addEventListener('dragover', (e) => {
          

          e.preventDefault();
          e.stopPropagation();

          dragAutoScroll.updatePointer(e); // <-- add this

          // Single bookmark or folder drags show the gap line instead; this
          // highlight is left only for drags the line doesn't cover.
          if (!lastGridGap) card.classList.add('drag-over');
     });

     // DRAG LEAVE
     card.addEventListener('dragleave', (e) => {
          e.stopPropagation();
          card.classList.remove('drag-over');
     });

     // DROP HANDLER (reorder within folder)
     card.addEventListener('drop', async (e) => {
          e.preventDefault();
          e.stopPropagation();
          card.classList.remove('dragging', 'drag-over', 'drag-origin');

          // A folder card dropped on a bookmark card takes its place in the grid
          const droppedFolderId = e.dataTransfer.getData('application/x-folder-id');
          if (droppedFolderId) {
               if (foldersInGrid()) await moveInGrid(droppedFolderId, b.id, 'at');
               return;
          }

          // ✅ If this drop is from a multi-drag, do NOT reorder.
          // Multi-drop should be handled by folder targets, not by card-on-card.
          const idsJson = e.dataTransfer.getData('application/x-bookmark-ids');
          if (idsJson) {
               // Let the event end quietly; folder drop handlers will do the move.
               currentDraggedBookmarkId = null;
               return;
          }

          const draggedId = currentDraggedBookmarkId;
          const targetId = String(b.id);

          if (!draggedId || !targetId || draggedId === targetId) {
               currentDraggedBookmarkId = null;
               return;
          }

          try {
               const draggedCardEl = document.querySelector(
                    `.bookmark-card[data-bookmark-id="${draggedId}"]`
               );
               if (draggedCardEl) draggedCardEl.classList.add('fading-away');

               await reorderBookmarks(draggedId, targetId);

               // wait until the new DOM is definitely in place
               await new Promise((r) => requestAnimationFrame(r));
               await new Promise((r) => requestAnimationFrame(r));

               const el = document.querySelector(`.bookmark-card[data-bookmark-id="${draggedId}"]`);
               if (!el) return;

               el.classList.remove(
                    'fading-away',
                    'fade-in',
                    'drag-selected',
                    'just-moved',
                    'just-displaced',
                    'dragging'
               );
               el.classList.add('instant');
               void el.offsetWidth;
               el.classList.add('just-dropped');
               requestAnimationFrame(() => el.classList.remove('instant'));
               el.addEventListener('animationend', () => el.classList.remove('just-dropped'), {
                    once: true,
               });
          } catch (err) {
               console.error('reorderBookmarks failed:', err);
               const old = document.querySelector(
                    `.bookmark-card[data-bookmark-id="${draggedId}"]`
               );
               old?.classList.remove('dragging', 'fading-away');
          } finally {
               currentDraggedBookmarkId = null;
          }
     });
}

// Unselects every bookmark and folder: clears the saved marks and the check marks on screen.
function clearAllMarkedBookmarks() {
     chrome.storage.local.set({ markedBookmarks: {} }, () => {
          // Fast UI cleanup without rerender
          document.querySelectorAll(SELECTED_CARDS).forEach((card) => {
               card.classList.remove('bookmark-marked', 'gf-marked');
               const btn = card.querySelector('.bookmark-mark-btn');
               if (btn) {
                    btn.setAttribute('aria-checked', 'false');
                    btn.innerHTML = '';
               }
          });
     });
}

// ──────────────────────────────────────────────
// Hover-Intent "Manage" Preview (Discoverability)
// ──────────────────────────────────────────────

// ---- Hover-intent manager preview (one instance at a time) ----
let hoverTimer = null;
let hoverTimerAnchorEl = null;
let activePreview = null;

let suppressHoverPreview = false; // temporary (modal open / drag)

const HOVER_DELAY_MS = 950;
const HIDE_DELAY_MS = 150;

// Removes the hover pop-up, if one is showing.
function removePreview() {
     if (activePreview) activePreview.remove();
     activePreview = null;
}

// Removes the hover pop-up and stops one that is about to appear.
function cancelPreview() {
     if (hoverTimer) clearTimeout(hoverTimer);
     hoverTimer = null;
     hoverTimerAnchorEl = null;
     removePreview();
}

// Places the hover pop-up below the card's row, or above it when there is no room
// below, so the cards to the left and right stay free to click and drag. In a window
// too short for either, it goes beside the card. Removes it if the card is gone.
function positionPreview(previewEl, anchorEl) {
     //keep hovercard from appearing with bookmark manager
     if (!anchorEl || !document.body.contains(anchorEl)) {
          previewEl.remove();
          return;
     }

     const r = anchorEl.getBoundingClientRect();

     //keep hovercard from appearing with bookmark manager
     if (!r.width && !r.height) {
          previewEl.remove();
          return;
     }

     // first set to measure
     previewEl.style.left = '0px';
     previewEl.style.top = '0px';

     const gap = 8; // between card and pop-up: small enough to cross before it hides
     const edge = 8; // kept free at the window's edges
     const pr = previewEl.getBoundingClientRect();
     const vw = window.innerWidth;
     const vh = window.innerHeight;

     // Centered on the card, kept inside the window
     let left = Math.max(edge, Math.min(r.left + (r.width - pr.width) / 2, vw - pr.width - edge));
     let top;
     if (r.bottom + gap + pr.height <= vh - edge) {
          top = r.bottom + gap;
     } else if (r.top - gap - pr.height >= edge) {
          top = r.top - gap - pr.height;
     } else {
          left = r.right + gap;
          if (left + pr.width > vw - edge) left = Math.max(edge, r.left - pr.width - gap);
          top = Math.max(edge, Math.min(r.top, vh - pr.height - edge));
     }

     previewEl.style.left = `${Math.round(left)}px`;
     previewEl.style.top = `${Math.round(top)}px`;
}

/////////////////////////
const KEY_HIDE_HOVERCARD = 'opt.hideHovercard';
let hideHovercard = false;
const KEY_HIDE_FOLDER_HOVERCARD = 'opt.hideFolderHovercard';
let hideFolderHovercard = false; // the folder pop-up has its own setting

// Loads the "hide the folder pop-up" setting and follows changes to it, from
// Settings on this page or any other Navmark tab.
function initFolderHovercardPref() {
     chrome.storage.sync.get({ [KEY_HIDE_FOLDER_HOVERCARD]: false }, (res) => {
          hideFolderHovercard = !!res[KEY_HIDE_FOLDER_HOVERCARD];
     });
     chrome.storage.onChanged.addListener((changes, area) => {
          if (area !== 'sync' || !changes[KEY_HIDE_FOLDER_HOVERCARD]) return;
          hideFolderHovercard = !!changes[KEY_HIDE_FOLDER_HOVERCARD].newValue;
          if (hideFolderHovercard) removePreview();
     });
}

// Loads the "hide the bookmark pop-up" setting and follows changes from Settings
// (both the message and the storage change). See log #10 for the duplicate wiring.
function initHovercardPref() {
     chrome.storage.sync.get({ [KEY_HIDE_HOVERCARD]: false }, (res) => {
          hideHovercard = !!res[KEY_HIDE_HOVERCARD];
          // NOTE: do NOT derive suppressHoverPreview from this.
          // suppress is only for temporary situations like modal open.
     });

     chrome.runtime.onMessage.addListener((msg) => {
          if (msg?.type === 'HIDE_HOVERCARD_CHANGED') {
               hideHovercard = !!msg.value;
               if (hideHovercard) removePreview();
          }
     });

     // Changed from the Settings panel on this same page (messages don't reach their sender)
     chrome.storage.onChanged.addListener((changes, area) => {
          if (area !== 'sync' || !changes[KEY_HIDE_HOVERCARD]) return;
          hideHovercard = !!changes[KEY_HIDE_HOVERCARD].newValue;
          if (hideHovercard) removePreview();
     });
}

// Makes any text safe to put inside HTML: turns & < > " ' into their HTML codes,
// so a title like "Tom & Jerry <3" shows exactly as typed and can never add markup.
// Use it for every title, URL or folder name that goes into innerHTML.
function escapeHtml(text) {
     return String(text ?? '').replace(
          /[&<>"']/g,
          (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
     );
}

// Makes a readable title for the hover pop-up: the bookmark title, or the site and
// path when the title is empty or very short, cut to max characters.
function shortTitle(title, url = '', max = 200) {
     // Collapses runs of spaces and trims.
     const clean = (s) =>
          String(s || '')
               .replace(/\s+/g, ' ')
               .trim();

     let t = clean(title);

     // If title is empty or basically useless, fall back to hostname/path.
     if (!t || t === 'Untitled' || t.length < 3) {
          try {
               const u = new URL(url);
               const host = u.hostname.replace(/^www\./, '');
               const path = u.pathname && u.pathname !== '/' ? u.pathname : '';
               t = clean((host + path).replace(/\/$/, ''));
          } catch {
               t = clean(url);
          }
     }

     // Optional: strip common trailing site-name patterns:
     // "Some Article Title | Site Name" or "Some Article Title - Site Name"
     // (Comment out if we want the full raw title.)
     //t = t.replace(/\s+[\|\-–—]\s+[^|\-–—]{2,}$/, '').trim();

     // Clamp
     if (t.length > max) t = t.slice(0, max - 1) + '…';
     return t;
}

// ----- open counts for the pop-ups (kept in memory so pop-ups render instantly) -----
let usageCache = null;
let usageOff = true; // bookmark use (click history) is off until the user turns it on

// Purpose: load the open counts and on/off state once and keep them fresh when they change.
function initUsageCache() {
     getBookmarkUsage().then((d) => (usageCache = d)).catch(() => {});
     getRecordingState().then((st) => (usageOff = st.mode === 'off')).catch(() => {});
     chrome.storage.onChanged.addListener((changes, area) => {
          if (area !== 'local') return;
          if (changes.bookmarkUsage) usageCache = changes.bookmarkUsage.newValue || null;
          if (changes[MODE_KEY]) usageOff = changes[MODE_KEY].newValue === 'off' || !changes[MODE_KEY].newValue;
     });
}
initUsageCache();

// CONSIDER FOR FUTURE IMPLEMENTATION (removed from the Bookmark Manager Dec 20, 2026):
// one small usage line ("12 opens · Rate: 0.7 per week · Days since last opened: 5"),
// or '' while bookmark use is off. Miles: one bookmark's numbers mean little without
// comparing them to others (My Bookmark Use does that), and the line cluttered the manager.
// To bring it back, uncomment this, the usageLineHtml import above, and the
// ${usageLineFor(b)} line in the Bookmark Manager markup (search "usageLineFor").
// function usageLineFor(b) {
//      if (!usageCache || !b || usageOff) return '';
//      return usageLineHtml(summarizeUsage(usageCache, b));
// }

// CONSIDER FOR FUTURE IMPLEMENTATION (removed from the hover pop-up Dec 20, 2026):
// the Opens | Per week | Since last strip for one bookmark. Miles: opens and rate only
// mean something compared with other bookmarks, which My Bookmark Use does.
// To bring it back, uncomment this and the usageStatsHtml import above, and use
// ${usageStripFor(b)} in buildPreview in place of ${lastOpenedFor(b)}.
// function usageStripFor(b) {
//      if (!usageCache || !b || usageOff) return ''; // hidden while click history is off
//      return usageStatsHtml(summarizeUsage(usageCache, b));
// }

// Purpose: the hover pop-up's one small "Last opened …" line ('' if never opened,
// until counts load, or while bookmark use is off).
function lastOpenedFor(b) {
     if (!usageCache || !b || usageOff) return '';
     return lastOpenedLineHtml(summarizeUsage(usageCache, b));
}

// Runs fn when a pop-up button is clicked, or Enter or Space is pressed on it.
// The event stops there, so it never reaches the card or the page.
function onPopupButton(btn, fn) {
     const run = (e) => {
          e.preventDefault();
          e.stopPropagation();
          fn(e);
     };
     btn.addEventListener('click', run);
     btn.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') run(e);
     });
}

// Builds and shows a hover pop-up by a card: title, optional details, buttons, tips,
// and a button that hides this kind of pop-up for good. Shared by bookmarks and folders.
// Stays open while the pointer moves between the card and the pop-up.
// buttons: [{ label, className?, run(event) }]; detailsHtml and footerHtml must be safe HTML.
function showHoverPopup(anchorEl, { title, detailsHtml = '', buttons, tips, onHide, footerHtml = '' }) {
     if (suppressHoverPreview) return; //stop hovercard on manage bookmarks open
     if (!anchorEl || !document.body.contains(anchorEl)) return;

     removePreview();

     const el = document.createElement('div');
     el.className = 'bm-hovercard';
     el.innerHTML = `
<div class="bm-hovercard__title">${escapeHtml(title)}</div>
${detailsHtml}
${buttons
     .map(
          (b) =>
               `<div class="bm-hovercard__cta ${b.className || ''}" role="button" tabindex="0">${escapeHtml(b.label)}</div>`
     )
     .join('')}
<div class="bm-hovercard__tips" aria-hidden="true">
  ${tips.map((t) => `<div>${escapeHtml(t)}</div>`).join('')}
</div>

<div class="bm-hovercard__dismiss" role="button" tabindex="0">
  Hide pop-up (undo in Settings)
</div>

${footerHtml}
`;

     document.body.appendChild(el);
     positionPreview(el, anchorEl);

     el.querySelectorAll('.bm-hovercard__cta').forEach((btn, i) =>
          onPopupButton(btn, (e) => {
               cancelPreview();
               buttons[i].run(e);
          })
     );
     onPopupButton(el.querySelector('.bm-hovercard__dismiss'), onHide);

     // --- keep preview open when moving between card <-> preview; hide when leaving both ---
     el.addEventListener('pointerenter', () => {
          if (hoverTimer) clearTimeout(hoverTimer);
          hoverTimer = null;
     });

     el.addEventListener('pointerleave', (e) => {
          if (e.relatedTarget && anchorEl.contains(e.relatedTarget)) return;

          setTimeout(() => {
               if (!anchorEl.matches(':hover') && !el.matches(':hover')) {
                    if (activePreview === el) removePreview();
               }
          }, HIDE_DELAY_MS);
     });

     activePreview = el;
}

// The bookmark hover pop-up: title, URL, last-opened line and Bookmark Manager button.
function buildPreview(b, anchorEl) {
     showHoverPopup(anchorEl, {
          title: shortTitle(b.title),
          detailsHtml: `<div class="bm-hovercard__url">${escapeHtml(shortUrl(b.url, 300))}</div>`,
          buttons: [{ label: 'Open in Bookmark Manager', run: (e) => showBookmarkModal(b, e) }],
          tips: ['Click to open · Right-click to edit', 'Drag to move · Ctrl/Cmd-click to select'],
          onHide: disableHoverPreview,
          footerHtml: lastOpenedFor(b),
     });
}

// The folder hover pop-up: full name, buttons to open the folder or its manager, and
// the shortcuts that do the same on the card. Top-level folders can't be moved
// or selected.
function buildFolderPreview(folder, anchorEl) {
     const movable = anchorEl.getAttribute('draggable') === 'true';
     showHoverPopup(anchorEl, {
          title: folderDisplayTitle(folder.title, folder.id) || 'Untitled',
          buttons: [
               {
                    label: 'Open Folder',
                    className: 'bm-hovercard__cta--open',
                    run: () => refreshTreeAndShowFolderById(folder.id),
               },
               { label: 'Open in Folder Manager', run: () => showFolderManager(folder) },
          ],
          tips: [
               'Click to preview · Double-click to open',
               ...(movable
                    ? ['Right-click to edit · Drag to move', 'Ctrl/Cmd-click to select']
                    : ['Right-click for Folder Manager']),
          ],
          onHide: () => {
               hideFolderHovercard = true; // immediate; the setting below makes it last
               removePreview();
               chrome.storage.sync.set({ [KEY_HIDE_FOLDER_HOVERCARD]: true });
          },
     });
}

// Saves the "hide the bookmark pop-up" setting and tells other Navmark pages.
function setHideHovercard(value) {
     return new Promise((resolve) => {
          chrome.storage.sync.set({ [KEY_HIDE_HOVERCARD]: !!value }, () => {
               chrome.runtime.sendMessage(
                    { type: 'HIDE_HOVERCARD_CHANGED', value: !!value },
                    () => void chrome.runtime.lastError
               );
               resolve();
          });
     });
}

// The pop-up's "Hide pop-up" button: hide it now and save the choice.
async function disableHoverPreview() {
     hideHovercard = true; // immediate
     removePreview(); // remove current one now
     await setHideHovercard(true); // persist + notify
}

// Short address for the hover pop-up: site plus path, no "www." or query string,
// cut to max characters.
function shortUrl(url, max = 300) {
     try {
          const u = new URL(url);
          const base = u.hostname.replace(/^www\./, '');
          const path = u.pathname && u.pathname !== '/' ? u.pathname : '';
          const out = (base + path).replace(/\/$/, '');
          return out.length > max ? out.slice(0, max - 1) + '…' : out;
     } catch {
          // fallback if url is not parseable
          const s = String(url || '');
          return s.length > max ? s.slice(0, max - 1) + '…' : s;
     }
}

// Gives the card a browser tooltip with its full name, but only when its pop-up is
// hidden and the name is cut off on the card (or missing, for an untitled bookmark).
function updateNameTooltip(card, nameEl, fullName, popupHidden) {
     const cutOff = !nameEl.textContent.trim() || nameEl.scrollHeight > nameEl.clientHeight + 1;
     if (popupHidden && cutOff) card.title = fullName;
     else card.removeAttribute('title');
}

// Shows a card's hover pop-up after the pointer rests on it for about 1 second, and
// hides it shortly after the pointer leaves both the card and the pop-up.
// isHidden() is the user's setting for this kind of pop-up; build() shows it.
function bindHoverPopup(card, isHidden, build) {
     if (!card || card.__hoverPreviewBound) return;
     card.__hoverPreviewBound = true;
     // No pop-up when it is turned off, during a drag or a manager, or over an open folder list.
     const blocked = () => isHidden() || suppressHoverPreview || isFolderListOpen();

     card.addEventListener('pointerenter', () => {
          if (blocked()) return;
          if (hoverTimer) clearTimeout(hoverTimer);
          hoverTimerAnchorEl = card;

          hoverTimer = setTimeout(() => {
               // Only show if this timer still belongs to this card AND the pointer is still there
               if (blocked()) return;
               if (hoverTimerAnchorEl !== card) return;
               if (!card.matches(':hover')) return;

               build();
          }, HOVER_DELAY_MS);
     });

     card.addEventListener('pointerleave', () => {
          // Only cancel the timer if it was started by THIS card
          if (hoverTimerAnchorEl === card && hoverTimer) {
               clearTimeout(hoverTimer);
               hoverTimer = null;
               hoverTimerAnchorEl = null;
          }

          setTimeout(() => {
               if (!card.matches(':hover') && !activePreview?.matches(':hover')) {
                    removePreview();
               }
          }, HIDE_DELAY_MS);
     });
}

//one global dismiss listener to prevent stray previews lintering
document.addEventListener(
     'pointerdown',
     (e) => {
          if (!activePreview) return;
          if (e.target.closest('.bm-hovercard')) return;
          if (e.target.closest('.bookmark-card')) return;
          removePreview();
     },
     true
);

// Installs one page-wide listener: a plain click on empty space unselects all
// bookmarks. Clicks on cards, dropdowns, pop-ups, the breadcrumb, top-bar controls,
// or a click that just closed a dropdown, leave the selection alone.
function bindBackgroundClickToClearSelection() {
     if (window.__navmarkClearBound) return;
     window.__navmarkClearBound = true;

     document.addEventListener(
          'pointerdown',
          (e) => {
               // don't clear selection if interacting with hovercard
               //if (e.target.closest('.bm-hovercard_cta')) return;

               // Only respond to primary button, ignore right clicks
               if (e.button !== 0) return;

               // If a dropdown just closed from this very click, don't also clear selection.  Bump to 400ms if closing dropdown mistakenly clears selections.
               if (
                    window.__dropdownJustClosedAt &&
                    Date.now() - window.__dropdownJustClosedAt < 250
               ) {
                    return;
               }
               // A press that closes the Settings panel (or lands while it is open)
               // only closes it: changing settings never clears the selection.
               if (
                    document.getElementById('settings-panel')?.hidden === false ||
                    (window.__settingsJustClosedAt && Date.now() - window.__settingsJustClosedAt < 250)
               ) {
                    return;
               }

               // Don't clear if user is doing selection gestures
               if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;

               // If nothing selected, do nothing
               if (!document.querySelector(SELECTED_CARDS)) return;

               // ✅ Snapshot dropdown state BEFORE dropdown outside-closers run
               const dropdownWasOpen = isAnyDropdownOpenRobust();
               if (dropdownWasOpen) return; // outside click closes dropdown only, does NOT clear selection

               // If modal open, don't clear
               if (window.modalOpen || document.querySelector('.modal-backdrop, .export-backdrop'))
                    return;

               const path = e.composedPath ? e.composedPath() : null;
               // True if the click landed inside an element matching selector.
               const isInside = (selector) => {
                    if (path) return path.some((n) => n?.matches?.(selector));
                    return !!e.target.closest?.(selector);
               };

               // Things that should NOT clear selection when clicked // safe zone
               if (
                    isInside('.bookmark-card') ||
                    isInside('.grid-folder') ||
                    isInside('.bookmark-mark-btn') ||
                    isInside('.bookmark-edit-icon') ||
                    isInside('#breadcrumb') ||
                    isInside('.modal, .modal-card') ||
                    isInside('.dropdown-panel') ||
                    isInside('.bm-hovercard') ||
                    isInside('#help-button') ||
                    isInside('#help-menu') ||
                    isInside('.add-refresh-bookmark') ||
                    isInside('.dropdown-scrim')
               ) {
                    return;
               }

               // Top bar: clear selection ONLY if user clicked "dead space"
               // (not inputs/buttons/icons/toggles)
               if (isInside('#top-bar')) {
                    const interactiveInTopBar = isInside(
                         '#top-bar input, #top-bar textarea, #top-bar button, #top-bar a, #top-bar select, #top-bar [role="button"], #top-bar .ctl, #top-bar .pill-input, #top-bar .input-clear'
                    );
                    if (interactiveInTopBar) return;

                    clearAllMarkedBookmarks();
                    return;
               }

               clearAllMarkedBookmarks();
          },
          true
     ); // capture
}

// //////////////////////////////////////////////////
// //////////////////////////////////////////////////
// //////////////////////////////////////////////////

/// add folder addfolder modal ///
let addFolderCardModal = null;

// Display-name overrides for Chrome/Firefox system folders whose API titles
// have awkward capitalisation or wording (e.g. "Bookmarks bar" → "Bookmarks Bar").
const FOLDER_DISPLAY_NAMES = {
     'Bookmarks bar': 'Bookmarks Bar',
};
// Name to show for a folder. Pass the id so the this-computer-only copy of a
// duplicated top folder gets "(not synced)" (see utils/bookmarkRoots.js).
function folderDisplayTitle(title, id) {
     const base = FOLDER_DISPLAY_NAMES[title] ?? title;
     const suffix = id == null ? '' : rootFolderSuffix(id);
     return suffix ? `${base || 'Bookmarks'}${suffix}` : base;
}

// Folder quick list (folderList.js) gets the page helpers it needs from here.
initFolderList({
     openUrl: openBookmarkUrl,
     goToFolder: refreshTreeAndShowFolderById,
     closeOtherDropdowns,
     ensureDropdownHeader,
     setBookmarkIcon: setListRowIcon,
     displayTitle: folderDisplayTitle,
});

// Folders in the bookmark grid (gridFolders.js) and the placement setting.
initGridFolders({
     getCurrentFolder: () => currentFolder || null,
     isTopLevel: (id) => !!bookmarksTree && String(bookmarksTree.id) === String(id),
     renderFolderCard,
     saveBookmarkOrder: saveFolderOrder,
     reflowGrid: reflowGridFromOrder,
     rerender: () => currentFolderId && refreshTreeAndShowFolderById(currentFolderId),
});

// Folder Manager pop-up (folderManager.js): right-click a folder card.
initFolderManager({
     // Same clean-up the Bookmark Manager does first: no hover pop-up on top.
     beforeOpen: () => {
          suppressHoverPreview = true;
          cancelPreview();
     },
     closeModal: closeBookmarkManagerModalFor,
     isTopLevel: (id) =>
          Array.isArray(bookmarksTree?.folders) && bookmarksTree.folders.some((f) => f.id === id),
     displayTitle: folderDisplayTitle,
     parentName: (id) => {
          const p = findParentFolder(bookmarksTree, id);
          if (!p) return '';
          return p === bookmarksTree ? 'Navmark' : folderDisplayTitle(p.title, p.id);
     },
     goToFolder: refreshTreeAndShowFolderById,
     rerender: () => refreshTreeAndShowFolderById(currentFolderId),
     confirmDelete: showFolderDeleteModal,
     exportFolder: exportBookmarksOf, // reads the folder fresh from Chrome
     fillFolderSelect: populateFolderDropdownTreeAlpha,
     moveFolder: changeFolderLocation,
     moveFolders: moveGroupIntoFolder, // skips a target inside a moving folder, keeps selection, redraws once
     // Selected folders shown on this page (folder ids in markedBookmarks).
     selectedFolderIds: async () => {
          const { markedBookmarks } = await chrome.storage.local.get(['markedBookmarks']);
          const marked = markedBookmarks || {};
          return (currentFolder?.folders || []).map((f) => String(f.id)).filter((id) => marked[id]);
     },
     escapeHtml,
});

// Favicon for a small list row, with the same letter-icon fallback the cards
// and the bookmark search dropdown use (globe or failed favicon → letter).
function setListRowIcon(img, b) {
     img.src = getInitialIconSrc(b.title, b.url);
     if (!USE_FAVICON_SERVICE) return; // getInitialIconSrc already gave a letter
     const toLetter = () =>
          getCachedOrGeneratedLetterIcon(b.id, b.title).then((icon) => {
               img.src = icon;
          });
     img.onload = () => {
          if (img.naturalWidth === 16 && img.naturalHeight === 16) toLetter();
     };
     img.onerror = toLetter;
}

// Folder card: a file-folder shape (tab on the upper left), as tall as a
// bookmark card. Used both in the bookmark grid and in the "Folders in …"
// section below it, so a folder looks the same wherever it shows.
// Click opens the quick list, double-click goes to the folder, right-click
// opens the Folder Manager (rename, delete, move, export), the select box marks
// it, drag moves. Top-level folders (Bookmarks Bar, Other Bookmarks) can't be
// selected or dragged, so they get no select box. Styles: css/grid-folders.css.
function renderFolderCard(folder) {
     const isTopLevelFolder =
          Array.isArray(bookmarksTree?.folders) &&
          bookmarksTree.folders.some((child) => child.id === folder.id);

     const card = document.createElement('div');
     card.className = 'grid-folder';
     card.dataset.dropType = 'folder';
     card.dataset.folderId = folder.id;
     card.setAttribute('draggable', isTopLevelFolder ? 'false' : 'true');

     // Full name (with any "(not synced)" label) for the tooltip and pop-up; the card shows
     // the plain name with "Not synced" on its own small line.
     const name = folderDisplayTitle(folder.title, folder.id) || 'Untitled';
     const origin = rootFolderOrigin(folder.id);
     const nb = folder.bookmarkCount || 0;
     const nf = folder.folderCount || 0;
     // "1 bookmark", "2 bookmarks": number plus word, with an s unless it is 1.
     const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
     if (nb + nf === 0) card.classList.add('folder-empty');

     card.innerHTML = `
        <div class="gf-tab" aria-hidden="true"></div>
        <div class="gf-body">
            <button type="button" class="gf-edit-btn" title="Edit folder (Folder Manager)" aria-label="Edit folder">✎</button>
            <button type="button" class="bookmark-mark-btn gf-mark-btn" title="Select" aria-checked="false"></button>
            <div class="folder-title-wrapper"><span class="folder-title"></span><span class="gf-origin"></span></div>
            <div class="gf-count">
                <div class="gf-count-bookmarks"></div>
                <div class="gf-count-folders"></div>
            </div>
        </div>`;
     if (isTopLevelFolder) card.querySelector('.gf-mark-btn').remove();
     card.querySelector('.folder-title').textContent = origin ? folderDisplayTitle(folder.title) : name;
     const originEl = card.querySelector('.gf-origin');
     originEl.textContent = origin;
     card.classList.toggle('has-origin', !!origin);
     // Line 1 is always bookmarks, line 2 always folders; a zero leaves its line
     // blank, except that a completely empty folder says "Empty" on line 1.
     card.querySelector('.gf-count-bookmarks').textContent =
          nb > 0 ? plural(nb, 'bookmark') : nf > 0 ? '' : 'Empty';
     card.querySelector('.gf-count-folders').textContent = nf > 0 ? plural(nf, 'folder') : '';
     // Compact cards have room for one short line: star + bookmarks, folder + folders
     card.querySelector('.gf-count').insertAdjacentHTML('beforeend', compactCountHtml(nb, nf));
     card.addEventListener('mouseenter', () =>
          updateNameTooltip(card, card.querySelector('.folder-title'), name, hideFolderHovercard)
     );
     bindHoverPopup(card, () => hideFolderHovercard, () => buildFolderPreview(folder, card));

     bindFolderCardClick(card, folder);
     if (!isTopLevelFolder) bindFolderMarkToggle(card, folder);
     bindFolderDragAndDrop(card, folder);
     return card;
}

// The one-line count for Compact folder cards (hidden at the other sizes):
// outline star + bookmark count, folder outline + folder count; "Empty" if both are 0.
function compactCountHtml(nb, nf) {
     const STAR =
          '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>';
     const FOLDER = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5h6l2 2h10v10.5H3z"/></svg>';
     if (nb + nf === 0) return '<div class="gf-count-compact">Empty</div>';
     const bm = nb > 0 || nf === 0 ? `<span class="gf-mini">${STAR}${nb}</span>` : '';
     const fd = nf > 0 ? `<span class="gf-mini">${FOLDER}${nf}</span>` : '';
     return `<div class="gf-count-compact">${bm}${fd}</div>`;
}

// Cards that are selected right now: bookmarks and folders.
const SELECTED_CARDS = '.bookmark-card.bookmark-marked, .grid-folder.gf-marked';

// Wires a folder card's select box (and Ctrl/Cmd-click) to mark or unmark the
// folder. Folder marks live with the bookmark marks in local storage
// ('markedBookmarks'; Chrome ids are unique across bookmarks and folders), so Esc
// and click-away clear both. Bookmark-only actions (Open/Delete/Move Selected)
// look only at the folder's bookmarks, so they skip marked folders.
function bindFolderMarkToggle(card, folder) {
     const markBtn = card.querySelector('.gf-mark-btn');
     if (!markBtn) return;

     // Shows or hides the check mark and the selected outline on this card.
     const showMarked = (on) => {
          card.classList.toggle('gf-marked', on);
          markBtn.setAttribute('aria-checked', on ? 'true' : 'false');
          markBtn.textContent = on ? '✔' : '';
     };

     // Flips this folder's saved mark and updates the card to match.
     const toggle = async () => {
          const { markedBookmarks } = await chrome.storage.local.get(['markedBookmarks']);
          const marked = { ...(markedBookmarks || {}) };
          const on = !marked[folder.id];
          if (on) marked[folder.id] = true;
          else delete marked[folder.id];
          await chrome.storage.local.set({ markedBookmarks: marked });
          showMarked(on);
     };

     chrome.storage.local.get(['markedBookmarks'], ({ markedBookmarks }) => {
          showMarked(!!markedBookmarks?.[folder.id]);
     });

     markBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          e.preventDefault();
          toggle();
     });
     // No preview list or double-click from the select box itself
     markBtn.addEventListener('dblclick', (e) => e.stopPropagation());

     // Ctrl-click (Cmd-click on Mac) anywhere on the card selects it, like bookmarks
     card.addEventListener(
          'click',
          (e) => {
               if (!(e.ctrlKey || e.metaKey)) return;
               e.preventDefault();
               e.stopPropagation();
               toggle();
          },
          true
     );
}

///////////////////////////////////////////////////////////////////


// True if any search dropdown or the folder list is open: asks the dropdown
// manager first, then checks each panel's class and style. The most complete of
// the three "is a dropdown open?" checks (log #14).
function isAnyDropdownOpenRobust() {
     // 1) Source of truth: Dropdown manager
     if (window.Dropdowns?._state?.panel) return true;

     // 2) Fallback: computed style (works for block/flex/grid and CSS-controlled display)
     const ids = [
          'bookmark-search-dropdown',
          'tab-switcher-dropdown',
          'folder-search-dropdown',
          'tab-history-dropdown' /*important! */,
          FOLDER_LIST_PANEL_ID,
     ];

     return ids.some((id) => {
          const el = document.getElementById(id);
          if (!el) return false;

          if (el.classList.contains('open')) return true;

          const cs = window.getComputedStyle(el);
          // treat it as "open" if it's actually being rendered
          return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
     });
}

///////////////////////////////////////////////////////////////////
///////////////////////////////////////////////////////////////////

// Folder cards work like folders on Chrome's bookmarks bar:
//   click        → pop up the folder's contents (folderList.js); click again to close
//   double-click → go to the folder's page
//   right-click or the pencil (top left) → open the Folder Manager pop-up
function bindFolderCardClick(folderCard, folder) {
     // Pencil (top left, like the bookmark card's): opens the Folder Manager.
     const editBtn = folderCard.querySelector('.gf-edit-btn');
     editBtn?.addEventListener('click', (e) => {
          e.stopPropagation();
          closeFolderList();
          showFolderManager(folder);
     });
     editBtn?.addEventListener('dblclick', (e) => e.stopPropagation());

     folderCard.addEventListener('click', (e) => {
          if (e.target.closest('.gf-mark-btn, .gf-edit-btn')) return; // buttons handle themselves
          if (e.detail > 1) return; // second click of a double-click: dblclick handles it
          cancelPreview(); // the list and the pop-up never overlap
          toggleFolderList(folderCard, folder);
     });

     folderCard.addEventListener('dblclick', () => {
          closeFolderList();
          refreshTreeAndShowFolderById(folder.id);
     });

     folderCard.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          closeFolderList();
          showFolderManager(folder);
     });
}

// The "place between" spot for the current drag, or null. Only for a folder
// card or a single bookmark dragged within the grid (several selected
// bookmarks, tabs and outside drags never use the gap line).
let lastGridGap = null; // spot found by the latest grid dragover (null = none)

// "Here's what you just moved": outline the moved bookmark or folder in its new
// spot for 5 seconds (same color as the drop line), fading out at the end.
// A new drag clears it at once.
const MOVED_MARK_MS = 5000;
const MOVED_FADE_MS = 700;
let movedMarkTimers = [];
// Outlines the bookmark or folder card with this id (or each of several ids)
// for 5 seconds, then fades it.
function markMovedItem(idOrIds) {
     clearMovedMark();
     const g = document.getElementById('bookmark-grid');
     const els = [idOrIds]
          .flat()
          .map((id) =>
               g?.querySelector(
                    `:scope > [data-bookmark-id="${CSS.escape(String(id))}"], :scope > .grid-folder[data-folder-id="${CSS.escape(String(id))}"]`
               )
          )
          .filter(Boolean);
     if (!els.length) return;
     els.forEach((el) => el.classList.add('moved-here'));
     movedMarkTimers.push(
          setTimeout(() => els.forEach((el) => el.classList.add('moved-here-out')), MOVED_MARK_MS - MOVED_FADE_MS),
          setTimeout(clearMovedMark, MOVED_MARK_MS)
     );
}

// Remove the "just moved" outline wherever it is.
function clearMovedMark() {
     movedMarkTimers.forEach(clearTimeout);
     movedMarkTimers = [];
     document
          .querySelectorAll('.moved-here')
          .forEach((el) => el.classList.remove('moved-here', 'moved-here-out'));
}
document.addEventListener('dragstart', clearMovedMark, true);
// The gap spot for the current drag, or null when the gap line doesn't apply
// (several selected bookmarks, or nothing of ours is being dragged).
function gridGapForDrag(e) {
     if (e.dataTransfer?.types?.includes('application/x-bookmark-ids')) {
          // A group: placeable in the grid. With folders listed below A to Z,
          // a grid drop moves only the group's bookmarks (moveGroup leaves the
          // folders, and their saved In grid spots, alone), so it needs at least one.
          const group = currentDragGroup;
          if (!group) return null;
          if (!foldersInGrid()) {
               const hasBookmark = group.some((id) =>
                    document.querySelector(`#bookmark-grid > .bookmark-card[data-bookmark-id="${CSS.escape(id)}"]`)
               );
               if (!hasBookmark) return null;
          }
          const gap = findGridGap(e.clientX, e.clientY, null);
          if (gap && group.includes(gap.targetId)) gap.noop = true;
          return gap;
     }
     const movingId = currentDraggedFolderId || currentDraggedBookmarkId;
     if (!movingId) return null;
     return findGridGap(e.clientX, e.clientY, movingId);
}

// One gap line for the whole grid: listens in the capture phase, so it sees
// the pointer over cards and over the empty space between them, and a drop
// on a gap spot moves the item there before any card handles the drop.
function bindGridGapDrops(gridEl) {
     gridEl.addEventListener(
          'dragover',
          (e) => {
               const gap = gridGapForDrag(e);
               lastGridGap = gap;
               showGapLine(gap);
               if (gap) {
                    e.preventDefault();
                    gridEl.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over'));
               }
          },
          true
     );
     gridEl.addEventListener('dragleave', (e) => {
          if (!gridEl.contains(e.relatedTarget)) showGapLine(null);
     });
     gridEl.addEventListener(
          'drop',
          async (e) => {
               const gap = gridGapForDrag(e);
               lastGridGap = null;
               showGapLine(null);
               if (!gap) return;
               e.preventDefault();
               e.stopPropagation();
               if (gap.noop) return; // dropped right next to where it already is
               if (currentDragGroup) {
                    const group = currentDragGroup;
                    await moveGroup(group, gap.targetId, gap.where);
                    markMovedItem(group);
                    return;
               }
               const movingId = currentDraggedFolderId || currentDraggedBookmarkId;
               if (foldersInGrid()) await moveInGrid(movingId, gap.targetId, gap.where);
               else await reorderBookmarks(movingId, gap.targetId, gap.where);
               markMovedItem(movingId);
          },
          true
     );
     // Hide the line however the drag ends (Esc, drop elsewhere).
     document.addEventListener(
          'dragend',
          () => {
               lastGridGap = null;
               showGapLine(null);
          },
          true
     );
}

//DRAG AND DROP A FOLDER INTO A FOLDER
// Wire a folder card's drag (start/end) and drop-target events: folders and
// bookmarks dropped in its middle move inside it.
async function bindFolderDragAndDrop(folderCard, folder) {
     folderCard.addEventListener('dragstart', (e) => {
          e.stopPropagation();
          e.dataTransfer.effectAllowed = 'move';
          closeFolderList();
          cancelPreview();
          // A selected folder with other selected cards: drag them all together
          const group = dragGroupFor(folder.id);
          if (group) {
               startGroupDrag(e, group);
               return;
          }
          e.dataTransfer.setData('application/x-folder-id', folder.id);
          currentDraggedFolderId = String(folder.id);

          folderCard.classList.add('dragging');
     });

     folderCard.addEventListener('dragend', (e) => {
          e.stopPropagation();
          currentDraggedFolderId = null;
          folderCard.classList.remove('dragging');
          endGroupDrag();
     });

     // Folder cards in the bookmark grid: the middle of the card means "drop
     // inside". The left or right quarter belongs to the gap next to the card,
     // which the grid's gap line handles (bindGridGapDrops).
     const inGrid = () => !!folderCard.closest('#bookmark-grid');
     // Removes the drop highlight from this folder card.
     const clearDropMarks = () => folderCard.classList.remove('drag-over');

     // Highlight this card as a drop target while something is dragged over it.
     // A folder over its own card (its twin in Both mode) gets no highlight and
     // the "not allowed" cursor, since a folder can't go inside itself. Its
     // subfolders never show as cards here, so the same-id check covers them.
     folderCard.addEventListener('dragover', (e) => {
          const self = String(folder.id);
          if (currentDraggedFolderId === self || currentDragGroup?.includes(self)) {
               clearDropMarks();
               e.dataTransfer.dropEffect = 'none'; // no preventDefault: drop is refused
               return;
          }
          e.preventDefault();
          const inside = !inGrid() || dropZone(folderCard, e.clientX) === 'inside';
          folderCard.classList.toggle('drag-over', inside);
     });

     folderCard.addEventListener('dragleave', (e) => {
          if (folderCard.contains(e.relatedTarget)) return; // moving between the card's own parts
          clearDropMarks();
     });

     //drop folder or drop bookmark on subfolder
     folderCard.addEventListener('drop', async (e) => {
          e.preventDefault();
          e.stopPropagation();
          clearDropMarks();

          // Edge of a grid folder with no gap spot (e.g. dragging a folder in
          // from outside the grid): do nothing rather than drop inside.
          // (Several selected bookmarks always go inside.)
          if (inGrid() && !e.dataTransfer.getData('application/x-bookmark-ids')) {
               if (dropZone(folderCard, e.clientX) !== 'inside') return;
          }

          const idsJson = e.dataTransfer.getData('application/x-bookmark-ids'); //add this
          const draggedBookmarkId = e.dataTransfer.getData('text/plain'); //replace
          const draggedFolderId = e.dataTransfer.getData('application/x-folder-id');
          const targetFolderId = folder.id;

          // 1) MULTI-BOOKMARK DROP WINS
          // NEW
          if (idsJson) {
               let ids = null;
               try {
                    ids = JSON.parse(idsJson);
               } catch {}
               if (Array.isArray(ids) && ids.length) {
                    await moveGroupIntoFolder(ids, String(targetFolderId));
                    return;
               }
          } //NEW

          // 2) SINGLE BOOKMARK DROP (FALLBACK)  //NEW
          if (draggedBookmarkId) {
               await handleBookmarkDropOnFolder(draggedBookmarkId, targetFolderId);
               await refreshCurrentFolderView(currentFolder);
               //CALL REFRESH TO ENSURE REFRESH ON BOOKMARK DRAG DROP
               //REPLACE BOOKMARK PART

               // 3) FOLDER DROP (EXISTING)
          } else if (draggedFolderId && draggedFolderId !== targetFolderId) {
               await changeFolderLocation(draggedFolderId, targetFolderId);
          }
     });
}

// Moves a dragged group (bookmark and folder ids) into a folder: bookmarks go to
// its end in their group order, folders move inside it, and all stay selected. A folder can't go into
// itself or one of its own subfolders: those stay put, with a short notice.
// Then redraws the current folder.
async function moveGroupIntoFolder(ids, targetFolderId) {
     const target = String(targetFolderId);
     const skipped = [];
     const bookmarkIds = [];
     for (const raw of ids) {
          const id = String(raw);
          let node;
          try {
               [node] = await chrome.bookmarks.get(id);
          } catch {
               continue; // gone meanwhile
          }
          if (node.url) {
               bookmarkIds.push(id); // moved together below, with one redraw at the end
          } else if (id === target || (await isSameOrInsideFolder(target, id))) {
               skipped.push(node.title || 'Untitled');
          } else {
               await chrome.bookmarks.move(id, { parentId: target });
          }
     }
     if (bookmarkIds.length) {
          // Same as doMoveBookmarks: append at the end and keep the target's saved order.
          let endIndex = (await chrome.bookmarks.getChildren(target)).length;
          for (const id of bookmarkIds) {
               await chrome.bookmarks.move(id, { parentId: target, index: endIndex++ });
          }
          const orderKey = `bookmarkUserOrder${target}`;
          const saved = (await chrome.storage.local.get(orderKey))[orderKey];
          if (Array.isArray(saved) && saved.length > 0) {
               const order = saved.filter((x) => !bookmarkIds.includes(String(x))).concat(bookmarkIds);
               await chrome.storage.local.set({ [orderKey]: order });
          }
     }
     // Moved items stay selected (Miles, Dec 20), so they can be dragged on from the new folder.
     // Redraw from a fresh tree (same as changeFolderLocation), so folder cards
     // that left and the target's counts are current; waits for dragend first.
     const treeNodes = await chrome.bookmarks.getTree();
     bookmarksTree = mapChromeTreeToFolderTree(treeNodes[0]);
     populateBookmarkMap(bookmarksTree);
     const updatedCurrent = findFolderInTree(bookmarksTree, currentFolderId) || currentFolder;
     await renderFolderView(updatedCurrent, findParentFolder(bookmarksTree, currentFolderId));
     if (skipped.length) {
          const what = skipped.length === 1 ? `The "${skipped[0]}" folder` : `${skipped.length} folders`;
          nmNotice(`${what} can't go inside ${skipped.length === 1 ? 'itself' : 'themselves'} and stayed where ${skipped.length === 1 ? 'it was' : 'they were'}.`);
     }
}

// how long to show the visual fade - currently transitions blocked to avoid user slow down
const BOOKMARK_FADE_MS = 100;

// Moves one bookmark into a folder, at the end. Updates the tree, puts the bookmark
// last in that folder's saved order (creating the order if the folder has none yet),
// removes the old card and redraws the current folder.
async function handleBookmarkDropOnFolder(bookmarkId, targetFolderId) {
     // 🔹 Start visual fade on the source card (in the current grid)
     const card = document.querySelector(`.bookmark-card[data-bookmark-id="${bookmarkId}"]`);
     if (card) {
          requestAnimationFrame(() => card.classList.add('fading-away'));
     }

     try {
          // --- 1) Move directly to the END natively (critical for first-drop case) ---
          const kidsBefore = await chrome.bookmarks.getChildren(String(targetFolderId));
          const endIndex = kidsBefore.length; // put after all existing children
          await chrome.bookmarks.move(String(bookmarkId), {
               parentId: String(targetFolderId),
               index: endIndex,
          });

          // --- 2) Refresh local tree + maps ---
          const treeNodes = await chrome.bookmarks.getTree();
          bookmarksTree = mapChromeTreeToFolderTree(treeNodes[0]);
          populateBookmarkMap(bookmarksTree);

          // --- 3) Seed/append the app-specific order for the TARGET folder ---
          const orderKey = `bookmarkUserOrder${targetFolderId}`;
          const saved = await chrome.storage.local.get(orderKey);
          const hasAppOrder = Array.isArray(saved[orderKey]) && saved[orderKey].length > 0;

          if (!hasAppOrder) {
               // ✅ First time this folder is used: seed from Chrome children AFTER the move.
               // Since you moved to endIndex, this will naturally put bookmarkId at the end.
               const kids = await chrome.bookmarks.getChildren(String(targetFolderId));
               const seededOrder = kids.filter((n) => !!n.url).map((n) => n.id);
               await chrome.storage.local.set({ [orderKey]: seededOrder });
          } else {
               // Normal case: dedupe then push to end
               let order = saved[orderKey];
               order = order.filter((id) => id !== bookmarkId);
               order.push(bookmarkId);
               await chrome.storage.local.set({ [orderKey]: order });
          }

          // --- 4) Let the fade be visible, then remove old card if still present ---
          await new Promise((r) => setTimeout(r, BOOKMARK_FADE_MS));
          await dragSettled(); // the card may be the one still being dragged
          card?.remove();

          // --- 5) Refresh the CURRENT view (so counts/UI are correct) ---
          const updatedCurrent = findFolderInTree(bookmarksTree, currentFolderId);
          const parentFolder = findParentFolder(bookmarksTree, currentFolderId);
          if (updatedCurrent) {
               await renderFolderView(updatedCurrent, parentFolder);
          }
     } catch (err) {
          console.error('❌ Failed to move bookmark:', err);
          card?.classList.remove('fading-away');
     }
}

// Move a folder (dragged in the grid or folder row) into another folder,
// refusing a move into itself or its own subfolders, then redraw the current folder.
async function changeFolderLocation(draggedFolderId, targetFolderId) {
     if (await isSameOrInsideFolder(targetFolderId, draggedFolderId)) {
          nmNotice('Cannot move a folder into one of its subfolders.');
          return;
     }

     try {
          await chrome.bookmarks.move(draggedFolderId, { parentId: targetFolderId });
          log(`✅ Folder ${draggedFolderId} moved into ${targetFolderId}`);

          // Update tree
          const treeNodes = await chrome.bookmarks.getTree();
          bookmarksTree = mapChromeTreeToFolderTree(treeNodes[0]);
          populateBookmarkMap(bookmarksTree);

          // Redraw from the fresh tree, not the old currentFolder object: its
          // folder cards carry pre-move counts, so the target folder's
          // "N folders" line would stay stale until a page refresh.
          const updatedCurrent = findFolderInTree(bookmarksTree, currentFolderId) || currentFolder;
          const parentFolder = findParentFolder(bookmarksTree, currentFolderId);

          await renderFolderView(updatedCurrent, parentFolder); // waits for dragend first
     } catch (err) {
          console.error('❌ Failed to move folder:', err);
     }
}

// Draws the breadcrumb bar: the up button, then one link per folder from the top
// level down to this folder. Links are drop targets for bookmarks and folders.
async function renderBreadcrumb(folder, bookmarksTree) {

     const breadcrumbDiv = document.getElementById('breadcrumb');
     if (!breadcrumbDiv) {
          console.warn('⚠️ No breadcrumb container found!');
          return;
     }
     breadcrumbDiv.innerHTML = '';

     /// compute path first — used for up-button state and the trail //
     const path = computePathToFolder(folder, bookmarksTree);
     const atTopLevel = path.length <= 1;

     //upBtn — folder PNG doubles as up-navigation; dimmed when already at root //
     const upBtn = document.createElement('img');
     upBtn.src = 'icons/folder_open_24dp_B7B7B7_FILL0_wght400_GRAD0_opsz24.png';
     upBtn.className = 'breadcrumb-up';
     upBtn.title = atTopLevel ? 'Already at top level' : 'Up one level';
     upBtn.style.cursor = atTopLevel ? 'default' : 'pointer';
     upBtn.style.opacity = atTopLevel ? '0.35' : '1';

     upBtn.addEventListener('click', async () => {
          if (path.length > 1) {
               await refreshCurrentFolderView(path[path.length - 2]);
          }
     });
     breadcrumbDiv.appendChild(upBtn);

     path.forEach((ancestorFolder, index) => {
          if (index > 0) {
               const arrow = document.createElement('span');
               arrow.className = 'breadcrumb-arrow';
               arrow.innerHTML = ' »   ';
               breadcrumbDiv.appendChild(arrow);
          }

          const link = document.createElement('span');
          if (ancestorFolder === bookmarksTree) {
               // Top-level crumb: small Navmark globe before the name
               const orb = document.createElement('img');
               orb.src = 'icons/navmark-orb.svg';
               orb.alt = '';
               orb.className = 'breadcrumb-orb';
               link.append(orb, 'Navmark');
          } else {
               link.textContent = folderDisplayTitle(ancestorFolder.title, ancestorFolder.id);
          }
          link.className = 'breadcrumb-link';
          link.dataset.folderId = ancestorFolder.id;

          if (index === path.length - 1) {
               link.classList.add('breadcrumb-current'); // Add extra styling for current folder
          }
          link.addEventListener('click', () => {
               refreshTreeAndShowFolderById(ancestorFolder.id);
          });

          /// drag and drop logic //
          // Drag-over feedback (skip visual highlight for root — nothing can be dropped there)
          link.addEventListener('dragover', (e) => {
               e.preventDefault();
               if (ancestorFolder.id !== bookmarksTree.id) {
                    link.classList.add('drag-over');
               }
          });

          link.addEventListener('dragleave', () => {
               link.classList.remove('drag-over');
          });

          // Drop logic: move item (bookmark or folder) to ancestorFolder, but refresh current view

          link.addEventListener('drop', async (e) => {
               e.preventDefault();
               link.classList.remove('drag-over');

               // ✅ NEW: multi payload first
               const idsJson = e.dataTransfer.getData('application/x-bookmark-ids');

               // existing payloads
               const draggedBookmarkId = e.dataTransfer.getData('text/plain');
               const draggedFolderId = e.dataTransfer.getData('application/x-folder-id');

               // 🚫 Prevent dropping into root ("Navmark" / top)
               if (ancestorFolder.id === bookmarksTree.id) {
                    console.warn('Drop to root folder blocked.');
                    return;
               }

               // 🚫 Prevent dropping into current folder
               if (ancestorFolder.id === currentFolder.id) {
                    console.warn('Drop to currentFolder blocked.', currentFolder.id);
                    return;
               }

               // -------------------------------------------------------
               // 1) ✅ MULTI-BOOKMARK DROP WINS
               // -------------------------------------------------------
               if (idsJson) {
                    let ids = null;
                    try {
                         ids = JSON.parse(idsJson);
                    } catch {
                         ids = null;
                    }

                    if (Array.isArray(ids) && ids.length) {
                         const movedIds = ids.map(String);

                         // fade visible source cards
                         movedIds.forEach((id) => {
                              const el = document.querySelector(
                                   `.bookmark-card[data-bookmark-id="${id}"]`
                              );
                              el?.classList.add('fading-away');
                         });

                         // New arrivals go at the end of the folder (no index = append)
                         for (const movedId of movedIds) {
                              await chrome.bookmarks.move(String(movedId), {
                                   parentId: String(ancestorFolder.id),
                              });
                         }

                         log(
                              '📥 Moved MULTI bookmarks',
                              movedIds.length,
                              'to ancestor',
                              ancestorFolder.id
                         );

                         // keep custom order in sync
                         await saveBookmarkOrderInFolder(ancestorFolder.id);

                         // update user order: remove moved ids, then append in original selection order
                         const storeKey = `bookmarkUserOrder${ancestorFolder.id}`;
                         const updated = await chrome.storage.local.get(storeKey);
                         let order = Array.isArray(updated[storeKey]) ? updated[storeKey] : [];
                         order = order.filter((id) => !movedIds.includes(String(id)));
                         order.push(...movedIds);
                         await chrome.storage.local.set({ [storeKey]: order });

                         // remove moved cards from DOM so current view stays accurate
                         movedIds.forEach((id) => {
                              const el = document.querySelector(
                                   `.bookmark-card[data-bookmark-id="${id}"]`
                              );
                              el?.remove();
                         });
                         // Moved items stay selected (Miles, Dec 20), so they can be dragged on from there.
                         // Folders in the group: redraw so their cards and counts update
                         const movedFolder = movedIds.some((id) =>
                              document.querySelector(`.grid-folder[data-folder-id="${CSS.escape(id)}"]`)
                         );
                         if (movedFolder) refreshBookmarkTreeAndRender(currentFolder.id);

                         return; // IMPORTANT: don't fall through to single
                    }
               }

               // -------------------------------------------------------
               // 2) SINGLE BOOKMARK DROP (fallback)
               // -------------------------------------------------------
               if (draggedBookmarkId) {
                    const movedId = String(draggedBookmarkId);

                    const card = document.querySelector(
                         `.bookmark-card[data-bookmark-id="${movedId}"]`
                    );
                    card?.classList.add('fading-away');

                    // Goes at the end of the folder (no index = append)
                    await chrome.bookmarks.move(String(movedId), { parentId: String(ancestorFolder.id) });

                    log(
                         '📥 Moved bookmark',
                         movedId,
                         'to ancestor',
                         ancestorFolder.id
                    );

                    await saveBookmarkOrderInFolder(ancestorFolder.id);

                    const storeKey = `bookmarkUserOrder${ancestorFolder.id}`;
                    const updated = await chrome.storage.local.get(storeKey);
                    let order = Array.isArray(updated[storeKey]) ? updated[storeKey] : [];
                    order = order.filter((id) => String(id) !== movedId);
                    order.push(movedId);
                    await chrome.storage.local.set({ [storeKey]: order });

                    card?.remove();
                    return;
               }

               // -------------------------------------------------------
               // 3) FOLDER DROP (existing)
               // -------------------------------------------------------
               if (draggedFolderId) {
                    await chrome.bookmarks.move(String(draggedFolderId), {
                         parentId: String(ancestorFolder.id),
                         index: 0,
                    });

                    // refresh/remove from current folder
                    refreshBookmarkTreeAndRender(currentFolder.id); // safer than currentFolderId unless guaranteed global
               }
          });

          //AFTER ALL THESE CHANGES WRITE THEM BACK TO CHROME BOOKMARKS

          breadcrumbDiv.appendChild(link);
     });
}

// Draws the neighbor-folder dots under the breadcrumb: arrows and one dot per
// sibling folder (A to Z), so you can step to the previous or next folder at the
// same level. Skipped when there is only one. A render token drops stale draws.
async function renderSiblingNav(folder, parentFolder) {
     // ---- render token to cancel stale renders ----
     const myToken = ++_siblingNavRenderToken;

     // Collect & sort siblings
     const rawSiblings = (parentFolder?.folders || []).filter((n) => !n.url);
     if (rawSiblings.length <= 1) {
          // Clean up any existing navs if we shouldn't render
          document.querySelectorAll(`#${navContainerId}`).forEach((el) => el.remove());
          return;
     }

     const siblings = [...rawSiblings].sort((a, b) =>
          collator.compare(sortKey(a.title), sortKey(b.title))
     );

     const currentIndex = siblings.findIndex((f) => f.id === folder.id);
     if (currentIndex === -1) return;

     // ---- ensure a single, stable host after the breadcrumb ----
     let host = document.getElementById(navHostId);
     if (!host) {
          const breadcrumb = document.getElementById('breadcrumb');
          host = document.createElement('div');
          host.id = navHostId;
          if (breadcrumb?.parentNode) {
               breadcrumb.parentNode.insertBefore(host, breadcrumb.nextSibling);
          } else {
               document.body.appendChild(host);
          }
     }

     // Remove ALL existing nav bars to prevent duplicates
     document.querySelectorAll(`#${navContainerId}`).forEach((el) => el.remove());

     // Build a fresh nav bar (in memory)
     const nav = document.createElement('div');
     nav.id = navContainerId;
     nav.style.display = 'flex';
     nav.style.justifyContent = 'center';
     nav.style.alignItems = 'center';
     nav.style.gap = '12px';
     nav.style.margin = '4px 0 12px 0';

     // Loads an SVG file into an element so CSS can color it; shows a text arrow if loading fails.
     const loadSvgInto = async (el, path, fallback) => {
          try {
               const res = await fetch(path);
               const svg = await res.text();
               el.innerHTML = svg;
               el.querySelector('svg')?.classList.add('sibling-arrow');
          } catch {
               el.textContent = fallback;
          }
     };

     // Left arrow
     const leftBtn = document.createElement('div');
     leftBtn.style.cursor = 'pointer';
     leftBtn.title = 'Previous Folder';
     await loadSvgInto(leftBtn, 'icons/arrow-left.svg', '◀');
     // Previous folder (wraps around to the last).
     leftBtn.onclick = async () => {
          const prevIndex = (currentIndex - 1 + siblings.length) % siblings.length;
          await refreshCurrentFolderView(siblings[prevIndex]);
     };

     // Right arrow
     const rightBtn = document.createElement('div');
     rightBtn.style.cursor = 'pointer';
     rightBtn.title = 'Next Folder';
     await loadSvgInto(rightBtn, 'icons/arrow-right.svg', '▶');
     // Next folder (wraps around to the first).
     rightBtn.onclick = async () => {
          const nextIndex = (currentIndex + 1) % siblings.length;
          await refreshCurrentFolderView(siblings[nextIndex]);
     };

     // Dots
     siblings.forEach((sib, i) => {
          const dot = document.createElement('span');
          dot.textContent = '●';
          dot.style.cursor = 'pointer';
          dot.style.opacity = i === currentIndex ? '1' : '0.4';
          dot.title = sib.title || '';
          // Clicking a dot goes to that folder.
          dot.onclick = async () => await refreshCurrentFolderView(sib);
          nav.appendChild(dot);
     });

     // Assemble
     nav.prepend(leftBtn);
     nav.appendChild(rightBtn);

     // ---- if another render started, bail (prevents stale duplicates) ----
     if (myToken !== _siblingNavRenderToken) return;

     // Replace any existing children in the host (single source of truth)
     host.replaceChildren(nav);
}

//enact user grid column preferences
// The column width comes from the CSS variable --card-track, which changes with
// the bookmark size setting (css/icon-sizes.css), so the grid reflows with the cards.
// One resize listener serves every call; it always uses the latest setting.
let currentGridColumnsSetting = 'auto';
let gridResizeListenerAdded = false;

// Current card column width in px, read from the CSS variable --card-track (120 if unset).
function cardTrackWidth() {
     const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--card-track'));
     return Number.isFinite(v) && v > 0 ? v : 120;
}

// Apply the Grid columns setting ('auto' or a number) to the bookmark grid
// AND the "Folders in … A to Z" row below it, so both share one width limit.
// Re-runs on window resize. A fixed number never exceeds what fits.
function applyGridColumns(setting = currentGridColumnsSetting) {
     currentGridColumnsSetting = setting;
     if (!gridResizeListenerAdded) {
          gridResizeListenerAdded = true;
          window.addEventListener('resize', () => applyGridColumns());
     }

     const requested = Number(setting);
     const isAuto =
          !setting || setting === 'auto' || setting === 'auto-fit' || !Number.isFinite(requested) || requested <= 0;

     for (const id of ['bookmark-grid', 'folder-grid']) {
          const grid = document.getElementById(id);
          if (grid) setGridColumnLimit(grid, isAuto ? null : requested);
     }
}

// Set one grid's columns: null = as many as fit (auto-fit),
// otherwise the requested count, capped at what fits the grid's width.
function setGridColumnLimit(grid, requested) {
     const autoColumns = 'repeat(auto-fit, var(--card-track))';
     if (requested == null) {
          grid.classList.remove('fixed-columns');
          grid.style.gridTemplateColumns = autoColumns;
          return;
     }

     // Measure the *inner* grid width & gap so we match auto-fit behavior
     const style = getComputedStyle(grid);
     const paddingLeft = parseFloat(style.paddingLeft) || 0;
     const paddingRight = parseFloat(style.paddingRight) || 0;
     const colGap = parseFloat(style.columnGap) || 0;

     // Width available for columns (inside padding)
     let innerWidth = grid.clientWidth - paddingLeft - paddingRight;
     if (!innerWidth || innerWidth <= 0) {
          // Fallback if layout not settled yet
          innerWidth = window.innerWidth;
     }

     // Each column "slot" is card track + gap, except the very last one
     const totalTrackWidth = cardTrackWidth() + colGap;
     const maxThatFits = Math.max(1, Math.floor((innerWidth + colGap) / totalTrackWidth));

     const safeCols = Math.max(1, Math.min(requested, maxThatFits));
     grid.classList.add('fixed-columns');
     grid.style.gridTemplateColumns = `repeat(${safeCols}, var(--card-track))`;
}

//----------------------------------------------------------------
// Bookmark size setting: 'large' (default), 'medium', 'compact'.
// Large is today's look and needs no attribute; the other two set
// data-icon-size on <html>, which switches the CSS variables in
// css/icon-sizes.css. Then the grid column math runs again.
//----------------------------------------------------------------
const ICON_SIZES = ['large', 'medium', 'compact'];

// Applies the bookmark size: sets data-icon-size on <html> (none for Large),
// which switches the sizes in css/icon-sizes.css, then re-fits the grid columns.
function applyIconSize(size) {
     const s = ICON_SIZES.includes(size) ? size : 'large';
     if (s === 'large') document.documentElement.removeAttribute('data-icon-size');
     else document.documentElement.setAttribute('data-icon-size', s);
     applyGridColumns();
}

// Reads the saved bookmark size and follows later changes from Settings.
function initIconSize() {
     chrome.storage.sync.get({ iconSize: 'large' }, ({ iconSize }) => applyIconSize(iconSize));
     chrome.storage.onChanged.addListener((changes, area) => {
          if (area === 'sync' && changes.iconSize) applyIconSize(changes.iconSize.newValue);
     });
}
initIconSize();

/*
A mythology reflects its region. "It is he, anew, in a freshened youth" Wallace Stevens
*/

// Re-reads the whole bookmark tree from Chrome and redraws the given folder
// (or the top level if it no longer exists). One of several similar
// "reload and redraw" helpers (see the cleanup notes).
async function refreshCurrentFolderView(folder) {
     log('doing refreshCurrentFolderView');

     if (!folder || !folder.id) {
          console.warn('⚠️ Invalid folder passed to refreshAndShowFolder');
          return;
     }

     chrome.bookmarks.getTree().then((treeNodes) => {
          bookmarksTree = mapChromeTreeToFolderTree(treeNodes[0]);

          const updatedFolder = findFolderInTree(bookmarksTree, folder.id);
          const parentFolder = findParentFolder(bookmarksTree, folder.id);

          if (updatedFolder) {
               //CRITICAL: ENABLES SIBLING FOLDER NAV
               renderFolderView(updatedFolder, parentFolder);
          } else {
               console.warn('⚠️ Could not locate folder after full tree refresh:', folder.id);
               //CRITICAL ENABLES SIBLING FOLDER NAV
               renderFolderView(bookmarksTree, null);
          }
     });
}

// Finds a folder by id in Navmark's folder tree (searching down from folder); null if absent.
function findFolderInTree(folder, targetId) {

     if (!folder || !folder.id) return null;

     if (String(folder.id) === String(targetId)) {
          return folder;
     }

     if (folder.folders) {
          for (const subfolder of folder.folders) {
               const found = findFolderInTree(subfolder, targetId);
               if (found) return found;
          }
     }
     return null;
}

// Re-reads the bookmark tree from Chrome and shows the folder with this id.
// The usual way to go to a folder (breadcrumb, double-click, folder list).
function refreshTreeAndShowFolderById(folderId) {
     chrome.bookmarks.getTree((treeNodes) => {
          bookmarksTree = mapChromeTreeToFolderTree(treeNodes[0]);
          const targetFolder = findFolderInTree(bookmarksTree, folderId);
          const parentFolder = findParentFolder(bookmarksTree, folderId);

          if (targetFolder) {
               //CRITICAL THIS ENABLES UP DOWN THE FOLDER TREE, CLICK ON ANCESTOR, CICK N CHILD FOLDER, ETC.
               renderFolderView(targetFolder, parentFolder);
          } else {
               //console.warn('⚠️ Could not locate folder with ID:', folderId);
          }
     });
}

// Makes a text input "clearable": adds an × button that shows when there is text,
// Esc-to-clear, optional select-on-focus, and optionally saves the text under
// persistKey. Returns { input, button, setValue } for the caller.
function makeClearableInput(opts) {
     const {
          input: inputArg,
          container: containerArg,
          persistKey,
          selectOnFocus = true,
     } = opts || {};

     const input = typeof inputArg === 'string' ? document.querySelector(inputArg) : inputArg;
     if (!input) return;

     const container = containerArg
          ? typeof containerArg === 'string'
               ? document.querySelector(containerArg)
               : containerArg
          : input.parentElement;

     if (!container) return;

     container.classList.add('input-clear-wrap');

     // Create/attach clear button
     let clearBtn = container.querySelector('button.input-clear');
     if (!clearBtn) {
          clearBtn = document.createElement('button');
          clearBtn.type = 'button';
          clearBtn.className = 'input-clear';
          clearBtn.setAttribute('aria-label', 'Clear');
          clearBtn.textContent = '×';
          container.appendChild(clearBtn);
     }

     // Shows the × only when the box has text.
     const toggle = (val) => {
          clearBtn.style.display = val ? 'block' : 'none';
     };

     // Saves the box's text to local storage, if a persistKey was given.
     const save = async () => {
          if (!persistKey || !chrome?.storage?.local) return;
          try {
               await chrome.storage.local.set({ [persistKey]: input.value });
          } catch {}
     };

     // The one way the box's value is changed: updates the ×, optionally saves the
     // text, and optionally fires 'input' so searches update.
     const setValue = (val, { emit = true, save: doSave = true } = {}) => {
          input.value = val ?? '';
          toggle(input.value);
          if (doSave) save();
          if (emit) input.dispatchEvent(new Event('input', { bubbles: true }));
     };

     // initial toggle based on current value
     toggle(input.value);

     // ✅ async restore (do NOT block wiring)
     if (persistKey && chrome?.storage?.local) {
          chrome.storage.local
               .get({ [persistKey]: '' })
               .then((got) => {
                    if (typeof got[persistKey] === 'string') {
                         // NOTE: we update value + X visibility, but do NOT trigger input here
                         // to avoid auto-opening dropdowns (Recent) or other side-effects.
                         setValue(got[persistKey], { emit: false, save: false });
                    }
               })
               .catch(() => {});
     }

     input.addEventListener('input', () => {
          toggle(input.value);
          save();
     });

     if (selectOnFocus) input.addEventListener('focus', () => input.select());

     input.addEventListener('keydown', (e) => {
          if (e.key === 'Escape' && input.value) {
               e.stopPropagation();
               e.preventDefault();
               setValue('', { emit: true, save: true }); // keep your existing behavior
          }
     });

     clearBtn.addEventListener('click', () => {
          setValue('', { emit: true, save: true }); // keep your existing behavior
          input.focus();
     });

     return { input, button: clearBtn, setValue };
}

// --------------------
// ✅ INITIALIZATION HELPERS
// --------------------
//on start get the chrome.bookmarks tree and initialize bookmarksTree

// First render: open the last folder, the default start folder, or the Bookmarks Bar.
async function initialFolderRender() {
     const { defaultFolderId, resumeLastFolder, lastOpenFolderId } = await chrome.storage.local.get(
          {
               defaultFolderId: '',
               resumeLastFolder: true, // ✅ default TRUE on first run
               lastOpenFolderId: '',
          }
     );

     // No saved choice yet: start in the Bookmarks Bar (picked by folder type, not id or name)
     const browserDefault = await findBookmarksBarId();
     const startId = resumeLastFolder
          ? lastOpenFolderId || defaultFolderId || browserDefault
          : defaultFolderId || browserDefault;

     try {
          await loadAndRenderFolderById(String(startId));
     } finally {
          BOOTING = false;
     }
}

// Re-reads the bookmark tree and draws one folder (or the top level if it's gone).
// Renders queue up one after another so two can never overlap.
async function loadAndRenderFolderById(folderId) {
     log('[boot] loadAndRenderFolderById', folderId);

     const fid = String(folderId);
     debug('[loadAndRenderFolderById] →', fid);

     // Enqueue this render so it can't overlap a prior one
     renderQueue = renderQueue
          .then(async () => {
               // (A) Rebuild the tree snapshot for this render
               const treeNodes = await chrome.bookmarks.getTree();
               bookmarksTree = mapChromeTreeToFolderTree(treeNodes[0]);

               // (B) Resolve folder + parent from this snapshot
               const folder = findFolderInTree(bookmarksTree, fid);
               const parent = findParentFolder(bookmarksTree, fid);

               debug('[loadAndRenderFolderById] resolved:', {
                    fid,
                    folderId: folder?.id,
                    parentId: parent?.id,
               });

               // (C) Update state and AWAIT the render (critical)
               if (folder) {
                    currentFolder = folder;
                    currentFolderId = folder.id;
                    await renderFolderView(folder, parent);
               } else {
                    console.warn('⚠️ Folder not found — rendering top level');
                    currentFolder = bookmarksTree;
                    currentFolderId = bookmarksTree.id;
                    await renderFolderView(bookmarksTree, null);
               }
          })
          .catch((err) => {
               warn('[loadAndRenderFolderById] render error:', err);
          });

     // Let callers optionally await the queue if they want to chain after rendering
     return renderQueue;
}

// Fills bookmarkMap (id -> bookmark or folder plus its parent id) from the folder tree.
// Note: after PR 16 nothing reads bookmarkMap, so these rebuilds are wasted work (log #23).
function populateBookmarkMap(folder, parentId = null) {
     if (folder.bookmarks) {
          folder.bookmarks.forEach((b) => {
               bookmarkMap.set(b.id, { ...b, type: 'bookmark', parentId: folder.id });
          });
     }
     if (folder.folders) {
          folder.folders.forEach((f) => {
               bookmarkMap.set(f.id, { ...f, type: 'folder', parentId: folder.id });
               populateBookmarkMap(f);
          });
     }
}

//open the folder equivalent to the user default start folder
//called from initializeBookmarkInterface.

///looking for multiple calls
let lastRefreshTime = 0;
let lastRefreshFolderId = null;
// Re-reads the bookmark tree and redraws a folder (default: the current one).
// Also drops saved selection marks for items that no longer exist and skips
// repeat calls for the same folder within a short time.
async function refreshBookmarkTreeAndRender(folderId = currentFolderId) {
     ////clean up no longer stored marks
     cleanMarkedBookmarksForCurrentFolder();

     ///looking for multiple calls
     const now = Date.now();

     if (folderId === lastRefreshFolderId && now - lastRefreshTime < 300) {
          if (DEV) {
               console.warn(
                    `⚠️ refreshBookmarkTreeAndRender repeatedly triggered for folder ${folderId} within ${
                         now - lastRefreshTime
                    }ms`
               );
               console.trace(`🧵 Stack trace for timing issue on refreshBookmarkTreeAndRender`);
          }
          return; // ✅ actually suppress duplicate work
     }

     lastRefreshTime = now;
     lastRefreshFolderId = folderId;

     if (!folderId || folderId === '0' || folderId === 0) {
          console.warn('❌ Skipping refresh — invalid or default folderId:', folderId);
          return;
     }

     if (DEV) console.warn('🎯 renderFolderView called from refreshBookmarkTreeAndRender');

     if (DEV) console.log('🔁 refreshBookmarkTreeAndRender for folderId:', folderId);

     const treeNodes = await chrome.bookmarks.getTree();
     bookmarksTree = mapChromeTreeToFolderTree(treeNodes[0]);

     const folder = findFolderInTree(bookmarksTree, folderId);
     const parent = findParentFolder(bookmarksTree, folderId);

     if (folder) {
          await renderFolderView(folder, parent);
     } else {
          console.warn('⚠️ Refresh failed — folder not found for ID:', folderId);
     }
}

// --------------------
// ✅ DRAG & DROP HELPERS
// --------------------

// --- BOOKMARK REORDERING ---
// Moves a bookmark in the current folder's grid and saves the new order (in
// Navmark only; Chrome's order is unchanged). where = 'at' (take the target's
// place), 'before' or 'after' the target. When folders are in the grid,
// moveInGrid (gridFolders.js) does the work instead.
async function reorderBookmarks(draggedId, targetId, where = 'at') {

     log('🟢 ENTERED reorderBookmarks with:', { draggedId, targetId });

     if (!currentFolder || !currentFolderId) {
          console.warn('❌ reorderBookmarks exited: missing currentFolder or currentFolderId');
          return;
     }

     // Folders in the grid: move among bookmarks AND folders, so folders stay put
     if (foldersInGrid()) {
          await moveInGrid(draggedId, targetId, where);
          return;
     }

     try {
          const bookmarkGrid = document.getElementById('bookmark-grid');
          const visibleIds = Array.from(bookmarkGrid.querySelectorAll('.bookmark-card'))
               .map((card) => card.getAttribute('data-bookmark-id'))
               .filter((id) => id);

          log('Visible bookmark order:', visibleIds);

          const oldIndex = visibleIds.indexOf(draggedId);
          const newIndex = visibleIds.indexOf(targetId);

          log('🔍 draggedId:', draggedId, '→ index:', oldIndex);
          log('🔍 targetId:', targetId, '→ index:', newIndex);

          if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) {
               console.warn('❌ Invalid indexes — reorder aborted');
               return;
          }

          visibleIds.splice(oldIndex, 1);
          if (where === 'at') visibleIds.splice(newIndex, 0, draggedId);
          else {
               const t = visibleIds.indexOf(targetId);
               visibleIds.splice(where === 'after' ? t + 1 : t, 0, draggedId);
          }

          const folderIds = currentFolder.folders.map((f) => f.id);
          const newOrder = [...visibleIds, ...folderIds];

          await saveFolderOrder(currentFolderId, newOrder);

          await reflowGridFromOrder(currentFolderId, newOrder);
          return;
     } catch (err) {
          console.error('reorderBookmarks error:', err);
     }
}

// True if folderId is ancestorId itself or anywhere inside it. Walks up from
// folderId using Chrome's live bookmark data, so it is never out of date after a move.
async function isSameOrInsideFolder(folderId, ancestorId) {
     let id = String(folderId);
     const target = String(ancestorId);
     while (id && id !== '0') {
          if (id === target) return true;
          try {
               const [node] = await chrome.bookmarks.get(id);
               id = node?.parentId ? String(node.parentId) : '';
          } catch {
               return false; // folder no longer exists
          }
     }
     return false;
}

// ---------------
// ADD A NEW FOLDER add new folder open add folder modal
// ---------------

// Small "Add Folder" pop-up. It opens next to the Add Folder ghost that was
// clicked (anchorEl), or in the middle of the page when there is no anchor.
// Styles: css/dialogs.css ("ADD FOLDER pop-up").
function openAddFolderModal(anchorEl = null) {
     // kill any existing
     document.getElementById('add-folder-modal')?.remove();

     const host = document.createElement('div');
     host.id = 'add-folder-modal';
     host.innerHTML = `
<div class="af-backdrop" data-role="backdrop"></div>
<div class="modal-card af-dialog" role="dialog" aria-modal="true" aria-label="New folder">
  <div class="af-body">
    <button id="add-folder-cancel" class="af-close" type="button" title="Cancel" aria-label="Cancel">✕</button>
    <img src="icons/folder_open_24dp_B7B7B7_FILL0_wght400_GRAD0_opsz24.png"
         class="af-icon" alt="" draggable="false">
    <input id="new-folder-title-input" class="folder-title-edit af-input" type="text"
           placeholder="Folder name" aria-label="Folder name" />
    <button id="add-folder-save" class="bm-btn bm-btn-primary af-save" type="button">Save</button>
  </div>
</div>
`;
     document.body.appendChild(host);
     const card = host.querySelector('.af-dialog');

     // Place the pop-up beside the ghost: to its right, top edges level.
     // If there is no room on the right, use the left; keep it on screen.
     const place = () => {
          if (!anchorEl || !anchorEl.isConnected) {
               host.classList.add('af-centered');
               return;
          }
          const gap = 10, margin = 8;
          const a = anchorEl.getBoundingClientRect();
          const w = card.offsetWidth, h = card.offsetHeight;
          const vw = document.documentElement.clientWidth, vh = window.innerHeight;
          let left = a.right + gap;
          let side = 'right';
          if (left + w > vw - margin) {
               left = a.left - gap - w;
               side = 'left';
          }
          if (left < margin) left = Math.max(margin, Math.min(a.left, vw - margin - w));
          let top = a.top;
          top = Math.max(margin, Math.min(top, vh - margin - h));
          card.style.left = `${Math.round(left)}px`;
          card.style.top = `${Math.round(top)}px`;
          card.dataset.side = side;
     };
     place();
     host.classList.add('af-open');

     // Keeps the pop-up beside its ghost when the window is resized or scrolled.
     const onResize = () => place();
     window.addEventListener('resize', onResize);
     window.addEventListener('scroll', onResize, true);

     // Closes the pop-up and removes everything it added (listeners, click shield).
     const close = () => {
          host.remove();
          window.removeEventListener('resize', onResize);
          window.removeEventListener('scroll', onResize, true);
          window.__teardownAddFolderShield?.();
          window.modalOpen = false;
     };

     // mark modal open & shield background so dropdowns stay put.
     // A click outside the pop-up cancels it.
     window.modalOpen = true;
     window.__teardownAddFolderShield?.();
     window.__teardownAddFolderShield = (() => {
          // Swallows clicks outside the pop-up so nothing behind it reacts; an outside
          // click also cancels (closes) the pop-up.
          const cancelBubble = (e) => {
               // let events inside the pop-up pass; swallow outside
               if (!card.contains(e.target)) {
                    e.stopPropagation();
                    e.preventDefault();
                    if (e.type === 'click') close();
               }
          };

          const touchOpts = { capture: true, passive: false };

          document.addEventListener('pointerdown', cancelBubble, true);
          document.addEventListener('click', cancelBubble, true);
          document.addEventListener('touchstart', cancelBubble, touchOpts);

          return () => {
               document.removeEventListener('pointerdown', cancelBubble, true);
               document.removeEventListener('click', cancelBubble, true);
               document.removeEventListener('touchstart', cancelBubble, touchOpts);
          };
     })();

     // focus the input
     const input = host.querySelector('#new-folder-title-input');
     input.value = '';
     setTimeout(() => input.focus(), 30);

     // actions
     host.querySelector('#add-folder-cancel').onclick = close;

     // Save: create the folder; close only if that worked.
     host.querySelector('#add-folder-save').onclick = async () => {
          const ok = await createNewFolderAndRefreshModal();
          if (ok) close();
     };

     input.addEventListener('keydown', async (e) => {
          if (e.key === 'Enter') {
               e.preventDefault();
               const ok = await createNewFolderAndRefreshModal();
               if (ok) close();
          } else if (e.key === 'Escape') {
               e.preventDefault();
               close();
          }
     });
}

// Creates the folder typed in the Add Folder pop-up inside the current folder,
// refusing an empty or duplicate name, then redraws and flashes the new folder.
// Returns true when the pop-up should close.
async function createNewFolderAndRefreshModal() {
     log('📁 starting createNewFolderAndRefreshModal (new style)');

     const inputEl = document.getElementById('new-folder-title-input');
     if (!inputEl) return false;

     const title = inputEl.value.trim();
     if (!title) {
          nmNotice('Please enter a folder name.');
          return false;
     }

     // Optional: case-insensitive duplicate check
     const parentFolder = findFolderInTree(bookmarksTree, currentFolderId || '1');
     const tKey = title.toLowerCase();
     const duplicate = parentFolder?.folders?.some(
          (f) => (f.title || '').trim().toLowerCase() === tKey
     );
     if (duplicate) {
          nmNotice('A folder with this name already exists.');
          return false;
     }

     // 1) Create (fatal on error)
     let created;
     try {
          created = await chrome.bookmarks.create({
               parentId: String(currentFolderId || '1'),
               title,
          });
     } catch (err) {
          console.error('create folder failed:', err);
          nmNotice('Could not create folder.');
          return false;
     }

     // 2) Refresh UI (non-fatal on error)
     try {
          //   refresh the grid
          const treeNodes = await chrome.bookmarks.getTree();
          bookmarksTree = mapChromeTreeToFolderTree(treeNodes[0]);
          const pid = String(currentFolderId || created.parentId || '1');
          const updated = findFolderInTree(bookmarksTree, pid);
          const parent = findParentFolder(bookmarksTree, pid);
          if (updated) await renderFolderView(updated, parent);
          flashNewFolder(created.id);
     } catch (err) {
          console.warn('[add-folder] refresh failed (non-fatal):', err);
          // do NOT alert here; the folder was already created successfully
     }

     return true; // tell the caller to close the modal
}
//----------end folder create

// Briefly highlight a just-created folder (in the grid or the row below) and
// scroll it into view, so it's easy to spot after the dialog closes.
function flashNewFolder(folderId, tries = 10) {
     const sel = `#bookmark-grid [data-folder-id="${CSS.escape(String(folderId))}"], #folder-grid [data-folder-id="${CSS.escape(String(folderId))}"]`;
     const el = document.querySelector(sel);
     if (!el) {
          if (tries > 0) setTimeout(() => flashNewFolder(folderId, tries - 1), 100);
          return;
     }
     el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
     el.classList.add('just-added');
     el.addEventListener('animationend', () => el.classList.remove('just-added'), { once: true });
}

//---------------------------------------------------------------------
// ENTRY POINT FOR MANAGER AND CREATE BOOKMARK
// Modal orchestrator:
// 1) clears hover preview conflicts,
// 2) refreshes folder/grid (manage mode only) while preserving scroll,
// 3) builds and injects the backdrop+modal DOM,
// 4) injects the correct HTML for manage/create,
// 5) delegates all event wiring to wireManageMode() or wireCreateMode().
//---------------------------------------------------------------------
// Modal stack overview:
// - showBookmarkModal(...) is the single public entrypoint.
// - showBookmarkModalImplementation(...) renders the correct modal HTML and injects backdrop.
// - wireManageMode(...) and wireCreateMode(...) attach event handlers for the specific modal.
// - URL normalization is always done by normalizeUrlForBookmark(...).
// - Any normalization failure must show user messaging ONLY via showUrlNormalizationAlert(norm, rawUrl).
//---------------------------------------------------------------------
// The one way to open the bookmark pop-up. Pass a bookmark to open the Bookmark
// Manager for it, or an options object ({ mode: 'create', title, url,
// suggestedFolderId }) to open Add New Bookmark.
async function showBookmarkModal(bookmarkOrOptions, clickEvent) {
     const looksLikeBookmark =
          bookmarkOrOptions &&
          typeof bookmarkOrOptions === 'object' &&
          'id' in bookmarkOrOptions &&
          'url' in bookmarkOrOptions;

     if (looksLikeBookmark) {
          return showBookmarkModalImplementation({
               mode: 'manage',
               bookmark: bookmarkOrOptions,
               clickEvent,
          });
     }

     // bookmarkOrOptions is options object (or undefined)
     return showBookmarkModalImplementation(bookmarkOrOptions || {});
}
////END showBookmarkModal() aka Manage Bookmark(s) Bookmark Manager

// Builds the bookmark pop-up: hides any hover pop-up, (manage mode) redraws the
// current folder first, adds the dark backdrop and the right body, then hands the
// wiring to wireManageMode or wireCreateMode.
async function showBookmarkModalImplementation({
     mode = 'manage',
     bookmark = null,
     title = '',
     url = '',
     suggestedFolderId = null,
     clickEvent = null, // optional, if you want it later
} = {}) {
     const b = bookmark;

     // suppress hover preview when any modal opens
     suppressHoverPreview = true;
     cancelPreview();

     // Manage-only: preserve scroll + refresh folder
     let prevScroll = 0;
     if (mode === 'manage') {
          const grid = document.getElementById('bookmark-grid');
          prevScroll = grid ? grid.scrollTop : 0;

          await loadAndRenderFolderById(String(currentFolderId), 'open-manage-modal');

          const grid2 = document.getElementById('bookmark-grid');
          if (grid2) grid2.scrollTop = prevScroll;
     }

     // remove any existing modal overlay
     document.querySelectorAll('.modal-backdrop').forEach((el) => el.remove());

     // build overlay + card
     const backdrop = document.createElement('div');
     backdrop.className = 'modal-backdrop';
     backdrop.setAttribute('role', 'dialog');
     backdrop.setAttribute('aria-modal', 'true');

     const modal = document.createElement('div');
     modal.id = 'bookmark-modal';
     modal.className = 'bookmark-main-modal';

     // inject correct body
     if (mode === 'create') {
          const defFolder = String(suggestedFolderId || currentFolderId || '1');
          modal.innerHTML = renderCreateHtml({ title, url, suggestedFolderId: defFolder });
     } else {
          if (!b) return; // manage mode needs a bookmark
          modal.innerHTML = renderManageHtml(b);
     }

     backdrop.appendChild(modal);
     document.body.appendChild(backdrop);
     window.modalOpen = true; // prevent Dropdowns outside-click from closing underlying dropdown

     // close on backdrop click
     backdrop.addEventListener('mousedown', (e) => {
          if (e.target === backdrop) closeBookmarkManagerModalFor(modal);
     });

     // mode-specific wiring
     if (mode === 'manage') {
          await wireManageMode(modal, b);
     } else {
          await wireCreateMode(modal, {
               title,
               url,
               suggestedFolderId: String(suggestedFolderId || currentFolderId || '1'),
          });
     }
}

// The "Allow non-HTTPS URLs (advanced)" checkbox, used by both Create and Manage.
function getAllowInsecureCheckbox(modal) {
     return modal.querySelector('#preserve-url-format');
}

// wire wiring "Bookmark Manager" - Manage-mode wiring
// attaches all event handlers for editing/moving/exporting an existing bookmark guarded so listeners are only added once per modal instance.
// Wires the Bookmark Manager pop-up for one bookmark: export, move row, action buttons,
// greyed-out "Selected" buttons, and the My Bookmark Use button.
async function wireManageMode(modal, b) {
     if (modal.__manageWired) return;
     modal.__manageWired = true;

     modal.querySelector('#modal-export-folder')?.addEventListener('click', () => {
          exportAllBookmarksInCurrentFolder();
     });

     await wireMoveControls({ modal, bookmark: b });
     attachModalActions(modal, b);
     await updateSelectedActionButtons(modal);

     // "My Bookmark Use": close this manager and open the all-bookmarks usage pop-up.
     modal.querySelector('#bookmark-click-history')?.addEventListener('click', async () => {
          closeBookmarkManagerModalFor(modal);
          updateDropdownAnchorVars?.();
          await openClickHistory();
     });
}

// Greys out Open All Selected / Delete All Selected in the Bookmark Manager when no
// bookmark in the current folder is selected, and shows the count when some are.
async function updateSelectedActionButtons(modal) {
     const { markedBookmarks } = await chrome.storage.local.get(['markedBookmarks']);
     const marked = markedBookmarks || {};
     const n = (currentFolder?.bookmarks || []).filter((bm) => marked[bm.id]).length;
     const openBtn = modal.querySelector('#modal-open-all-marked');
     const delBtn = modal.querySelector('#modal-delete-all-marked');
     const hint = 'Select bookmarks first: Ctrl/Cmd-click them in the grid';
     if (openBtn) {
          openBtn.disabled = n === 0;
          openBtn.textContent = n ? `Open ${n} Selected` : 'Open All Selected';
          openBtn.title = n ? '' : hint;
     }
     if (delBtn) {
          delBtn.disabled = n === 0;
          delBtn.textContent = n ? `Delete ${n} Selected` : 'Delete All Selected';
          delBtn.title = n ? '' : hint;
     }
}

// Wires the Add New Bookmark pop-up: fills the folder list, prefills title and URL,
// and on Create checks the URL, makes the bookmark, adds it to the end of that
// folder's saved order and redraws.
async function wireCreateMode(modal, { title = '', url = '', suggestedFolderId }) {
     const titleEl = modal.querySelector('#new-bm-title');
     const urlEl = modal.querySelector('#new-bm-url');
     const folderEl = modal.querySelector('#new-bm-folder');

     if (!titleEl || !urlEl || !folderEl) return;

     // prevent double wiring if modal gets reopened / function called twice
     if (modal.__createWired) return;
     modal.__createWired = true;

     // Fill folders + choose default
     await populateFolderDropdownTreeAlpha(folderEl);
     folderEl.value = String(suggestedFolderId || currentFolderId || '1');

     // Prefill fields (optional)
     if (title) titleEl.value = title;
     if (url) urlEl.value = url;

     modal.querySelector('#new-bm-cancel')?.addEventListener('click', (e) => {
          e.preventDefault();
          closeBookmarkManagerModalFor(modal);
     });

     modal.querySelector('#new-bm-save')?.addEventListener('click', async (e) => {
          e.preventDefault();

          const chosenFolderId = folderEl.value || String(currentFolderId || '1');
          const t = titleEl.value.trim() || urlEl.value.trim() || 'Untitled';
          //const rawUrl = urlEl.value.trim();
          const rawUrl = (urlEl.value || '').trim();

          //Get the Advanced checkbox element (used to decide allowInsecure).
          const allowInsecure = !!getAllowInsecureCheckbox(modal)?.checked;

          const norm = normalizeUrlForBookmark(rawUrl, { allowInsecure });

          //go show an alert if there is a complication saving a bookmark
          if (await showUrlNormalizationAlert(norm, rawUrl)) return;

          try {
               const node = await chrome.bookmarks.create({
                    parentId: chosenFolderId,
                    title: t,
                    url: norm.url,
               });

               // Keep your app-specific order consistent (same approach you used before).
               // Inside the order lock so it can't overwrite the background's update.
               try {
                    const key = `bookmarkUserOrder${chosenFolderId}`;
                    await withBookmarkOrderLock(async () => {
                         const saved = await chrome.storage.local.get(key);
                         const order = Array.isArray(saved[key])
                              ? saved[key].filter((id) => id !== node.id)
                              : [];
                         order.push(node.id);
                         await chrome.storage.local.set({ [key]: order });
                    });
               } catch (err) {
                    console.warn('[create bookmark] order update failed', err);
               }

               // Refresh folder view (current folder at minimum)
               await refreshBookmarkTreeAndRender(String(currentFolderId || '1'));

               closeBookmarkManagerModalFor(modal);
          } catch (err) {
               console.error('[create bookmark] failed', err);
               nmNotice('Could not create bookmark.');
          }
     });

     titleEl.focus();
}

//------------------------------------------------------
//--Two inner HTML packages for Manage Bookmarks versus Create Bookmark
//------------------------------------------------------

// Builds the Bookmark Manager (manage pop-up) body for one bookmark, ending with its open counts.
function renderManageHtml(b) {
     return `
  <div class="bookmark-modal-body bm-manage">
    <div class="bm-field">
      <div class="tab-to-bookmark-modal-title">Bookmark Manager</div>
    </div>

    <div class="bm-field">
      <label class="bm-label">Title (and optional note):</label>
      <textarea id="bookmark-title" class="bm-input bm-textarea" rows="2">${escapeHtml(b.title)}</textarea>
    </div>

    <div class="bm-field">
      <label class="bm-label">URL:</label>
      <textarea id="bookmark-url" class="bm-input bm-textarea" rows="3">${escapeHtml(b.url)}</textarea>
          <label class="bm-checkbox">
               <input type="checkbox" id="preserve-url-format">
                    Allow non-HTTPS URLs (advanced)
                    <span title="Use for non-HTTPS or local links.">ℹ️</span>
          </label>
    </div>

    <!-- Sections by scope, divided by thin lines: this bookmark, the selected
         bookmarks, every bookmark in this folder, all bookmarks (My Bookmark Use). -->
    <div class="bm-section bm-section-this">
      <button id="bookmark-save" class="bm-btn bm-btn-primary bm-btn-block">Save and Close</button>
      <div class="bm-row-two">
        <button id="bookmark-open" class="bm-btn">Open This Bookmark</button>
        <button id="bookmark-delete" class="bm-btn bm-btn-danger">Delete This Bookmark</button>
      </div>
      ${/* Usage line, consider for future implementation (see usageLineFor):
      usageLineFor(b) || (usageOff ? '<div class="bm-usage-line">Bookmark use is off. Turn it on in Settings or My Bookmark Use.</div>' : '') */ ''}
      <div class="bm-row-two bm-move-row">
        <button id="bookmark-move-btn" class="bm-btn bm-btn-primary">Move This Bookmark to…</button>
        <select id="bookmark-move-combined" class="bm-select" aria-label="Destination folder for this bookmark">
          <option value="">Select folder...</option>
        </select>
      </div>
    </div>

    <div class="bm-section bm-section-selected">
      <div class="bm-row-two">
        <button id="modal-open-all-marked" class="bm-btn">Open All Selected</button>
        <button id="modal-delete-all-marked" class="bm-btn bm-btn-danger">Delete All Selected</button>
      </div>
      <div class="bm-row-two bm-move-row">
        <button id="bookmark-move-selected-btn" class="bm-btn bm-btn-primary">Move Selected Bookmarks to…</button>
        <select id="bookmark-move-selected" class="bm-select" aria-label="Destination folder for the selected bookmarks">
          <option value="">Select folder...</option>
        </select>
      </div>
    </div>

    <div class="bm-section">
      <button id="modal-export-folder" class="bm-btn bm-btn-block btn-export">
        Export All Bookmarks in This Folder (to plain text)
      </button>
    </div>

    <div class="bm-section bm-field bm-usage-field">
      <div class="bm-usage-head">
        <button type="button" id="bookmark-click-history" class="nm-btn" title="See every bookmark's use, sorted">My Bookmark Use</button>
      </div>
    </div>
  </div>`;
}
//end manage bookmarks html

// Builds the Add New Bookmark pop-up body (title, URL, folder list, Cancel/Create).
function renderCreateHtml({ title = '', url = '', suggestedFolderId = '' }) {
     return `
    <div class="bookmark-modal-body">
      <div class="bm-field">
        <div class="tab-to-bookmark-modal-title">${STAR_OUTLINE_SVG}Add New Bookmark</div>
      </div>

      <div class="bm-field">
        <label class="bm-label">Title:</label>
        <textarea id="new-bm-title" class="bm-input bm-textarea" rows="2">${escapeHtml(title)}</textarea>
      </div>

      <div class="bm-field">
        <label class="bm-label">URL:</label>
        <textarea id="new-bm-url" class="bm-input bm-textarea" rows="3">${escapeHtml(url)}</textarea>
          <label class="bm-checkbox">
               <input type="checkbox" id="preserve-url-format">
                    Allow non-HTTPS URLs (advanced)
                    <span title="Use for non-HTTPS or local links.">ℹ️</span>
          </label>
      </div>

      <div class="bm-field">
        <div class="bm-label">Save to folder:</div>
        <select id="new-bm-folder" class="bm-select"></select>
      </div>

      <div class="bm-row-two">
      
        <button id="new-bm-cancel" class="bm-btn">Cancel</button>

        <button id="new-bm-save" class="bm-btn bm-btn-primary">Create Bookmark</button>
      
        </div>
    </div>
  `;
}
//end create bookmark html

let manageTeardownShield = null;

// Closes the bookmark pop-up: removes it, drops the click shield, returns focus to
// the Tabs or Recent search box if the pop-up was opened from there, and lets hover
// pop-ups show again.
function closeBookmarkManagerModalFor(modalEl) {
     const wrapper =
          modalEl?.closest('.modal-backdrop');

     if (wrapper) wrapper.remove();

     try {
          manageTeardownShield?.();
     } catch {}
     manageTeardownShield = null;

     window.modalOpen = false;
     document.body.classList.remove('modal-open');

     // Restore focus to the dropdown that opened the save modal (tabs or history)
     const goto = window.__bmReturn || 'none';
     window.__bmReturn = 'none';
     requestAnimationFrame(() => {
          if (goto === 'tabs') {
               document.getElementById('tab-switcher-bar')?.focus();
          } else if (goto === 'history') {
               document.getElementById('tab-history-bar')?.focus();
          }
     });

     // ✅ re-enable hovercard after manager closes
     suppressHoverPreview = false;

     // Force a paint so Chrome doesn't defer the layer clear
     // (the no-op style flip is harmless but effective)
     document.body.style.transform = 'translateZ(0)';
     requestAnimationFrame(() => {
          document.body.style.transform = '';
     });

     // Optional debug: confirm nothing full-screen remains
     if (DEV) console.debug(
          '[manage] leftovers?',
          document.querySelectorAll('#manage-bookmarks-modal, .modal-backdrop').length
     );
}

// Wires the Bookmark Manager's buttons for this bookmark: Open, Delete, Open All
// Selected, Delete All Selected, and Save and Close (which checks the URL first).
function attachModalActions(modal, b) {
     //SINGLE OPEN: closes the Manager if the link opened; if not, the pop-up shows over it
     modal.querySelector('#bookmark-open')?.addEventListener('click', async () => {
          if (await openBookmarkUrl(b.url, b.id)) closeBookmarkManagerModalFor(modal);
     });

     //SINGLE DELETE: asks first, showing the bookmark's title and address.
     modal.querySelector('#bookmark-delete')?.addEventListener('click', async () => {
          const ok = await navmarkConfirm({
               title: 'Delete Bookmark',
               messageHtml:
                    `<div class="nm-confirm-para">Delete this bookmark?</div>` +
                    `<div class="nm-confirm-item"><b>${escapeHtml(b.title || 'Untitled')}</b><br><span>${escapeHtml(b.url || '')}</span></div>`,
               okText: 'Yes, Delete',
               cancelText: 'No, Cancel',
               okDanger: true,
               safeDefault: true,
               showCannotBeUndone: true,
          });
          if (!ok) return;
          await chrome.bookmarks.remove(b.id);
          closeBookmarkManagerModalFor(modal); //remove dim background, restore brightness
          refreshBookmarkTreeAndRender(currentFolder.id);
     });

     //MULTI OPEN
     modal.querySelector('#modal-open-all-marked')?.addEventListener('click', async () => {
          try {
               await openAllSelectedBookmarks();
          } catch (err) {
               console.error('❌ Error in openAllSelectedBookmarks:', err);
          }
          closeBookmarkManagerModalFor(modal); //remove dim background, restore brightness
     });

     //MULTI DELETE
     modal.querySelector('#modal-delete-all-marked')?.addEventListener('click', async () => {
          

          let deleted = false;
          try {
               deleted = await deleteAllMarkedBookmarksInCurrentFolder();
          } catch (err) {
               console.error('❌ Error in deleteAllMarkedBookmarksInCurrentFolder:', err);
          }
          if (!deleted) return; // No, Cancel: stay in the Bookmark Manager
          closeBookmarkManagerModalFor(modal); //remove dim background, restore brightness
          refreshBookmarkTreeAndRender(currentFolder.id);
     });

     //SINGLE SAVE EXISTING BOOKMARK in BOOKMARK MANAGER
     // Save and Close
     modal.querySelector('#bookmark-save')?.addEventListener('click', async () => {
          const newTitle = modal.querySelector('#bookmark-title')?.value.trim();
          const rawUrl = modal.querySelector('#bookmark-url')?.value.trim();

          

          const allowInsecure = !!modal.querySelector('#preserve-url-format')?.checked;

          const norm = normalizeUrlForBookmark(rawUrl, { allowInsecure });

          //go show an alert if there is a complication saving a bookmark
          if (await showUrlNormalizationAlert(norm, rawUrl)) return;

          try {
               await updateBookmarkAndFavicon(b.id, newTitle || norm.url, norm.url);
               closeBookmarkManagerModalFor(modal); //remove dim background, restore brightness

               if (currentFolder?.id) {
                    await refreshBookmarkTreeAndRender(currentFolder.id);
               } else if (currentFolderId) {
                    await refreshBookmarkTreeAndRender(currentFolderId);
               }
          } catch (err) {
               console.error('❌ Failed to update bookmark:', err);
          }
     });
}

// Shows the right message when a typed URL can't be saved (empty, http blocked,
// missing https://, IPv6 hints, invalid). Returns true if it showed one, meaning
// "stop, don't save". The only place these messages are chosen.
async function showUrlNormalizationAlert(norm, rawUrl = '') {
     if (norm?.ok) return false;

     const raw = (rawUrl || '').trim();

     if (norm.reason === 'empty') {
          await navmarkAlert({ title: '', message: 'Bookmark must have a URL.', okText: 'OK' });
          return true;
     }

     if (norm.reason === 'http-disallowed') {
          await navmarkAlert({
               title: '',
               message:
                    'http:// links are blocked by default.<br><br>' +
                    'To save this anyway, check <strong>"Allow non-HTTPS URLs (advanced)"</strong> and try again.',
               okText: 'OK',
          });
          return true;
     }

     if (norm.reason === 'non-https-disallowed') {
          const scheme = (norm.scheme || '').replace(':', '');
          await navmarkAlert({
               title: '',
               message:
                    `Links using <strong>${scheme}://</strong> are blocked by default.<br><br>` +
                    'To save this anyway, check <strong>"Allow non-HTTPS URLs (advanced)"</strong> and try again.',
               okText: 'OK',
          });
          return true;
     }

     if (norm.reason === 'missing-scheme') {
          // If it looks like IPv6, show the IPv6-specific hint instead of the generic "missing scheme"
          if (raw && looksLikeIPv6Literal(raw)) {
               await navmarkAlert({
                    title: '',
                    message:
                         'IPv6 note: Some IPv6 formats need special URL syntax.<br><br>' +
                         '• For IPv6 URLs, wrap the address in brackets: <strong>http://[::1]/</strong><br>' +
                         '• Link-local IPv6 with a zone id may need % encoded as %25: <strong>http://[fe80::1%25en0]/</strong><br><br>' +
                         "If a pasted IPv6 value doesn't work, try the bracketed URL form.",
                    okText: 'OK',
               });
               return true;
          }

          await navmarkAlert({
               title: '',
               message:
                    'This does not look like a normal website address.<br><br>' +
                    'Either enter a full URL starting with <strong>https://</strong>, or check ' +
                    '<strong>"Allow non-HTTPS URLs (advanced)"</strong> to save a nonstandard link.',
               okText: 'OK',
          });
          return true;
     }

     if (norm.reason === 'invalid') {
          if (raw && (looksLikeIPv6Literal(raw) || looksLikeUnbracketedIPv6Url(raw))) {
               await navmarkAlert({
                    title: '',
                    message:
                         'IPv6 note: IPv6 addresses in URLs must be wrapped in brackets.<br><br>' +
                         'Example: <strong>http://[::1]/</strong><br><br>' +
                         'Link-local IPv6 with a zone id may need % encoded as %25, e.g. <strong>http://[fe80::1%25en0]/</strong>.',
                    okText: 'OK',
               });
               return true;
          }
     }

     await navmarkAlert({ title: '', message: 'The URL you entered is not valid.', okText: 'OK' });
     return true;
}

// True for a URL whose host looks like an IPv6 address without the required
// [brackets], e.g. http://fe80::1/ (used for a more helpful error message).
function looksLikeUnbracketedIPv6Url(raw) {
     const s = (raw || '').trim();

     // must have a scheme like http:// or https://
     if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return false;

     // if it already has brackets, it's not this case
     if (s.includes('[') || s.includes(']')) return false;

     // After scheme://, if we see a ":" and especially "::", it's very likely an IPv6 literal
     const afterScheme = s.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
     const host = afterScheme.split(/[/?#]/, 1)[0];

     // Heuristic: IPv6-ish host contains at least two colons (or '::')
     const colons = (host.match(/:/g) || []).length;
     return host.includes('::') || colons >= 2;
}

// Wires the Bookmark Manager's two move rows, which are always both shown:
// "Move This Bookmark to…" (top section, just this bookmark) and
// "Move N Selected Bookmarks to…" (selected section, greyed out while nothing
// is selected). Each button stays greyed out until its folder list has a pick.
async function wireMoveControls({ modal, bookmark }) {
     if (!bookmark?.id || modal.__moveControlsWired) return; // wire once per pop-up
     modal.__moveControlsWired = true;

     // Current folder id (moving into the same folder does nothing)
     const curFolderId = String(
          typeof currentFolderId !== 'undefined' && currentFolderId
               ? currentFolderId
               : bookmark.parentId || '1'
     );
     const { markedBookmarks } = await chrome.storage.local.get(['markedBookmarks']);
     const marked = markedBookmarks || {};
     const selectedIds = (currentFolder?.bookmarks || []).map((b) => b.id).filter((id) => marked[id]);

     // One row: fill its folder list, enable its button once a folder other than
     // this one is picked, and move these ids on click or Enter.
     const wireRow = async (btn, select, ids) => {
          if (!btn || !select) return;
          await populateFolderDropdownTreeAlpha(select, { placeholder: 'Select folder…' });
          select.value = '';
          const noIds = ids.length === 0;
          select.disabled = noIds;
          // Purpose: enable Move only once a destination folder (other than this one) is picked.
          const update = () => {
               btn.disabled = noIds || !select.value || String(select.value) === curFolderId;
               btn.title = noIds
                    ? 'Select bookmarks first: Ctrl/Cmd-click them in the grid'
                    : btn.disabled
                      ? 'Pick a destination folder first'
                      : '';
          };
          update();
          select.addEventListener('change', update);
          btn.addEventListener('click', async () => {
               if (btn.disabled) return;
               await doMoveBookmarks(ids, select.value, { modal });
          });
          select.addEventListener('keydown', (e) => {
               if (e.key === 'Enter' && !btn.disabled) {
                    e.preventDefault();
                    btn.click();
               }
          });
     };

     const selBtn = modal.querySelector('#bookmark-move-selected-btn');
     if (selBtn && selectedIds.length) {
          const n = selectedIds.length;
          selBtn.textContent = `Move ${n} Selected Bookmark${n > 1 ? 's' : ''} to…`;
     }
     await wireRow(modal.querySelector('#bookmark-move-btn'), modal.querySelector('#bookmark-move-combined'), [bookmark.id]);
     await wireRow(selBtn, modal.querySelector('#bookmark-move-selected'), selectedIds);
     modal.querySelector('#bookmark-move-combined')?.focus?.(); // as before: folder list focused on open
}

// Moves bookmarks to the end of the target folder, clears their selection marks,
// redraws and closes the pop-up. The target folder keeps its own drag order; the
// moved bookmarks are added at its end (same rule as dropping a card on a folder).
async function doMoveBookmarks(ids, targetFolderId, { modal } = {}) {
     if (!ids?.length || !targetFolderId) return;

     try {
          const fid = String(targetFolderId);

          // Move each bookmark to end (avoid N calls to getChildren)
          let endIndex = (await chrome.bookmarks.getChildren(fid)).length;
          for (const id of ids) {
               await chrome.bookmarks.move(String(id), { parentId: fid, index: endIndex++ });
          }

          // Keep the target folder's saved Navmark order and add the moved bookmarks at
          // its end. Only a folder with no saved order yet starts from Chrome's order.
          const orderKey = `bookmarkUserOrder${fid}`;
          const saved = (await chrome.storage.local.get(orderKey))[orderKey];
          let order;
          if (Array.isArray(saved) && saved.length > 0) {
               const movedIds = ids.map(String);
               order = saved.filter((id) => !movedIds.includes(String(id))).concat(movedIds);
          } else {
               const kidsAfter = await chrome.bookmarks.getChildren(fid);
               order = kidsAfter.filter((n) => !!n.url).map((n) => n.id);
          }
          await chrome.storage.local.set({ [orderKey]: order });

          // Clear marks we just moved (await it)
          const { markedBookmarks } = await chrome.storage.local.get(['markedBookmarks']);
          const marked = { ...(markedBookmarks || {}) };
          let changed = false;
          for (const id of ids) {
               if (marked[id]) {
                    delete marked[id];
                    changed = true;
               }
          }
          if (changed) await chrome.storage.local.set({ markedBookmarks: marked });

          // Refresh view
          if (typeof refreshBookmarkTreeAndRender === 'function') {
               const curId =
                    typeof currentFolderId !== 'undefined' && currentFolderId
                         ? String(currentFolderId)
                         : '1';
               await refreshBookmarkTreeAndRender(curId);
          }

          if (modal) closeBookmarkManagerModalFor(modal);
     } catch (err) {
          console.error('Move failed:', err);
          nmNotice('Could not move bookmark(s).');
     }
}

// Saves a bookmark's new title and URL to Chrome; resolves with the updated bookmark.
// (Despite the name it does nothing to the favicon: the redraw picks that up.)
async function updateBookmarkAndFavicon(bookmarkId, newTitle, newUrl) {
     return new Promise((resolve, reject) => {
          chrome.bookmarks.update(
               bookmarkId,
               { title: newTitle, url: newUrl },
               (updatedBookmark) => {
                    if (chrome.runtime.lastError) {
                         console.error('[bookmarks] update failed', chrome.runtime.lastError);
                         reject(chrome.runtime.lastError);
                         return;
                    }
                    resolve(updatedBookmark);
               }
          );
     });
}

// True for things that look like a domain name: test.com, sub.domain.co.uk,
// foo.bar/baz?x#y, domain.com:8443/path.
function looksLikeDomainish(input) {
     const s = (input || '').trim();
     // domain with optional :port and optional /path?query#hash
     const re =
          /^(?=.{1,253}(?::\d{1,5})?(?:[/?#].*)?$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}(?::\d{1,5})?(?:[/?#].*)?$/i;
     return re.test(s);
}

// True for a plain IPv4 address with optional :port and path, e.g. 192.168.1.10:8080/x.
function looksLikeIPv4(input) {
     const s = (input || '').trim();

     // split off path/query/hash
     const hostPort = s.split(/[/?#]/, 1)[0];

     // optional :port
     const [host, port] = hostPort.split(':');

     const parts = host.split('.');
     if (parts.length !== 4) return false;

     // reject leading zeros like "01" (unless exactly "0")
     for (const oct of parts) {
          if (!/^\d{1,3}$/.test(oct)) return false;
          if (oct.length > 1 && oct.startsWith('0')) return false;
          const n = Number(oct);
          if (n < 0 || n > 255) return false;
     }

     if (port !== undefined) {
          if (!/^\d{1,5}$/.test(port)) return false;
          const p = Number(port);
          if (p < 1 || p > 65535) return false;
     }

     return true;
}

// True for an IPv6 address, bracketed ([::1]:8080/x) or bare (fe80::1).
function looksLikeIPv6Literal(input) {
     const s = (input || '').trim();

     // bracketed IPv6, optional :port, optional path/query/hash
     if (/^\[[0-9a-f:.]+(?:%\w+)?\](?::\d{1,5})?(?:[/?#].*)?$/i.test(s)) return true;

     // unbracketed: strip path/query/hash
     const host = s.split(/[/?#]/, 1)[0];

     // basic sanity: only hex, colon, dot, percent
     if (!/^[0-9a-f:.%]+$/i.test(host)) return false;

     // must contain ':' and either '::' or at least 2 colons
     const colons = (host.match(/:/g) || []).length;
     if (!(host.includes('::') || colons >= 2)) return false;

     return true;
}

// The one URL checker for every save path. Trims, adds https:// to bare domains,
// and blocks http:// or other schemes unless allowInsecure is set. Returns
// { ok: true, url } or { ok: false, reason } for showUrlNormalizationAlert.
function normalizeUrlForBookmark(rawUrl, { allowInsecure = false } = {}) {
     const raw = (rawUrl || '').trim();

     //PPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPP
     // PART 1
     // if no URL then message is 'empty'
     if (!raw) return { ok: false, reason: 'empty' };
     /// RETURN REASON IS 'EMPTY'

     //PPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPP
     // PART 2
     const schemeMatch = raw.match(/^([a-z][a-z0-9+.-]*):/i);
     const scheme = schemeMatch ? schemeMatch[1].toLowerCase() : null;

     // Only treat as bare IPv6 if it looks IPv6-ish AND is not a normal http/https URL
     const looksLikeBareIPv6 =
          !raw.startsWith('[') && raw.includes('::') && scheme !== 'http' && scheme !== 'https';

     // Treat IPv6 literals as "no scheme" even if they begin with something that looks like "fe80:"
     const hasScheme = !looksLikeBareIPv6 && /^[a-z][a-z0-9+.-]*:/i.test(raw);

     // If scheme provided, rely on URL() parsing + your allowInsecure policy
     if (hasScheme) {
          let u;
          try {
               u = new URL(raw);
          } catch {
               return { ok: false, reason: 'invalid' };
          }

          if (u.protocol === 'https:') return { ok: true, url: u.toString() };

          if (!allowInsecure) {
               return {
                    ok: false,
                    reason: u.protocol === 'http:' ? 'http-disallowed' : 'non-https-disallowed',
                    scheme: u.protocol,
               };
          }

          return { ok: true, url: u.toString(), normalizedFrom: 'insecure-scheme' };
     }
     // RETURN REASON IS WHAT?

     //PPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPP
     // PART 3
     // No scheme: domainish → https://
     if (looksLikeDomainish(raw)) {
          try {
               return {
                    ok: true,
                    url: new URL('https://' + raw).toString(),
                    normalizedFrom: 'bare-domain',
               };
          } catch {
               return { ok: false, reason: 'invalid' };
          }
     }
     // RETURN REASON IS 'INVALID'

     //PPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPP
     // PART 4
     // Everything else: require Advanced
     if (!allowInsecure) return { ok: false, reason: 'missing-scheme' };

     // ✅ Advanced salvage: IPv6 first (brackets + zone-id encoding)
     /*In Advanced mode, if the user input looks like an IPv6 literal (with or without brackets), we wrap it as a valid URL host (and percent-encode any zone id), then build http://[...] so URL() can parse it into a canonical bookmarkable URL. */

     // Everything else: require Advanced
     if (!allowInsecure) return { ok: false, reason: 'missing-scheme' };

     // ✅ Advanced salvage: IPv6 first
     const isLikelyIPv6 = looksLikeIPv6Literal(raw) || raw.includes('::');

     const hasAnyScheme = !!schemeMatch;

     if (isLikelyIPv6 && !hasAnyScheme) {
          const hostPort = raw.split(/[/?#]/, 1)[0];
          const rest = raw.slice(hostPort.length);

          // Optional: block zone-id IPv6 if you decided Chrome rejects it
          if (hostPort.includes('%')) {
               return { ok: false, reason: 'ipv6-zoneid-not-supported', details: hostPort };
          }

          const wrapped = hostPort.startsWith('[') ? hostPort : `[${hostPort}]`;

          return {
               ok: true,
               url: `http://${wrapped}${rest || '/'}`,
               normalizedFrom: 'advanced-ipv6',
          };
     }

     // ✅ Advanced salvage: IPv4 or single-label host → http://
     if (looksLikeIPv4(raw) || /^[a-z0-9-]+(?::\d{1,5})?(?:[/?#].*)?$/i.test(raw)) {
          try {
               return {
                    ok: true,
                    url: new URL('http://' + raw).toString(),
                    normalizedFrom: 'advanced-http',
               };
          } catch {
               return { ok: false, reason: 'invalid' };
          }
     }

     // Advanced is on, but we still can't interpret it
     return { ok: false, reason: 'invalid' };
}

// Opens every marked bookmark in the current folder, each in its own tab (and counts them).
async function openAllSelectedBookmarks() {
     
     const { markedBookmarks } = await chrome.storage.local.get(['markedBookmarks']);
     const marked = markedBookmarks || {};
     const markedIds = Object.keys(marked);

     if (!currentFolder || !Array.isArray(currentFolder.bookmarks)) return;

     const markedInFolder = currentFolder.bookmarks.filter((b) => markedIds.includes(b.id));

     if (markedInFolder.length === 0) {
          nmNotice('No marked bookmarks in this folder to open.');
          return;
     }

     const toOpen = markedInFolder.filter((b) => b.url);
     recordBookmarkOpens(toOpen.map((b) => b.id));
     await openLinks(toOpen.map((b) => b.url));
}

// Deletes every selected bookmark in the current folder after a Navmark confirm
// dialog, clears their marks and redraws. Returns true if it deleted them.
async function deleteAllMarkedBookmarksInCurrentFolder() {
     const { markedBookmarks } = await chrome.storage.local.get(['markedBookmarks']);
     const marked = markedBookmarks || {};
     const markedIds = Object.keys(marked);

     if (!currentFolder || !Array.isArray(currentFolder.bookmarks)) return;

     const markedInFolder = currentFolder.bookmarks.filter((b) => markedIds.includes(b.id));

     if (markedInFolder.length === 0) {
          nmNotice('No marked bookmarks in this folder to delete.');
          return;
     }

     //new navmark confirm dialog delete multiple selected bookmarks//////
     // Names the first few, so the user sees what is going.
     const n = markedInFolder.length;
     const shown = markedInFolder.slice(0, 5).map((bm) => `<li>${escapeHtml(bm.title || bm.url || 'Untitled')}</li>`);
     if (n > 5) shown.push(`<li>…and ${n - 5} more</li>`);
     const ok = await navmarkConfirm({
          title: 'Delete Bookmarks',
          messageHtml:
               `<div class="nm-confirm-para">Delete <strong>${n}</strong> selected bookmark${n === 1 ? '' : 's'} in this folder?</div>` +
               `<ul class="nm-confirm-list">${shown.join('')}</ul>`,
          okText: 'Yes, Delete',
          cancelText: 'No, Cancel',
          okDanger: true,
          safeDefault: true,
          showCannotBeUndone: true,
     });
     if (!ok) return false;
     //////////////////////////////////////////////

     for (const bookmark of markedInFolder) {
          try {
               await chrome.bookmarks.remove(bookmark.id);
          } catch (e) {
               console.warn('Error deleting bookmark:', bookmark.id, e);
          }
     }

     // Clear marks only for deleted ones
     const updatedMarks = { ...marked };
     markedInFolder.forEach((b) => delete updatedMarks[b.id]);
     chrome.storage.local.set({ markedBookmarks: updatedMarks });

     refreshBookmarkTreeAndRender(currentFolderId);
     return true;
}

// Bookmark Manager's Export button: the current folder's bookmarks.
function exportAllBookmarksInCurrentFolder() {
     exportBookmarksOf(currentFolder);
}

// Opens the export pop-up for one folder, used by both managers. Reads the
// folder fresh from Chrome and prepares two versions of the text: this folder's
// own bookmarks only (the default, same format as always: title line, URL line,
// blank line), and the same plus every subfolder's bookmarks, each group under
// its folder path ("Projects › Navmark").
async function exportBookmarksOf(folder) {
     if (!folder?.id) return;
     const [node] = await chrome.bookmarks.getSubTree(String(folder.id));
     const title = folderDisplayTitle(folder.title, folder.id) || 'Untitled Folder';
     // One bookmark as two lines; optional indent for the grouped version.
     const entry = (b, pad = '') => `${pad}${b.title}\n${pad}${b.url}`;
     const own = (node?.children || []).filter((c) => c.url);
     const onlyText = own.map((b) => entry(b)).join('\n\n');

     // Every folder (this one first, then subfolders depth-first) that holds bookmarks.
     const groups = [];
     const walk = (n, path) => {
          const marks = (n.children || []).filter((c) => c.url);
          if (marks.length) groups.push({ path, marks });
          (n.children || []).filter((c) => !c.url).forEach((f) => walk(f, `${path} › ${f.title || 'Untitled'}`));
     };
     if (node) walk(node, title);
     const allText = groups
          .map((g) => `${g.path}\n\n${g.marks.map((b) => entry(b, '  ')).join('\n\n')}`)
          .join('\n\n\n');
     const allCount = groups.reduce((t, g) => t + g.marks.length, 0);
     const hasSubfolders = (node?.children || []).some((c) => !c.url);

     if (allCount === 0) {
          nmNotice('No bookmarks in this folder to export.');
          return;
     }
     showExportModal({ title, onlyText, onlyCount: own.length, allText, allCount, hasSubfolders });
}

// Shows the export pop-up: a choice "This folder only (N) | Include subfolders (N)"
// (same segmented buttons as Settings), a read-only text box that follows the
// choice, and Copy. Starts on "This folder only" unless that has no bookmarks.
// It covers the manager it was opened from, all but the manager's title, and
// Close (or Esc, or a click outside) returns to that manager.
function showExportModal({ title: folderTitle, onlyText, onlyCount, allText, allCount, hasSubfolders }) {
     const title = `📤 Bookmarks for Export from ${folderTitle}`;

     const parentBackdrop = document.querySelector('.modal-backdrop'); // from the opener

     // Backdrop + dialog
     const backdrop = document.createElement('div');
     backdrop.className = 'export-backdrop';

     const dialog = document.createElement('div');
     dialog.className = 'export-dialog';
     dialog.setAttribute('role', 'dialog');
     dialog.setAttribute('aria-modal', 'true');
     dialog.setAttribute('aria-label', title);

     const noSubs = hasSubfolders ? '' : ' disabled title="This folder has no subfolders"';
     dialog.innerHTML = `
    <div class="export-header">
      <h3>${escapeHtml(title)}</h3>
      <div class="settings-form export-choice">
        <div class="seg" role="group" aria-label="What to export">
          <button type="button" data-scope="only" aria-pressed="false">This folder only (${onlyCount})</button>
          <button type="button" data-scope="all" aria-pressed="false"${noSubs}>Include subfolders (${allCount})</button>
        </div>
      </div>
    </div>

    <div class="export-body">
      <textarea readonly id="export-textarea" class="export-textarea"></textarea>
    </div>

     <div class="export-footer">
     <div class="export-actions">
          <button class="btn btn-copy" id="copy-export" type="button">Copy</button>
          <button class="btn btn-close" id="close-export" type="button">Close</button>
     </div>
     <span id="copy-feedback" aria-live="polite"></span>
     </div>
     `;

     // mount
     document.body.appendChild(backdrop);
     document.body.appendChild(dialog);

     // prevent background scroll while open
     const prevOverflow = document.documentElement.style.overflow;
     document.documentElement.style.overflow = 'hidden';

     // Sit over the manager, below its title line (measured after the scroll lock,
     // which can remove the page scrollbar and re-center the manager).
     const managerEl = parentBackdrop?.querySelector('.bookmark-main-modal');
     const place = () => placeOverManager(dialog, managerEl);
     place();
     requestAnimationFrame(place); // again once the scroll lock's re-layout has settled
     window.addEventListener('resize', place);

     const textarea = dialog.querySelector('#export-textarea');
     // Shows one version of the text and marks its button as chosen.
     const choose = (scope) => {
          textarea.value = scope === 'all' ? allText : onlyText;
          dialog.querySelectorAll('.export-choice button').forEach((btn) => {
               btn.setAttribute('aria-pressed', btn.dataset.scope === scope ? 'true' : 'false');
          });
          textarea.style.height = 'auto';
          textarea.style.height = textarea.scrollHeight + 60 + 'px';
     };
     dialog.querySelectorAll('.export-choice button').forEach((btn) => {
          btn.addEventListener('click', () => choose(btn.dataset.scope));
     });
     requestAnimationFrame(() => choose(onlyCount > 0 || !hasSubfolders ? 'only' : 'all'));

     // copy whatever the box shows now
     const feedback = dialog.querySelector('#copy-feedback');
     dialog.querySelector('#copy-export')?.addEventListener('click', async () => {
          try {
               await navigator.clipboard.writeText(textarea.value || '');
               if (feedback) {
                    feedback.textContent = '✔ Copied to your clipboard!';
                    setTimeout(() => (feedback.textContent = ''), 3000);
               }
          } catch {
               if (feedback) feedback.textContent = '❌ Copy failed.';
          }
     });

     // Removes the export pop-up and returns to the manager behind it (still open),
     // restoring page scrolling.
     function closeModal() {
          dialog.remove();
          backdrop.remove(); //from this modal
          document.documentElement.style.overflow = prevOverflow || '';
          document.removeEventListener('keydown', onKeydown);
          window.removeEventListener('resize', place);
          managerEl?.querySelector('.btn-export')?.focus(); // back on the Export button
     }

     dialog.querySelector('#close-export')?.addEventListener('click', closeModal);
     backdrop.addEventListener('click', closeModal);

     // Esc closes the export pop-up.
     function onKeydown(e) {
          if (e.key === 'Escape') closeModal();
     }
     document.addEventListener('keydown', onKeydown);

     // focus first actionable control
     dialog.querySelector('#copy-export')?.focus();
}

// Places the export pop-up over a manager pop-up: starting just below the
// manager's title, overhanging it by the same few pixels on the left and right,
// and reaching down to about 88% of the window (never shorter than the manager),
// so as much of the list as possible shows at once. Without a manager it keeps
// its default centered spot. Call after page scrolling is locked, so a
// disappearing scrollbar can't shift the manager afterwards.
function placeOverManager(dialog, managerEl) {
     const title = managerEl?.querySelector('.tab-to-bookmark-modal-title');
     if (!managerEl || !title) return;
     const OVERHANG = 6;
     const m = managerEl.getBoundingClientRect();
     const top = title.getBoundingClientRect().bottom + 8;
     Object.assign(dialog.style, {
          top: `${top}px`,
          left: `${m.left - OVERHANG}px`,
          width: `${m.width + OVERHANG * 2}px`,
          height: `${Math.min(window.innerHeight - top - 8, Math.max(m.bottom - top, window.innerHeight * 0.88))}px`,
          maxHeight: 'none',
          transform: 'none',
          boxSizing: 'border-box',
     });
}

// Forgets selection marks for bookmarks and folders that no longer exist, so the
// saved list doesn't grow stale. Marks on items in other folders stay: moved items
// keep their selection (Miles, Dec 20), and Esc still clears everything.
function cleanMarkedBookmarksForCurrentFolder() {
     chrome.storage.local.get('markedBookmarks', async ({ markedBookmarks }) => {
          const ids = Object.keys(markedBookmarks || {});
          if (!ids.length) return;
          const alive = await Promise.all(
               ids.map((id) =>
                    chrome.bookmarks.get(id).then(
                         () => true,
                         () => false // deleted
                    )
               )
          );
          const gone = ids.filter((_, i) => !alive[i]);
          if (!gone.length) return;
          // Re-read so a mark made while checking isn't lost.
          const { markedBookmarks: latest } = await chrome.storage.local.get('markedBookmarks');
          const cleaned = { ...(latest || {}) };
          gone.forEach((id) => delete cleaned[id]);
          await chrome.storage.local.set({ markedBookmarks: cleaned });
     });
}

///////////////////////////////////////////////
// ---- keep folder select sorted alpha
//////////////////////////////////////////////

// True for a bookmark-tree node that is a folder (has children, no URL).
function isFolderNode(n) {
     return n && Array.isArray(n.children) && !n.url;
}

// A to Z compare that ignores case and orders numbers naturally (2 before 10).
function naturalCompare(a, b) {
     return String(a).localeCompare(String(b), undefined, {
          numeric: true,
          sensitivity: 'base',
     });
}

/**
 * Collect folders in a depth-first traversal where
 * each folder's children are sorted alphabetically.
 *
 * @param {object} rootNode - a chrome.bookmarks tree node
 * @returns {Array<{id:string, label:string}>}
 */
function collectFoldersTreeAlpha(rootNode) {
     const out = [];
     rememberRootFolders(rootNode);

     // Adds this folder, then its subfolders sorted A to Z, one level deeper.
     function walk(folderNode, depth) {
          // Build a display label (indentation optional)
          const title = folderDisplayTitle(
               folderNode.title ||
                    (folderNode.id === '0'
                         ? 'Bookmarks'
                         : folderNode.folderType === 'bookmarks-bar'
                           ? 'Bookmarks Bar'
                           : 'Untitled'),
               folderNode.id
          );

          const indent = depth > 0 ? '— '.repeat(depth) : '';
          out.push({ id: folderNode.id, label: indent + title });

          // Only folder children
          const kids = (folderNode.children || []).filter(isFolderNode);

          // Sort THIS LEVEL alphabetically
          kids.sort((a, b) => naturalCompare(a.title || '', b.title || ''));

          // Recurse
          for (const k of kids) walk(k, depth + 1);
     }

     // Decide what your "top" is:
     // chrome.bookmarks.getTree()[0] is a synthetic root; its children include bar/other/mobile.
     const topFolders = (rootNode.children || []).filter((n) => isFolderNode(n) && !isHiddenRootFolder(n.id));
     topFolders.sort((a, b) => naturalCompare(a.title || '', b.title || ''));

     for (const f of topFolders) walk(f, 0);

     return out;
}

///////////////////////////////////////////////
// ---- end folder select sorted alpha
//////////////////////////////////////////////

/////////////////////////////////////////////
// ---- populate select wrapper
// Fills a folder <select> with every folder, A to Z at each level and indented
// (used by Add New Bookmark and the Bookmark Manager's Move list). Keeps the
// current choice when possible; adds a placeholder first row if one is given.
async function populateFolderDropdownTreeAlpha(selectEl, { placeholder = null } = {}) {
     if (!selectEl) return;

     const cur = selectEl.value; // preserve selection if possible

     const tree = await chrome.bookmarks.getTree();
     const root = tree?.[0];
     const folders = root ? collectFoldersTreeAlpha(root) : [];

     selectEl.innerHTML = '';

     if (placeholder !== null) {
          const opt0 = document.createElement('option');
          opt0.value = '';
          opt0.textContent = placeholder;
          selectEl.appendChild(opt0);
     }

     for (const f of folders) {
          const opt = document.createElement('option');
          opt.value = f.id;
          opt.textContent = f.label;
          selectEl.appendChild(opt);
     }

     if (cur) selectEl.value = cur;
}
/////////////////////////////////////////////
// ---- populate select wrapper
////////////////////////////////////////////

// Updates a grid card's title (and icon) after the bookmark was edited, without a redraw.
function updateBookmarkCardInGrid(bookmarkId, { title, url }) {
     

     const el = cardById(bookmarkId);
     if (!el) return;

     // Try our existing class names first; fall back to bm-* if we added them.
     const titleEl = el.querySelector('.bookmark-title') || el.querySelector('.bm-title');

     const linkEl = el.querySelector('.bookmark-link') || el.querySelector('.bm-link');
     const favImg =
          el.querySelector('.bookmark-favicon img') ||
          el.querySelector('.bm-favicon img') ||
          el.querySelector('img.bookmark-favicon'); //  current markup

     if (title != null && titleEl) {
          titleEl.textContent = title;
     }
     if (url != null) {
          if (linkEl) linkEl.setAttribute('href', url);
          if (favImg) {
               favImg.src = getInitialIconSrc(title ?? titleEl?.textContent, url);
          }
     }
}

// Finds a bookmark card in the grid by bookmark id.
function cardById(id) {
     const grid = document.getElementById('bookmark-grid');
     if (!grid) return null;
     return (
          grid.querySelector(`[data-bmid="${CSS.escape(String(id))}"]`) ||
          grid.querySelector(`.bookmark-card[data-bookmark-id="${CSS.escape(String(id))}"]`)
     );
}

// Asks for confirmation, then deletes a folder and everything in it and redraws.
// The warning gives the folder's own bookmarks and subfolders, and the total
// number of bookmarks that will go, counting every level below. Cancel has the
// focus, so Enter doesn't delete. Top-level folders (Bookmarks Bar etc.) are
// refused. Returns true if the folder was deleted.
async function showFolderDeleteModal(folderOrId) {
     const folder =
          typeof folderOrId === 'object' && folderOrId
               ? folderOrId
               : findFolderInTree(bookmarksTree, String(folderOrId));

     const folderId = String(folder?.id ?? folderOrId);
     const folderName = (folder?.title || 'this folder').trim();

     const isRootFolder =
          Array.isArray(bookmarksTree?.folders) &&
          bookmarksTree.folders.some((child) => child.id === folderId);

     if (isRootFolder) {
          console.warn('[folders] Refusing to delete top-level folder:', folderName, folderId);
          return false;
     }

     // Direct contents, and every bookmark at any depth
     const [node] = await chrome.bookmarks.getSubTree(folderId);
     const kids = node?.children || [];
     const nb = kids.filter((k) => k.url).length;
     const nf = kids.length - nb;
     // Counts every bookmark in a folder, all levels down.
     const countAll = (n) => (n.url ? 1 : (n.children || []).reduce((t, c) => t + countAll(c), 0));
     const total = node ? countAll(node) : 0;
     const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

     let messageHtml;
     if (nb + nf === 0) {
          messageHtml = '<div class="nm-confirm-para">This folder is empty.</div>';
     } else if (nf === 0) {
          messageHtml =
               `<div class="nm-confirm-para">It contains <strong>${plural(nb, 'bookmark')}</strong>.</div>` +
               `<div class="nm-confirm-para">This action deletes the folder and all of its contents, including <strong>${plural(total, 'bookmark')}</strong> in total.</div>`;
     } else {
          const has = nb ? `<strong>${plural(nb, 'bookmark')}</strong> and ` : '';
          messageHtml =
               `<div class="nm-confirm-para">It contains ${has}<strong>${plural(nf, 'subfolder')}</strong>, which may hold more folders.</div>` +
               `<div class="nm-confirm-para">This action deletes the folder, all of its subfolders, and all of their contents, including <strong>${plural(total, 'bookmark')}</strong> in total.</div>`;
     }

     const ok = await navmarkConfirm({
          title: `Delete the "${folderName}" folder?`,
          messageHtml,
          okText: 'Yes, Delete',
          cancelText: 'No, Cancel',
          okDanger: true,
          showCannotBeUndone: true,
          safeDefault: true,
     });
     if (!ok) return false;

     log(`🗑️ Deleting folder with id: ${folderId}`);
     await chrome.bookmarks.removeTree(folderId);
     refreshTreeAndShowFolderById(currentFolderId);
     return true;
}

// --------------------
// ✅ EVENT HANDLERS & GLOBAL LISTENERS
// --------------------

// Page-wide drag and drop setup for the breadcrumb bar (highlight while dragging
// over a breadcrumb link).
function attachGlobalEventHandlers(ui) {
     // ✅ Enable folder-to-breadcrumb drag-and-drop
     //BREADCRUMB
     ui.breadcrumbDiv.addEventListener('dragover', (e) => {
          e.preventDefault();
          if (e.target.classList.contains('breadcrumb-link')) {
               e.target.classList.add('drag-over');
          }
     });

     ui.breadcrumbDiv.addEventListener('dragleave', (e) => {
          if (e.target.classList.contains('breadcrumb-link')) {
               e.target.classList.remove('drag-over');
          }
     });
}

// --------------------
// ✅ SEARCH & TAB SWITCHER LOGIC
// --------------------

// --- BOOKMARK SEARCH DROPDOWN LOGIC (modeled after Find Tabs) ---

// Returns a version of fn that waits until calls stop for ms milliseconds before
// running (so a search runs once you pause typing, not on every key).
function debounce(fn, ms = 120) {
     let t;
     return (...args) => {
          clearTimeout(t);
          t = setTimeout(() => fn(...args), ms);
     };
}

/* find bookmarks with paged dropdown rendering */
// Sets up the Bookmarks pill and its search dropdown: "Bookmarks(n)" when closed,
// "Search bookmarks" when open, ranked results (with typo tolerance) drawn 200 at
// a time as you scroll, arrow keys and Enter, and the × clear button.
async function findBookmarks() {
     const bookmarkInput = document.getElementById('bookmark-search-input');
     const bookmarkDropdown = document.getElementById('bookmark-search-dropdown');

     if (!bookmarkInput || !bookmarkDropdown) return;

     const bookmarkBody =
          ensureDropdownHeader(bookmarkDropdown, 'Bookmarks', closeBookmarkDropdown) ||
          bookmarkDropdown;

     // the element that actually scrolls
     const scrollContainer = bookmarkDropdown.querySelector('.dropdown-body') || bookmarkDropdown;

     ///BEGIN DELETE
     bookmarkDropdown.style.display = 'none';

     // State for the dropdown
     let bookmarkResults = []; // full result list (all bookmarks or filtered)

     let bookmarkDropdownSelected = -1;
     let bookmarkClearHandle;
     let renderedCount = 0; // how many results have been rendered so far
     const PAGE_SIZE = 200; // how many bookmarks to render per "page"

     //lock manager below - one true version
     let bookmarkDropdownOpen = false;

     // Shows the Bookmarks dropdown (closing any other), switches the prompt, and locks page scrolling.
     function openBookmarkDropdown() {
          if (bookmarkDropdownOpen) return; // 🚫 no double-open / double-lock

          closeOtherDropdowns('bookmark-search-dropdown'); // one dropdown at a time

          updateDropdownAnchorVars();
          bookmarkDropdown.style.display = 'block';
          bookmarkDropdown.classList.remove('hidden');
          bookmarkDropdownOpen = true;

          bookmarkInput.classList.add('dropdown-open'); //support fade search label during bookmark dropdown

          //force "type to search" label
          bookmarkInput.placeholder = OPEN_PH; // ✅ force visible change

          window.__dropdownLockManager?.lock();
     }

     // Hides the Bookmarks dropdown, puts back "Bookmarks(n)", and releases the scroll lock.
     function closeBookmarkDropdown() {
          if (!bookmarkDropdownOpen) return; // 🚫 no double-close / double-unlock
          bookmarkDropdown.style.display = 'none';
          bookmarkDropdownOpen = false;

          bookmarkInput.classList.remove('dropdown-open'); //return label to search field on close bookmark dropdown

          //return to Bookmark + count
          bookmarkInput.placeholder = CLOSED_PH; // ✅ restore

          window.__dropdownLockManager?.unlock();
     }

     // Lets other code (the Tab-key cycling, other dropdowns) close this dropdown.
     window.__closeBookmarkDropdown = () => {
          try {
               closeBookmarkDropdown(); // single source of truth
          } catch (_) {}
     };

     // lock manager above

     // --- Helpers: bookmark tree + index ------------------------------------

     // Total bookmarks in a folder and all its subfolders.
     function countBookmarks(folder) {
          let count = folder.bookmarks ? folder.bookmarks.length : 0;
          if (folder.folders) {
               for (const f of folder.folders) count += countBookmarks(f);
          }
          return count;
     }

     // Builds the search tree (window.bookmarksTree) if it isn't there yet. Note: this
     // is a separate copy from the page's own bookmarksTree.
     async function ensureBookmarksTree() {
          if (window.bookmarksTree) return;
          const treeNodes = await chrome.bookmarks.getTree();
          window.bookmarksTree = mapChromeTreeToFolderTree(treeNodes[0]);
          __bmIndexDirty = true; // new tree → rebuild index
     }

     // Flat search index of every bookmark with its folder path (rebuilt when bookmarks change).
     async function buildBookmarkIndex() {
          if (__bmIndexDirty || !window.bookmarksTree) {
               await ensureBookmarksTree();
          }
          if (!__bmIndexDirty && __bmIndex) return;

          const out = [];
          (function walk(folder, path = ['']) {
               if (folder.bookmarks) {
                    for (const b of folder.bookmarks) {
                         const title = b.title || '';
                         const url = b.url || '';
                         let host = '',
                              pathpart = '',
                              url_lc = url.toLowerCase();
                         if (url) {
                              try {
                                   const u = new URL(url);
                                   host = (u.hostname || '').toLowerCase().replace(/^www\./, '');
                                   pathpart = (u.pathname + u.search).toLowerCase();
                              } catch {}
                         }
                         out.push({
                              id: String(b.id),
                              title,
                              url,
                              title_lc: title.toLowerCase(),
                              url_lc,
                              host,
                              path: pathpart,
                              words: wordsOf(`${title} ${host}`), // for typo matching
                              _folderPath: path,
                              parentId: folder.id,
                         });
                    }
               }
               // Display names, so the not-synced copy of a duplicated top folder says so
               if (folder.folders)
                    for (const f of folder.folders) walk(f, [...path, folderDisplayTitle(f.title, f.id)]);
          })(window.bookmarksTree);

          __bmIndex = out;
          __bmIndexDirty = false;
     }

     // Typo help for the Bookmarks search: each typed word that isn't found as plain
     // text may still match a title or site word within 1-2 typos (utils/searchMatch.js).
     const FUZZY_MAX_SCORE = 4; // cap so typo/word hits never outrank a full-text hit

     // Word-level score for one bookmark: +1 per query word found as text, +1 per
     // word found only as a typo, +1 more when every word was found. Capped.
     function fuzzyScore(q, b) {
          const hay = `${b.title_lc || ''} ${b.host || ''} ${b.path || ''}`;
          const { exact, typo, all } = matchQueryWords(q, hay, b.words || []);
          const score = exact + typo + (all ? 1 : 0);
          return Math.min(score, FUZZY_MAX_SCORE);
     }

     // Ranks every bookmark against the query: title hits score most, then site, then
     // path, plus the fuzzy bonus. Empty query returns all bookmarks.
     async function searchBookmarks(query) {
          await buildBookmarkIndex();
          const q = (query || '').trim().toLowerCase();

          // Empty query → return whole index; the pager handles how much is shown.
          if (!q) return __bmIndex.slice();

          const results = [];

          for (const b of __bmIndex) {
               const tHit = b.title_lc.includes(q);
               const hHit = b.host && b.host.includes(q);
               const pHit = b.path && b.path.includes(q);
               const uHit = !hHit && !pHit && b.url_lc.includes(q); // fallback whole-URL hit

               let s = 0;

               // Base scoring: exact-ish matches
               // Increase/decrease each weight if we want to emphasize/de-emphasize fields.
               if (tHit) s += 3; // title contains query
               if (hHit) s += 2; // host contains query
               if (pHit || uHit) s += 1; // path or full URL contains query
               if (b.title_lc.startsWith(q)) s += 1; // title starts with query
               if (b.host && b.host.startsWith(q)) s += 1; // host starts with query

               // Word component: per-word text hits + typo matches (fuzzyScore).
               // If we ever want fuzzy weaker/stronger, we can:
               //  - tweak FUZZY_MAX_SCORE, or
               //  - multiply this result by 0.5, 2, etc.
               s += fuzzyScore(q, b);

               // If nothing at all matched (no exact hit, no fuzzy overlap), skip this bookmark.
               // we can change threshold (e.g., `if (s < 2) continue;`) to be stricter.
               if (s <= 0) continue;

               results.push({ ...b, _score: s });
          }

          // Higher score = better match. We can also tie-break on other fields if desired.
          results.sort((a, b) => b._score - a._score);
          return results;
     }

     // --- Helper: Highlight matches -----------------------------------------

     // Returns a function that wraps each match of q in <mark> for highlighting.
     function makeHighlighter(q) {
          const query = q.trim();
          if (!query) return (txt) => escapeHtml(txt);
          const re = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig');
          // Escape the text around and inside each match, so only our <mark> tags are HTML.
          return (txt) => {
               const s = String(txt ?? '');
               let out = '';
               let last = 0;
               s.replace(re, (m, offset) => {
                    out += escapeHtml(s.slice(last, offset)) + `<mark>${escapeHtml(m)}</mark>`;
                    last = offset + m.length;
                    return m;
               });
               return out + escapeHtml(s.slice(last));
          };
     }

     // --- Helper: Render a "page" of results (lazy loading) -----------------

     // Draws the next 200 results into the dropdown (or starts over with reset).
     // Clicking the icon, title or URL opens the bookmark; clicking the folder path
     // goes to that folder. All text is escaped (escapeHtml) before it goes in.
     function renderBookmarkPage({ reset = false } = {}) {
          if (reset) {
               bookmarkBody.innerHTML = '';
               renderedCount = 0;
          }

          const total = bookmarkResults.length;
          if (!total) {
               if (reset) {
                    const noRes = document.createElement('div');
                    noRes.textContent = 'No bookmarks found';
                    noRes.className = 'bookmark-search-result';
                    bookmarkBody.appendChild(noRes);
               }
               return;
          }

          const start = renderedCount;
          const end = Math.min(renderedCount + PAGE_SIZE, total);
          if (start >= end) return;

          const q = bookmarkInput.value.trim();
          const hi = makeHighlighter(q);
          const frag = document.createDocumentFragment();

          for (let i = start; i < end; i++) {
               const b = bookmarkResults[i];
               const item = document.createElement('div');
               item.className = 'bookmark-search-result';
               item.tabIndex = 0;

               const folderPath = (b._folderPath || ['Top']).join(' / ');
               const faviconUrl = getInitialIconSrc(b.title, b.url); // honors favicon/letter toggle

               item.innerHTML = `
            <img src="${escapeHtml(faviconUrl)}" class="bookmark-search-result-favicon bookmark-click-url" />
            <div class="bookmark-search-main">
              <div class="bookmark-line">
                <span class="bookmark-search-results-title bookmark-click-url-title">
                  ${hi(b.title)}
                </span>
              </div>
              <div class="bookmark-line small url">
                <a class="bookmark-click-url-link" href="${escapeHtml(b.url)}" target="_blank" rel="noopener noreferrer">
                  ${hi(b.url)}
                </a>
              </div>
            </div>
            <div class="bookmark-folder-path bookmark-click-folder" title="Go to folder">
              ${escapeHtml(folderPath)}
            </div>
          `;

               // solve blue globe problem, substitute a letter always
               const iconEl = item.querySelector('.bookmark-search-result-favicon');
               if (iconEl) {
                    iconEl.setAttribute('draggable', 'false');

                    if (USE_FAVICON_SERVICE) {
                         // Generic globe (16x16) from Google: use a letter icon instead.
                         iconEl.onload = () => {
                              if (iconEl.naturalWidth === 16 && iconEl.naturalHeight === 16) {
                                   getCachedOrGeneratedLetterIcon(b.id, b.title).then((icon) => {
                                        iconEl.src = icon;
                                   });
                              }
                         };

                         // Favicon failed: use a letter icon instead.
                         iconEl.onerror = () => {
                              if (DEV)
                                   console.warn('❌ Favicon failed to load — using letter icon');
                              getCachedOrGeneratedLetterIcon(b.id, b.title).then((icon) => {
                                   iconEl.src = icon;
                              });
                         };
                    } else {
                         // In pure-privacy mode, go straight to cached letter:
                         getCachedOrGeneratedLetterIcon(b.id, b.title).then((icon) => {
                              iconEl.src = icon;
                         });
                    }
               }

               if (i === bookmarkDropdownSelected) item.classList.add('selected');

               // Click: open URL
               item.querySelectorAll(
                    '.bookmark-click-url, .bookmark-click-url-title, .bookmark-click-url-link'
               ).forEach((clickEl) => {
                    clickEl.addEventListener('mousedown', (e) => {
                         e.preventDefault();
                         if (b.url) openBookmarkUrl(b.url, b.id);
                    });
                    // The address is a real link: without this it opened a second tab.
                    clickEl.addEventListener('click', (e) => e.preventDefault());
               });

               // Click: jump to folder
               item.querySelector('.bookmark-click-folder')?.addEventListener('mousedown', (e) => {
                    e.preventDefault();
                    refreshTreeAndShowFolderById(b.parentId);
                    closeBookmarkDropdown();
                    bookmarkInput.blur();
               });

               frag.appendChild(item);
          }

          bookmarkBody.appendChild(frag);
          renderedCount = end;
     }

     // Moves the highlight to the row picked with the arrow keys.
     function updateSelectionHighlight() {
          const items = bookmarkBody.querySelectorAll('.bookmark-search-result');
          items.forEach((el, idx) => {
               if (idx === bookmarkDropdownSelected) el.classList.add('selected');
               else el.classList.remove('selected');
          });
     }

     // Scrolls the dropdown so the highlighted row stays in view.
     function ensureBookmarkSelectedVisible() {
          ensureSelectedVisible({
               container: scrollContainer, // THE existing bookmarks scroll container
               rowSelector: '.bookmark-search-result', // same class we already use
               selectedIndex: bookmarkDropdownSelected,
               bufferRows: 1, // one-row margin top & bottom
          });

          // Optional: if we really like snapping all the way to top for the first row:
          if (bookmarkDropdownSelected === 0) {
               scrollContainer.scrollTop = 0;
          }
     }

     // --- Initial placeholder (total count) ---------------------------------

     await ensureBookmarksTree();

     const totalBookmarks = countBookmarks(window.bookmarksTree);
     const CLOSED_PH = `Bookmarks(${totalBookmarks})`;
     const OPEN_PH = 'Search bookmarks'; // shown while the dropdown is open

     bookmarkInput.placeholder = CLOSED_PH;

     // --- Search trigger (debounced) ----------------------------------------

     const runSearch = debounce(async () => {
          const query = bookmarkInput.value.trim();
          bookmarkResults = await searchBookmarks(query);
          __lastResults = bookmarkResults.slice(); // cache for instant re-open

          bookmarkDropdownSelected = -1;
          renderBookmarkPage({ reset: true });
          openBookmarkDropdown();
     }, 120);

     // --- Events: focus / mousedown show dropdown ---------------------------

     bookmarkInput.addEventListener('focus', async () => {
          requestAnimationFrame(() => {
               if (bookmarkInput.value) bookmarkInput.select();
          });

          if (bookmarkDropdownOpen) return; // ✅ already open; do nothing

          await buildBookmarkIndex();
          bookmarkResults =
               __lastResults && __lastResults.length ? __lastResults.slice() : __bmIndex.slice();
          bookmarkDropdownSelected = -1;
          renderBookmarkPage({ reset: true });
          openBookmarkDropdown();
     });

     bookmarkInput.addEventListener('mousedown', async () => {
          if (bookmarkDropdownOpen) return; // ✅ already open; do nothing

          await buildBookmarkIndex();
          if (bookmarkDropdown.style.display !== 'block') {
               bookmarkResults =
                    __lastResults && __lastResults.length
                         ? __lastResults.slice()
                         : __bmIndex.slice();
               bookmarkDropdownSelected = -1;
               renderBookmarkPage({ reset: true });
               openBookmarkDropdown();
          }
     });

     // --- Event: filter as user types (debounced) ---------------------------

     //bookmarkInput.addEventListener('input', runSearch);

     bookmarkInput.addEventListener('input', () => {
          if (window.__navmarkBooting) return;
          runSearch();
     });

     // --- Infinite scroll: load more when near bottom -----------------------

     scrollContainer.addEventListener('scroll', () => {
          if (!bookmarkResults.length) return;
          const threshold = 32;
          if (
               scrollContainer.scrollTop + scrollContainer.clientHeight >=
               scrollContainer.scrollHeight - threshold
          ) {
               if (renderedCount < bookmarkResults.length) {
                    renderBookmarkPage({ reset: false });
               }
          }
     });

     // --- Keyboard navigation -----------------------------------------------
     bookmarkInput.addEventListener('keydown', (e) => {
          const key = e.key;

          // Use the real state we have: dropdown flag + bookmarkResults
          if (!bookmarkDropdownOpen) return;

          if (key === 'ArrowDown') {
               e.preventDefault();

               if (bookmarkDropdownSelected < 0 && bookmarkResults.length) {
                    // First Down selects first item
                    bookmarkDropdownSelected = 0;
               } else if (bookmarkDropdownSelected < bookmarkResults.length - 1) {
                    // Move down but DO NOT wrap
                    bookmarkDropdownSelected++;

                    // If we move past what's rendered, render the next "page"
                    if (
                         bookmarkDropdownSelected >= renderedCount &&
                         renderedCount < bookmarkResults.length
                    ) {
                         renderBookmarkPage({ reset: false });
                    }
               }
               // else already at bottom; do nothing

               updateSelectionHighlight();
               ensureBookmarkSelectedVisible();
               return;
          }

          if (key === 'ArrowUp') {
               e.preventDefault();

               // Move up but DO NOT wrap
               if (bookmarkDropdownSelected > 0) {
                    bookmarkDropdownSelected--;
               }
               // if 0 or -1, we stay put (no wrap to bottom)

               updateSelectionHighlight();
               ensureBookmarkSelectedVisible();
               return;
          }

          if (key === 'Enter' && bookmarkDropdownSelected >= 0) {
               e.preventDefault();

               const row = bookmarkResults[bookmarkDropdownSelected];
               if (row && row.url) openBookmarkUrl(row.url, row.id);

               closeBookmarkDropdown();
               return;
          }
     });

     // --- Global: close dropdown on outside click ---------------------------
     window.addEventListener('mousedown', (e) => {
          const container = document.querySelector('#find-bookmarks-container');
          if (
               bookmarkDropdown.style.display === 'block' &&
               !bookmarkDropdown.contains(e.target) &&
               e.target !== bookmarkInput &&
               !(container && container.contains(e.target))
          ) {
               closeBookmarkDropdown();
          }
     });

     // Clears the search box and shows the full bookmark list again, keeping focus.
     function resetBookmarkSearchUI() {
          // Clear input text
          bookmarkInput.value = '';

          // Let makeClearableInput know the value changed
          bookmarkInput.dispatchEvent(new Event('input', { bubbles: true }));

          // Reset results to the full index we already have
          __lastResults = [];
          bookmarkResults = __bmIndex.slice();
          bookmarkDropdownSelected = -1;

          // Show the full, unreduced dropdown
          renderBookmarkPage({ reset: true });
          openBookmarkDropdown();

          // Keep focus so user can type again
          bookmarkInput.focus();
     }

     // --- Clear button wiring -----------------------------------------------

     bookmarkClearHandle = makeClearableInput({
          input: '#bookmark-search-input',
          container: '#find-bookmarks-container',
          persistKey: 'find.bookmarks.query',
     });

     bookmarkClearHandle.button.addEventListener('click', async () => {
          // makeClearableInput has already:
          //  - cleared bookmarkInput.value
          //  - hidden the X
          //  - updated persisted value

          // Rebuild index so __bmIndex is up to date
          await buildBookmarkIndex();

          // Now reset UI to "full list" using the shared helper
          resetBookmarkSearchUI();
     });

     //  if we have a persisted query on load, precompute filtered results
     const initialQuery = bookmarkInput.value.trim();

     if (initialQuery) {
          await buildBookmarkIndex();
          bookmarkResults = await searchBookmarks(initialQuery);
          __lastResults = bookmarkResults.slice();
          bookmarkDropdownSelected = -1;
          // We do *not* open the dropdown here — we just make sure
          // the next focus/mousedown uses the filtered results.
     }
}
// End findBookmarks /////////////////////////////////////////

// Every open tab in every window, most recently used first.
async function getAllTabsMRU() {
     const tabs = await chrome.tabs.query({}); // all windows
     tabs.sort(
          (a, b) =>
               (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0) || // MRU
               (b.id ?? 0) - (a.id ?? 0) // stable tie-break
     );
     return tabs;
}

// Open tabs matching the query, best matches first and most recently used first
// within each group: 0 title/URL contains the whole query, 1 every word found
// (any order), 2 every word found counting typos (utils/searchMatch.js).
async function searchTabsMRU(query) {
     const all = await getAllTabsMRU();
     const q = (query || '').trim().toLowerCase();
     if (!q) return all;
     return filterByRank(all, (t) => tabMatchRank(q, t));
}

// Match rank of one tab for searchTabsMRU, or -1 if it doesn't match.
function tabMatchRank(q, t) {
     const title = (t.title || '').toLowerCase();
     const url = (t.url || '').toLowerCase();
     if (title.includes(q) || url.includes(q)) return 0;
     let host = '';
     try {
          host = new URL(t.url).hostname.replace(/^www\./, '');
     } catch {}
     const { typo, all } = matchQueryWords(q, `${title} ${url}`, wordsOf(`${title} ${host}`));
     if (!all) return -1;
     return typo ? 2 : 1;
}

// Begin find Tabs
///
(function bindGlobalTabOpenOnce() {
     if (window.__tabsGlobalBound) return;
     window.__tabsGlobalBound = true;

     // Capture-phase so we see the event even if something stops it later
     document.addEventListener(
          'click',
          (e) => {
               const dd = document.getElementById('tab-switcher-dropdown');
               if (!dd) return;

               // must be visible and the click must land inside it
               const visible = dd.offsetParent !== null && getComputedStyle(dd).display !== 'none';
               if (!visible || !dd.contains(e.target)) return;

               // ignore Save/Close buttons
               if (e.target.closest('.tab-actions')) return;

               // only open when the click is within the .tab-main area of a row
               const main = e.target.closest('.tab-main');
               if (!main || !dd.contains(main)) return;

               const id = Number(main.dataset.tabId);
               if (!Number.isFinite(id)) return;

               if (DEV) console.debug('[tabs] open (global capture)', { id });

               e.preventDefault();
               chrome.tabs.get(id, (t) => {
                    if (!chrome.runtime.lastError && t) {
                         chrome.tabs.update(id, { active: true }, () => {
                              chrome.windows.update(t.windowId, { focused: true });
                         });
                    }
               });

               // close using our manager if available
               if (window.Dropdowns?.close) Dropdowns.close();
          },
          true
     ); // <-- capture
})();

//-------------------------------------------------------------------------
// === begin mass save close tabs
//-------------------------------------------------------------------------
// =============================================================
// Saved Tabs helpers (module scope)
// =============================================================

const SAVED_TABS_FOLDER_TITLE = 'All Saved Navmark Tabs';

// Today's date as YYYY-MM-DD (names the Saved Tabs subfolders).
function _ymdToday() {
     const d = new Date();
     const y = String(d.getFullYear());
     const m = String(d.getMonth() + 1).padStart(2, '0');
     const day = String(d.getDate()).padStart(2, '0');
     return `${y}-${m}-${day}`;
}

// Promise versions of Chrome's callback APIs:
// bmGetTree, bmGetChildren, bmCreate, tabsQuery, tabsRemove.
function bmGetTree() {
     return new Promise((res) => chrome.bookmarks.getTree(res));
}
// Children of a bookmark folder.
function bmGetChildren(id) {
     return new Promise((res) => chrome.bookmarks.getChildren(String(id), res));
}
// Creates a bookmark or folder; rejects if Chrome reports an error.
function bmCreate(node) {
     return new Promise((res, rej) => {
          chrome.bookmarks.create(node, (created) => {
               const err = chrome.runtime.lastError;
               if (err) return rej(err);
               res(created);
          });
     });
}

// Finds tabs (chrome.tabs.query).
function tabsQuery(queryInfo) {
     return chrome.tabs.query(queryInfo);
}
// Closes tabs by id.
function tabsRemove(tabIds) {
     return chrome.tabs.remove(tabIds);
}

// The Bookmarks Bar's id for saving tabs (with two bars, the one Navmark starts in).
async function getBookmarksBarIdPrefer1() {
     const tree = await bmGetTree();
     const bar = pickBookmarksBar(tree?.[0]);
     return String(bar?.id || tree?.[0]?.id || '1');
}

// Finds the "All Saved Navmark Tabs" folder in the Bookmarks Bar, creating it if needed.
async function ensureSavedTabsRootFolder() {
     const barId = await getBookmarksBarIdPrefer1();
     const children = await bmGetChildren(barId);

     let found = children.find((n) => !n.url && (n.title || '').trim() === SAVED_TABS_FOLDER_TITLE);

     if (found) return { barId, savedRootId: String(found.id), savedRootTitle: found.title };

     const created = await bmCreate({
          parentId: String(barId),
          title: SAVED_TABS_FOLDER_TITLE,
     });

     return { barId, savedRootId: String(created.id), savedRootTitle: created.title };
}

// Creates today's folder inside Saved Tabs, named YYYY-MM-DD, or YYYY-MM-DD-2,
// -3 and so on if that name is taken.
async function createDatedSubfolder(savedRootId, ymd) {
     const kids = await bmGetChildren(savedRootId);
     const existing = kids
          .filter((n) => !n.url)
          .map((n) => (n.title || '').trim())
          .filter(Boolean);

     // If "YYYY-MM-DD" exists, create "YYYY-MM-DD-2", etc.
     let title = ymd;
     if (existing.includes(title)) {
          let n = 2;
          while (existing.includes(`${ymd}-${n}`)) n++;
          title = `${ymd}-${n}`;
     }

     const created = await bmCreate({
          parentId: String(savedRootId),
          title,
     });

     return {
          folderId: String(created.id),
          folderTitle: created.title,
          parentId: String(savedRootId),
     };
}

// Bookmarks each tab into the folder. Pages Chrome refuses to bookmark are
// counted as skipped instead of stopping the whole save.
async function bookmarkTabsToFolder(tabs, folderId) {
     let saved = 0;
     let skipped = 0;

     for (const t of tabs) {
          const url = t?.url || '';
          const title = (t?.title || url || 'Untitled').trim();

          //   allow weird URLs. We'll attempt everything.
          // Chrome will still reject some internal URLs; we count those as skipped.
          try {
               await bmCreate({ parentId: String(folderId), title, url });
               saved++;
          } catch (e) {
               skipped++;
               // (optional) console.debug('[SavedTabs] bookmark skipped', { url, err: e?.message || e });
          }
     }

     return { saved, skipped };
}

// Shows a small message box in the lower left for a few seconds (click to dismiss).
// Used by Save and Close Tabs.
function showToast(message, { kind = 'info', ms = 4500 } = {}) {
     

     try {
          let el = document.getElementById('navmark-toast');
          if (!el) {
               el = document.createElement('div');
               el.id = 'navmark-toast';

               // Position: lower-left

               el.style.position = 'fixed';
               el.style.left = '16px';
               el.style.bottom = '16px';
               el.style.top = 'auto';
               el.style.right = 'auto';
               el.style.transform = 'none';

               el.style.zIndex = '999999';
               el.style.maxWidth = '420px';
               el.style.textAlign = 'left';
               el.style.padding = '10px 12px';
               el.style.borderRadius = '10px';
               el.style.background = 'rgba(30,30,30,0.92)';
               el.style.color = 'white';

               el.style.border = '1px solid rgba(255,255,255,0.55)';

               el.style.fontSize = '14px';
               el.style.lineHeight = '1.4';
               el.style.boxShadow = '0 8px 30px rgba(0,0,0,0.25)';
               el.style.whiteSpace = 'pre-line';

               // click-to-dismiss
               el.style.pointerEvents = 'auto';
               el.style.cursor = 'pointer';
               el.addEventListener('click', () => {
                    clearTimeout(el.__t);
                    el.style.display = 'none';
               });

               document.body.appendChild(el);
          }

          el.textContent = message;
          el.style.display = 'block';

          clearTimeout(el.__t);
          el.__t = setTimeout(() => (el.style.display = 'none'), ms);
     } catch (_) {}
}

// Save and Close Tabs: bookmarks every unpinned tab (or every tab, mode 'all') in
// all windows into a new dated folder under Saved Tabs, closes them, shows a toast,
// then opens that folder. The Navmark tab you're on is never closed.
async function saveAndCloseTabsInCurrentWindow({
     mode = 'unpinned', // 'unpinned' | 'all'
     afterCreateOpenFolder = true,
     refreshBookmarksTreeModel, // function to rebuild bookmarksTree
     findFolderNodeById, // (bookmarksTree, id) => {node, parent} or {node,parent:null}
     renderFolderViewFn, // renderFolderView(node, parent)
     onDoneRefreshTabsDropdown, // e.g. () => runSearch({preserveSelection:true})
} = {}) {
     mode = mode === 'all' || mode === 'unpinned' ? mode : 'unpinned';

     // CHANGED 2026: Now operates across ALL windows, not just the current window.
     // All tabs are visible in the Tabs dropdown regardless of window, so restricting
     // to currentWindow only confused users who had tabs in multiple windows.
     // To restore "this window only" behavior, swap the two lines below:
     // const tabs = await tabsQuery({ currentWindow: true }); // this-window-only (restore if needed)
     const tabs = await tabsQuery({}); // all windows

     // Protect the current Navmark tab (this new-tab page) regardless of pin state.
     // Other Navmark tabs open in other windows are treated like any unpinned tab.
     const [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
     const currentTabId = currentTab?.id;
     const eligibleAll = tabs.filter((t) => t.id !== currentTabId);
     const eligibleUnpinned = eligibleAll.filter((t) => !t.pinned);

     const chosen = mode === 'all' ? eligibleAll : eligibleUnpinned;

     if (!chosen.length) {
          showToast('No tabs to bookmark/close.');
          return { ok: true, saved: 0, closed: 0, skipped: 0 };
     }

     // 1) Ensure root folder exists
     const { savedRootId } = await ensureSavedTabsRootFolder();

     // 2) Create date folder
     const ymd = _ymdToday();
     const { folderId, folderTitle } = await createDatedSubfolder(savedRootId, ymd);

     

     // 3) Bookmark tabs
     showToast(`Saving ${chosen.length} tab(s)...`, { kind: 'info', ms: 1500 });
     const { saved, skipped } = await bookmarkTabsToFolder(chosen, folderId);

     

     // 4) Close tabs
     const toCloseIds = chosen.map((t) => t.id).filter(Number.isFinite);
     if (toCloseIds.length) {
          await tabsRemove(toCloseIds);
     }

     // 5) Success toast
     const path = `${SAVED_TABS_FOLDER_TITLE} / ${folderTitle}`;
     let msg = `Saved ${saved} tab(s) as bookmark(s) to:\n${path}`;
     if (skipped) msg += `\nSkipped ${skipped} internal/blocked page(s).`;
     showToast(msg, { kind: 'success', ms: 10000 });

     // 6) Open folder view (Option B: rebuild model, locate node, render)
     if (
          afterCreateOpenFolder &&
          refreshBookmarksTreeModel &&
          findFolderNodeById &&
          renderFolderViewFn
     ) {
          try {
               await refreshBookmarksTreeModel();
               const found = findFolderNodeById(folderId);
               if (found?.node) {
                    await renderFolderViewFn(found.node, found.parent || null);
               } else {
                    console.warn('[SavedTabs] folder node not found after refresh', folderId);
               }
          } catch (e) {
               console.warn('[SavedTabs] open folder view failed', e);
          }
     }

     // 7) Refresh tabs dropdown list
     if (onDoneRefreshTabsDropdown) {
          try {
               await onDoneRefreshTabsDropdown();
          } catch (_) {}
     }

     return { ok: true, saved, closed: toCloseIds.length, skipped, folderId, folderTitle };
}

// Re-reads the bookmark tree into the page's bookmarksTree and returns it.
async function refreshBookmarksTreeModel() {
     const tree = await new Promise((res) => chrome.bookmarks.getTree(res));
     const rootChrome = tree?.[0];
     if (!rootChrome) throw new Error('chrome.bookmarks.getTree() returned no root');
     // mapper returns the app's folder tree shape
     bookmarksTree = mapChromeTreeToFolderTree(rootChrome);
     return bookmarksTree;
}

// Finds a folder and its parent in Navmark's folder tree: returns { node, parent }.
function findFolderNodeAndParentById(folderId, root = bookmarksTree) {
     const targetId = String(folderId);
     if (!root) return { node: null, parent: null };

     let foundNode = null;
     let foundParent = null;

     // Depth-first search that stops at the first match.
     function walk(node, parent) {
          if (!node || foundNode) return;
          if (String(node.id) === targetId) {
               foundNode = node;
               foundParent = parent || null;
               return;
          }
          const kids = node.folders || [];
          for (const child of kids) {
               walk(child, node);
               if (foundNode) return;
          }
     }

     walk(root, null);
     return { node: foundNode, parent: foundParent };
}

//-------------------------------------------------------------------------
// === end mass save close tabs
//-------------------------------------------------------------------------

// Pins or unpins a tab (flips its current state).
async function togglePinnedTab(tabId) {
     const tab = await chrome.tabs.get(tabId);
     return chrome.tabs.update(tabId, { pinned: !tab.pinned });
}

let __tabsCaptureBound = false;

//-------------------------------------------------------------------------
// === find open tabs find tabs
//-------------------------------------------------------------------------
// Sets up the Tabs pill and dropdown: "Tabs(n)" label, "Search tabs" prompt, rows
// for every open tab (most recent first) with pin and × buttons, arrow-key moves,
// bulk Save and Close / Close Unpinned buttons, and live refresh as tabs change.
async function findTabs() {
     // Prevent multiple initializations of findTabs
     if (window.__pfb_tabs_initialized) {
          return;
     }
     window.__pfb_tabs_initialized = true;


     const PIN_BLUE = chrome.runtime.getURL('icons/pin_blue_transparent.png');
     const PIN_GREY = chrome.runtime.getURL('icons/pin_blue_outline.png');

     // Render xxx
     let reqToken = 0;
     let selected = -1;
     let lastResults = [];

     let suppressOnActivatedOnce = false;

     // Puts focus back in the Tabs search box (so arrow keys keep working after pin/unpin).
     function refocusTabsSearch() {
          if (!tabInput) return;
          tabInput.focus({ preventScroll: true });
          tabInput.select?.();
     }

     // CHANGED 2026: Renamed from closeUnpinnedTabsInCurrentWindow — now closes across all windows.
     // Closes every unpinned tab in all windows (except this Navmark tab) after a confirm
     // dialog, then refreshes the list.
     async function closeUnpinnedTabs() {
          // CHANGED 2026: Query all windows instead of only the current window.
          // To restore "this window only" behavior, swap the two lines below:
          // const tabs = await chrome.tabs.query({ currentWindow: true }); // this-window-only (restore if needed)
          const tabs = await chrome.tabs.query({}); // all windows

          // Protect the current Navmark tab only; other Navmark tabs elsewhere are eligible.
          const [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
          const currentTabId = currentTab?.id;

          const toClose = tabs
               .filter((t) => t.id !== currentTabId)
               .filter((t) => !t.pinned)
               .map((t) => t.id)
               .filter(Number.isFinite);

          if (!toClose.length) return;

          ////////////////////////////////////

          //new tab close tabs confirmation
          let ok = false;
          try {
               ok = await navmarkConfirm({
                    title: 'Close Tabs',
                    message: `Close <strong>${toClose.length}</strong> unpinned tab(s) across all windows?`,
                    okText: 'Yes, Close',
                    cancelText: 'No, Cancel',
                    okDanger: true,
               });

          } catch (e) {
               console.warn('[close tabs] navmarkConfirm failed:', e);
               // fallback so you aren't blocked
               ok = confirm(`Close ${toClose.length} tab(s)?`);
          }
          if (!ok) return;

          //////////////////////////////////////

          await chrome.tabs.remove(toClose);

          // DROPDOWN REFRESH
          // Refresh dropdown contents after bulk close
          try {
               await runSearch({ preserveSelection: true });
               await updateBulkActionCounts();
          } catch (err) {
               console.warn('[tabs] dropdown refresh after bulk close failed', err);
          }
     }

 

 

     // Highlights the row picked with the arrow keys.
     function applyTabSelection() {
          const rows = tabsBody.querySelectorAll('.tab-search-result');

          

          rows.forEach((row, i) => {
               const isSelected = i === selected;
               row.classList.toggle('selected', isSelected);
               if (isSelected) {
               }
          });
     }

     // Shows a row as protected (pinned) or not: pinned tabs are skipped by the bulk close.
     function updateRowProtectionUI(row) {
          if (!row) return;

          const main = row.querySelector('.tab-main');
          const id = Number(main?.dataset.tabId);
          if (!Number.isFinite(id)) return;

          // Prefer lastResults, but fall back to DOM dataset when rendering fresh rows
          const tabObj = lastResults?.find((t) => t.id === id);
          const isPinned = tabObj ? !!tabObj.pinned : row.dataset.pinned === 'true';

          row.classList.toggle('is-pinned', isPinned);
          row.dataset.pinned = isPinned ? 'true' : 'false';

          const closeBtn = row.querySelector('.tab-close-btn');
          const warn = row.querySelector('.tab-close-warning');

          if (closeBtn) {
               const baseTitle = closeBtn.dataset.baseTitle || closeBtn.title || 'Close this tab';
               closeBtn.dataset.baseTitle = baseTitle;

               if (isPinned) {
                    closeBtn.classList.add('is-disabled');
                    closeBtn.setAttribute('aria-disabled', 'true');
                    closeBtn.dataset.closeDisabled = '1';
                    closeBtn.title = 'Unpin to close';
                    if (warn) warn.textContent = 'Unpin to close';
               } else {
                    closeBtn.classList.remove('is-disabled');
                    closeBtn.setAttribute('aria-disabled', 'false');
                    closeBtn.dataset.closeDisabled = '0';
                    closeBtn.title = baseTitle;
                    if (warn) warn.textContent = '';
               }
          }

          const pinBtn = row.querySelector('.tab-pin-btn');
          if (pinBtn) {
               pinBtn.dataset.pinned = isPinned ? '1' : '0';
               pinBtn.title = isPinned ? 'Unpin (release)' : 'Pin (keep)';
               pinBtn.setAttribute('aria-label', isPinned ? 'Pinned' : 'Not pinned');

               const src = isPinned ? PIN_BLUE : PIN_GREY;

               pinBtn.innerHTML = `
               <img class="tab-pin-icon" src="${src}" alt="">`;
          }
     }
     ///////////////////////end updateRowProtectionUI()

     if (!__tabsCaptureBound) {
          __tabsCaptureBound = true;

          window.addEventListener(
               'click',
               async (e) => {
                    log('[win] click', e.target);

                    const dropdown = document.getElementById('tab-switcher-dropdown');

                    if (!dropdown || !dropdown.contains(e.target)) return;

                    // 0a) HEADER: SAVE+CLOSE UNPINNED
                    const saveUn = e.target.closest('.tabs-save-close-unpinned-btn');
                    if (saveUn) {
                         e.preventDefault();
                         e.stopPropagation();
                         e.stopImmediatePropagation?.();

                         await saveAndCloseTabsInCurrentWindow({
                              mode: 'unpinned',

                              afterCreateOpenFolder: true,

                              refreshBookmarksTreeModel: refreshBookmarksTreeModel,
                              findFolderNodeById: (id) =>
                                   findFolderNodeAndParentById(id, bookmarksTree),
                              renderFolderViewFn: renderFolderView,

                              // After Save and Close: refresh the Tabs list and the counts on its buttons.
                              onDoneRefreshTabsDropdown: async () => {
                                   await runSearch({ preserveSelection: true });
                                   await updateBulkActionCounts();
                              },
                         });

                         // ✅ close dropdown right away so folder view can show
                         closeTabs(); // uses Dropdowns.close() + tabInput.blur()

                         return;
                    }

                    // 0c) HEADER: CLOSE and DISCARD UNPINNED TABS
                    const bulkBtn = e.target.closest('.tabs-close-unpinned-btn');
                    if (bulkBtn) {
                         e.preventDefault();
                         e.stopPropagation();
                         e.stopImmediatePropagation?.();

                         log('[tabs] bulk close clicked (capture)');
                         await closeUnpinnedTabs();
                         return;
                    }

                    // 1) PIN TOGGLE
                    const pinBtn = e.target.closest('.tab-pin-btn');
                    if (pinBtn) {
                         e.preventDefault();
                         e.stopPropagation();
                         e.stopImmediatePropagation?.();

                         const row = pinBtn.closest('.tab-search-result');
                         const main = row?.querySelector('.tab-main');
                         const id = Number(main?.dataset.tabId);
                         if (!Number.isFinite(id)) return;

                         try {
                              const updated = await togglePinnedTab(id);
                              const nowPinned = !!updated?.pinned;

                              // Keep your lastResults in sync if you use it later
                              const i = lastResults?.findIndex((t) => t.id === id);
                              if (i >= 0) lastResults[i] = { ...lastResults[i], pinned: nowPinned };

                              // now repaint row (THIS sets icon + titles + row class + close disable)
                              updateRowProtectionUI(row);

                              // ✅ restore keyboard behavior
                              refocusTabsSearch();

                              // signal once
                              chrome.storage.local.set({
                                   [TABS_REFRESH_SIGNAL_KEY]: Date.now(),
                              });
                              return;
                         } catch (err) {
                              console.error('[tabs] pin toggle failed', err);
                         }

                         // Signal to other open Navmark UIs to refresh their dropdowns
                         chrome.storage.local.set({ [TABS_REFRESH_SIGNAL_KEY]: Date.now() });

                         return;
                    }

                    ///end pinned toggle

                    // 0) HEADER CLOSE (X): run the shared X code from ensureDropdownHeader.
                    // (Called from here because the Dropdowns manager stops clicks inside
                    // the Tabs panel before they reach the button's own listener.)
                    const headerClose = e.target.closest('.dropdown-close-btn');
                    if (headerClose) {
                         e.preventDefault();
                         e.stopPropagation();
                         e.stopImmediatePropagation?.();
                         headerClose.__navmarkClose?.(e);
                         return; // ✅ handled
                    }

                    // Optional: only when dropdown is open
                    try {
                         if (typeof Dropdowns !== 'undefined' && !Dropdowns.isOpen(dropdown))
                              return;
                    } catch (_) {
                         // ignore if Dropdowns check fails
                    }

                    // 1) CLOSE BUTTON
                    const closeBtn = e.target.closest('.tab-close-btn');
                    if (closeBtn) {
                         e.preventDefault();
                         e.stopPropagation();
                         e.stopImmediatePropagation?.();

                         const row = closeBtn.closest('.tab-search-result');
                         const main = row?.querySelector('.tab-main');
                         const id = Number(main?.dataset.tabId);
                         if (!Number.isFinite(id)) return;

                         ///////
                         let isPinnedNow = false;
                         try {
                              const liveTab = await chrome.tabs.get(id);
                              isPinnedNow = !!liveTab?.pinned;
                         } catch (_) {}

                         // HARD RULE: pinned tabs cannot be closed from the extension
                         if (isPinnedNow) {
                              const row = closeBtn.closest('.tab-search-result');
                              if (row) {
                                   // ensure UI reflects reality (in case lastResults is stale)
                                   row.dataset.pinned = 'true';
                                   updateRowProtectionUI(row);

                                   // optional: micro "nudge" animation hook
                                   row.classList.add('close-blocked');
                                   setTimeout(() => row.classList.remove('close-blocked'), 250);
                              }
                              return;
                         }
                         ////////

                         chrome.tabs.remove(id, () => {
                              if (chrome.runtime.lastError) {
                                   console.error('[tabs] remove failed', chrome.runtime.lastError);
                                   return;
                              }

                              runSearch({ preserveSelection: true }).catch(() => {});
                              updateBulkActionCounts().catch(() => {});

                              row.classList.add('tab-closed');
                              row.dataset.closed = 'true';

                              row.innerHTML = `
      <span style="
        margin-left: 6px;
        color: var(--nm-red);
        font-weight: bold;
        font-size: 1rem;
      ">Tab Closed</span>
    `;
                              row.style.justifyContent = 'center';
                              row.style.gap = '0';
                              row.style.pointerEvents = 'none';

                              if (tabInput) {
                                   tabInput.focus();
                                   tabInput.select?.();
                              }
                         });

                         return;
                    }

                    // 2) SAVE BUTTON
                    const saveBtn = e.target.closest('.tab-to-bookmark-save');
                    if (saveBtn) {
                         e.preventDefault();

                         const row = saveBtn.closest('.tab-search-result');
                         const title = row?.querySelector('.tab-search-title')?.textContent || '';
                         const url = row?.querySelector('.tab-search-url')?.textContent || '';

                         try {
                              window.__bmReturn = 'tabs';
                              const result = await openBookmarkSaveModal({ title, url });
                              if (result?.action === 'saved') {
                                   saveBtn.textContent = 'Saved';
                                   saveBtn.style.opacity = 0.85;
                              }
                         } catch (err) {
                              console.error('[tabs] save failed', err);
                         }

                         return; // ✅ handled
                    }

                    // 3) OPEN TAB (click in .tab-main area)
                    const main = e.target.closest('.tab-main');
                    if (!main || !dropdown.contains(main)) return;

                    const id = Number(main.dataset.tabId);
                    if (!Number.isFinite(id)) return;

                    debug('[tabs] window-capture open from tab-main', {
                         id,
                         target: e.target,
                    });

                    e.preventDefault();

                    chrome.tabs.get(id, (t) => {
                         if (!chrome.runtime.lastError && t) {
                              chrome.tabs.update(id, { active: true }, () => {
                                   chrome.windows.update(t.windowId, { focused: true });
                              });
                         }
                    });

                    // NOTE: we intentionally DO NOT close the dropdown here
               },
               true // capture phase
          );
     }

     const tabInput = document.getElementById('tab-switcher-bar'); // toggle
     const tabDropdown = document.getElementById('tab-switcher-dropdown'); // panel

     if (!tabInput || !tabDropdown) return;

     const thisWindowId = (await chrome.windows.getCurrent())?.id;

     const tabsBody = ensureDropdownHeader(tabDropdown, 'Tabs', closeTabsHeader) || tabDropdown;
     const extras = tabDropdown.__dropdownExtras;

     log('[tabs] extras?', !!extras, 'tabsWired?', extras?.dataset?.tabsWired);

     const WIRE_VER = 'bulkclose-v1';
     //wiring block
     if (extras && extras.dataset.tabsWired !== WIRE_VER) {
          extras.dataset.tabsWired = WIRE_VER;

          extras.innerHTML = `
  <div class="tabs-bulk-actions">

    <button type="button"
      class="tabs-save-close-unpinned-btn"
      title="Bookmarks then closes all unpinned tabs across all windows (pinned tabs and Navmark are safe)">
      Bookmark &amp; Close <span class="tabs-count-unpinned">(…)</span> Unpinned Tabs
    </button>

    <button type="button"
      class="tabs-close-unpinned-btn"
      title="Closes & discards all unpinned tabs across all windows (pinned tabs and Navmark are safe)">
      Close <span class="tabs-count-unpinned-2">(…)</span> Unpinned Tabs
    </button>

     </div>

`;

          await updateBulkActionCounts();

     }

     // The header × closes the Tabs dropdown like any other close.
     function closeTabsHeader() {
          // same semantics as other "close Tabs" triggers
          closeTabs();
     }

     tabsBody.innerHTML = '';

     //substitute
     const tabsContainer = document.getElementById('find-tabs-container');

     const CLOSED_PH = ''; // closed: no placeholder
     const OPEN_PH = 'Search tabs'; // open: coaching hint

     // Switches the Tabs pill between open ("Search tabs" prompt) and closed ("Tabs(n)" label).
     function setTabsPillOpen(isOpen) {
          if (tabsContainer) {
               tabsContainer.classList.toggle('is-open', !!isOpen);
               // Blank label while open; restore when closed (updateTabCount will repopulate too)
               if (isOpen) tabsContainer.dataset.label = '';
          }
          tabInput.placeholder = isOpen ? OPEN_PH : CLOSED_PH;
     }

     tabInput.addEventListener('blur', () => {
          setTimeout(() => {
               if (!isTabsOpen()) {
                    clearTabsQuerySilently(); //actually clear the query
                    setTabsPillOpen(false);
                    updateTabCount().catch(() => {});
               }
          }, 120);
     });

     // True while the Tabs dropdown is open.
     const isTabsOpen = () => Dropdowns.isOpen(tabDropdown);

     // Opens the Tabs dropdown (closing any other) through the shared dropdown manager.
     const openTabs = () => {
          closeOtherDropdowns('tab-switcher-dropdown'); // one dropdown at a time
          setTabsPillOpen(true);
          Dropdowns.open(tabInput, tabDropdown);
     };

     // Closes the Tabs dropdown, clears its search, and puts back "Tabs(n)".
     const closeTabs = () => {
          Dropdowns.close();
          setTabsPillOpen(false);

          clearTabsQuerySilently();
          tabInput.blur();

          // ✅ restore Tabs(n) immediately
          updateTabCount().catch(() => {});
     };

     // Lets other code (web search, Tab-key cycling) close the Tabs dropdown.
     window.__closeTabsDropdown = () => {
          try {
               closeTabs(); // uses the Dropdowns manager to reset state.panel / state.toggle
          } catch (e) {
               console.warn('[tabs] __closeTabsDropdown failed', e);
          }
     };

     ///bind elements inside of findTabs
     let tabsHandlersBound = false;

     // Lets Enter or Space on a focused tab row switch to that tab.
     function bindTabDropdownHandlers() {
          if (tabsHandlersBound) return;
          tabsHandlersBound = true;

          // 2e) Keyboard open (enter/space) on .tab-main
          tabsBody.addEventListener('keydown', (e) => {
               if (!(e.key === 'Enter' || e.key === ' ')) return;
               const main = e.target.closest('.tab-main');
               if (!main || !tabsBody.contains(main)) return;

               e.preventDefault();
               const id = Number(main.dataset.tabId);
               if (Number.isFinite(id)) {
                    chrome.tabs.get(id, (t) => {
                         if (!chrome.runtime.lastError && t) {
                              chrome.tabs.update(id, { active: true }, () => {
                                   chrome.windows.update(t.windowId, { focused: true });
                              });
                         }
                    });
               }
          });
     }

     ///end bind elements inside of findTabs

     bindTabDropdownHandlers(); //for save and close buttons

     // Updates the "Tabs(n)" label on the closed Tabs pill with the number of open tabs.
     const updateTabCount = async () => {
          const tabs = await chrome.tabs.query({});

          const tabsContainer = document.getElementById('find-tabs-container');
          if (tabsContainer) {
               tabsContainer.dataset.label = `Tabs(${tabs.length})`;
          }
     };

     await updateTabCount();
     chrome.tabs.onCreated.addListener(updateTabCount);
     chrome.tabs.onRemoved.addListener(updateTabCount);

     // Draws one row per tab: Bookmark and Close buttons, pin button, icon, title and
     // address. Rows for other windows say so on the Close button. Pinned tabs can't
     // be closed here.
     const renderTabs = (results) => {
          log('[renderTabs] called, results length =', results.length);

          tabsBody.innerHTML = '';

          if (!results.length) {
               const noRes = document.createElement('div');
               noRes.className = 'tab-search-result';
               noRes.textContent = 'No tabs found';
               tabsBody.appendChild(noRes);

               return;
          }

          results.forEach((tab, i) => {
               const item = document.createElement('div');
               item.className = 'tab-search-result'; // 👈 no 'selected' here

               item.dataset.title = tab.title || tab.url || 'Untitled';
               item.dataset.url = tab.url || '';

               const windowLabel = tab.windowId === thisWindowId ? 'Close \u2715' : 'Close \u2715 \u29C9';
               const tooltip =
                    tab.windowId === thisWindowId
                         ? 'Close this tab in CURRENT window'
                         : 'Close this tab in OTHER window';

               const iconSrc = getInitialIconSrc(tab.title || tab.url, tab.url);

               ////pinned
               const pinned = !!tab.pinned; // from chrome.tabs.query results

               // ✅ add this:
               item.dataset.pinned = pinned ? 'true' : 'false';

               // (optional) add a class hook too:
               item.classList.toggle('is-pinned', pinned);
               ///////////

               item.innerHTML = `
<div class="tab-actions">
  <button class="tab-to-bookmark-save" type="button" title="Save to Selected Destination Folder">Bookmark</button>

  <button
    class="tab-close-btn"
    type="button"
    title="${tooltip}"
    aria-disabled="${pinned ? 'true' : 'false'}"
    data-close-disabled="${pinned ? '1' : '0'}"
  >${windowLabel}</button>

  <span class="tab-close-warning" aria-live="polite"></span>
</div>

  <div class="tab-state-strip" aria-hidden="false">
    
  
     <button
     class="tab-pin-btn"
     type="button"
     data-pinned="${pinned ? '1' : '0'}"
     title="${pinned ? 'Unpin (release)' : 'Pin (keep)'}"
     aria-label="${pinned ? 'Pinned' : 'Not pinned'}"
     >
    
     <img class="tab-pin-icon" src="${pinned ? PIN_BLUE : PIN_GREY}" alt="">

     </button>
  </div>

  <div class="tab-main" role="button" tabindex="0" data-tab-id="${tab.id}">
    <img src="${escapeHtml(iconSrc)}" class="tab-search-favicon" alt="">
    <span class="tab-search-title">${escapeHtml(tab.title)}</span>
    <span class="tab-search-url">${escapeHtml(tab.url)}</span>
  </div>
`;

               tabsBody.appendChild(item);
               updateRowProtectionUI(item);
          });
     };
     //end renderTabs

     //find tabs clear text input
     const tabClearHandle = makeClearableInput({
          input: '#tab-switcher-bar',
          container: '#find-tabs-container',
          persistKey: 'find.tabs.query',
          swallowEscapeWhenEmpty: true, // the key line
     });

     // Searches open tabs for the typed text and redraws the list, keeping the
     // highlighted row when asked. A token drops results from an older search.
     const runSearch = async ({ preserveSelection = false } = {}) => {
          if (!isTabsOpen()) openTabs();

          const token = ++reqToken;
          const q = tabInput.value;
          const results = await searchTabsMRU(q);
          if (token !== reqToken) return;

          lastResults = results || [];

          // ✅ if dropdown is open, preserve selection by default
          const shouldPreserve = preserveSelection || isTabsOpen();

          if (shouldPreserve && lastResults.length) {
               if (selected < 0) selected = 0;
               if (selected >= lastResults.length) selected = lastResults.length - 1;
          } else {
               selected = -1;
          }

          renderTabs(lastResults);
          applyTabSelection();
          ensureTabsSelectedVisible();

          // ✅ ADD THIS:
          await updateBulkActionCounts().catch(() => {});
     };

     //listen for pinned status change in other instance other window
     const TABS_REFRESH_SIGNAL_KEY = 'tabmark_tabs_refresh_ping';

     chrome.storage.onChanged.addListener((changes, areaName) => {
          if (areaName !== 'local') return;
          if (!changes[TABS_REFRESH_SIGNAL_KEY]) return;

          // Only refresh if dropdown is currently open (prevents pointless work)
          const dropdown = document.getElementById('tab-switcher-dropdown');
          if (!dropdown) return;

          try {
               if (typeof Dropdowns !== 'undefined' && !Dropdowns.isOpen(dropdown)) return;
          } catch (_) {}

          // Debounce so multiple rapid pins don't thrash
          requestTabsRefresh();
     });

     let refreshTimer = null;
     // Waits 120 ms before refreshing, so several quick changes cause one redraw.
     function requestTabsRefresh() {
          clearTimeout(refreshTimer);
          refreshTimer = setTimeout(() => {
               runSearch({ preserveSelection: true }).catch((err) =>
                    console.warn('[tabs] auto-refresh failed', err)
               );
          }, 120);
     }
     //end listen for pinned status change in other instance other window

     // Open on focus, update on input
     tabInput.addEventListener('focus', () => {
          // open immediately so isTabsOpen() is true during async work
          if (!isTabsOpen()) openTabs();
          runSearch({ preserveSelection: true });
     });

     tabInput.addEventListener('input', () => {
          if (window.__navmarkBooting) return;
          runSearch();
     });

     // Keep MRU live while open
     chrome.tabs.onActivated.addListener(() => {
          if (!isTabsOpen()) return;

          if (suppressOnActivatedOnce) {
               // Skip this one activation caused by our own Close button
               suppressOnActivatedOnce = false;
               return;
          }

          runSearch({ preserveSelection: true });
     });

     // Keyboard nav
     tabInput.addEventListener('keydown', (e) => {
          const key = e.key;

          // Arrow navigation
          if (key === 'ArrowDown' || key === 'ArrowUp') {
               e.preventDefault();

               // If dropdown isn't ready yet, trigger a search and stop.
               // Next arrow press will have data to work with.
               if (!isTabsOpen() || !lastResults.length) {
                    runSearch();
                    return;
               }

               if (key === 'ArrowDown') {
                    // First Down selects first item
                    if (selected < 0 && lastResults.length) {
                         selected = 0;
                    } else if (selected < lastResults.length - 1) {
                         // move down but DO NOT wrap
                         selected++;
                    } // else already at bottom; do nothing
               } else if (key === 'ArrowUp') {
                    // move up but DO NOT wrap
                    if (selected > 0) {
                         selected--;
                    }
                    // if selected is 0 or -1, we stay put
               }

               applyTabSelection();
               ensureTabsSelectedVisible();
               return;
          }

          // Enter activates selected tab
          if (key === 'Enter' && selected >= 0 && selected < lastResults.length) {
               e.preventDefault();

               const rows = tabsBody.querySelectorAll('.tab-search-result');
               const rowEl = rows[selected];

               // If this row is a "Tab Closed" placeholder, do nothing
               if (rowEl && rowEl.dataset.closed === 'true') {
                    return;
               }

               const tab = lastResults[selected];
               if (tab && Number.isFinite(tab.id)) {
                    chrome.tabs.update(tab.id, { active: true });
                    closeTabs();
               }

               return;
          }

     });

     // Empties the Tabs search box without starting a search (and forgets the saved text).
     function clearTabsQuerySilently() {
          // Clear text and hide X WITHOUT triggering runSearch()
          tabClearHandle?.setValue?.('', { emit: false, save: true });

          // Also clear persisted query so it doesn't come back
          chrome.storage.local.remove('find.tabs.query').catch(() => {});
     }

     // Scrolls the Tabs list so the highlighted row stays in view.
     function ensureTabsSelectedVisible() {
          ensureSelectedVisible({
               container: tabsBody, // or tabDropdown, whichever actually scrolls
               rowSelector: '.tab-search-result',
               selectedIndex: selected,
               bufferRows: 1,
          });
     }

     // Updates the counts on the Bookmark & Close / Close Unpinned buttons and greys
     // them out when there is nothing to close.
     async function updateBulkActionCounts() {
          if (!extras) return;

          // CHANGED 2026: Count tabs across all windows so the button counts match what will actually close.
          // To restore "this window only" counts, swap the two lines below:
          // const tabs = await chrome.tabs.query({ currentWindow: true }); // this-window-only (restore if needed)
          const tabs = await chrome.tabs.query({}); // all windows

          // Match the close logic: protect current tab only, other Navmark tabs are eligible.
          const [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
          const currentTabId = currentTab?.id;
          const eligibleAll = tabs.filter((t) => t.id !== currentTabId);
          const eligibleUnpinned = eligibleAll.filter((t) => !t.pinned);

          const nAll = eligibleAll.length;
          const nUnpinned = eligibleUnpinned.length;

          const elUn = extras.querySelector('.tabs-count-unpinned');
          const elAll = extras.querySelector('.tabs-count-all');
          const elUn2 = extras.querySelector('.tabs-count-unpinned-2');

          if (elUn) elUn.textContent = `${nUnpinned}`;
          if (elAll) elAll.textContent = `${nAll}`;
          if (elUn2) elUn2.textContent = `${nUnpinned}`;

          // Optional: disable buttons when 0
          const b1 = extras.querySelector('.tabs-save-close-unpinned-btn');
          //const b2 = extras.querySelector('.tabs-save-close-all-btn');
          // temp removed
          const b3 = extras.querySelector('.tabs-close-unpinned-btn');

          if (b1) b1.disabled = nUnpinned === 0;
          //if (b2) b2.disabled = nAll === 0;  // temp removed save all
          if (b3) b3.disabled = nUnpinned === 0;
     }
}
//----------------------------------------------------------------
//end findTabs
//----------------------------------------------------------------

//----------------------------------------------------------------
//----------------------------------------------------------------
// Recent Tabs "By site" grouping
//----------------------------------------------------------------
// How pages are grouped into one "site" row:
//   'prefixes' = same host once www., www2., m., mobile. and amp. are removed
//                (mail.google.com and calendar.google.com stay separate)
//   'domain'   = same main domain (all of *.google.com becomes google.com)
// In both, hosts where each subdomain belongs to a different person
// (SHARED_HOST_SUFFIXES, e.g. someone.tumblr.com) stay separate.
const RECENT_SITE_GROUPING = 'prefixes';

// Name on the top-bar button and the dropdown header (was "Recent Tabs").
const RECENT_LABEL = 'Recent';

const SITE_PREFIXES_RE = /^(www\d*|m|mobile|amp)\./;

const SHARED_HOST_SUFFIXES = [
     'tumblr.com',
     'blogspot.com',
     'wordpress.com',
     'substack.com',
     'medium.com',
     'github.io',
     'netlify.app',
     'vercel.app',
     'pages.dev',
     'web.app',
     'firebaseapp.com',
     'herokuapp.com',
     'wixsite.com',
     'neocities.org',
];

// Second-level labels used under country codes, e.g. co.uk, com.au, ac.il.
const COUNTRY_SECOND_LEVELS = new Set([
     'co', 'com', 'org', 'net', 'ac', 'gov', 'edu', 'ne', 'or', 'go', 'gob', 'nic', 'ltd', 'plc',
]);

// Purpose: the main domain of a host, e.g. support.google.com -> google.com,
// news.bbc.co.uk -> bbc.co.uk. A short built-in rule, not the full public suffix list.
function mainDomainOfHost(host) {
     const parts = host.split('.');
     if (parts.length <= 2) return host;
     const tld = parts[parts.length - 1];
     const second = parts[parts.length - 2];
     const keep = tld.length === 2 && COUNTRY_SECOND_LEVELS.has(second) ? 3 : 2;
     return parts.slice(-keep).join('.');
}

// Purpose: work out which "site" a URL belongs to for the By site view.
// Returns { key, home }: key groups pages, home is the site's front page.
// Non-web URLs (chrome-extension://, file://) group by origin and have no home.
function recentSiteOf(rawUrl) {
     let u;
     try {
          u = new URL(rawUrl);
     } catch {
          return { key: rawUrl, home: '' };
     }
     if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          return { key: u.origin !== 'null' ? u.origin : u.protocol, home: '' };
     }
     const host = u.hostname.toLowerCase();
     // IP addresses and single-word hosts (localhost) are their own site
     if (/^[\d.]+$/.test(host) || host.includes(':') || !host.includes('.')) {
          return { key: host, home: `${u.protocol}//${u.host}/` };
     }
     const bare = host.replace(SITE_PREFIXES_RE, '');
     const shared = SHARED_HOST_SUFFIXES.find((s) => bare === s || bare.endsWith('.' + s));
     let key;
     if (shared && bare !== shared) {
          // someone.tumblr.com: keep the person's own subdomain
          key = bare.split('.').slice(-(shared.split('.').length + 1)).join('.');
     } else if (RECENT_SITE_GROUPING === 'domain') {
          key = mainDomainOfHost(bare);
     } else {
          key = bare;
     }
     return { key, home: `${u.protocol}//${u.host}/` };
}

// Purpose: turn the (newest first) page list into By site rows. One row per
// site in order of its most recent visit; a site with one page stays a plain
// page row. Pages of expanded sites follow their site row as child rows.
function groupRecentRowsBySite(pages, expanded) {
     const sites = new Map();
     for (const p of pages) {
          const { key, home } = recentSiteOf(p.url);
          let s = sites.get(key);
          if (!s) {
               s = { key, home, pages: [], homeTitle: '' };
               sites.set(key, s);
          }
          s.pages.push(p);
          if (!s.homeTitle) {
               try {
                    const u = new URL(p.url);
                    if (u.pathname === '/' && !u.search && p.title && p.title !== p.url) {
                         s.homeTitle = p.title;
                    }
               } catch {}
          }
     }

     const out = [];
     for (const s of sites.values()) {
          const newest = s.pages[0];
          if (s.pages.length === 1) {
               out.push({ ...newest, kind: 'page', siteKey: s.key });
               continue;
          }
          const isOpen = expanded.has(s.key);
          out.push({
               kind: 'site',
               siteKey: s.key,
               url: s.home || newest.url,
               title: s.homeTitle || s.key,
               lastVisitTime: newest.lastVisitTime,
               pageCount: s.pages.length,
               expanded: isOpen,
          });
          if (isOpen) {
               for (const p of s.pages) out.push({ ...p, kind: 'page', siteKey: s.key, child: true });
          }
     }
     return out;
}

//begin find history search
//----------------------------------------------------------------
//"History" is now called "Recent" for users - findHistory
//----------------------------------------------------------------
// Wires the Recent pill and dropdown: Sites/Pages views, "Search recent" prompt when open.
async function findHistorySearch() {
     let historyDropdownOpen = false;
     let lastSnapshotAt = 0;
     const input = document.getElementById('tab-history-bar');
     const panel = document.getElementById('tab-history-dropdown');
     if (!input || !panel) return;

     // ✅ define container + labels EARLY (before any open/close calls)
     const historyContainer = document.getElementById('find-tabs-closed');

     const CLOSED_LABEL = RECENT_LABEL;
     const OPEN_LABEL = '';
     const CLOSED_PH = '';
     const OPEN_PH = 'Search recent'; // shown while the dropdown is open

     // Switches the Recent pill between open ("Search recent" prompt) and closed ("Recent" label).
     function applyHistoryPillState(isOpen) {
          if (historyContainer) {
               historyContainer.dataset.label = isOpen ? OPEN_LABEL : CLOSED_LABEL;
          }
          input.placeholder = isOpen ? OPEN_PH : CLOSED_PH;
     }

     applyHistoryPillState(false);

     // True while the Recent dropdown is open.
     function isHistoryOpen() {
          return historyDropdownOpen;
     }

     // Asks for a fresh list of open tabs (for the Active badges), at most every 1.5 seconds.
     async function maybeRefreshOpenSnapshot() {
          const now = Date.now();
          if (now - lastSnapshotAt < 1500) return; // 1.5s throttle
          lastSnapshotAt = now;
          await requestOpenUrlsSnapshotAsync();
     }

     // Shows the Recent dropdown (closing any other), locks page scrolling, switches the prompt.
     function openHistoryDropdown() {
          if (historyDropdownOpen) return; // 🔒 no double-locks

          closeOtherDropdowns('tab-history-dropdown'); // one dropdown at a time

          updateDropdownAnchorVars?.(); // if we use this elsewhere
          panel.style.display = 'block';
          panel.classList.remove('hidden');
          historyDropdownOpen = true;

          window.__dropdownLockManager?.lock();

          applyHistoryPillState(true);
     }

     // Closes the Recent dropdown and puts the "Recent" label back. Always clears the typed
     // search too: the closed pill draws "Recent" over the input, so leftover text would overlap it.
     function closeHistoryDropdown({ clearQuery = true } = {}) {
          if (!historyDropdownOpen) return;

          panel.style.display = 'none';
          panel.classList.add('hidden');
          historyDropdownOpen = false;
          window.__dropdownLockManager?.unlock();

          if (clearQuery) {
               // ✅ clear + hide X WITHOUT firing input event (avoids runHistory / open pill)
               historyClearHandle?.setValue?.('', { emit: false, save: false });
          }

          applyHistoryPillState(false); // ✅ ensures "Recent" comes back
     }

     if (!input.dataset.historyBlurBound) {
          input.dataset.historyBlurBound = '1';

          input.addEventListener('blur', (e) => {
               // Delay so clicks on clear-X inside the same pill don't instantly close
               setTimeout(() => {
                    if (!historyDropdownOpen) return;

                    const active = document.activeElement;
                    const stillInside = active && (active === input || panel.contains(active));

                    if (!stillInside && !window.modalOpen) {
                         closeHistoryDropdown({ clearQuery: true, silentClear: true });
                    }
               }, 0);
          });
     }

     // Lets other code (web search, Tab-key cycling) close the Recent dropdown.
     window.__closeHistoryDropdown = () => {
          try {
               closeHistoryDropdown({ clearQuery: true, silentClear: true });
          } catch (_) {}
     };

     // ---- Open-tab counts (badges) ---
     const openCounts = new Map(); // exact page -> number of open tabs
     const siteOpenCounts = new Map(); // By site key -> number of open tabs

     // A comparable form of an address (lowercase host, no "www.") so the same page
     // open in a tab matches its history entry.
     const canonKey = (raw) => {
          try {
               const u = new URL(raw);
               const host = u.hostname.toLowerCase().replace(/^www\./, '');
               const hash = u.hash || '';
               return `${u.protocol}//${host}${u.pathname}${u.search}${hash}`;
          } catch {
               return raw;
          }
     };

     // Purpose: rebuild the page and site open-tab counts from a list of open URLs.
     const recomputeCountsFromUrls = (urls = []) => {
          openCounts.clear();
          siteOpenCounts.clear();
          for (const u of urls) {
               const k = canonKey(u);
               openCounts.set(k, (openCounts.get(k) || 0) + 1);
               const sk = recentSiteOf(u).key;
               siteOpenCounts.set(sk, (siteOpenCounts.get(sk) || 0) + 1);
          }
          debug('[history] openCounts size:', openCounts.size);
     };

     // Purpose: one tab closed; lower its page and site counts.
     const decCountForUrl = (url = '') => {
          const k = canonKey(url);
          const n = (openCounts.get(k) || 0) - 1;
          if (n <= 0) openCounts.delete(k);
          else openCounts.set(k, n);
          const sk = recentSiteOf(url).key;
          const sn = (siteOpenCounts.get(sk) || 0) - 1;
          if (sn <= 0) siteOpenCounts.delete(sk);
          else siteOpenCounts.set(sk, sn);
     };

     //scroll lock unlock controller

     // The most recently used open tab showing this exact page, or null.
     async function getMostRecentOpenTabForUrl(rawUrl) {
          const key = canonKey(rawUrl);
          const tabs = await chrome.tabs.query({});
          let best = null;
          for (const t of tabs) {
               if (t.url && canonKey(t.url) === key) {
                    if (!best || (t.lastAccessed ?? 0) > (best?.lastAccessed ?? 0)) best = t;
               }
          }
          return best ? { tabId: best.id, windowId: best.windowId } : null;
     }

     // Purpose: the most recently used open tab on a By site row's site, if any.
     async function getMostRecentOpenTabForSite(siteKey) {
          const tabs = await chrome.tabs.query({});
          let best = null;
          for (const t of tabs) {
               if (t.url && recentSiteOf(t.url).key === siteKey) {
                    if (!best || (t.lastAccessed ?? 0) > (best?.lastAccessed ?? 0)) best = t;
               }
          }
          return best ? { tabId: best.id, windowId: best.windowId } : null;
     }

     // Purpose: what clicking or Enter on a row does. A page switches to its open
     // tab or reopens it; a site switches to its most recent open tab, else opens
     // the site's front page.
     async function activateHistoryRow(r) {
          try {
               const target =
                    r.kind === 'site'
                         ? await getMostRecentOpenTabForSite(r.siteKey)
                         : await getMostRecentOpenTabForUrl(r.url);
               if (target) {
                    await chrome.tabs.update(target.tabId, { active: true });
                    await chrome.windows.update(target.windowId, { focused: true });
               } else {
                    await openLink(r.url);
               }
          } catch (err) {
               console.error('[history] activate row failed', err);
          } finally {
               closeHistoryDropdown();
          }
     }

     // Asks the background script for every open tab's address, then recounts the badges.
     // Resolves even if the background doesn't answer.
     function requestOpenUrlsSnapshotAsync() {
          const requestId = `openurls-${Date.now()}-${Math.random().toString(16).slice(2)}`;

          return new Promise((resolve) => {
               chrome.runtime.sendMessage({ type: 'GET_OPEN_URLS', requestId }, (res) => {
                    if (chrome.runtime.lastError) {
                         debug(
                              '[history] GET_OPEN_URLS lastError:',
                              chrome.runtime.lastError.message
                         );
                         return resolve();
                    }

                    debug('[history] GET_OPEN_URLS response:', res);

                    // 👇 this line is the whole point
                    if (res?.requestId !== requestId) {
                         console.warn(
                              '[history] GET_OPEN_URLS got response with wrong/missing requestId (means some other responder):',
                              {
                                   expected: requestId,
                                   got: res?.requestId,
                              }
                         );
                    }

                    if (res?.urls) {
                         recomputeCountsFromUrls(res.urls);
                         if (isHistoryOpen() && typeof renderHistory === 'function') {
                              refreshOpenBadgesInDom();
                         }
                    }
                    resolve();
               });
          });
     }

     // Same as above, without waiting for the answer.
     function requestOpenUrlsSnapshot() {
          requestOpenUrlsSnapshotAsync().catch(console.error);
     }

     (function attachHistoryRuntimeListenerOnce() {
          if (window.__pfb_history_rt_listener) return;
          window.__pfb_history_rt_listener = true;

          chrome.runtime.onMessage.addListener((msg) => {
               switch (msg?.type) {
                    case 'OPEN_TABS_SNAPSHOT': {
                         recomputeCountsFromUrls(msg.urls || []);
                         if (isHistoryOpen()) refreshOpenBadgesInDom(); // <-- added this
                         break;
                    }
                    case 'TAB_URL_CHANGED':
                    case 'TAB_REPLACED': {
                         requestOpenUrlsSnapshot();
                         break;
                    }
                    case 'TAB_CLOSED': {
                         if (msg.url) {
                              decCountForUrl(msg.url);
                              if (isHistoryOpen()) refreshOpenBadgesInDom(); // <-- add this
                              //if (isHistoryOpen())
                              //     renderHistory(lastRows, selected, { reset: false });
                         } else {
                              requestOpenUrlsSnapshot();
                         }
                         break;
                    }
               }
          });
     })();

     // Short name for the shared escapeHtml helper used throughout this dropdown.
     const esc = escapeHtml;

     // "45s ago", "12m ago", "3h ago", "6d ago" for a visit time.
     const timeAgo = (t = 0) => {
          const diff = Date.now() - t;
          const s = Math.max(0, Math.round(diff / 1000));
          if (s < 60) return `${s}s ago`;
          const m = Math.round(s / 60);
          if (m < 60) return `${m}m ago`;
          const h = Math.round(m / 60);
          if (h < 24) return `${h}h ago`;
          const d = Math.round(h / 24);
          return `${d}d ago`;
     };

     const MAX_RESULTS = 2000;
     const LOOKBACK_MS = 1000 * 60 * 60 * 24 * 90; // 90 days (the 2,000 cap usually comes first)

     // Reads browser history from the last 90 days (up to 2,000 entries) matching the
     // text, newest first, as { url, title, lastVisitTime } rows.
     const fetchHistoryRows = async (queryText = '') => {
          const startTime = Date.now() - LOOKBACK_MS;
          const items = await chrome.history.search({
               text: queryText,
               startTime,
               maxResults: MAX_RESULTS,
          });
          items.sort((a, b) => (b.lastVisitTime || 0) - (a.lastVisitTime || 0));
          return items.map((h) => ({
               url: h.url || '',
               title: h.title || h.url || 'Untitled',
               lastVisitTime: h.lastVisitTime || 0,
          }));
     };

     // ---- Body container & paging state ------------------------------------
     const body =
          ensureDropdownHeader(panel, RECENT_LABEL, () =>
               closeHistoryDropdown({ clearQuery: true, silentClear: true })
          ) || panel; //silentClear:true to enable x close
     body.innerHTML = '';

     const scrollContainer = panel.querySelector('.dropdown-body') || body; // fallback is fine if structure changes

     const PAGE_SIZE = 100; // how many history rows to render per chunk
     let renderedCount = 0; // rows rendered so far
     let reqToken = 0;
     let cachedAllRows = [];
     let lastRows = [];
     let selected = -1;

     // ---- All pages / By site view ----------------------------------------
     const VIEW_KEY = 'recentTabsView';
     let recentView = 'site'; // By site is the default until the user picks
     const expandedSites = new Set();
     chrome.storage.local
          .get(VIEW_KEY)
          .then((got) => {
               const v = got?.[VIEW_KEY];
               if ((v === 'all' || v === 'site') && v !== recentView) {
                    recentView = v;
                    paintViewToggle();
                    if (isHistoryOpen()) rebuildHistoryRows({ keepScroll: false });
               }
          })
          .catch(() => {});

     const viewExtras = panel.__dropdownExtras;
     if (viewExtras && !viewExtras.dataset.recentViewWired) {
          viewExtras.dataset.recentViewWired = '1';
          viewExtras.innerHTML = `
  <div class="recent-view-toggle" role="group" aria-label="Show recent sites or pages">
    <button type="button" tabindex="-1" data-view="site"
      title="One line per website, newest first. Click the arrow to see its pages">Sites</button>
    <button type="button" tabindex="-1" data-view="all"
      title="Every page you visited, newest first">Pages</button>
  </div>`;
          // The header swallows clicks for its children, so listen on window
          // in capture phase (same approach as the Open Tabs header buttons).
          window.addEventListener(
               'click',
               (e) => {
                    const btn = e.target.closest?.('.recent-view-toggle button[data-view]');
                    if (!btn || !panel.contains(btn)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setRecentView(btn.dataset.view);
               },
               true
          );
     }

     // Purpose: show which view button is pressed.
     function paintViewToggle() {
          panel.querySelectorAll('.recent-view-toggle button[data-view]').forEach((b) => {
               const on = b.dataset.view === recentView;
               b.classList.toggle('is-active', on);
               b.setAttribute('aria-pressed', on ? 'true' : 'false');
          });
          panel.classList.toggle('recent-by-site', recentView === 'site');
     }
     paintViewToggle();

     // Purpose: switch between All pages and By site, remember it, redraw.
     function setRecentView(view) {
          if (view !== 'all' && view !== 'site') return;
          if (view !== recentView) {
               recentView = view;
               chrome.storage.local.set({ [VIEW_KEY]: view }).catch(() => {});
               scrollContainer.scrollTop = 0;
               rebuildHistoryRows({ keepScroll: false });
          }
          paintViewToggle();
          input.focus();
     }

     // Purpose: the rows to show for the current search text and view.
     function buildHistoryRows() {
          const q = (input.value || '').trim();
          const pages = filterRows(cachedAllRows, q).map((r) => ({ ...r, kind: 'page' }));
          return recentView === 'site' ? groupRecentRowsBySite(pages, expandedSites) : pages;
     }

     // Purpose: redraw the list in place (after expand/collapse or a view change),
     // keeping the selected row and, if asked, the scroll position.
     function rebuildHistoryRows({ keepScroll = true, selectKey = null } = {}) {
          const top = scrollContainer.scrollTop;
          const prevRendered = renderedCount;
          const rows = buildHistoryRows();
          let idx = -1;
          if (selectKey) idx = rows.findIndex((r) => r.kind === 'site' && r.siteKey === selectKey);
          renderHistory(rows, idx, { reset: true });
          if (keepScroll) {
               while (renderedCount < Math.min(prevRendered, lastRows.length)) renderHistoryPage();
               scrollContainer.scrollTop = top;
          }
     }

     // Purpose: open or close a site's list of pages.
     function toggleSiteExpanded(siteKey, open = !expandedSites.has(siteKey)) {
          if (open) expandedSites.add(siteKey);
          else expandedSites.delete(siteKey);
          rebuildHistoryRows({ keepScroll: true, selectKey: siteKey });
     }

     // Purpose: Active/Reopen badge markup, shared by first draw and live refresh.
     function historyBadgeHtml(count, isSite) {
          if (count > 0) {
               const what = isSite ? 'A page on this site is open' : 'This page is open in a tab';
               return `<span class="badge badge-active" title="${what} - click to view">${
                    count > 1 ? `Active ×${count}` : 'Active'
               }</span>`;
          }
          return isSite
               ? `<span class="badge badge-reopen" title="Click to open this site again">Reopen</span>`
               : `<span class="badge badge-reopen" title="Click to reopen this page">Reopen</span>`;
     }

     // Purpose: open-tab count for a row (site rows count every tab on the site).
     function rowOpenCount(r) {
          return r.kind === 'site'
               ? siteOpenCounts.get(r.siteKey) || 0
               : openCounts.get(canonKey(r.url)) || 0;
     }

     // (A second copy of isHistoryOpen; see log #27.)
     function isHistoryOpen() {
          return historyDropdownOpen;
     }

     // Keeps rows whose title or address contains every typed word.
     const filterRows = (rows, q) => {
          const qstr = (q || '').toLowerCase().trim();
          if (!qstr) return rows;
          const tokens = qstr.split(/\s+/).filter(Boolean);
          return rows.filter((r) => {
               const hay = `${r.title} ${r.url}`.toLowerCase();
               return tokens.every((t) => hay.includes(t));
          });
     };

     // Leftover: stops clicks on a range slider in the panel from closing it (there is no slider now).
     function installHistorySliderGuard() {
          const slider = panel.querySelector('input[type="range"]');
          if (!slider) return;
          // Stops the event from reaching page-wide listeners.
          const stopBubble = (e) => e.stopPropagation();
          slider.addEventListener('pointerdown', stopBubble, false);
          slider.addEventListener('click', stopBubble, false);
          slider.addEventListener('touchstart', stopBubble, { passive: true });
     }

     // Empties the Recent search box and redraws the full list, keeping focus.
     function clearHistorySearch() {
          // 1) Clear the text
          input.value = '';

          // 2) Re-run the same logic as if the user had edited the field
          input.dispatchEvent(new Event('input', { bubbles: true }));

          // 3) Keep focus in the input
          input.focus();
     }

     // Highlights the row picked with the arrow keys.
     function updateHistorySelectionHighlight() {
          const rows = body.querySelectorAll('.tab-search-result');
          rows.forEach((el, idx) => {
               if (idx === selected) el.classList.add('selected');
               else el.classList.remove('selected');
          });
     }

     // Scrolls the Recent list so the highlighted row stays in view (a copy of the
     // shared ensureSelectedVisible logic).
     function ensureHistorySelectedVisible() {
          const rows = body.querySelectorAll('.tab-search-result');
          const el = rows[selected];
          if (!el) return;

          const rowHeight = el.offsetHeight || 0;

          const elTop = el.offsetTop;
          const elBottom = elTop + rowHeight;

          const viewTop = scrollContainer.scrollTop;
          const viewBottom = viewTop + scrollContainer.clientHeight;

          const topBuffer = rowHeight;
          const bottomBuffer = rowHeight;

          if (elTop < viewTop + topBuffer) {
               const targetTop = elTop - topBuffer;
               scrollContainer.scrollTop = Math.max(targetTop, 0);
               return;
          }

          if (elBottom > viewBottom - bottomBuffer) {
               const targetTop = elBottom - scrollContainer.clientHeight + bottomBuffer;
               scrollContainer.scrollTop = Math.max(targetTop, 0);
               return;
          }
     }

     // Draws the next 100 Recent rows: Bookmark button, Active/Reopen badge, time,
     // expand arrow (Sites view), icon, title and address. Clicking a row switches to
     // its open tab or reopens it; the arrow shows or hides a site's pages.
     function renderHistoryPage() {
          const total = lastRows.length;

          if (!total) {
               if (renderedCount === 0) {
                    body.innerHTML = `<div class="tab-search-result">No matches in history</div>`;
               }
               return;
          }

          const start = renderedCount;
          const end = Math.min(renderedCount + PAGE_SIZE, total);
          if (start >= end) return;

          const frag = document.createDocumentFragment();

          for (let i = start; i < end; i++) {
               const r = lastRows[i];
               const isSite = r.kind === 'site';
               const el = document.createElement('div');
               el.className =
                    'tab-search-result' +
                    (i === selected ? ' selected' : '') +
                    (isSite ? ' recent-site-row' : '') +
                    (r.child ? ' recent-site-child' : '');
               el.dataset.title = r.title;
               el.dataset.url = r.url;
               el.dataset.kind = r.kind || 'page';
               if (isSite) el.dataset.siteKey = r.siteKey;

               const fav = getInitialIconSrc(r.title, r.url);
               const badgeInner = historyBadgeHtml(rowOpenCount(r), isSite);

               // By site view: an arrow slot on every row keeps the columns lined up
               const expandSlot =
                    recentView !== 'site'
                         ? ''
                         : isSite
                           ? `<button class="recent-site-expand" type="button" tabindex="-1"
                                aria-expanded="${r.expanded ? 'true' : 'false'}"
                                title="${r.expanded ? 'Hide' : 'Show'} the ${r.pageCount} pages">${
                                     r.expanded ? '▾' : '▸'
                                }</button>`
                           : `<span class="recent-site-expand-spacer"></span>`;

               const urlText = isSite
                    ? `${esc(r.siteKey)} · ${r.pageCount} pages`
                    : esc(r.url);

               el.innerHTML = `
    <button class="tab-to-bookmark-save" type="button" title="Save to Selected Destination Folder">Bookmark</button>
    <span class="badge-slot">${badgeInner}</span>
    <span class="time-box"><span class="tab-history-time">${timeAgo(r.lastVisitTime)}</span></span>
    ${expandSlot}
    <img class="tab-search-favicon" src="${fav}" alt="" />
    <span class="tab-search-title">${esc(r.title)}</span>&nbsp;&nbsp;
    <span class="tab-search-url">${urlText}</span>
  `;

               // ... rest of your wiring (icon handlers, click handlers, etc.)

               //missing good favicon >>> letter fallback same as folders & bookmark dropdowns
               const icon = el.querySelector('.tab-search-favicon');
               if (icon) {
                    icon.setAttribute('draggable', 'false');

                    const cacheKey = `history:${canonKey(r.url)}`;
                    const label = r.title || r.url || '';

                    if (USE_FAVICON_SERVICE) {
                         // Generic globe (16x16) from Google: use a letter icon instead.
                         icon.onload = () => {
                              // 16×16 is the  "generic globe" heuristic
                              if (icon.naturalWidth === 16 && icon.naturalHeight === 16) {
                                   getCachedOrGeneratedLetterIcon(cacheKey, label).then(
                                        (dataUrl) => {
                                             icon.src = dataUrl;
                                        }
                                   );
                              }
                         };

                         // Favicon failed: use a letter icon instead.
                         icon.onerror = () => {
                              if (DEV)
                                   console.warn('❌ Favicon failed to load — using letter icon');
                              getCachedOrGeneratedLetterIcon(cacheKey, label).then((dataUrl) => {
                                   icon.src = dataUrl;
                              });
                         };
                    } else {
                         // Privacy mode: skip remote favicons, just use cached/generate letter
                         getCachedOrGeneratedLetterIcon(cacheKey, label).then((dataUrl) => {
                              icon.src = dataUrl;
                         });
                    }
               }

               icon?.addEventListener('error', () => {
                    try {
                         icon.src = generateLetterIcon(r.title || r.url || '');
                    } catch {
                         icon.style.visibility = 'hidden';
                    }
               });

               el.querySelector('.recent-site-expand')?.addEventListener('mousedown', (e) => {
                    e.preventDefault(); // keep focus in the search box
                    e.stopPropagation();
                    toggleSiteExpanded(r.siteKey);
               });

               el.addEventListener('mousedown', async (e) => {
                    if (
                         e.target.closest(
                              '.tab-to-bookmark-save, .tab-open-btn, .tab-focus-btn, .recent-site-expand'
                         )
                    )
                         return;
                    e.preventDefault();
                    await activateHistoryRow(r);
               });

               el.querySelector('.tab-open-btn')?.addEventListener('mousedown', async (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    await openLink(r.url);
               });

               el.querySelector('.tab-focus-btn')?.addEventListener('mousedown', async (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!r.mruTab?.tabId) return;
                    await chrome.tabs.update(r.mruTab.tabId, { active: true }).catch(console.error);
                    await chrome.windows
                         .update(r.mruTab.windowId, { focused: true })
                         .catch(console.error);
                    closeHistoryDropdown();
               });

               el.querySelector('.tab-to-bookmark-save')?.addEventListener(
                    'mousedown',
                    async (e) => {
                         e.preventDefault();
                         e.stopPropagation();
                         try {
                              window.__bmReturn = 'history';
                              await openBookmarkSaveModal({
                                   title: r.title || r.url || 'Untitled',
                                   url: r.url,
                              });
                              e.currentTarget.textContent = 'Saved';
                              e.currentTarget.style.opacity = 0.85;
                         } catch (err) {
                              console.error('[history] save failed', err);
                         }
                    }
               );

               frag.appendChild(el);
          }

          body.appendChild(frag);
          renderedCount = end;

          installHistorySliderGuard();
     }

     // Shows a new set of rows (or adds to them), with row idx highlighted.
     function renderHistory(rows, idx = -1, { reset = true } = {}) {
          lastRows = rows || [];
          selected = idx;
          if (reset) {
               body.innerHTML = '';
               renderedCount = 0;
          }
          renderHistoryPage();
          updateHistorySelectionHighlight();
     }

     // ---- Infinite scroll for history panel --------------------------------
     scrollContainer.addEventListener('scroll', () => {
          if (!lastRows.length) return;
          const threshold = 32;

          if (
               scrollContainer.scrollTop + scrollContainer.clientHeight >=
               scrollContainer.scrollHeight - threshold
          ) {
               if (renderedCount < lastRows.length) {
                    renderHistoryPage();
               }
          }
     });

     // Opens the dropdown if needed, loads history once (then reuses it), and draws the
     // rows for the current search and view.
     const runHistory = async () => {
          await maybeRefreshOpenSnapshot();

          if (!isHistoryOpen()) {
               openHistoryDropdown(); // 1st open → 1 lock
          }

          const token = ++reqToken;
          try {
               if (!cachedAllRows.length) {
                    await requestOpenUrlsSnapshotAsync();
                    const base = await fetchHistoryRows('');
                    if (token !== reqToken) return;
                    cachedAllRows = base;
               }
               renderHistory(buildHistoryRows(), -1, { reset: true });
          } catch (err) {
               console.error('[history] fetch failed', err);
               body.innerHTML = `<div class="tab-search-result">Could not load history</div>`;
          }
     };

     // ---- Events: focus / click / input -----------------------------------
     input.addEventListener('focus', () => {
          window.__closeBookmarkDropdown?.();
          window.__closeFolderDropdown?.();
          window.__closeTabsDropdown?.();

          // Reloads history and open tabs, then opens and draws the Recent list.
          const openRecent = () => {
               cachedAllRows = [];
               requestOpenUrlsSnapshot();
               runHistory(); // opens + renders
          };

          // ✅ If focus came from tab-cycle, open right after cycle finishes
          if (window.__navmarkTabCycling) {
               setTimeout(() => {
                    // only open if user is still on this input
                    if (document.activeElement === input) openRecent();
               }, 0);
               return;
          }
     });

     input.addEventListener('click', () => {
          window.__closeBookmarkDropdown?.();
          window.__closeFolderDropdown?.();
          window.__closeTabsDropdown?.();

          cachedAllRows = [];
          requestOpenUrlsSnapshot();
          runHistory(); // same as focus; idempotent
     });

     input.addEventListener('input', () => {
          window.__closeBookmarkDropdown?.();
          window.__closeFolderDropdown?.();
          window.__closeTabsDropdown?.();

          if (window.__navmarkBooting) return;

          if (window.__navmarkTabCycling) return; // ✅ prevents clearQuery from reopening

          runHistory(); // let runHistory handle open
     });

     input.addEventListener('keydown', (e) => {
          const key = e.key;

          // ✅ If user presses arrows while Recent is closed (common after Shift+Tab),
          // treat that as intent: open + populate, then stop.
          if (
               (key === 'ArrowDown' || key === 'ArrowUp') &&
               (!isHistoryOpen() || !lastRows.length)
          ) {
               e.preventDefault();

               // Open + render using the same pipeline as focus/input
               cachedAllRows = [];
               requestOpenUrlsSnapshot();
               runHistory(); // will open if not open, then render

               // Optional: if you want first ArrowDown to also select row 0 immediately,
               // you can do it after a microtask tick (see below).
               return;
          }

          if (key === 'Escape') {
               // Only hijack Escape when history is involved
               //  if (!isHistoryOpen()) return;

               e.preventDefault();

               // If there is text in the input, treat Escape like the X-clear:
               if (input.value && input.value.length > 0) {
                    clearHistorySearch(); // <--- call the same function as the X
                    input.focus(); //ready to type again
               }
               return;
          }

          if (!isHistoryOpen() || !lastRows.length) return;

          if (key === 'ArrowDown') {
               e.preventDefault();

               if (selected < 0 && lastRows.length) {
                    // First Down selects first row
                    selected = 0;
               } else if (selected < lastRows.length - 1) {
                    // Move down but DO NOT wrap
                    selected++;

                    // If we move past what's rendered, render the next page
                    if (selected >= renderedCount && renderedCount < lastRows.length) {
                         renderHistoryPage();
                    }
               }
               // else already at bottom; do nothing

               updateHistorySelectionHighlight();
               ensureHistorySelectedVisible();
               return;
          }

          if (key === 'ArrowUp') {
               e.preventDefault();

               // Move up but DO NOT wrap
               if (selected > 0) {
                    selected--;
               }
               // if 0 or -1, we stay put (no wrap to bottom)

               updateHistorySelectionHighlight();
               ensureHistorySelectedVisible();
               return;
          }

          // By site: Right arrow opens a site's pages, Left closes them
          // (from a page row, Left jumps back to its site).
          if ((key === 'ArrowRight' || key === 'ArrowLeft') && selected >= 0) {
               const r = lastRows[selected];
               if (r?.kind === 'site') {
                    e.preventDefault();
                    toggleSiteExpanded(r.siteKey, key === 'ArrowRight');
                    ensureHistorySelectedVisible();
                    return;
               }
               if (r?.child && key === 'ArrowLeft') {
                    e.preventDefault();
                    toggleSiteExpanded(r.siteKey, false);
                    ensureHistorySelectedVisible();
                    return;
               }
          }

          if (key === 'Enter' && selected >= 0) {
               e.preventDefault();
               activateHistoryRow(lastRows[selected]);
               return;
          }
     });

     window.addEventListener(
          'mousedown',
          (e) => {
               if (!isHistoryOpen()) return;

               const container = document.querySelector('#find-tabs-closed');
               const t = e.target;

               const inside =
                    panel.contains(t) || t === input || (container && container.contains(t));

               if (!inside && !window.modalOpen) {
                    closeHistoryDropdown({ clearQuery: true }); // ✅ key change
               }
          },
          true
     );

     // ---- One-time preload for placeholder / chip label --------------------
     (async () => {
          const rows = await fetchHistoryRows('');
          cachedAllRows = rows;

          if (historyContainer) {
               historyContainer.dataset.label = RECENT_LABEL; //start value
          }
          input.placeholder = '';
          requestOpenUrlsSnapshot();
     })();

     // ---- Chip wiring: clicking "History" chip focuses input ---------------
     const container = document.getElementById('find-tabs-closed');
     if (container) {
          // Clicking the closed "Recent" pill: focus the box, reload, and open the list.
          const focusInput = (e) => {
               // If click is actually *inside* the dropdown panel, ignore
               if (panel.contains(e.target)) return;

               input.focus();
               cachedAllRows = [];
               requestOpenUrlsSnapshot(); // keep our snapshot behavior
               runHistory(); // this will open (and lock) if not already open
          };

          container.addEventListener('mousedown', focusInput);

          container.addEventListener('click', focusInput);

          container.addEventListener('keydown', (e) => {
               if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    focusInput(e);
               }
          });
     }

     //update the open status
     // Purpose: update Active/Reopen badges after tabs open or close, using the
     // same markup as the first draw (it used to switch to a different "Open" badge).
     function refreshOpenBadgesInDom() {
          const els = body.querySelectorAll('.tab-search-result');
          for (const el of els) {
               const slot = el.querySelector('.badge-slot');
               if (!slot) continue;
               const isSite = el.dataset.kind === 'site';
               const r = isSite
                    ? { kind: 'site', siteKey: el.dataset.siteKey }
                    : { url: el.dataset.url || '' };
               slot.innerHTML = historyBadgeHtml(rowOpenCount(r), isSite);
          }
     }

     //  ---- Clear text for history input -------------------------------------

     // Recent / History clear text input
     const historyClearHandle = makeClearableInput({
          input: '#tab-history-bar',
          container: '#find-tabs-closed',
          // persistKey: 'find.history.query', // ❌ remove: Recent should NOT persist
     });

     //add now

     input.addEventListener('keydown', (e) => {
          if (e.key === 'Tab' && historyDropdownOpen) {
               closeHistoryDropdown({ clearQuery: true });
               // don't preventDefault — let focus move naturally
          }
     });
}
//----------------------------------------------------------------
//end find history search
//----------------------------------------------------------------

document.addEventListener(
     'pointerdown',
     (e) => {
          // Re-resolve elements each time to avoid stale refs
          const tabDropdown = getHistoryDropdownEl();

          // If click is inside dropdown OR inside the input, keep it open
          const withinDropdown = tabDropdown?.contains(e.target);
          const withinInput = tabInput?.contains(e.target);
          if (withinDropdown || withinInput) return;

          // Otherwise, close
     },
     true // capture
);

 

//----------------------------------------------------------------
// ✅ MISC UI HELPERS
//----------------------------------------------------------------
//(global scope)

// Shows the time ("3:07 PM") and the date on two lines ("Saturday" / "August 30, 2025").
function updateTimeAndDate() {
     const now = new Date();
     const clockEl = document.getElementById('clock');
     const dateEl = document.getElementById('date');

     if (clockEl && dateEl) {
          let hours = now.getHours();
          const minutes = String(now.getMinutes()).padStart(2, '0');
          const ampm = hours >= 12 ? 'PM' : 'AM';

          hours = hours % 12;
          hours = hours ? hours : 12; // 0 -> 12

          clockEl.textContent = `${hours}:${minutes} ${ampm}`;

          const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
          const full = now.toLocaleDateString(undefined, options); // e.g., "Saturday, August 30, 2025"
          const parts = full.split(', ');
          const weekday = parts.shift(); // "Saturday"
          const rest = parts.join(', '); // "August 30, 2025"

          // 👇 One change: use innerHTML to inject a 2-line layout inside #date
          dateEl.innerHTML = `<span class="day">${weekday}</span><span class="fulldate">${rest}</span>`;
     }
}

// When you come back to this tab, checks whether the current folder gained or lost
// bookmarks or folders (in another window, say) and redraws it if so.
// Title or address changes alone don't trigger a redraw.
async function setupVisibilityChangeWatcher() {
     document.addEventListener('visibilitychange', async () => {
          if (document.visibilityState !== 'visible' || !currentFolderId) return;

          const newTree = await chrome.bookmarks.getTree();
          const updatedTree = mapChromeTreeToFolderTree(newTree[0]);
          const updatedCurrent = findFolderInTree(updatedTree, currentFolderId);

          if (!updatedCurrent) return;

          // Optionally check if anything changed
          const newBookmarkCount = updatedCurrent.bookmarks.length;
          const newFolderCount = updatedCurrent.folders.length;

          if (
               newBookmarkCount !== currentFolder.bookmarks.length ||
               newFolderCount !== currentFolder.folders.length
          ) {
               bookmarksTree = updatedTree;
               await refreshCurrentFolderView(updatedCurrent);
          }
     });
}

//----------------------------------------------------------------
// MAIN ENTRY POINT
//----------------------------------------------------------------

//----------------------------------------------------------------
//BEGIN SEARCH ENGINE SELECTOR
// ---------------------------------------------------------------------
// Scoped initializer to avoid colliding with existing globals
// ---------------------------------------------------------------------
// all in one search engine function, with some dependencies

// Wires the top-bar web search: engine menu, saved engine and last query, Enter to search.
// The engine list itself lives in utils/searchEngines.js.
async function initSearchEnginesUI() {
     const btn = document.getElementById('engine-button');
     const menu = document.getElementById('engine-menu');
     const input = document.getElementById('web-search-input');
     const clearBtn = document.getElementById('web-search-clear');

     if (!btn || !menu || !input || !clearBtn) return;
     // Run once: onReady calls this and also queues a DOMContentLoaded call. When storage
     // answers quickly both run, every listener is wired twice, and the menu opens then shuts.
     if (initSearchEnginesUI.done) return;
     initSearchEnginesUI.done = true;

     const STORAGE_KEY = ENGINE_STORAGE_KEY;
     const QUERY_KEY = 'web.lastQuery';

     let currentKey = getEngine(null).key; // new-install default until storage is read

     // Shows the chosen engine as a small logo + ▾ on the button (no name), with a
     // "Searching with X" tooltip, and marks it as the selected row in the menu.
     const setLabel = (key) => {
          const meta = getEngine(key);
          const tip = `Searching with ${meta.tooltipName || meta.label}`;
          btn.replaceChildren();
          const icon = document.createElement('img');
          icon.className = 'engine-icon';
          icon.src = engineIconUrl(meta.key);
          icon.alt = '';
          const caret = document.createElement('span');
          caret.className = 'engine-caret';
          caret.textContent = '▾';
          btn.append(icon, caret);
          btn.title = tip;
          btn.setAttribute('aria-label', `${tip}. Choose search engine`);
          for (const item of menu.querySelectorAll('.engine-item')) {
               const on = item.dataset.engine === meta.key;
               item.classList.toggle('selected', on);
               item.setAttribute('aria-selected', String(on));
          }
     };

     // Builds the engine list (logo + full name) from the shared list; hides
     // "Browser default" where the browser has no search API.
     const renderMenu = () => {
          menu.innerHTML = '';
          for (const meta of availableEngines()) {
               const item = document.createElement('div');
               item.className = 'engine-item';
               item.setAttribute('role', 'option');
               item.dataset.engine = meta.key;
               const icon = document.createElement('img');
               icon.className = 'engine-icon';
               icon.src = engineIconUrl(meta.key);
               icon.alt = '';
               const name = document.createElement('span');
               name.textContent = meta.label;
               item.append(icon, name);
               menu.appendChild(item);
          }
     };

     // Opens the engine menu.
     const openMenu = () => {
          btn.setAttribute('aria-expanded', 'true');
          menu.classList.add('open');
     };
     // Closes the engine menu.
     const closeMenu = () => {
          btn.setAttribute('aria-expanded', 'false');
          menu.classList.remove('open');
     };

     // Shows the web search box's × only when there is text.
     const toggleClear = (v) => {
          clearBtn.style.display = v ? 'block' : 'none';
     };

     // --- Load current engine + last query ---
     try {
          currentKey = await loadEngineKey(); // also moves old Yahoo users to DuckDuckGo
          const got = await chrome.storage.local.get({ [QUERY_KEY]: '' });

          const q = got[QUERY_KEY];
          if (typeof q === 'string' && q.length > 0) {
               input.value = q; // restore only non-empty
          }
     } catch {
          currentKey = getEngine(null).key;
     }

     renderMenu();
     setLabel(currentKey);
     toggleClear(input.value);

     // --- Engine menu wiring ---
     btn.addEventListener('click', () => {
          const expanded = btn.getAttribute('aria-expanded') === 'true';
          expanded ? closeMenu() : openMenu();

          // Close bookmarks dropdown if open
          window.__closeBookmarkDropdown?.();
          window.__closeFolderDropdown?.();
          window.__closeTabsDropdown?.(); // uses Dropdowns.close() under the hood
          window.__closeAIModal?.(); //communicates with aipublic.js module
          window.__closeHistoryDropdown?.();
     });

     document.addEventListener('click', (e) => {
          if (btn.contains(e.target) || menu.contains(e.target)) return; // logo + caret are inside btn
          closeMenu();
     });

     menu.addEventListener('click', async (e) => {
          const item = e.target.closest('.engine-item');
          if (!item) return;
          const key = item.dataset.engine;
          currentKey = key;
          await chrome.storage.local.set({ [STORAGE_KEY]: currentKey }); //persist the search engine choice
          setLabel(currentKey);
          closeMenu();
     });

     // --- Input persistence + UX ---
     input.addEventListener('input', async (e) => {
          const v = e.target.value;
          toggleClear(v);

          try {
               if (v && v.trim().length > 0) {
                    await chrome.storage.local.set({ [QUERY_KEY]: v });
               } else {
                    await chrome.storage.local.remove(QUERY_KEY);
               }
          } catch {}
     });

     input.addEventListener('focus', () => input.select());

     input.addEventListener('keydown', async (e) => {
          if (e.key === 'Escape' && input.value) {
               input.value = '';
               toggleClear('');

               try {
                    await chrome.storage.local.remove(QUERY_KEY);
               } catch {}

               e.stopPropagation();
               e.preventDefault();
               return;
          }

          if (e.key !== 'Enter') return;

          const q = (input.value || '').trim();
          if (!q) return;

          await runWebSearch(currentKey, q);
          input.focus();
          input.select();
     });

     // --- Clear button (X) ---
     clearBtn.addEventListener('click', async () => {
          input.value = '';
          toggleClear('');
          try {
               await chrome.storage.local.remove(QUERY_KEY);
          } catch {}
          input.focus();
     });

     // Optional: expose selected engine
     window.selectedEngine = currentKey;

     window.__closeSearchEnginesMenu = closeMenu;
}
//----------------------------------------------------------------
//END Unified SEARCH ENGINE SELECTOR (and helper bridge)
//----------------------------------------------------------------

//----------------------------------------------------------------
// BEGIN HELP MENU (⚙ Settings ▾ -> Settings / Discover / How-To)
//----------------------------------------------------------------
// Builds the top-right ⚙ Settings ▾ dropdown (ids still say 'help') and wires its items.
// Order: Settings first (most used), then Discover, My Bookmark Use, then How-To.
function initHelpMenuUI() {
     const btn = document.getElementById('help-button');
     const menu = document.getElementById('help-menu');
     if (!btn || !menu) return;

     const ITEMS = [
          { key: 'settings', label: 'Settings' },
          { key: 'discover', label: 'Discover' },
          { key: 'history', label: 'My Bookmark Use' },
          { key: 'howto', label: 'How-To' },
     ];

     // Builds the four menu rows.
     const renderMenu = () => {
          menu.innerHTML = '';
          for (const it of ITEMS) {
               const item = document.createElement('div');
               item.className = 'engine-item'; // reuse existing styling
               item.dataset.action = it.key;
               item.textContent = it.label;
               menu.appendChild(item);
          }
     };

     // Opens the Settings menu.
     const openMenu = () => {
          btn.setAttribute('aria-expanded', 'true');
          menu.classList.add('open');
     };

     // Closes the Settings menu.
     const closeMenu = () => {
          btn.setAttribute('aria-expanded', 'false');
          menu.classList.remove('open');
     };

     renderMenu();
     closeMenu();

     btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();

          const expanded = btn.getAttribute('aria-expanded') === 'true';
          expanded ? closeMenu() : openMenu();

          // Close other dropdowns if open (same pattern you already use)
          window.__closeBookmarkDropdown?.();
          window.__closeFolderDropdown?.();
          window.__closeTabsDropdown?.();
          window.__closeAIModal?.();
          window.__closeHistoryDropdown?.();
          window.__closeSearchEnginesMenu?.(); // optional: if you decide to expose a closer
     });

     // Close on outside click
     document.addEventListener('click', (e) => {
          if (e.target === btn || menu.contains(e.target)) return;
          closeMenu();
     });

     // Close on Escape when menu is open
     document.addEventListener('keydown', (e) => {
          if (e.key !== 'Escape') return;
          if (btn.getAttribute('aria-expanded') !== 'true') return;
          closeMenu();
     });

     menu.addEventListener('click', async (e) => {
          const item = e.target.closest('.engine-item');
          if (!item) return;

          const action = item.dataset.action;
          closeMenu();

          try {
               if (action === 'howto') {
                    await openInCurrentTab('howto.html');
               } else if (action === 'settings') {
                    openSettingsPanel();
               } else if (action === 'history') {
                    updateDropdownAnchorVars?.(); // same frame/position as Discover
                    await openClickHistory();
               } else if (action === 'discover') {
                    if (!currentFolderId) {
                         showToast('Open a folder first to use Discover.');
                         return;
                    }
                    const localTitle =
                         window.currentFolder?.title ?? (await getFolderTitleSafe(currentFolderId));
                    updateDropdownAnchorVars?.();
                    await openPublicAIModal({
                         currentFolderId: String(currentFolderId),
                         folderTitle: localTitle,
                         mountId: 'ai-suggestions-dropdown',
                    });
               }
          } catch (err) {
               console.warn('[help menu] action failed', action, err);
          }
     });

     // Optional: expose closer (symmetry with other menus)
     window.__closeHelpMenu = closeMenu; // only if you want others to close it

     window.__closeHelpMenu?.();
}

// Loads one of Navmark's own pages (e.g. howto.html) in the current tab.
async function openInCurrentTab(filename) {
     const url = chrome.runtime.getURL(filename);
     const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
     if (!tab?.id) return;
     await chrome.tabs.update(tab.id, { url });
}


//----------------------------------------------------------------
// END HELP MENU
//----------------------------------------------------------------

// If no folder is chosen yet, picks the start folder and shows it.
async function ensureCurrentFolderInitialized() {
     if (currentFolderId) return; // already set by navigation
     const startId = await getDefaultFolderIdFromStorage();
     if (startId) {
          await setCurrentFolderById(startId);
     }
}

// Start folder id: last open folder (if resuming), saved default, else the Bookmarks Bar.
async function getDefaultFolderIdFromStorage() {
     const { defaultFolderId, resumeLastFolder, lastOpenFolderId } = await chrome.storage.local.get(
          {
               defaultFolderId: '',
               resumeLastFolder: true,
               lastOpenFolderId: '',
          }
     );

     // Bookmarks Bar by folder type (Chrome can have two; see utils/bookmarkRoots.js)
     const browserDefault = await findBookmarksBarId();
     return resumeLastFolder ? lastOpenFolderId || defaultFolderId || browserDefault : defaultFolderId || browserDefault;
}

// Goes to the folder with this id (does nothing if it's already showing): checks
// it exists, remembers it, and draws it. A missing folder falls back to the top level.
async function setCurrentFolderById(id) {

     const next = String(id);
     if (currentFolderId === next) return; // no-op if already selected
     // Validate it's a folder, but if not found (e.g. Firefox uses different IDs than Chrome),
     // still proceed — loadAndRenderFolderById falls back to the tree root gracefully.
     const node = await getFolderNodeById(next);
     if (!node) {
          console.warn('setCurrentFolderById: folder not found, falling back to root:', next);
     }
     currentFolderId = next;
     localStorage.setItem('currentFolderId', currentFolderId);
     await loadAndRenderFolderById(currentFolderId);
}

//----------------------------------------------------------------
// CONSTANTS & GLOBALS
// The bookmark ids of a folder in Navmark's saved order: saved ids that still
// exist, then any bookmarks not in the saved order, at the end.
async function getUserDefinedBookmarkOrder(folderId) {
     const folder = findFolderInTree(bookmarksTree, folderId);
     if (!folder) {
          console.warn('⚠️ Folder not found:', folderId);
          return [];
     }

     const bookmarkIds = folder.bookmarks.map((b) => b.id);
     const saved = await chrome.storage.local.get(`bookmarkUserOrder${folderId}`);
     const savedOrder = Array.isArray(saved[`bookmarkUserOrder${folderId}`])
          ? saved[`bookmarkUserOrder${folderId}`]
          : [];
     const filtered = savedOrder.filter((id) => bookmarkIds.includes(id));

     // Append any missing bookmarks at the end
     bookmarkIds.forEach((id) => {
          if (!filtered.includes(id)) filtered.push(id);
     });

     return filtered;
}

// Adds one bookmark id to a folder's saved order (at insertIndex, or the end),
// removing any earlier copy of it. Runs inside the order lock (utils/bookmarkOrder.js)
// so it takes turns with the background's update for the same new bookmark.
function upsertBookmarkUserOrder(folderId, id, insertIndex = null) {
     return withBookmarkOrderLock(() => upsertBookmarkUserOrderNow(folderId, id, insertIndex));
}

// The read, change and write for upsertBookmarkUserOrder; call only inside the lock.
async function upsertBookmarkUserOrderNow(folderId, id, insertIndex) {
     const fid = String(folderId);
     const key = `bookmarkUserOrder${fid}`;

     const res = await chrome.storage.local.get(key);
     let arr = Array.isArray(res[key]) ? res[key].slice() : [];

     // ✅ First time this folder gets an order: seed it from Chrome's current bookmark children
     if (arr.length === 0) {
          const kids = await chrome.bookmarks.getChildren(fid);
          arr = kids.filter((n) => !!n.url).map((n) => n.id);
     }

     // ensure no duplicates
     arr = arr.filter((x) => x !== id);

     // insert at requested position (start) or default to end
     if (Number.isInteger(insertIndex) && insertIndex >= 0 && insertIndex <= arr.length) {
          arr.splice(insertIndex, 0, id);
     } else {
          arr.push(id);
     }

     await chrome.storage.local.set({ [key]: arr });
}

// Tidies a folder's saved order: drops ids that are gone and adds missing
// bookmarks at the end (in Chrome's order). Does not change the order otherwise.
async function saveBookmarkOrderInFolder(folderId) {
     //find the target folder in my internal tree model
     //given folderId input, output
     const folder = findFolderInTree(bookmarksTree, folderId);
     if (!folder) {
          console.warn('⚠️ Folder not found for sanitation:', folderId);
          return;
     }

     //extract from local storage an array of the ids in this folder.
     //safe way to load from local storage without crashing if bad data
     const bookmarkIds = folder.bookmarks.map((b) => b.id);

     //read from local storage
     const saved = await chrome.storage.local.get(`bookmarkUserOrder${folderId}`);
     const savedOrder = Array.isArray(saved[`bookmarkUserOrder${folderId}`])
          ? saved[`bookmarkUserOrder${folderId}`]
          : [];

     // 🧼 Keep only bookmarks that still exist
     const cleaned = savedOrder.filter((id) => bookmarkIds.includes(id));

     // ➕ Add any missing ones (new or unsaved)
     // loop through bookmarkIds  in the chromebookmarks order
     bookmarkIds.forEach((id) => {
          if (!cleaned.includes(id)) cleaned.push(id);
     });

     // ✅ Save the updated list back to local storage
     await chrome.storage.local.set({ [`bookmarkUserOrder${folderId}`]: cleaned });

}
//end sanitize component of loadFolderOrder

// Opens Add New Bookmark prefilled with a title and URL (used by the Bookmark
// buttons in the Tabs and Recent dropdowns).
function openBookmarkSaveModal({ title = '', url = '', suggestedFolderId } = {}) {
     if (window.__bmReturn !== 'tabs' && window.__bmReturn !== 'history') {
          window.__bmReturn = 'none';
     }

     const defId = String(suggestedFolderId || currentFolderId || '1');

     return showBookmarkModal({
          mode: 'create',
          title,
          url,
          suggestedFolderId: defId,
     });
}

///////////////////////////////////////////

// Returns the folder that contains targetId in Navmark's folder tree, or null.
function findParentFolder(rootFolder, targetId) {
     if (!rootFolder || !rootFolder.folders) return null;

     for (const folder of rootFolder.folders) {
          if (folder.id === targetId) {
               return rootFolder;
          }
          const found = findParentFolder(folder, targetId);
          if (found) return found;
     }
     return null;
}

// Click outside add modal closes it
window.addEventListener('mousedown', function (e) {
     if (addBookmarkModal && addBookmarkModal.style.display !== 'none') {
          if (!addBookmarkModal.contains(e.target)) {
               addBookmarkModal.style.display = 'none';
               addBookmarkModal.style.transform = '';
          }
     }
});


//----------------------------------------------------------------
//GRID AND FOLDER CREATION
//----------------------------------------------------------------

// --- Restore custom background color on main page (CSP-compliant) ---
chrome.storage &&
     chrome.storage.local.get('customBgColor', ({ customBgColor }) => {
          if (customBgColor) document.body.style.background = customBgColor;
     });
// --- Listen for background color updates from options page ---
if (chrome.runtime && chrome.runtime.onMessage) {
     chrome.runtime.onMessage.addListener((message) => {
          if (message && message.type === 'updateBgColor' && message.color) {
               document.body.style.background = message.color;
          }
     });
}

//----------------------------------------------------------------
//  folder count functions
// Counts the folders in a Chrome bookmark tree node, including the node itself.
function countFoldersNode(node) {
     let count = node.children && node.url === undefined ? 1 : 0;
     if (node.children) for (const c of node.children) count += countFoldersNode(c);
     return count;
}

// Total number of bookmark folders (not counting the invisible root).
async function countAllFolders() {
     const [root] = await chrome.bookmarks.getTree();
     return Math.max(0, countFoldersNode(root) - 1); // exclude synthetic root
}

// Sets the Folders pill label to the total folder count, e.g. "Folders(12)".
async function updateFolderCountUI() {
     const total = await countAllFolders();

     // If we have an input, set its placeholder
     const input = document.getElementById('find-folders');
     if (input) input.placeholder = `Folders(${total})`;

}

// run on load and keep in sync with tree changes
document.addEventListener('DOMContentLoaded', () => {
     updateFolderCountUI();
     chrome.bookmarks.onCreated.addListener(updateFolderCountUI);
     chrome.bookmarks.onRemoved.addListener(updateFolderCountUI);
     chrome.bookmarks.onMoved.addListener(updateFolderCountUI);
     chrome.bookmarks.onChanged.addListener(updateFolderCountUI);
});

/////////end folder count functions

//----------------------------------------------------------------
// --- FOLDER SEARCH DROPDOWN LOGIC find folders ---
//----------------------------------------------------------------
// Sets up the Folders pill and dropdown: "Folders(n)" when closed, "Search folders"
// when open, every folder indented under its parent (A to Z) with its counts,
// filtered as you type, arrow keys and Enter to go to a folder.
async function findFolders() {
     const folderInput = document.getElementById('find-folders');
     const folderDropdown = document.getElementById('folder-search-dropdown');
     if (!folderInput || !folderDropdown) return;

     const OPEN_PH = 'Search folders'; // shown while the dropdown is open
     let savedClosedPH = /** @type {HTMLInputElement} */ (folderInput).placeholder || 'Folders';

     // one-time wiring guard
     if (folderInput.dataset.wiredFolders === '1') return;
     folderInput.dataset.wiredFolders = '1';

     const folderBody =
          ensureDropdownHeader(folderDropdown, 'Folders', closeFolderDropdown) || folderDropdown;

     const scrollContainer = folderDropdown.querySelector('.dropdown-body') || folderDropdown;

     // const folderHeader = folderDropdown.querySelector('.dropdown-header');

     // state
     let results = [];
     let selectedIndex = -1;
     let folderClearHandle; // <-- setup clear search string x handler

     let folderDropdownOpen = false; // track open state

     // Opens or closes the Folders dropdown (one dropdown at a time), swaps the
     // prompt, and takes or releases the page scroll lock.
     const setOpen = (isOpen) => {
          // keep the positioning logic
          updateDropdownAnchorVars();

          if (isOpen) {
               // going CLOSED -> OPEN
               if (!folderDropdownOpen) {
                    closeOtherDropdowns('folder-search-dropdown'); // one dropdown at a time
                    folderDropdownOpen = true;
                    folderDropdown.style.display = 'block';

                    savedClosedPH = /** @type {HTMLInputElement} */ (folderInput).placeholder || savedClosedPH;
                    folderInput.placeholder = OPEN_PH; // ✅
                    folderInput.classList.add('dropdown-open');

                    // 🔒 tell the global manager "one more dropdown is open"
                    window.__dropdownLockManager?.lock?.();
               }
          } else {
               // going OPEN -> CLOSED
               if (folderDropdownOpen) {
                    folderDropdownOpen = false;
                    folderDropdown.style.display = 'none';

                    folderInput.placeholder = savedClosedPH; // ✅
                    folderInput.classList.remove('dropdown-open'); // optional

                    // 🔓 tell the manager "one fewer dropdown is open"
                    window.__dropdownLockManager?.unlock?.();
               }
          }
     };

     // Builds the search tree (window.bookmarksTree) if needed.
     async function ensureBookmarksTreeGlobal() {
          if (window.bookmarksTree) return;
          const treeNodes = await chrome.bookmarks.getTree();
          window.bookmarksTree = mapChromeTreeToFolderTree(treeNodes[0]);
     }

     // Folders whose name has every typed word (any order, case ignored), best first:
     // name starts with the query, then a word starts with it, then contains it,
     // then all words in any order. No typo matching (plainWordsRank).
     function searchFolderTitles(query, all) {
          if (!query) return all;
          return filterByRank(all, (f) => plainWordsRank(query, f.title));
     }

     const INDENT_ARROW_ICON_HTML =
          '<img src="icons/arrow-right.svg" class="indent-icon" alt="" />';
     const INDENT_FOLDER_ICON =
          '<img src="icons/folder_open_24dp_B7B7B7_FILL0_wght400_GRAD0_opsz24.png" class="indent-icon" alt="" />';
     // Small folder and arrow icons that show how deep a folder sits.
     function indent(depth = 0) {
          const d = Math.max(0, depth | 0);
          if (!d) return ''; // top level: no icons
          return `<span class="indent-icons" aria-hidden="true">
          ${INDENT_FOLDER_ICON}          
          ${INDENT_ARROW_ICON_HTML.repeat(d)}
          ${INDENT_FOLDER_ICON}   
           </span>`;
     }

     // Draw the Folders dropdown rows (duplicated top folders get account/device labels).
     function renderFolder(results) {
          // 🔹 Clear only the scrolling/body area; leave header intact
          folderBody.innerHTML = '';

          if (!results.length) {
               const noRes = document.createElement('div');
               noRes.className = 'folder-search-result';
               noRes.textContent = 'No folders found';
               folderBody.appendChild(noRes);
               return;
          }

          results.forEach((f, i) => {
               const row = document.createElement('div');
               row.className = 'folder-search-result';

               if (i === selectedIndex) {
                    row.classList.add('selected');
               }

               row.innerHTML = `
               <span class="folder-search-title">
                    <span class="folder-indent"></span>
                    ${indent(f.depth)} &nbsp; ${escapeHtml(folderDisplayTitle(f.title, f.id))}
               </span>

               <span class="folder-search-stats">
                    <div>
                         ${f.bookmarkCount} bookmark${f.bookmarkCount === 1 ? '' : 's'}
                         &nbsp;/&nbsp;
                         ${f.folderCount} folder${f.folderCount === 1 ? '' : 's'}
                    </div>
               </span>
               `;

               row.addEventListener('mousedown', (e) => {
                    e.preventDefault();
                    refreshTreeAndShowFolderById(f.id);
                    setOpen(false);
                    folderInput.blur();
               });

               // 🔹 Append to BODY, not to folderDropdown
               folderBody.appendChild(row);
          });
     }

     // Highlights the row picked with the arrow keys.
     function updateFolderSelectionHighlight() {
          const rows = folderBody.querySelectorAll('.folder-search-result');
          rows.forEach((row, idx) => {
               row.classList.toggle('selected', idx === selectedIndex);
          });
     }

     // Scrolls the Folders list so the highlighted row stays in view.
     function ensureFolderSelectedVisible() {
          ensureSelectedVisible({
               container: scrollContainer, // the existing scroll container
               rowSelector: '.folder-search-result', // the folder row class
               selectedIndex, // the folder selected index
               bufferRows: 1, // one row buffer top & bottom
          });

          // Optional: keep the "snap to absolute top" behavior:
          if (selectedIndex === 0) {
               scrollContainer.scrollTop = 0;
          }
     }

     //end new

     // Rebuilds the folder list for the typed text, highlights the first row, and opens the dropdown.
     async function refreshAndOpen() {
          await ensureBookmarksTreeGlobal();
          const all = [];
          collectFolderTree(window.bookmarksTree, 0, [], all);
          results = searchFolderTitles(folderInput.value.trim(), all);

          // after results are computed:
          if (results.length > 0) {
               selectedIndex = 0;
          } else {
               selectedIndex = -1;
          }

          renderFolder(results);

          updateFolderSelectionHighlight();
          ensureFolderSelectedVisible();

          setOpen(true);
     }

     // Closes the Folders dropdown.
     function closeFolderDropdown() {
          setOpen(false);
     }

     // Lets other code (web search, Tab-key cycling) close the Folders dropdown.
     window.__closeFolderDropdown = () => {
          try {
               setOpen(false);
          } catch (_) {}
     };

     // listeners
     folderInput.addEventListener('focus', refreshAndOpen);

     folderInput.addEventListener('mousedown', async () => {
          if (folderDropdown.style.display !== 'block') await refreshAndOpen();
     });

     //folderInput.addEventListener('input', refreshAndOpen);
     folderInput.addEventListener('input', () => {
          if (window.__navmarkBooting) return;
          refreshAndOpen();
     });

     folderInput.addEventListener('keydown', (e) => {
          // 1) ESC: act like clicking the clear X
          if (e.key === 'Escape') {
               e.preventDefault();
               e.stopPropagation();
               e.stopImmediatePropagation?.();

               if (folderClearHandle && folderClearHandle.button) {
                    // Trigger the same behavior as the clear button
                    folderClearHandle.button.click();
               }
               // Keep focus on the input so user can immediately type again
               folderInput.focus();
               folderInput.select?.(); // optional: select any remaining text

               refreshAndOpen();
               return;
          }

          // From here on, only handle Up/Down/Enter
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter') {
               return;
          }

          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation?.();

          // If dropdown isn't visible or we have no rows, nothing to do
          if (!folderDropdownOpen || !results.length) return;

          if (e.key === 'ArrowDown') {
               // First time: go to first row
               if (selectedIndex < 0) {
                    selectedIndex = 0;
               } else if (selectedIndex < results.length - 1) {
                    // Move down, clamp at bottom (no wrap)
                    selectedIndex += 1;
               } else {
                    // At last item → stay there
                    selectedIndex = results.length - 1;
               }

               updateFolderSelectionHighlight();
               ensureFolderSelectedVisible();
          } else if (e.key === 'ArrowUp') {
               if (selectedIndex <= 0) {
                    selectedIndex = 0;
               } else {
                    selectedIndex -= 1;
               }

               updateFolderSelectionHighlight();
               ensureFolderSelectedVisible();
          } else if (e.key === 'Enter') {
               if (selectedIndex >= 0 && selectedIndex < results.length) {
                    refreshTreeAndShowFolderById(results[selectedIndex].id);
                    setOpen(false);
                    folderInput.blur();
               }
          }
     });

     // Folders
     folderClearHandle = await makeClearableInput({
          input: '#find-folders',
          container: '#find-folders-container',
          persistKey: 'find.folders.query',
     });

     folderInput.addEventListener('blur', (e) => {
          const next = e.relatedTarget; // where focus is going
          const container = document.querySelector('#find-folders-container');

          // If focus is moving to something inside the same container
          // (like the X button from makeClearableInput), don't treat
          // that as "leaving", so don't close the dropdown.
          if (next && container && container.contains(next)) {
               return;
          }

          // Otherwise, we're really leaving the control → close dropdown as before
          //setTimeout(() => setOpen(false), 120);

          setTimeout(() => {
               // ✅ If the browser window/app lost focus, do NOT close the dropdown.
               if (!document.hasFocus()) return;

               setOpen(false);
          }, 120);
     });
}

// A to Z compare for folder titles, with untitled folders last.
function folderTitleCmp(a, b) {
     const ta = (a?.title || '').trim();
     const tb = (b?.title || '').trim();

     const aEmpty = !ta;
     const bEmpty = !tb;
     if (aEmpty !== bEmpty) return aEmpty ? 1 : -1; // empty titles last

     return ta.localeCompare(tb, undefined, { numeric: true, sensitivity: 'base' });
}

// Flattens Navmark's folder tree into a list (each with depth, path and counts),
// A to Z at each level. The top level is listed as "Navmark".
function collectFolderTree(node, depth, pathArr, out) {
     if (!node) return;

     const title = node === window.bookmarksTree ? 'Navmark' : node.title || '(untitled)';

     out.push({
          id: node.id,
          title,
          depth,
          _folderPath: [...pathArr],
          folderCount: (node.folders || []).length,
          bookmarkCount: (node.bookmarks || []).length,
     });

     const kids = Array.isArray(node.folders) ? [...node.folders] : [];
     kids.sort(folderTitleCmp); // ✅ sort within this node

     for (const f of kids) {
          collectFolderTree(f, depth + 1, [...pathArr, title], out);
     }
}

// Finds the Tabs search box and dropdown once and keeps them in tabInput / tabDropdown.
function initTabDropdown() {
     if (tabInput && tabDropdown) return true; // already initialized
     tabInput = document.getElementById('tab-switcher-bar');
     tabDropdown = document.getElementById('tab-switcher-dropdown');
     return !!(tabInput && tabDropdown);
} // end bookmark a tab modal function

// keep the tab dropdown open while interacting with the tab-to-bookmark save modal
// keep the tab/history dropdown open while using the save modal
// keep the dropdown open while the modal is up

// BEGIN 5) Wire the single delegated listener on  results container

// Wires the Bookmark buttons in a dropdown's rows (mouse and Enter/Space) to open
// Add New Bookmark with that row's title and URL. Note: the Tabs and Recent code
// also wire these buttons, so the pop-up can open twice (see the cleanup notes).
function setupSaveDelegates(containerId, { closeDropdown } = {}) {
     const root = document.getElementById(containerId);
     if (!root || root.__saveDelegated) return;
     root.__saveDelegated = true;

     // Opens Add New Bookmark for the row that holds this button.
     const activate = (btn) => {
          const row = btn.closest('.tab-search-result');
          if (!row) return;
          const title =
               row.dataset.title ||
               row.querySelector('.tab-search-title')?.textContent?.trim() ||
               '';
          const url =
               row.dataset.url || row.querySelector('.tab-search-url')?.textContent?.trim() || '';
          if (!url) return;

          // Optional: close the dropdown before opening modal
          if (typeof closeDropdown === 'function') closeDropdown();

          openTabToBookmarkModal({ title, url });
     };

     // Mouse / touch
     root.addEventListener(
          'pointerdown',
          (e) => {
               const t = e.target?.nodeType === Node.TEXT_NODE ? e.target.parentElement : e.target;
               const saveBtn = t?.closest('.tab-to-bookmark-save');
               if (!saveBtn) return;
               e.preventDefault();
               e.stopPropagation();
               activate(saveBtn);
          },
          true
     ); // capture

     // Keyboard (Enter / Space)
     root.addEventListener(
          'keydown',
          (e) => {
               const btn = e.target?.closest('.tab-to-bookmark-save');
               if (!btn) return;
               if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    activate(btn);
               }
          },
          true
     );
}

// The element dropdowns line up under: the breadcrumb bar (with fallbacks).
function getDropdownAnchor() {
     return (
          document.getElementById('breadcrumb') || // ← change to actual breadcrumb id
          document.getElementById('tab-switcher-bar') || // fallback: tabs search input
          document.getElementById('find-folders') || // another fallback if we like null
          document.getElementById('bookmark-search-input') ||
          null
     );
}

// Stores the anchor's position in CSS variables (--breadcrumb-left, -top,
// -bottom, -width) and how much room is left below it (--dropdown-max-h).
// The dropdown CSS uses these to place every dropdown under the breadcrumb.
// horizontalOnly: update just left and width (used on resize, so an open
// dropdown doesn't jump to wherever the scrolled breadcrumb is now).
function updateDropdownAnchorVars(anchorEl = getDropdownAnchor(), { horizontalOnly = false } = {}) {
     if (!anchorEl) return;
     const r = anchorEl.getBoundingClientRect();
     const root = document.documentElement;

     // Viewport coords for position: fixed
     root.style.setProperty('--breadcrumb-left', r.left + 'px');
     root.style.setProperty('--breadcrumb-width', r.width + 'px');
     if (horizontalOnly) return;
     root.style.setProperty('--breadcrumb_top', r.top + 'px'); // if used anywhere
     root.style.setProperty('--breadcrumb-top', r.top + 'px'); // (keep  current name)
     root.style.setProperty('--breadcrumb-bottom', r.bottom + 'px');

     // How much space is left below the anchor inside the viewport
     const belowSpace = Math.max(160, window.innerHeight - (r.top - 2) - 50);
     root.style.setProperty('--dropdown-max-h', belowSpace + 'px');
}

//----------------------------------------------------------------
// Web Search (Top Bar)
//----------------------------------------------------------------

// Keeps a press on the search-engine button from reaching the page-wide
// "click outside closes menus" code; the engine menu itself is in utils/searchEngines.js.
document.getElementById('engine-button')?.addEventListener('pointerdown', (e) => {
     e.preventDefault();
     e.stopPropagation(); // IMPORTANT: don't let the outside-closer run yet
});

// Stores the breadcrumb's position in CSS variables for the dropdowns, on load and
// resize. Overlaps with updateDropdownAnchorVars above. Skipped while a dropdown
// is open, so an open dropdown never jumps to the scrolled breadcrumb's position.
function updateDropdownPositionVars() {
     const root = document.documentElement;
     const breadcrumb = document.getElementById('breadcrumb');

     if (!breadcrumb || anyDropdownOpen()) return;

     const bcRect = breadcrumb.getBoundingClientRect();

     root.style.setProperty('--breadcrumb-top', `${bcRect.top}px`);
     root.style.setProperty('--breadcrumb-left', `${bcRect.left}px`);
     root.style.setProperty('--breadcrumb-width', `${bcRect.width}px`);
}

// keep clicks within any dropdown from bubbling to the outside closer
document.querySelectorAll('.dropdown-panel').forEach((p) => {
     p.addEventListener('pointerdown', (e) => e.stopPropagation());
});


// Optional: the dropdown/modal container could be created here instead,
// but aipublic.js renders into <body> to mirror other dropdowns.

//------------------------------------------------------
//-- General alart modal
//------------------------------------------------------
// Shows a plain-text message in the Navmark dialog (replaces the browser's alert box).
function nmNotice(text, title = 'Navmark') {
     return navmarkAlert({ title, messageText: String(text) });
}

// Shows the Navmark dialog with only an OK button. `message` may contain HTML;
// `messageText` is shown as plain text.
async function navmarkAlert({ title = 'Notice', message = '', messageText = '', okText = 'OK' } = {}) {
     return navmarkConfirm({
          title,
          message,
          messageText,
          okText,
          cancelText: '', //  hide cancel when empty
          okDanger: false,
          hideCancel: true, // new option
     });
}

window.navmarkAlert = navmarkAlert;

//------------------------------------------------------
//-- General multi close modal bookmarks or folder or tabs
//------------------------------------------------------
// Shows the shared Navmark confirm dialog; resolves true for OK, false for
// Cancel, Esc or a click on the backdrop. messageHtml/message are HTML,
// messageText is plain text. safeDefault puts focus on Cancel (for deletes).
export function navmarkConfirm({
     title = 'Confirm',
     messageHtml = '',
     messageText = '',
     message = '',
     okText = 'OK',
     cancelText = 'Cancel',
     okDanger = false,
     showCannotBeUndone = false,
     hideCancel = false, // ✅ important
     safeDefault = false, // true: Cancel gets focus and Enter does NOT confirm (for permanent deletes)
} = {}) {
     const modal = document.getElementById('nm-confirm-modal');
     const titleEl = document.getElementById('nm-confirm-title');
     const msgEl = document.getElementById('nm-confirm-message');
     const cancelBtn = document.getElementById('nm-confirm-cancel');
     const okBtn = document.getElementById('nm-confirm-ok');

     if (!modal || !titleEl || !msgEl || !cancelBtn || !okBtn) {
          return Promise.resolve(
               confirm(messageText || stripHtml(message || messageHtml) || title)
          );
     }

     titleEl.textContent = title;

     // ✅ one message path
     if (messageHtml) msgEl.innerHTML = messageHtml;
     else if (message) msgEl.innerHTML = message;
     else msgEl.textContent = messageText;
     msgEl.style.whiteSpace = !messageHtml && !message && messageText ? 'pre-line' : ''; // keep line breaks in plain text

     // optional "cannot be undone"
     const existing = msgEl.querySelector('.nm-undo-note');
     if (existing) existing.remove();
     if (showCannotBeUndone) {
          const note = document.createElement('div');
          note.className = 'nm-undo-note';
          note.textContent = 'This cannot be undone.';
          note.style.marginTop = '8px';
          note.style.fontWeight = '800';
          note.style.color = 'var(--nm-red)';
          msgEl.appendChild(note);
     }

     okBtn.textContent = okText;
     cancelBtn.textContent = cancelText;

     modal.classList.toggle('danger', !!okDanger);
     modal.classList.toggle('notice', !!hideCancel); // plain notice: calm frame, blue OK (no red alarm look)

     // ✅ alert mode
     cancelBtn.style.display = hideCancel ? 'none' : '';

     modal.style.display = 'flex';
     const card = modal.querySelector('.modal-card');
     placeConfirmCard(card, cancelBtn, okBtn);
     (safeDefault ? cancelBtn : okBtn).focus();

     return new Promise((resolve) => {
          let done = false;

          // Hides the dialog, removes its listeners and resolves the promise once.
          const cleanup = (result) => {
               if (done) return;
               done = true;
               modal.style.display = 'none';
               cancelBtn.style.display = ''; // reset for next time
               if (card) card.removeAttribute('style'); // back to centered for next time
               document.removeEventListener('keydown', onKeyDown);
               modal.removeEventListener('pointerdown', onBackdrop);
               okBtn.removeEventListener('click', onOk);
               cancelBtn.removeEventListener('click', onCancel);
               resolve(result);
          };

          // OK clicked.
          const onOk = () => cleanup(true);
          // Cancel clicked.
          const onCancel = () => cleanup(false);

          // A click on the dark backdrop (outside the dialog) counts as Cancel.
          const onBackdrop = (e) => {
               if (e.target === modal) cleanup(false);
          };

          // Esc cancels; Enter confirms unless safeDefault is set.
          const onKeyDown = (e) => {
               if (e.key === 'Escape') cleanup(false);
               if (e.key === 'Enter' && !safeDefault) cleanup(true);
          };

          okBtn.addEventListener('click', onOk, { once: true });
          if (!hideCancel) cancelBtn.addEventListener('click', onCancel, { once: true });

          modal.addEventListener('pointerdown', onBackdrop);
          document.addEventListener('keydown', onKeyDown);
     });
}

// Where the last mouse or touch press happened (viewport px), so a confirm
// dialog can keep its buttons away from it: a double-click on a Delete button
// must never land its second click on "Yes, Delete".
let lastPressPoint = null;
document.addEventListener(
     'pointerdown',
     (e) => {
          lastPressPoint = { x: e.clientX, y: e.clientY };
     },
     true
);

// Positions the confirm card. Over an open Bookmark or Folder Manager it sits
// at the top of the manager, just under the manager's title, far from the
// manager's Delete buttons. Then, at any window size, if Yes or Cancel would
// be under (or within 40px of) the last press, the card moves up or down
// until they are clear of it.
function placeConfirmCard(card, ...buttons) {
     if (!card) return;
     const manager = [...document.querySelectorAll('.bookmark-main-modal')].find((m) => m.offsetParent);
     const title = manager?.querySelector('.tab-to-bookmark-modal-title');
     const pin = (top, left) =>
          Object.assign(card.style, { position: 'fixed', top: `${top}px`, left: `${left}px`, margin: '0' });
     let r = card.getBoundingClientRect();
     if (title) {
          const m = manager.getBoundingClientRect();
          pin(title.getBoundingClientRect().bottom + 8, m.left + (m.width - r.width) / 2);
          r = card.getBoundingClientRect();
     }
     const p = lastPressPoint;
     if (!p) return;
     const GAP = 40;
     const near = (b) => {
          const br = b.getBoundingClientRect();
          return b.offsetParent && p.x > br.left - GAP && p.x < br.right + GAP && p.y > br.top - GAP && p.y < br.bottom + GAP;
     };
     if (!buttons.some(near)) return;
     // Buttons sit at the card's bottom: either end the card above the press,
     // or start it below the press, whichever fits the window (above first).
     const above = p.y - GAP - r.height;
     const below = p.y + GAP;
     const top = above >= 8 ? above : Math.min(below, window.innerHeight - r.height - 8);
     pin(top, r.left);
}

// Turns HTML into plain text (used for the browser-confirm fallback).
function stripHtml(html) {
     const tmp = document.createElement('div');
     tmp.innerHTML = html || '';
     return tmp.textContent || '';
}

window.navmarkConfirm = navmarkConfirm;

window.selectedEngine = window.selectedEngine || 'google';
Object.defineProperty(window, 'selectedEngine', {
     get: () => window.__engineKey ?? 'google',
     set: (k) => {
          window.__engineKey = k || 'google';
     },
});

// Hides or shows the clock (body class hide-clock).
function applyClockVisibility(hidden) {
     document.body.classList.toggle('hide-clock', !!hidden);
}

// Applies the saved "hide clock" setting and follows changes from Settings.
async function initClockVisibility() {
     if (document.readyState === 'loading') {
          await new Promise((r) =>
               document.addEventListener('DOMContentLoaded', r, { once: true })
          );
     }

     chrome.storage.sync.get({ [KEY_HIDE_CLOCK]: false }, (res) => {
          applyClockVisibility(res[KEY_HIDE_CLOCK]);
     });

     chrome.storage.onChanged.addListener((changes, area) => {
          if (area === 'sync' && changes[KEY_HIDE_CLOCK]) {
               applyClockVisibility(changes[KEY_HIDE_CLOCK].newValue);
          }
     });

     chrome.runtime.onMessage.addListener((msg) => {
          if (msg?.type === 'HIDE_CLOCK_CHANGED') {
               applyClockVisibility(!!msg.value);
          }
     });
}
//date time clock end
//----------------------------------------------------------------

//----------------------------------------------------------------
//neighbor-folder dots (sibling nav) visibility
//----------------------------------------------------------------
// Show or hide the dots + arrows row under the breadcrumb.
// Hidden = display:none on the host, so the grid moves up with no gap.
function applyFolderDotsVisibility(hidden) {
     document.body.classList.toggle('hide-folder-dots', !!hidden);
}

// Read the saved setting once, then follow changes from the settings panel.
function initFolderDotsVisibility() {
     chrome.storage.sync.get({ [KEY_HIDE_FOLDER_DOTS]: false }, (res) => {
          applyFolderDotsVisibility(res[KEY_HIDE_FOLDER_DOTS]);
     });

     chrome.storage.onChanged.addListener((changes, area) => {
          if (area === 'sync' && changes[KEY_HIDE_FOLDER_DOTS]) {
               applyFolderDotsVisibility(changes[KEY_HIDE_FOLDER_DOTS].newValue);
          }
     });

     chrome.runtime.onMessage.addListener((msg) => {
          if (msg?.type === 'HIDE_FOLDER_DOTS_CHANGED') {
               applyFolderDotsVisibility(!!msg.value);
          }
     });
}
//neighbor-folder dots end
//----------------------------------------------------------------

//----------------------------------------------------------------
//react to grid changes via storage listner
//----------------------------------------------------------------
// 'auto' for empty or auto values, otherwise the number as a string ('auto' if invalid).
function normalizeGridColumns(v) {
     if (v === 'auto' || v === 'auto-fit' || v == null) return 'auto';
     const n = parseInt(v, 10);
     return Number.isFinite(n) && n > 0 ? String(n) : 'auto';
}

chrome.storage.onChanged.addListener((changes, area) => {
     if (area !== 'sync' || !changes.gridColumns) return;
     const next = normalizeGridColumns(changes.gridColumns.newValue);
     applyGridColumns(next);
});
//----------------------------------------------------------------

// ===== One dropdown open at a time =====
// Every search dropdown (Bookmarks, Folders, Tabs, Recent) is listed here with
// the function that closes it. Each dropdown's open code calls
// closeOtherDropdowns(itsOwnId) first, so opening one always closes the rest.
// A new dropdown (for example a folder quick-list) only needs one line here
// plus a closeOtherDropdowns() call in its open code.
// (A function, not a const, so it works even if a dropdown opens while the page is still loading.)
function exclusiveDropdowns() {
     return {
          'bookmark-search-dropdown': () => window.__closeBookmarkDropdown?.(),
          'folder-search-dropdown': () => window.__closeFolderDropdown?.(),
          'tab-switcher-dropdown': () => window.__closeTabsDropdown?.(),
          'tab-history-dropdown': () => window.__closeHistoryDropdown?.(),
          [FOLDER_LIST_PANEL_ID]: () => closeFolderList(),
     };
}

// True if this dropdown panel is currently displayed.
function isDropdownPanelShowing(panelId) {
     const el = document.getElementById(panelId);
     return !!el && getComputedStyle(el).display !== 'none';
}

// Closes every listed dropdown except keepPanelId. Each dropdown calls this when
// it opens, which is how "one dropdown at a time" works.
function closeOtherDropdowns(keepPanelId) {
     for (const [panelId, close] of Object.entries(exclusiveDropdowns())) {
          if (panelId === keepPanelId) continue;
          if (!isDropdownPanelShowing(panelId)) continue; // closing a closed one can have side effects
          try {
               close();
          } catch (err) {
               console.warn('[dropdowns] could not close', panelId, err);
          }
     }
}

// Closes all search dropdowns (used while Tab-cycling between search boxes).
function closeAllSearchDropdowns() {
     closeOtherDropdowns(null);
}

// The search box that owns an element inside a top-bar control (or null).
function findInputOwning(el) {
     const ctl = el?.closest?.('.ctl');
     return ctl?.querySelector('input[data-cycle="find-input"]') || null;
}

// Makes Tab / Shift+Tab move between the four search boxes (Bookmarks, Folders,
// Tabs, Recent) from anywhere in their dropdowns, closing the open dropdown.
// One document-level handler for the whole top bar.
function installFindInputsTabCycle() {
     if (installFindInputsTabCycle._bound) return;
     installFindInputsTabCycle._bound = true;

     // After the X closes a dropdown, focus is on nothing. Remember which search box
     // it belonged to, so the next Tab continues from there.
     document.addEventListener('focusin', (e) => {
          if (e.target !== document.body) window.__navmarkLastDismissedInput = null;
     });

     document.addEventListener(
          'keydown',
          (e) => {
               // Only Tab / Shift+Tab (no Ctrl/Alt/Meta)
               if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return;
               if (window.modalOpen) return; // let dialogs handle their own Tab

               const active = document.activeElement;
               let from = findInputOwning(active);
               if (!from && (!active || active === document.body)) {
                    from = window.__navmarkLastDismissedInput || null;
               }
               if (!from) return; // focus is somewhere else on the page: normal Tab

               const inputs = Array.from(
                    document.querySelectorAll('input[data-cycle="find-input"]')
               ).filter((el) => el.offsetParent !== null); // skip hidden ones
               const index = inputs.indexOf(from);
               if (index < 0 || !inputs.length) return;

               e.preventDefault();
               e.stopPropagation();
               window.__navmarkLastDismissedInput = null;

               // tell the rest of the UI "this focus is from tab-cycling"
               window.__navmarkTabCycling = true;

               const dir = e.shiftKey ? -1 : +1;
               const nextInput = inputs[(index + dir + inputs.length) % inputs.length];

               closeAllSearchDropdowns();
               if (active && active !== document.body && active !== nextInput) active.blur?.();

               nextInput.focus();
               nextInput.select?.();

               // clear the flag on next tick (after focus/blur chain settles)
               setTimeout(() => {
                    window.__navmarkTabCycling = false;
               }, 0);
          },
          true
     );
}

// Marks the bookmark search index stale whenever bookmarks change anywhere
// (created, removed, renamed, moved, reordered or imported). Runs once.
function setupBookmarkEventSync() {
     if (setupBookmarkEventSync._bound) return;
     setupBookmarkEventSync._bound = true;

     // Marks the search index stale.
     const mark = () => markBookmarksDirty();

     chrome.bookmarks.onCreated.addListener((_id, _node) => mark());
     chrome.bookmarks.onRemoved.addListener((_id, _info) => mark());
     chrome.bookmarks.onChanged.addListener((_id, _changeInfo) => mark());
     chrome.bookmarks.onMoved.addListener((_id, _moveInfo) => mark());
     // (optional) if we care about reorder/import:
     chrome.bookmarks.onChildrenReordered?.addListener?.((_id, _info) => mark());
     chrome.bookmarks.onImportEnded?.addListener?.(() => mark());
}

const __folderTitleCache = new Map();

// A folder's title by id (cached), "Navmark" for the root, "Untitled" if it can't be read.
async function getFolderTitleSafe(id) {
     const fid = String(id ?? '0');
     if (fid === '0') return 'Navmark'; // our root label
     if (__folderTitleCache.has(fid)) return __folderTitleCache.get(fid);
     try {
          const [node] = await chrome.bookmarks.get(fid);
          const t = node?.title || 'Untitled';
          __folderTitleCache.set(fid, t);
          return t;
     } catch {
          return 'Untitled';
     }
}

// The browser's own New Tab page, used when "Use Navmark on new tabs" is off.
// Chrome: chrome://new-tab-page/ (Google box and shortcut tiles). Not chrome://newtab,
// which would just hand the tab back to Navmark. Edge: its own new tab content.
// Firefox doesn't let extensions open its about: pages, so it keeps google.com.
function browserNewTabUrl() {
     const ua = navigator.userAgent;
     if (/\bEdg\//.test(ua)) return 'https://ntp.msn.com/edge/ntp';
     if (/Firefox\//.test(ua)) return 'https://www.google.com/';
     return 'chrome://new-tab-page/';
}

// Used when "Use Navmark on new tabs" is off: sends this tab to the browser's
// own New Tab page (above), so turning Navmark off feels like it's really off.
function restoreDefaultNewTabPage() {
     const url = browserNewTabUrl();
     try {
          chrome.tabs.getCurrent((tab) => {
               if (chrome.runtime.lastError || !tab) {
                    window.location.href = url; // fallback: navigate this page itself
                    return;
               }
               chrome.tabs.update(tab.id, { url });
          });
     } catch (e) {
          window.location.href = url;
     }
}

debug('[debug] PFB helpers exported');

// Boot step 3: wires up the whole page (dropdowns, search, clock, settings,
// drag and drop, menus), then draws the start folder. Called once by loadConfigThenBoot.
// Several settings are wired here more than once (logs #9, #10, #11; see the cleanup notes).
async function onReady() {
     if (DEV) console.log('[boot] onReady');

     //clean up history search string on restart
     chrome.storage?.local?.remove?.('find.history.query');

     window.__navmarkBooting = true;


     //prepare for clearing selected bookmarks with background click
     bindBackgroundClickToClearSelection();

     // Call this early in UI bootstrap (e.g., inside onReady())
     initClockVisibility();
     initFolderDotsVisibility();

     // Measure the breadcrumb for the dropdown positions once layout settles
     // (this used to run inside the old Pro check).
     requestAnimationFrame(updateDropdownPositionVars);

     initSearchEnginesUI();
     initDropdownAnchoring();
     ui = collectUIElements();

     // 🔧 Load and apply background & theme
     loadBackgroundTheme(); // Load background image/color from storage
     applyStoredTheme(); // Apply saved theme (light, dark)

     // 📩 Message router
     setupMessageRouterHandlers(); // Respond to runtime messages (theme, settings)

     setupGridLayout(); // Apply stored grid layout

     setupBookmarkEventSync(); //prepare to update bookmark dropdown on change

     //setup the clock
     updateTimeAndDate();
     setInterval(updateTimeAndDate, 60 * 1000);

     //HOVERCARD - get user pref for hovercard affordance visibility - default true - display it
     initHovercardPref();
     initFolderHovercardPref();

     await setupVisibilityChangeWatcher();

     findTabs();
     findHistorySearch();
     findBookmarks();
     findFolders();
     setupSaveDelegates('tab-switcher-dropdown');
     setupSaveDelegates('tab-history-dropdown', { closeDropdown: closeHistoryDropdown });
     initTabDropdown();

     //update dropdown position relative to top
     updateDropdownPositionVars();
     window.addEventListener('resize', updateDropdownPositionVars);

     document.addEventListener('click', function (e) {
          if (
               addFolderCardModal &&
               !addFolderCardModal.contains(e.target) &&
               !e.target.closest?.('.add-folder-ghost')
          ) {
               addFolderCardModal.remove();
               addFolderCardModal = null;
          }
     });

     attachGlobalEventHandlers(ui);
     initialFolderRender(ui, findBookmarks);

     // Reads the saved grid columns and applies them (one of several places that do this, log #11).
     function updateGridColumnsFromStorage() {
          chrome.storage.sync.get('gridColumns').then((result) => {
               const cols = result.gridColumns || 'auto-fit';
               applyGridColumns(cols);
          });
     }
     updateGridColumnsFromStorage();

     chrome.storage.onChanged.addListener((changes, area) => {
          if (area === 'sync' && changes.gridColumns) {
               const newValue = changes.gridColumns.newValue || 'auto-fit';
               applyGridColumns(newValue);
          }
     });

     // 🧲 Bookmark Grid drag & drop
     const bookmarkGrid = ui.bookmarkGrid;
     if (bookmarkGrid && !bookmarkGrid.__dragDropAttached) {
          bookmarkGrid.__dragDropAttached = true;
          bookmarkGrid.addEventListener('dragover', (e) => {
               e.preventDefault();
               bookmarkGrid.classList.add('drag-over');
          });
          bookmarkGrid.addEventListener('dragleave', () => {
               bookmarkGrid.classList.remove('drag-over');
          });
          bindGridGapDrops(bookmarkGrid);
     }


     let lastFolderSnapshot = '';
     let lastBookmarkSnapshot = '';

     document.addEventListener('visibilitychange', async () => {
          if (document.visibilityState !== 'visible' || !currentFolderId) return;


          try {
               const treeNodes = await chrome.bookmarks.getTree();
               const updatedTree = mapChromeTreeToFolderTree(treeNodes[0]);
               const updatedCurrent = findFolderInTree(updatedTree, currentFolderId);

               if (!updatedCurrent) {
                    console.warn('⚠️ Folder missing on visibility — falling back to top');
                    bookmarksTree = updatedTree;
                    await refreshCurrentFolderView(updatedTree);
                    return;
               }

               // Create snapshot strings
               const folderSnapshot = updatedCurrent.folders
                    .map((f) => `${f.id}:${f.title}:${f.index}`)
                    .sort()
                    .join('|');

               const bookmarkSnapshot = updatedCurrent.bookmarks
                    .map((b) => `${b.id}:${b.title}:${b.index}`)
                    .sort()
                    .join('|');

               const foldersChanged = folderSnapshot !== lastFolderSnapshot;
               const bookmarksChanged = bookmarkSnapshot !== lastBookmarkSnapshot;

               if (foldersChanged || bookmarksChanged) {
                    

                    bookmarksTree = updatedTree;
                    lastFolderSnapshot = folderSnapshot;
                    lastBookmarkSnapshot = bookmarkSnapshot;
                    await refreshCurrentFolderView(updatedCurrent);
               } else {
                    
               }
          } catch (err) {
               
          }
     });

     // 2) Ensure a real folder id before wiring AI
     await ensureCurrentFolderInitialized(); // <— new (defined below)

     // Apply at startup
     (async function initGridColumnsFromStorage() {
          try {
               const { gridColumns } = await chrome.storage.sync.get('gridColumns');
               const value = normalizeGridColumns(gridColumns);
               applyGridColumns(value);
          } catch (e) {
               console.debug('[grid] init read failed', e);
               applyGridColumns('auto');
          }
     })();

     // enable tab key cycling between data fields
     installFindInputsTabCycle();

     //get help menu ready
     initHelpMenuUI();

     setTimeout(() => {
          window.__navmarkBooting = false;

          // Hard close everything once after boot settles
          closeAllSearchDropdowns();
     }, 0);
}
//end onReady

// Boot step 2: reads the saved settings (with defaults), applies clock, dots and
// theme right away to avoid a flash, then calls onReady.
function loadConfigThenBoot() {
     chrome.storage.sync.get(UI_DEFAULTS, (cfg) => {
          document.body.classList.toggle('hide-clock', !!cfg.hideClock);
          document.body.classList.toggle('hide-folder-dots', !!cfg.hideFolderDots);
          applyTheme?.(cfg.theme);
          onReady();
     });
}

// Boot step 1: if the user turned off "Use Navmark on new tabs" and this isn't an
// explicit open from the toolbar pop-up, leave Navmark; otherwise boot.
function guardNewTabThenBoot() {
     // Check if this index.html load was an explicit open (e.g., from popup)
     const params = new URLSearchParams(window.location.search);
     const hasExplicitSource = params.has('source'); // e.g. ?source=popup

     chrome.storage.sync.get(DEFAULT_SETTINGS, (items) => {
          const useNavmarkOnNewTab = !!items[KEY_USE_NAVMARK_ON_NEW_TAB];

          // Only redirect away if:
          //  - the user has turned OFF Navmark-for-new-tabs, AND
          //  - this load is NOT an explicit "Open Navmark" from the popup
          if (!useNavmarkOnNewTab && !hasExplicitSource) {
               restoreDefaultNewTabPage();
               return;
          }

          // Otherwise, proceed with normal startup
          loadConfigThenBoot();
     });
}

//start sequence 1
if (document.readyState === 'loading') {
     document.addEventListener('DOMContentLoaded', guardNewTabThenBoot);
} else {
     guardNewTabThenBoot();
}

// Navmark by Applied Information Design -
// Our goal is to help people be organized and be happy
// https://appliedinformationdesign.com
