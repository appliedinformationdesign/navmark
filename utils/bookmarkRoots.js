// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// bookmarkRoots.js
// Finds the browser's built-in top-level folders (Bookmarks Bar, Other, Mobile)
// without relying on their IDs or names, which Chrome says are not fixed.
//
// Since 2025, Chrome users who sign in WITHOUT turning on full Sync can have two
// sets of these folders: one stored on this device and one in their Google
// account. Chrome marks each with `folderType` and `syncing` (Chrome 134+).
// See https://developer.chrome.com/blog/bookmarks-sync-changes

// Label added to the this-computer-only copy of a duplicated top-level folder.
// The Google-account copy (the one that follows the user) keeps its plain name.
const DEVICE_SUFFIX = ' (not synced)';

// id -> suffix for device copies that have an account twin; refreshed by rememberRootFolders().
let rootSuffixById = new Map();
// ids of empty device copies that have an account twin: hidden as clutter.
let hiddenRootIds = new Set();

// Get the invisible root node of the bookmarks tree.
async function getRootNode() {
     const tree = await chrome.bookmarks.getTree();
     return tree?.[0] || null;
}

// Pick the Bookmarks Bar (Chrome) or Bookmarks Toolbar (Firefox) from the root's children.
// With two bars, prefer the Google-account copy unless it is empty and the device copy isn't.
export function pickBookmarksBar(rootNode) {
     const kids = (rootNode?.children || []).filter((n) => !n.url);
     const bars = kids.filter((n) => n.folderType === 'bookmarks-bar');

     if (bars.length === 1) return bars[0];
     if (bars.length > 1) {
          const account = bars.find((n) => n.syncing);
          const device = bars.find((n) => !n.syncing);
          if (!account) return device;
          if (!device) return account;
          // True if a folder has nothing in it.
          const isEmpty = (n) => !(n.children?.length);
          return isEmpty(account) && !isEmpty(device) ? device : account;
     }

     // Older Chrome (no folderType) uses id "1"; Firefox uses "toolbar_____".
     return (
          kids.find((n) => String(n.id) === '1') ||
          kids.find((n) => String(n.id) === 'toolbar_____') ||
          kids[0] ||
          null
     );
}

// Look up the Bookmarks Bar's id from the live tree (falls back to '1' if the tree is unreadable).
export async function findBookmarksBarId() {
     try {
          const bar = pickBookmarksBar(await getRootNode());
          if (bar) return String(bar.id);
     } catch (e) {
          console.warn('[bookmarkRoots] findBookmarksBarId failed:', e);
     }
     return globalThis.NAVMARK_IS_FIREFOX ? 'toolbar_____' : '1';
}

// Work out which top-level folders have a twin of the same type: label the device copy,
// hide it if empty.
// Call with the tree's root node whenever the tree is re-read.
export function rememberRootFolders(rootNode) {
     const kids = (rootNode?.children || []).filter((n) => !n.url && n.folderType);
     const countByType = {};
     for (const n of kids) countByType[n.folderType] = (countByType[n.folderType] || 0) + 1;

     const next = new Map();
     const hidden = new Set();
     for (const n of kids) {
          if (n.folderType === 'managed' || n.syncing || countByType[n.folderType] < 2) continue;
          if (n.children && n.children.length === 0) hidden.add(String(n.id));
          else next.set(String(n.id), DEVICE_SUFFIX);
     }
     rootSuffixById = next;
     hiddenRootIds = hidden;
     return next;
}

// True for an empty this-computer-only top folder that has a Google-account twin (not shown).
export function isHiddenRootFolder(id) {
     return hiddenRootIds.has(String(id));
}

// Suffix for a duplicated top-level folder ('' for every other folder).
export function rootFolderSuffix(id) {
     return rootSuffixById.get(String(id)) || '';
}

// Short origin line for folder cards: "Not synced" ('' for every other folder).
export function rootFolderOrigin(id) {
     return rootFolderSuffix(id) ? 'Not synced' : '';
}
