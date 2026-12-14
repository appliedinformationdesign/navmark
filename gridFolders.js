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
 * @param {(folder)=>HTMLElement} d.renderGridFolderCard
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

function normalize(v) {
     return PLACEMENTS.includes(v) ? v : 'below';
}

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
          else if (folderById.has(id)) frag.appendChild(deps.renderGridFolderCard(folderById.get(id)));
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

/** Which part of a grid folder card the pointer is over during a drag. */
export function dropZone(card, clientX) {
     const r = card.getBoundingClientRect();
     const x = (clientX - r.left) / (r.width || 1);
     if (x < 0.25) return 'before';
     if (x > 0.75) return 'after';
     return 'inside';
}

function sameList(a, b) {
     return Array.isArray(b) && a.length === b.length && a.every((v, i) => v === String(b[i]));
}
