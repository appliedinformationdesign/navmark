// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// folderList.js
// Folder quick list: clicking a folder card pops up a list of what is inside,
// like a folder on Chrome's bookmarks bar.
//
//   click a folder card      → list opens under the card
//   click the same card / X  → list closes (so do Esc, clicking elsewhere,
//                              scrolling the page, resizing the window)
//   click a bookmark row     → opens it (same as clicking its card); list closes
//   middle-click a row       → opens it, list stays open
//   click a subfolder row    → goes to that folder's page
//   "Open folder" (top row)  → goes to this folder's page
//   ▲ ▼ ⏎                    → move and open from the keyboard
//
// The list grows out of its folder card when it opens (about 180 ms) and
// shrinks back faster when it closes (about 110 ms). No animation for users
// whose system asks for reduced motion.
//
// Bookmarks are listed in the user's saved Navmark order, then subfolders A to Z,
// which is the same order the folder's own page shows them in.
//
// index.js owns everything else (opening URLs, navigating, icons, the shared
// dropdown header) and passes those helpers in through initFolderList().

export const FOLDER_LIST_PANEL_ID = 'folder-list-popup';

let deps = null;
let panel = null;
let anchorCard = null;
let openFolderId = null;
let selected = -1;
let openToken = 0;
let closingAnim = null;

// ----- open / close animation -----
const OPEN_MS = 180;
const CLOSE_MS = 110;
const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');

// True if the list may animate (the user hasn't asked for reduced motion).
function motionAllowed() {
     return !reduceMotion?.matches && typeof panel?.animate === 'function';
}

