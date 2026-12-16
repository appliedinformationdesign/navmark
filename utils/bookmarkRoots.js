// bookmarkRoots.js
// Finds the browser's built-in top-level folders (Bookmarks Bar, Other, Mobile)
// without relying on their IDs or names, which Chrome says are not fixed.
//
// Since 2025, Chrome users who sign in WITHOUT turning on full Sync can have two
// sets of these folders: one stored on this device and one in their Google
// account. Chrome marks each with `folderType` and `syncing` (Chrome 134+).
// See https://developer.chrome.com/blog/bookmarks-sync-changes

// Labels added to a duplicated top-level folder's name.
const ACCOUNT_SUFFIX = ' (Google account)';
const DEVICE_SUFFIX = ' (this device)';

// id -> suffix for top-level folders that have a twin; refreshed by rememberRootFolders().
let rootSuffixById = new Map();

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

// Work out which top-level folders have a twin of the same type and remember their labels.
// Call with the tree's root node whenever the tree is re-read.
export function rememberRootFolders(rootNode) {
     const kids = (rootNode?.children || []).filter((n) => !n.url && n.folderType);
     const countByType = {};
     for (const n of kids) countByType[n.folderType] = (countByType[n.folderType] || 0) + 1;

     const next = new Map();
     for (const n of kids) {
          if (n.folderType === 'managed' || countByType[n.folderType] < 2) continue;
          next.set(String(n.id), n.syncing ? ACCOUNT_SUFFIX : DEVICE_SUFFIX);
     }
     rootSuffixById = next;
     return next;
}

// Suffix for a duplicated top-level folder ('' for every other folder).
export function rootFolderSuffix(id) {
     return rootSuffixById.get(String(id)) || '';
}

// Short origin line for folder cards: "Google account" / "This device" ('' if not duplicated).
export function rootFolderOrigin(id) {
     const suffix = rootFolderSuffix(id);
     if (!suffix) return '';
     const words = suffix.trim().slice(1, -1); // drop the parentheses
     return words.charAt(0).toUpperCase() + words.slice(1);
}
