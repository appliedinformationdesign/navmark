// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// folderManager.js
// The Folder Manager pop-up: right-click a folder card to open it. Modeled on
// the Bookmark Manager (same frame, same button styles, css/buttons.css and
// css/dialogs.css):
//   Folder name (cursor placed there)  → Save and Close (Enter does the same)
//   Open This Folder, Delete This Folder…→ delete asks first (showFolderDeleteModal)
//   Export the Bookmarks in This Folder
//   Move This Folder to… [folder list]  → its own subfolders can't be picked
//     ("Move N Selected Folders to…" when it is selected with other folders)
//   footer: where it is, and what it holds
// Esc, or a click outside, closes without saving.
// Top-level folders (Bookmarks Bar, Other Bookmarks) can't be renamed, moved or
// deleted: their manager shows only Open, Export and the counts.

let deps = null;

/**
 * Gives the Folder Manager the page helpers it needs from index.js.
 * @param {Object} d
 * @param {()=>void} d.beforeOpen                     hide hover pop-ups etc.
 * @param {(modalEl:HTMLElement)=>void} d.closeModal  closes the pop-up and its backdrop
 * @param {(id:string)=>boolean} d.isTopLevel         Bookmarks Bar, Other Bookmarks…
 * @param {(title:string,id:string)=>string} d.displayTitle
 * @param {(id:string)=>string} d.parentName          name of the folder that holds it
 * @param {(id:string)=>void} d.goToFolder            show a folder's page
 * @param {()=>void} d.rerender                       redraw the current folder page
 * @param {(folder)=>Promise<boolean>} d.confirmDelete asks, deletes; true if deleted
 * @param {(folder)=>void} d.exportFolder             shows the export pop-up
 * @param {(select:HTMLSelectElement,opts)=>Promise} d.fillFolderSelect
 * @param {(folderId:string, targetId:string)=>Promise} d.moveFolder
 * @param {(folderIds:string[], targetId:string)=>Promise} d.moveFolders  several selected folders
 * @param {()=>Promise<string[]>} d.selectedFolderIds  selected folders on this page
 * @param {(s:string)=>string} d.escapeHtml
 */
export function initFolderManager(d) {
     deps = d;
}

// "1 bookmark", "2 bookmarks": number plus word, with an s unless it is 1.
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// The footer sentence: what the folder holds.
function contentsSentence(nb, nf) {
     if (nb + nf === 0) return 'This folder is empty.';
     const parts = [];
     if (nb) parts.push(`<b>${plural(nb, 'bookmark')}</b>`);
     if (nf) parts.push(`<b>${plural(nf, 'folder')}</b>`);
     return `This folder contains ${parts.join(' and ')}.`;
}

// Builds the Folder Manager body. Top-level folders get no rename, move or delete.
function renderFolderManagerHtml(folder, { topLevel, name, parentName }) {
     const esc = deps.escapeHtml;
     const nb = folder.bookmarkCount || 0;
     const nf = folder.folderCount || 0;
     const nameField = topLevel
          ? `<div class="fm-name-fixed">${esc(name)}</div>
             <div class="bm-usage-off">Top-level folders can't be renamed, moved or deleted.</div>`
          : `<textarea id="folder-manager-title" class="bm-input bm-textarea" rows="2">${esc(name)}</textarea>`;
     return `
  <div class="bookmark-modal-body bm-manage fm-manage">
    <div class="bm-field">
      <div class="tab-to-bookmark-modal-title">Folder Manager</div>
      <div id="folder-manager-multi" class="fm-multi" hidden></div>
    </div>

    <div class="bm-field">
      <label class="bm-label" for="folder-manager-title">Folder name:</label>
      ${nameField}
    </div>

    ${topLevel ? '' : '<button id="folder-manager-save" class="bm-btn bm-btn-primary bm-btn-block">Save and Close</button>'}

    ${
         topLevel
              ? '<button id="folder-manager-open" class="bm-btn bm-btn-open bm-btn-block">Open This Folder</button>'
              : `<div class="bm-row-two">
      <button id="folder-manager-open" class="bm-btn bm-btn-open">Open This Folder</button>
      <button id="folder-manager-delete" class="bm-btn bm-btn-danger">Delete This Folder…</button>
    </div>`
    }

    <button id="folder-manager-export" class="bm-btn bm-btn-block btn-export">
      Export the Bookmarks in This Folder (to plain text)
    </button>

    ${
         topLevel
              ? ''
              : `<div class="bm-row-two bm-move-row">
      <button id="folder-manager-move-btn" class="bm-btn bm-btn-primary" disabled title="Pick a destination folder first">
        Move This Folder to…
      </button>
      <select id="folder-manager-move" class="bm-select" aria-label="Destination folder for this folder">
        <option value="">Select folder…</option>
      </select>
    </div>
    <div class="fm-selected-section">
      <div class="bm-row-two bm-move-row">
        <button id="folder-manager-move-selected-btn" class="bm-btn bm-btn-primary" disabled title="Select folders first: Ctrl/Cmd-click them in the grid">
          Move Selected Folders to…
        </button>
        <select id="folder-manager-move-selected" class="bm-select" aria-label="Destination folder for the selected folders" disabled>
          <option value="">Select folder…</option>
        </select>
      </div>
      <div id="folder-manager-move-summary" class="fm-move-summary" hidden></div>
    </div>`
    }

    <div class="bm-field bm-usage-field fm-footer">
      ${parentName ? `<div class="bm-usage-off fm-about">In <b>${esc(parentName)}</b></div>` : ''}
      <div class="bm-usage-off fm-about">${contentsSentence(nb, nf)}</div>
      <div class="bm-usage-off fm-tip">Click a folder to preview it · double-click to open it · right-click or ✎ for this pop-up</div>
    </div>
  </div>`;
}