// Grows the list out from the folder card (180 ms), when motion is allowed.
function animateOpen() {
     if (!motionAllowed()) return;
     panel.animate(
          [
               { opacity: 0, transform: 'scale(0.85)' },
               { opacity: 1, transform: 'scale(1)' },
          ],
          { duration: OPEN_MS, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' }
     );
}

/** Shrink back toward the card, then hide. Hides at once if motion is off. */
function animateCloseThenHide() {
     // Hides the panel once the close animation ends, unless the list reopened meanwhile.
     const hide = () => {
          closingAnim = null;
          // Only hide if nothing reopened the list meanwhile.
          if (!openFolderId) panel.style.display = 'none';
     };
     if (!motionAllowed()) {
          hide();
          return;
     }
     panel.style.pointerEvents = 'none'; // a closing list takes no clicks
     closingAnim = panel.animate(
          [
               { opacity: 1, transform: 'scale(1)' },
               { opacity: 0, transform: 'scale(0.92)' },
          ],
          { duration: CLOSE_MS, easing: 'ease-in' }
     );
     closingAnim.onfinish = hide;
     // An interrupted close animation just forgets itself.
     closingAnim.oncancel = () => {
          closingAnim = null;
     };
}

// Stops any open or close animation right away.
function stopAnimations() {
     panel?.getAnimations?.().forEach((a) => a.cancel());
     closingAnim = null;
}

/**
 * @param {Object} d
 * @param {(url:string, id?:string)=>Promise<void>} d.openUrl  open a bookmark (new tab); id lets index.js count the open
 * @param {(folderId:string)=>void}    d.goToFolder          show a folder's page
 * @param {(keepId:string)=>void}      d.closeOtherDropdowns one-dropdown-at-a-time rule
 * @param {Function}                   d.ensureDropdownHeader shared header + X + body
 * @param {(img:HTMLImageElement, b:{id,title,url})=>void} d.setBookmarkIcon
 * @param {(title:string, id?:string)=>string} d.displayTitle root folder display names (id adds account/device label)
 */
export function initFolderList(d) {
     deps = d;
}

// True while the list is showing for some folder.
export function isFolderListOpen() {
     return !!panel && panel.style.display !== 'none' && !!openFolderId;
}

/** Click handler entry point: open the list for this card, or close it if it's already open. */
export function toggleFolderList(card, folder) {
     if (isFolderListOpen() && openFolderId === String(folder.id)) {
          closeFolderList();
          return;
     }
     openFolderList(card, folder);
}

// Closes the list: cancels any list still loading, unmarks the card, removes the
// page-wide closers and shrinks the panel away.
export function closeFolderList() {
     if (!panel || !openFolderId) return;
     openToken++; // cancel any list still loading
     anchorCard?.classList.remove('folder-list-open');
     anchorCard = null;
     openFolderId = null;
     selected = -1;
     removeGlobalClosers();
     animateCloseThenHide();
}

// Opens the list under (or above) a folder card: closes other dropdowns, loads the
// folder's contents live from Chrome (bookmarks in Navmark's saved order, then
// subfolders), draws an "Open folder" row and one row per item, and positions it.
// A token drops the result if another list was opened while this one loaded.
async function openFolderList(card, folder) {
     if (!deps) return;
     deps.closeOtherDropdowns(FOLDER_LIST_PANEL_ID);
     if (openFolderId) closeFolderList();

     ensurePanel();
     stopAnimations(); // a list that is still shrinking away stops at once
     panel.style.pointerEvents = '';
     const token = ++openToken;

     anchorCard = card;
     openFolderId = String(folder.id);
     card.classList.add('folder-list-open');

     deps.ensureDropdownHeader(panel, deps.displayTitle(folder.title || 'Folder', folder.id), () =>
          closeFolderList()
     );
     // This list has no search box, so Tab doesn't apply: show only the keys that do.
     const hints = panel.querySelector('.dropdown-key-hints');
     if (hints) {
          hints.innerHTML = `
          <span class="keycap keycap-arrow">▲</span>
          <span class="keycap keycap-arrow">▼</span>
          <span class="keycap keycap-enter">⏎</span>
          <span class="keycap">Esc</span>`;
     }

     const body = panel.querySelector('.dropdown-body');
     body.replaceChildren();
     selected = -1;

     panel.style.display = 'flex';
     position();
     animateOpen();
     addGlobalClosers();

     const { bookmarks, folders } = await loadContents(openFolderId);
     if (token !== openToken) return; // closed or switched while loading

     body.appendChild(makeRow({
          kind: 'open-folder',
          label: 'Open folder',
          tooltip: 'Go to this folder’s page',
          onActivate: () => go(openFolderId),
     }));

     if (!bookmarks.length && !folders.length) {
          const empty = document.createElement('div');
          empty.className = 'folder-list-empty';
          empty.textContent = '(empty)';
          body.appendChild(empty);
     }

     for (const b of bookmarks) {
          body.appendChild(makeRow({
               kind: 'bookmark',
               label: b.title || b.url,
               tooltip: b.title ? `${b.title}\n${b.url}` : b.url,
               bookmark: b,
               // Clicking a bookmark row closes the list and opens the bookmark.
               onActivate: () => {
                    closeFolderList();
                    deps.openUrl(b.url, b.id);
               },
               onMiddle: () => deps.openUrl(b.url, b.id),
          }));
     }

     for (const f of folders) {
          body.appendChild(makeRow({
               kind: 'folder',
               label: deps.displayTitle(f.title || 'Untitled', f.id),
               tooltip: 'Go to this folder',
               onActivate: () => go(f.id),
          }));
     }

     position(); // height is known now
     panel.focus({ preventScroll: true });
}

// Closes the list and goes to a folder's page.
function go(folderId) {
     closeFolderList();
     deps.goToFolder(String(folderId));
}

// Live from Chrome, so the list is right even if the page hasn't re-rendered.
async function loadContents(folderId) {
     let children = [];
     try {
          children = await chrome.bookmarks.getChildren(folderId);
     } catch (err) {
          console.warn('[folderList] could not read folder', folderId, err);
     }

     const bms = children.filter((n) => n.url);
     const folders = children
          .filter((n) => !n.url)
          .sort((a, b) => (a.title || '').localeCompare(b.title || ''));

     // Saved Navmark order first, then anything not in it yet in Chrome's order
     // (same rule as getUserDefinedBookmarkOrder in index.js).
     const key = `bookmarkUserOrder${folderId}`;
     const saved = (await chrome.storage.local.get(key))[key];
     const byId = new Map(bms.map((b) => [String(b.id), b]));
     const ordered = [];
     if (Array.isArray(saved)) {
          for (const id of saved) {
               const b = byId.get(String(id));
               if (b) {
                    ordered.push(b);
                    byId.delete(String(id));
               }
          }
     }
     ordered.push(...byId.values());

     return { bookmarks: ordered, folders };
}

// Builds one row (icon and label). Click runs onActivate; for bookmarks a
// middle-click opens it and keeps the list open. Hovering highlights the row.
function makeRow({ kind, label, tooltip, bookmark, onActivate, onMiddle }) {
     const row = document.createElement('div');
     row.className = `folder-list-row folder-list-${kind}`;
     row.setAttribute('role', 'menuitem');
     row.title = tooltip || '';

     const icon = document.createElement(kind === 'bookmark' ? 'img' : 'span');
     icon.className = 'folder-list-icon';
     if (kind === 'bookmark') {
          icon.alt = '';
          icon.draggable = false;
          deps.setBookmarkIcon(icon, bookmark);
     } else {
          icon.setAttribute('aria-hidden', 'true');
          icon.textContent = kind === 'open-folder' ? '↗' : '';
     }

     const text = document.createElement('span');
     text.className = 'folder-list-label';
     text.textContent = label;

     row.append(icon, text);
     row.__activate = onActivate;

     row.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          onActivate();
     });
     if (onMiddle) {
          row.addEventListener('auxclick', (e) => {
               if (e.button !== 1) return;
               e.preventDefault();
               onMiddle();
          });
          // stop the middle-button autoscroll cursor
          row.addEventListener('mousedown', (e) => {
               if (e.button === 1) e.preventDefault();
          });
     }
     row.addEventListener('mousemove', () => select(rows().indexOf(row), false));
     return row;
}

