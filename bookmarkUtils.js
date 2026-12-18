// bookmarkUtils.js — early helpers for turning Chrome's bookmark tree into
// Navmark's folder tree.
// Note: no file imports this module any more; index.js has its own copies of
// these functions. It can be deleted (see the cleanup notes). The order keys in
// loadFolderOrder and saveFolderOrder are also missing a "$", so they would not
// match the real keys (bookmarkUserOrder<folderId>).

// Converts a Chrome bookmark node into Navmark's folder shape: subfolders,
// bookmarks, and their counts. (index.js uses mapChromeTreeToFolderTree instead.)
export function mapBookmarkNodeToFolder(node) {
     return {
          id: node.id,
          title: node.title,
          index: node.index,
          folders: (node.children || [])
               .filter((child) => child.url === undefined)
               .map(mapBookmarkNodeToFolder),
          bookmarks: (node.children || [])
               .filter((child) => child.url !== undefined)
               .map((child) => ({
                    id: child.id,
                    title: child.title,
                    url: child.url,
                    index: child.index,
               })),

          folderCount: (node.children || []).filter((child) => child.url === undefined).length,
          bookmarkCount: (node.children || []).filter((child) => child.url !== undefined).length,
     };
}

// Finds a folder by id in Navmark's folder tree; null if not found.
export function findFolderById(folder, targetId) {
     if (folder.id === targetId) return folder;

     for (const subfolder of folder.folders) {
          const found = findFolderById(subfolder, targetId);
          if (found) return found;
     }

     return null;
}

// The list of folders from the root down to targetFolder, or [] if not found.
export function computePathToFolder(targetFolder, rootFolder) {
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

// Reads a folder's saved bookmark order (see the key note at the top).
export function loadFolderOrder(folderId) {
     return chrome.storage.local.get(`bookmarkUserOrder{folderId}`).then((result) => {
          const order = result[`bookmarkUserOrder{folderId}`];
          if (Array.isArray(order)) {
               return order;
          } else {
               return []; // No saved order yet
          }
     });
}

// Saves a folder's bookmark order (see the key note at the top).
export function saveFolderOrder(folderId, orderArray) {
     const key = `bookmarkUserOrder{folderId}`;
     const data = {};
     data[key] = orderArray;
     return chrome.storage.local.set(data);
}
