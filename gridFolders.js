// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// gridFolders.js
// Folders in the bookmark grid (roadmap features 3 and 4).
//
// Setting "folderPlacement" (chrome.storage.sync):
//   'below' (default) → folders only in the "Subfolders of …" section, as before
//   'grid'            → folders only in the bookmark grid, in the user's order
//   'both'            → in the grid and in the section below
// The top "Navmark" level always shows folders below: it holds no bookmarks.
//
// HOW FOLDER POSITIONS ARE SAVED
// Bookmark order stays exactly where it always was (bookmarkUserOrder<folderId>),
// and all the existing code that reads and repairs it is untouched. Folder
// positions live in a second list, gridOrder<folderId>, which holds bookmark AND
// folder ids in grid order. When the grid is drawn, each folder goes right after
// the bookmark that came before it in gridOrder (its "anchor"), so a folder keeps
// its place even if bookmarks are added, removed or reordered elsewhere.
// Folders that have no saved position yet go at the end, A to Z. That is also
// where they appear the first time someone turns on "in grid": no bookmark moves.

export const PLACEMENT_KEY = 'folderPlacement';
export const PLACEMENTS = ['below', 'grid', 'both'];

let deps = null;
let placement = 'below';
let arrangeToken = 0;

/**
 * @param {Object} d
 * @param {()=>{id:string}|null} d.getCurrentFolder   folder whose page is showing
 * @param {(id:string)=>boolean} d.isTopLevel          the "Navmark" root
 * @param {(folder)=>HTMLElement} d.renderFolderCard
 * @param {(folderId:string, order:string[])=>Promise} d.saveBookmarkOrder
 * @param {(folderId:string, order:string[])=>Promise} d.reflowGrid
 * @param {()=>void} d.rerender                        redraw the current folder page
 */
export function initGridFolders(d) {
     deps = d;
     chrome.storage.sync.get({ [PLACEMENT_KEY]: 'below' }, (res) => {
          placement = normalize(res[PLACEMENT_KEY]);
     });
     chrome.storage.onChanged.addListener((changes, area) => {
          if (area !== 'sync' || !changes[PLACEMENT_KEY]) return;
          placement = normalize(changes[PLACEMENT_KEY].newValue);
          deps.rerender();
     });
}

// Turns a saved value into a valid placement ('below' if unknown).
function normalize(v) {
     return PLACEMENTS.includes(v) ? v : 'below';
}

// The current placement setting. (Not used by other files at the moment.)
export function getFolderPlacement() {
     return placement;
}

/** Async version for first render, before the startup read has come back. */
export async function loadFolderPlacement() {
     const res = await chrome.storage.sync.get({ [PLACEMENT_KEY]: 'below' });
     placement = normalize(res[PLACEMENT_KEY]);
     return placement;
}

/** Are folders shown in the grid on the page that's showing now? */
export function foldersInGrid() {
     const cur = deps?.getCurrentFolder();
     if (!cur || deps.isTopLevel(String(cur.id))) return false;
     return placement === 'grid' || placement === 'both';
}

/** Is the lower "Subfolders of …" section shown on this page? */
export function foldersBelow() {
     const cur = deps?.getCurrentFolder();
     if (!cur || deps.isTopLevel(String(cur.id))) return true;
     return placement === 'below' || placement === 'both';
}

// The bookmark grid element.
const grid = () => document.getElementById('bookmark-grid');

/**
 * Put folder cards into the bookmark grid at their saved positions.
 * Call after anything redraws the bookmark cards. Bookmark cards already in
 * the grid are kept as they are (their order is the bookmark order).
 */
