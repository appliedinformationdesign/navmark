// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// utils/bookmarkOrder.js — one lock for changing a folder's saved Navmark order
// (storage.local key bookmarkUserOrder<folderId>).
//
// Why: adding a bookmark to the saved order is read, change, write. When several
// bookmarks are created at once (Save tabs, Chrome's "Bookmark all tabs", an import),
// those steps overlapped and each write wiped out the others, so the saved order
// lost entries. Running every such change inside this lock makes them take turns.
//
// navigator.locks is shared by the background script and every open Navmark page
// (same extension origin), so a page and the background also take turns.

const LOCK_NAME = 'navmark-bookmark-order';

// Fallback for a browser without navigator.locks: queue the changes in this page only.
let localQueue = Promise.resolve();

// Runs fn (an async function) when no other saved-order change is running, and
// returns its result. Keep fn short: only the read, change and write.
export function withBookmarkOrderLock(fn) {
     if (globalThis.navigator?.locks?.request) {
          return navigator.locks.request(LOCK_NAME, () => fn());
     }
     const run = localQueue.then(() => fn());
     localQueue = run.catch(() => {}); // a failed change must not block later ones
     return run;
}
