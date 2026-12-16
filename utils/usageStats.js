// utils/usageStats.js
// Counts how often each bookmark is opened from Navmark, for the future
// "unused bookmarks" review. Data stays on this computer (chrome.storage.local),
// keyed by bookmark id, and is never shown in or written to the bookmark itself.
//
// Stored shape, one key:
//   bookmarkUsage = {
//     version: 2,
//     trackingSince: <ms>,              // when counting started on this computer
//     items: { [bookmarkId]: {
//       n: <opens>, last: <ms of last open>,
//       w: { 'YYYY-MM-DD' (Monday of a week, local time): <opens that week> }
//     } }
//   }
// Weekly counts (added v2) feed "last busy week" (2+ opens in one week) and
// "opens in the last 4 weeks". Only weeks with opens are stored.

const KEY = 'bookmarkUsage';

// Writes are chained so several quick opens (e.g. "open all marked") in one
// page don't overwrite each other's read-modify-write.
let writeChain = Promise.resolve();

// Purpose: run one read-modify-write of the usage record, after any pending one.
function updateUsage(mutate) {
     writeChain = writeChain
          .then(async () => {
               const got = await chrome.storage.local.get(KEY);
               const data = normalize(got[KEY]);
               if (mutate(data) === false) return; // nothing changed
               await chrome.storage.local.set({ [KEY]: data });
          })
          .catch((err) => console.warn('[usage] update failed', err));
     return writeChain;
}

// Purpose: turn whatever is stored (or nothing) into a valid usage record.
function normalize(raw) {
     const data = raw && typeof raw === 'object' ? raw : {};
     return {
          version: 2,
          trackingSince: Number(data.trackingSince) || Date.now(),
          items: data.items && typeof data.items === 'object' ? data.items : {},
     };
}

// Purpose: key for the week containing a time: the Monday's local date, 'YYYY-MM-DD'.
export function weekKey(ms) {
     const d = new Date(ms);
     d.setHours(0, 0, 0, 0);
     d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // back to Monday
     const pad = (x) => String(x).padStart(2, '0');
     return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Purpose: add one open to each given bookmark id (duplicates count once each time listed).
export function recordBookmarkOpens(ids) {
     const list = (Array.isArray(ids) ? ids : [ids]).filter((id) => id != null).map(String);
     if (!list.length) return Promise.resolve();
     const now = Date.now();
     return updateUsage((data) => {
          for (const id of list) {
               const it = data.items[id] || { n: 0, last: 0 };
               // v1 records had no weekly counts: file earlier opens under the week of the last one.
               if (!it.w || typeof it.w !== 'object') {
                    it.w = {};
                    if (Number(it.n) > 0 && it.last) it.w[weekKey(it.last)] = Number(it.n);
               }
               const wk = weekKey(now);
               it.w[wk] = (Number(it.w[wk]) || 0) + 1;
               it.n = (Number(it.n) || 0) + 1;
               it.last = now;
               data.items[id] = it;
          }
     });
}

// Purpose: make sure the "counting started" date exists (called once at startup).
export function ensureUsageTrackingStarted() {
     writeChain = writeChain
          .then(async () => {
               const got = await chrome.storage.local.get(KEY);
               if (got[KEY]?.trackingSince) return; // already started
               await chrome.storage.local.set({ [KEY]: normalize(got[KEY]) });
          })
          .catch((err) => console.warn('[usage] start failed', err));
     return writeChain;
}

// Purpose: drop counts for bookmarks that were deleted (a removed folder takes its whole subtree).
export function forgetBookmarkUsage(removedNode, removedId) {
     const ids = [];
     const walk = (n) => {
          if (!n) return;
          if (n.id != null) ids.push(String(n.id));
          (n.children || []).forEach(walk);
     };
     walk(removedNode);
     if (removedId != null) ids.push(String(removedId));
     return updateUsage((data) => {
          let changed = false;
          for (const id of ids) {
               if (data.items[id]) {
                    delete data.items[id];
                    changed = true;
               }
          }
          return changed ? undefined : false;
     });
}

// Purpose: read the whole usage record (for the review page and debugging).
export async function getBookmarkUsage() {
     const got = await chrome.storage.local.get(KEY);
     return normalize(got[KEY]);
}