export async function arrangeGridFolders() {
     const g = grid();
     if (!g || !deps) return;
     const token = ++arrangeToken;

     if (!foldersInGrid()) {
          g.querySelectorAll(':scope > .grid-folder').forEach((el) => el.remove());
          return;
     }

     const folderId = String(deps.getCurrentFolder().id);

     // Live from Chrome, so a folder just added or moved here is included.
     let subtree;
     try {
          [subtree] = await chrome.bookmarks.getSubTree(folderId);
     } catch {
          return;
     }
     const folders = (subtree?.children || [])
          .filter((n) => !n.url)
          .map((n) => ({
               id: String(n.id),
               title: n.title,
               bookmarkCount: (n.children || []).filter((c) => c.url).length,
               folderCount: (n.children || []).filter((c) => !c.url).length,
          }));

     const key = `gridOrder${folderId}`;
     const saved = (await chrome.storage.local.get(key))[key];
     if (token !== arrangeToken || String(deps.getCurrentFolder()?.id) !== folderId) return;

     const bookmarkCards = [...g.querySelectorAll(':scope > .bookmark-card[data-bookmark-id]')];
     const bookmarkIds = bookmarkCards.map((el) => String(el.dataset.bookmarkId));
     const order = computeGridOrder(bookmarkIds, folders, Array.isArray(saved) ? saved : []);

     // Rebuild the grid in that order: existing bookmark cards, fresh folder cards.
     const byId = new Map(bookmarkCards.map((el) => [String(el.dataset.bookmarkId), el]));
     const folderById = new Map(folders.map((f) => [f.id, f]));
     g.querySelectorAll(':scope > .grid-folder').forEach((el) => el.remove());
     const addCard = g.querySelector(':scope > .add-refresh-bookmark');

     const frag = document.createDocumentFragment();
     for (const id of order) {
          if (byId.has(id)) frag.appendChild(byId.get(id));
          else if (folderById.has(id)) frag.appendChild(deps.renderFolderCard(folderById.get(id)));
     }
     if (addCard) g.insertBefore(frag, addCard);
     else g.appendChild(frag);

     if (!sameList(order, saved)) await chrome.storage.local.set({ [key]: order });
}

/**
 * Pure: the grid order for bookmarks (already in their own order) and folders,
 * given the last saved grid order. See the note at the top of this file.
 */
export function computeGridOrder(bookmarkIds, folders, saved) {
     const bookmarkSet = new Set(bookmarkIds);
     const folderSet = new Set(folders.map((f) => f.id));

     // Each saved folder's anchor = the nearest bookmark before it that still exists.
     const anchored = new Map(); // anchor bookmark id (or '' for "first") → [folder ids]
     const placed = new Set();
     let anchor = '';
     for (const raw of saved) {
          const id = String(raw);
          if (bookmarkSet.has(id)) anchor = id;
          else if (folderSet.has(id) && !placed.has(id)) {
               placed.add(id);
               if (!anchored.has(anchor)) anchored.set(anchor, []);
               anchored.get(anchor).push(id);
          }
     }

     const order = [...(anchored.get('') || [])];
     for (const b of bookmarkIds) {
          order.push(b);
          if (anchored.has(b)) order.push(...anchored.get(b));
     }

     // Folders with no saved position: at the end, A to Z.
     const unplaced = folders
          .filter((f) => !placed.has(f.id))
          .sort((a, b) => (a.title || '').localeCompare(b.title || ''));
     order.push(...unplaced.map((f) => f.id));
     return order;
}

/**
 * Move a bookmark or folder within the grid and save both orders.
 *   where = 'at'     → take the target's place (same rule as bookmark-on-bookmark drags)
 *         = 'before' / 'after' → just before / after the target
 * Returns true if it handled the move.
 */