// Opens the Folder Manager for one folder (a folder-tree node with id, title,
// bookmarkCount, folderCount, parent known to the page).
export async function showFolderManager(folder) {
     if (!deps || !folder?.id) return;
     deps.beforeOpen();

     const topLevel = deps.isTopLevel(folder.id);
     const name = deps.displayTitle(folder.title, topLevel ? folder.id : undefined) || 'Untitled';
     const parentName = topLevel ? '' : deps.parentName(folder.id);

     document.querySelectorAll('.modal-backdrop').forEach((el) => el.remove());
     const backdrop = document.createElement('div');
     backdrop.className = 'modal-backdrop';
     backdrop.setAttribute('role', 'dialog');
     backdrop.setAttribute('aria-modal', 'true');
     backdrop.setAttribute('aria-label', 'Folder Manager');

     const modal = document.createElement('div');
     // Same id as the Bookmark Manager on purpose: its frame, width and button
     // styles all hang off #bookmark-modal (css/dialogs.css, css/buttons.css),
     // and only one of the two pop-ups is ever open (old backdrops are removed above).
     modal.id = 'bookmark-modal';
     modal.className = 'bookmark-main-modal folder-manager-modal';
     modal.innerHTML = renderFolderManagerHtml(folder, { topLevel, name, parentName });
     backdrop.appendChild(modal);
     document.body.appendChild(backdrop);
     window.modalOpen = true; // keeps the page's own Esc and outside-click handlers out

     wireFolderManager(modal, backdrop, folder, { topLevel, name });
}

// Wires the Folder Manager's buttons, name field, move list, Esc and outside click.
function wireFolderManager(modal, backdrop, folder, { topLevel, name }) {
     const close = () => {
          document.removeEventListener('keydown', onKey, true);
          deps.closeModal(modal);
     };
     const $ = (sel) => modal.querySelector(sel);

     // Esc closes without saving, unless a confirm or export pop-up is on top
     // (those handle their own Esc).
     function onKey(e) {
          if (e.key !== 'Escape' || !document.body.contains(modal)) return;
          const confirmOpen = document.querySelector('.nm-modal[style*="flex"]');
          if (confirmOpen || document.querySelector('.export-backdrop')) return;
          e.preventDefault();
          close();
     }
     document.addEventListener('keydown', onKey, true);
     backdrop.addEventListener('mousedown', (e) => {
          if (e.target === backdrop) close();
     });

     $('#folder-manager-open')?.addEventListener('click', () => {
          close();
          deps.goToFolder(folder.id);
     });

     $('#folder-manager-export')?.addEventListener('click', () => deps.exportFolder(folder));

     if (topLevel) return;

     // Name field: cursor at the end, Enter saves (folder names are one line)
     const titleEl = $('#folder-manager-title');
     titleEl.focus();
     titleEl.setSelectionRange(titleEl.value.length, titleEl.value.length);
     titleEl.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
               e.preventDefault();
               $('#folder-manager-save').click();
          }
     });

     // Save and Close: renames if the name changed, then redraws.
     $('#folder-manager-save').addEventListener('click', async () => {
          const newTitle = titleEl.value.replace(/\s+/g, ' ').trim();
          close();
          if (newTitle && newTitle !== name) {
               await chrome.bookmarks.update(folder.id, { title: newTitle });
               deps.rerender();
          }
     });

     // Delete: asks first (with counts); closes the manager only if deleted.
     $('#folder-manager-delete').addEventListener('click', async () => {
          if (await deps.confirmDelete(folder)) close();
     });

     wireMoveRow(modal, folder, close);
}

