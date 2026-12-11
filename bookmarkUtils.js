// bookmarkUtils.js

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

export function findFolderById(folder, targetId) {
     if (folder.id === targetId) return folder;

     for (const subfolder of folder.folders) {
          const found = findFolderById(subfolder, targetId);
          if (found) return found;
     }

     return null;
}

export function computePathToFolder(targetFolder, rootFolder) {
     if (!targetFolder || !rootFolder) return [];

     const path = [];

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

export function saveFolderOrder(folderId, orderArray) {
     const key = `bookmarkUserOrder{folderId}`;
     const data = {};
     data[key] = orderArray;
     return chrome.storage.local.set(data);
}