export async function moveInGrid(draggedId, targetId, where = 'at') {
     const g = grid();
     if (!g || !foldersInGrid()) return false;
     draggedId = String(draggedId);
     targetId = String(targetId);
     if (draggedId === targetId) return true;

     const ids = [...g.querySelectorAll(':scope > .bookmark-card[data-bookmark-id], :scope > .grid-folder[data-folder-id]')].map(
          (el) => String(el.dataset.bookmarkId || el.dataset.folderId)
     );
     const from = ids.indexOf(draggedId);
     const targetIndex = ids.indexOf(targetId);
     if (from < 0 || targetIndex < 0) return false;

     ids.splice(from, 1);
     let to;
     if (where === 'at') to = targetIndex; // index before removal, like reorderBookmarks
     else {
          const t = ids.indexOf(targetId);
          to = where === 'after' ? t + 1 : t;
     }
     ids.splice(to, 0, draggedId);

     const folderId = String(deps.getCurrentFolder().id);
     const folderIds = new Set(
          [...g.querySelectorAll(':scope > .grid-folder[data-folder-id]')].map((el) => String(el.dataset.folderId))
     );
     const bookmarkOrder = ids.filter((id) => !folderIds.has(id));

     await chrome.storage.local.set({ [`gridOrder${folderId}`]: ids });
     // Same shape the existing reorder code saves: bookmarks, then folder ids.
     await deps.saveBookmarkOrder(folderId, [...bookmarkOrder, ...folderIds]);
     await deps.reflowGrid(folderId, [...bookmarkOrder, ...folderIds]); // calls arrangeGridFolders()
     return true;
}

/**
 * Move a group of selected items (bookmarks, or bookmarks and folders) to one
 * spot in the grid, keeping their order, and save both orders.
 *   where = 'before' / 'after' → just before / after targetId (an item not in the group)
 * Folders can only be placed this way when they are in the grid; with folders
 * below (A to Z), only bookmarks are moved (the caller keeps folders out).
 * Returns true if it handled the move.
 */
export async function moveGroup(groupIds, targetId, where = 'before') {
     const g = grid();
     if (!g || !deps?.getCurrentFolder()) return false;
     const inGridMode = foldersInGrid();
     const group = new Set(groupIds.map(String));
     targetId = String(targetId);
     if (group.has(targetId)) return true; // dropped on itself: nothing to do

     const sel = inGridMode ? ITEM_SELECTOR : ':scope > .bookmark-card[data-bookmark-id]';
     const all = [...g.querySelectorAll(sel)].map(itemId);
     const moving = all.filter((id) => group.has(id)); // grid order, not click order
     const rest = all.filter((id) => !group.has(id));
     const t = rest.indexOf(targetId);
     if (!moving.length || t < 0) return false;
     rest.splice(where === 'after' ? t + 1 : t, 0, ...moving);
     if (sameList(rest, all)) return true;

     const folderId = String(deps.getCurrentFolder().id);
     const folderIds = inGridMode
          ? [...g.querySelectorAll(':scope > .grid-folder[data-folder-id]')].map((el) => String(el.dataset.folderId))
          : (deps.getCurrentFolder().folders || []).map((f) => String(f.id));
     const folderSet = new Set(folderIds);
     const bookmarkOrder = rest.filter((id) => !folderSet.has(id));

     if (inGridMode) await chrome.storage.local.set({ [`gridOrder${folderId}`]: rest });
     // Same shape the existing reorder code saves: bookmarks, then folder ids.
     await deps.saveBookmarkOrder(folderId, [...bookmarkOrder, ...folderIds]);
     await deps.reflowGrid(folderId, [...bookmarkOrder, ...folderIds]);
     return true;
}

/** Which part of a grid folder card the pointer is over during a drag. */
export function dropZone(card, clientX) {
     const r = card.getBoundingClientRect();
     const x = (clientX - r.left) / (r.width || 1);
     if (x < 0.25) return 'before';
     if (x > 0.75) return 'after';
     return 'inside';
}

// ---------------------------------------------------------------------------
// "Place between" gap line
// The space between two grid items is ONE drop spot, whatever side of it the
// pointer is on: the empty gap itself, the outer quarter of any folder card
// next to it, and the nearer half of any bookmark card next to it. One line is drawn, centered in that gap, and stays put
// while the pointer crosses it. At the start or end of a row the line sits
// just outside the first or last item.
// ---------------------------------------------------------------------------

const ITEM_SELECTOR = ':scope > .bookmark-card[data-bookmark-id], :scope > .grid-folder[data-folder-id]';
let gapLine = null;

/** Id of a grid item element (bookmark or folder). */
function itemId(el) {
     return String(el.dataset.bookmarkId || el.dataset.folderId);
}