// All rows in the list.
function rows() {
     return panel ? [...panel.querySelectorAll('.folder-list-row')] : [];
}

// Highlights row index (kept in range) and scrolls it into view if asked.
function select(index, scroll = true) {
     const list = rows();
     if (!list.length) return;
     selected = Math.max(0, Math.min(index, list.length - 1));
     list.forEach((r, i) => r.classList.toggle('selected', i === selected));
     if (scroll) list[selected].scrollIntoView({ block: 'nearest' });
}

// Creates the list panel once, with arrow-key and Enter handling and a wheel
// guard so scrolling inside it doesn't scroll the page.
function ensurePanel() {
     if (panel) return;
     panel = document.createElement('div');
     panel.id = FOLDER_LIST_PANEL_ID;
     panel.className = 'dropdown-panel folder-list-panel';
     panel.setAttribute('role', 'menu');
     panel.tabIndex = -1;
     panel.style.display = 'none';
     document.body.appendChild(panel);

     panel.addEventListener('keydown', (e) => {
          if (e.key === 'ArrowDown') {
               e.preventDefault();
               select(selected + 1);
          } else if (e.key === 'ArrowUp') {
               e.preventDefault();
               select(selected < 0 ? 0 : selected - 1);
          } else if (e.key === 'Enter') {
               const row = rows()[selected];
               if (row) {
                    e.preventDefault();
                    row.__activate();
               }
          }
          // Esc is handled by the page's Esc router in index.js
     });

     // Scrolling inside the list must not scroll (and so close) the page.
     panel.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
}

// Under the card, left edges lined up. Flips above the card when there's more
// room there, and stays inside the window.
function position() {
     if (!panel || !anchorCard) return;
     const r = anchorCard.getBoundingClientRect();
     const gap = 6;
     const margin = 8;
     const vw = document.documentElement.clientWidth;
     const vh = window.innerHeight;

     const below = vh - r.bottom - gap - margin;
     const above = r.top - gap - margin;
     const placeAbove = below < 220 && above > below;
     const room = Math.max(120, placeAbove ? above : below);
     // (minus a little for the panel border)
     panel.style.setProperty('--folder-list-max-h', `${Math.min(room - 6, vh * 0.7)}px`);

     const width = panel.offsetWidth || 416;
     const left = Math.max(margin, Math.min(r.left, vw - width - margin));
     panel.style.left = `${left}px`;

     // Grow from the card: horizontally from the card's middle, vertically
     // from the edge that touches the card.
     const originX = Math.max(0, Math.min(width, r.left + r.width / 2 - left));
     panel.style.transformOrigin = `${originX}px ${placeAbove ? '100%' : '0'}`;

     if (placeAbove) {
          panel.style.top = '';
          panel.style.bottom = `${vh - r.top + gap}px`;
     } else {
          panel.style.bottom = '';
          panel.style.top = `${r.bottom + gap}px`;
     }
}

// ----- closing on outside click / scroll / resize -----

// A press outside the list (and outside its own card) closes it.
function onPointerDownOutside(e) {
     if (!isFolderListOpen()) return;
     const path = e.composedPath ? e.composedPath() : [];
     if (path.includes(panel)) return;
     // The card's own click toggles the list; let it.
     if (anchorCard && path.includes(anchorCard)) return;
     closeFolderList();
}

// Scrolling the page (not the list) closes it.
function onPageScroll(e) {
     if (panel && e.target instanceof Node && panel.contains(e.target)) return;
     closeFolderList();
}

// Resizing the window closes it.
function onResize() {
     closeFolderList();
}

// Turns on the page-wide closers while the list is open.
function addGlobalClosers() {
     document.addEventListener('pointerdown', onPointerDownOutside, true);
     window.addEventListener('scroll', onPageScroll, true);
     window.addEventListener('resize', onResize);
}

// Turns the page-wide closers off.
function removeGlobalClosers() {
     document.removeEventListener('pointerdown', onPointerDownOutside, true);
     window.removeEventListener('scroll', onPageScroll, true);
     window.removeEventListener('resize', onResize);
}