// Wires the two move rows, which are always both shown (fixed layout):
// "Move This Folder to…" moves just this folder; "Move N Selected Folders to…"
// (below the divider) moves every selected folder on this page, and is greyed
// out while none is selected. In each list the moving folders, their own
// subfolders and the folder they are in can't be picked. The selected move
// says what it takes along once a destination is picked.
async function wireMoveRow(modal, folder, close) {
     const selected = (await deps.selectedFolderIds()).map(String);
     describeSelection(modal, folder, selected);
     await wireOneMoveRow(modal, {
          btn: modal.querySelector('#folder-manager-move-btn'),
          select: modal.querySelector('#folder-manager-move'),
          ids: [String(folder.id)],
          close,
          move: (target) => deps.moveFolder(String(folder.id), target),
     });
     const selBtn = modal.querySelector('#folder-manager-move-selected-btn');
     if (selBtn && selected.length) {
          selBtn.textContent = `Move ${selected.length} Selected Folder${selected.length === 1 ? '' : 's'} to…`;
     }
     await wireOneMoveRow(modal, {
          btn: selBtn,
          select: modal.querySelector('#folder-manager-move-selected'),
          ids: selected,
          close,
          summary: modal.querySelector('#folder-manager-move-summary'),
          move: (target) => deps.moveFolders(selected, target),
     });
}

// Under the title: how this folder relates to the selection. Nothing when no
// folder is selected; with a selection, the one-folder footer is hidden.
function describeSelection(modal, folder, selected) {
     const line = modal.querySelector('#folder-manager-multi');
     if (!line || !selected.length) return;
     const n = selected.length;
     if (selected.includes(String(folder.id))) {
          line.textContent =
               n === 1
                    ? 'This folder is selected'
                    : `This folder and ${n - 1} additional folder${n - 1 === 1 ? '' : 's'} selected (${n} total)`;
     } else {
          line.textContent = `${n} other folder${n === 1 ? '' : 's'} selected`;
     }
     line.hidden = false;
     modal.querySelectorAll('.fm-footer .fm-about').forEach((el) => (el.hidden = true));
}

// Fills one move row's folder list, blocks impossible destinations, and moves
// `ids` on click or Enter. With a summary element, it shows how many folders
// and bookmarks the move takes along once a valid destination is picked.
async function wireOneMoveRow(modal, { btn, select, ids, close, summary, move }) {
     if (!btn || !select) return;
     await deps.fillFolderSelect(select, { placeholder: 'Select folder…' });
     select.value = '';
     if (!ids.length) return; // nothing selected: row stays greyed out
     select.disabled = false;

     const blocked = new Set();
     // Collects a folder and every folder inside it (can't move into those).
     const addFolders = (n) => {
          if (n.url) return;
          blocked.add(String(n.id));
          (n.children || []).forEach(addFolders);
     };
     // Totals for the summary: every folder (nested ones too) and every bookmark.
     let movingFolders = 0;
     let movingBookmarks = 0;
     // Counts a subtree's folders and bookmarks into the totals.
     const count = (n) => {
          if (n.url) movingBookmarks++;
          else movingFolders++;
          (n.children || []).forEach(count);
     };
     for (const id of ids) {
          const [node] = await chrome.bookmarks.getSubTree(id).catch(() => []);
          if (!node) continue;
          blocked.add(String(node.parentId || ''));
          addFolders(node);
          count(node);
     }
     for (const opt of select.options) {
          if (opt.value && blocked.has(opt.value)) opt.disabled = true;
     }
     if (summary) {
          summary.innerHTML = `This action will move <b>${plural(movingFolders, 'folder')}</b> and <b>${plural(movingBookmarks, 'bookmark')}</b>.`;
     }

     // Purpose: enable Move only once a valid destination folder is picked.
     const update = () => {
          const opt = select.selectedOptions[0];
          btn.disabled = !select.value || !!opt?.disabled;
          btn.title = btn.disabled ? 'Pick a destination folder first' : '';
          if (summary) summary.hidden = btn.disabled;
     };
     update();
     select.addEventListener('change', update);
     select.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !btn.disabled) {
               e.preventDefault();
               btn.click();
          }
     });
     btn.addEventListener('click', async () => {
          if (btn.disabled) return;
          const target = select.value;
          close();
          await move(target);
     });
}