/**
 * Find the "place between" spot under the pointer, or null when the pointer is
 * on the middle of a folder card ("drop inside") or off the grid items.
 * Over a bookmark card: left half = before it, right half = after it.
 * movingId = the item being dragged. A spot that would leave it where it
 * already is comes back with noop: true (draw nothing, drop does nothing).
 * Returns { targetId, where: 'before'|'after', x, top, bottom, noop }.
 */
export function findGridGap(clientX, clientY, movingId) {
     const g = grid();
     if (!g) return null;
     const items = [...g.querySelectorAll(ITEM_SELECTOR)].map((el) => ({ el, r: el.getBoundingClientRect() }));
     if (!items.length) return null;
     // Only for items already in this grid (not a folder dragged in from elsewhere).
     if (movingId && !items.some((it) => itemId(it.el) === String(movingId))) return null;

     // The row under the pointer, or the nearest row when between rows.
     const rowKey = (r) => Math.round(r.top);
     const rows = new Map();
     for (const it of items) {
          const k = rowKey(it.r);
          if (!rows.has(k)) rows.set(k, []);
          rows.get(k).push(it);
     }
     let row = null;
     let best = Infinity;
     for (const list of rows.values()) {
          const r = list[0].r;
          const d = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
          if (d < best) {
               best = d;
               row = list;
          }
     }
     row.sort((a, b) => a.r.left - b.r.left);

     // prev / next = the items on either side of the gap the pointer is in.
     let prev = null;
     let next = null;
     const over = row.find((it) => clientX >= it.r.left && clientX <= it.r.right);
     if (over) {
          const zone = over.el.classList.contains('grid-folder')
               ? dropZone(over.el, clientX)
               : clientX < (over.r.left + over.r.right) / 2 // bookmark: halves
                 ? 'before'
                 : 'after';
          if (zone === 'inside') return null;
          const i = row.indexOf(over);
          prev = zone === 'after' ? over : row[i - 1] || null;
          next = zone === 'before' ? over : row[i + 1] || null;
     } else {
          prev = [...row].reverse().find((it) => it.r.right <= clientX) || null;
          next = row.find((it) => it.r.left >= clientX) || null;
     }
     if (!prev && !next) return null;

     const margin = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--card-margin')) || 4;
     const spot = prev
          ? { targetId: itemId(prev.el), where: 'after' }
          : { targetId: itemId(next.el), where: 'before' };
     const noop = !!movingId && wouldNotMove(g, String(movingId), spot);

     const x = prev && next ? (prev.r.right + next.r.left) / 2 : prev ? prev.r.right + margin : next.r.left - margin;
     const ref = (prev || next).r;
     return { ...spot, noop, x, top: ref.top + ref.height * 0.1, bottom: ref.bottom - ref.height * 0.1 };
}

/** True when dropping movingId at spot would leave it where it already is. */
function wouldNotMove(g, movingId, spot) {
     const ids = [...g.querySelectorAll(ITEM_SELECTOR)].map(itemId);
     const from = ids.indexOf(movingId);
     if (from < 0) return false;
     const t = ids.indexOf(spot.targetId);
     return spot.targetId === movingId || (spot.where === 'after' ? t + 1 === from : t - 1 === from);
}

/** Draw the single gap line at a spot from findGridGap, or hide it (null or no-op). */
export function showGapLine(gap) {
     if (!gap || gap.noop) {
          if (gapLine) gapLine.hidden = true;
          return;
     }
     if (!gapLine) {
          gapLine = document.createElement('div');
          gapLine.className = 'grid-gap-line';
          document.body.appendChild(gapLine);
     }
     gapLine.hidden = false;
     gapLine.style.left = `${gap.x - 2}px`;
     gapLine.style.top = `${gap.top}px`;
     gapLine.style.height = `${gap.bottom - gap.top}px`;
}

// True if list b holds the same ids as list a, in the same order.
function sameList(a, b) {
     return Array.isArray(b) && a.length === b.length && a.every((v, i) => v === String(b[i]));
}
