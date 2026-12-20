// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// clickHistory.js
// "My Bookmark Use" (code name click history): a pop-up (same frame as Discover) listing every bookmark
// with its Navmark open counts. Sort by any number column from its header
// (▼ high to low, ▲ low to high; remembered). Check bookmarks and "Delete
// selected" removes them permanently after a confirmation.
// Opened from the Settings ▾ menu. Data comes from utils/usageStats.js.

import {
     getBookmarkUsage,
     summarizeUsage,
     formatPerWeek,
     formatWeekLabel,
     formatShortDate,
     opensInLastDays,
     getRecordingState,
     eraseUsageFor,
     eraseAllUsage,
     setRecordingMode,
     perWeekPendingTip,
     PER_WEEK_MIN_DAYS,
} from './utils/usageStats.js';

// Shows a notice in the Navmark dialog when it is on the page (new tab), else the browser's alert (full Settings page).
function showNotice(text) {
     if (typeof window.navmarkAlert === 'function') return window.navmarkAlert({ title: 'Navmark', messageText: String(text) });
     window.alert(text);
}

const PANEL_ID = 'click-history-dropdown';

// Sortable columns. Pick a column by clicking its name; pick the direction with
// the ▼ (high to low) / ▲ (low to high) arrows under it. The choice is remembered.
// `tip` is the explanation shown when hovering a column name.
const COLUMNS = [
     {
          key: 'opens',
          label: 'Opened',
          tip: 'Times you opened this bookmark from Navmark in the chosen period. "Ever" = since counting started. Periods count whole weeks.',
     },
     {
          key: 'perWeek',
          label: 'Per week',
          tip: 'Opens divided by weeks since you saved the bookmark, or since counting started if later. Never divides by less than 1 week, so a new bookmark is not overstated. Appears after 7 days of counting.',
     },
     { key: 'lastOpened', label: 'Last opened', tip: 'High to low = most recently opened first.' },
     {
          key: 'busyWeek',
          label: 'Last busy week',
          tip: 'The most recent week (Sunday to Saturday) in which you opened this bookmark 3 or more times. One or two "just checking" opens don\'t count.',
     },
];
// Periods for the Opened column (days).
// 0 = Ever (all opens since counting started).
const PERIODS = [
     { days: 0, label: 'Ever' },
     { days: 7, label: '1 week' },
     { days: 28, label: '4 weeks' },
     { days: 90, label: '90 days' },
     { days: 180, label: '180 days' },
     { days: 365, label: '1 year' },
];
const SORT_KEY = 'clickHistorySort'; // chrome.storage.local
// First-time default: Opened (Ever), high to low.
const view = { sort: 'opens', dir: 'desc', period: 0 };

let panel = null;
const selected = new Set(); // bookmark ids checked for deletion
let onDocMouseDown = null;
let onKeyDown = null;

// Purpose: escape text for safe use inside innerHTML (titles and URLs are user data).
function esc(s = '') {
     return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// Purpose: host name for the small grey line under a title ("example.com").
function hostOf(url) {
     try {
          return new URL(url).hostname.replace(/^www\./, '');
     } catch {
          return url || '';
     }
}

// Purpose: every bookmark in the tree with its folder path ("Work › Archive").
async function loadAllBookmarks() {
     const [root] = await chrome.bookmarks.getTree();
     const out = [];
     // Adds this folder's bookmarks, then goes into its subfolders with a longer path.
     const walk = (node, path) => {
          for (const c of node.children || []) {
               if (c.url) out.push({ id: c.id, title: c.title, url: c.url, dateAdded: c.dateAdded, path });
               else walk(c, path ? `${path} › ${c.title}` : c.title || '');
          }
     };
     walk(root, '');
     return out;
}

// Purpose: "today", "1 day ago", "12 days ago", or "never".
function lastOpenedText(days) {
     if (days == null) return 'never';
     if (days === 0) return 'today';
     return days === 1 ? '1 day ago' : `${days} days ago`;
}

// Purpose: the number a row is sorted by for a column (never-used rows sort lowest).
function sortValue(r, col) {
     const s = r.s;
     if (col === 'perWeek') return s.perWeek ?? s.opens;
     if (col === 'lastOpened') return s.daysSinceLast == null ? -Infinity : -s.daysSinceLast;
     if (col === 'busyWeek') return s.lastBusyWeek ? Date.parse(s.lastBusyWeek) : -Infinity;
     return r.opened;
}

// Purpose: sort rows by the chosen column and direction; ties fall back to opens, then title.
function sortRows(rows) {
     const sign = view.dir === 'desc' ? -1 : 1;
     return rows.slice().sort((a, b) => {
          const va = sortValue(a, view.sort);
          const vb = sortValue(b, view.sort);
          if (va !== vb) return (va < vb ? -1 : 1) * sign;
          const o = a.opened - b.opened;
          if (o) return o * sign;
          return (a.b.title || '').localeCompare(b.b.title || '');
     });
}

// Purpose: the table body HTML for the current sort.
function rowsHtml(rows) {
     const max = Math.max(1, ...rows.map((r) => r.opened));
     return sortRows(rows)
          .map((r) => {
               const { b, s } = r;
               const pm = formatPerWeek(s.perWeek);
               const zero = s.opens === 0 ? ' ch-dim' : '';
               const bar = r.opened ? `<span class="ch-bar" style="width:${Math.max(3, Math.round((r.opened / max) * 70))}px"></span>` : '';
               return `
<tr data-url="${esc(b.url)}" data-id="${esc(b.id)}"${selected.has(String(b.id)) ? ' class="ch-selected"' : ''}>
  <td class="ch-check"><input type="checkbox" aria-label="Select ${esc(b.title || hostOf(b.url))}"${selected.has(String(b.id)) ? ' checked' : ''}></td>
  <td class="ch-name"><a class="ch-title" title="${esc(b.title || b.url)}\n${esc(b.url)}">${esc(b.title || hostOf(b.url))}</a>
    <div class="ch-sub">${esc(hostOf(b.url))}${b.path ? ` · ${esc(b.path)}` : ''}</div></td>
  <td class="ch-num${r.opened ? '' : ' ch-dim'}">${bar}${r.opened}</td>
  <td class="ch-num${zero}">${pm == null ? '<span class="ch-pending">–</span>' : pm}</td>
  <td class="ch-num${zero}">${lastOpenedText(s.daysSinceLast)}</td>
  <td class="ch-num${s.lastBusyWeek ? '' : ' ch-dim'}">${s.lastBusyWeek ? esc(formatWeekLabel(s.lastBusyWeek)) : '–'}</td>
</tr>`;
          })
          .join('');
}

// Purpose: the one-line explanation under the title, with counting start and totals.
function summaryText(rows, since) {
     const total = rows.length;
     const used = rows.filter((r) => r.s.opens > 0).length;
     // The 7-day per-week wait is explained in the Per week tooltip, not here.
     return `Bookmark use from Navmark on this computer: ${used} of ${total} bookmarks opened since ${formatShortDate(since)}.`;
}

// Purpose: close the pop-up and undo the page scroll lock.
export function closeClickHistory() {
     if (!panel) return;
     panel.remove();
     panel = null;
     selected.clear();
     document.removeEventListener('mousedown', onDocMouseDown, true);
     document.removeEventListener('keydown', onKeyDown, true);
     document.documentElement.classList.remove('dropdown-lock');
     document.body.classList.remove('dropdown-lock');
}

// Purpose: header cell HTML for a sortable column: name on top, ▼ ▲ arrows below.
function headerCell(c, pendingTip) {
     const tip = c.key === 'perWeek' && pendingTip ? `${c.tip} ${pendingTip}` : c.tip;
     const period =
          c.key === 'opens'
               ? ` <select class="ch-period" aria-label="Period">${PERIODS.map(
                      (p) => `<option value="${p.days}"${p.days === view.period ? ' selected' : ''}>${p.label}</option>`
                 ).join('')}</select>`
               : '';
     return `<th class="ch-num ch-sortable" data-col="${c.key}">
  <span class="ch-colhead"><button type="button" class="ch-colname${c.tip ? ' ch-help' : ''}" title="${esc(tip)}">${c.label}</button>${period}</span>
  <span class="ch-arrows">
    <button type="button" data-dir="desc" aria-label="${c.label}, high to low" title="High to low">▼</button>
    <button type="button" data-dir="asc" aria-label="${c.label}, low to high" title="Low to high">▲</button>
  </span>
</th>`;
}

// Purpose: load the remembered sort (column + direction), if any.
// A sort saved before the rate became weekly ('perMonth') maps to 'perWeek'.
async function loadSort() {
     try {
          const got = await chrome.storage.local.get(SORT_KEY);
          const v = got[SORT_KEY];
          if (v && v.sort === 'perMonth') v.sort = 'perWeek';
          if (v && COLUMNS.some((c) => c.key === v.sort)) view.sort = v.sort;
          if (v && (v.dir === 'asc' || v.dir === 'desc')) view.dir = v.dir;
          if (v && PERIODS.some((p) => p.days === v.period)) view.period = v.period;
     } catch {}
}

// Purpose: remember the sort for next time.
function saveSort() {
     chrome.storage.local.set({ [SORT_KEY]: { sort: view.sort, dir: view.dir, period: view.period } }).catch(() => {});
}

// Purpose: open (or close, if already open) the My Bookmark Use pop-up.
export async function openClickHistory() {
     if (panel) return closeClickHistory();

     const [bookmarks, firstUsage, , recState] = await Promise.all([
          loadAllBookmarks(),
          getBookmarkUsage(),
          loadSort(),
          getRecordingState(),
     ]);
     let usage = firstUsage;
     const now = Date.now();
     let rows = [];
     // Purpose: (re)build each row's numbers from the current usage data.
     const buildRows = (list) => {
          rows = list.map((b) => ({ b, s: summarizeUsage(usage, b, now), opened: 0 }));
     };
     buildRows(bookmarks);
     // Purpose: fill each row's Opened count for the chosen period (Ever = all opens).
     const computeRecent = () => {
          for (const r of rows)
               r.opened = view.period ? opensInLastDays(usage, r.b.id, view.period, now) : r.s.opens;
     };
     computeRecent();
     const pmPending = now - usage.trackingSince < PER_WEEK_MIN_DAYS * 86400000;
     selected.clear();

     panel = document.createElement('div');
     panel.id = PANEL_ID;
     panel.className = 'dropdown-panel open';
     panel.setAttribute('role', 'dialog');
     panel.setAttribute('aria-label', 'My Bookmark Use');
     panel.innerHTML = `
<div class="ch-card">
  <div class="ch-head">
    <div>
      <div class="ch-h1">My Bookmark Use</div>
      <div class="ch-summary"></div>
    </div>
    <button type="button" class="ch-close" aria-label="Close">×</button>
  </div>
  <div class="ch-controls">
    <button type="button" class="nm-btn nm-btn-danger ch-delete" disabled title="Deletes the selected bookmarks and their clicks and dates.">Delete selected bookmarks</button>
    <button type="button" class="nm-btn ch-erase-sel" disabled title="Erase clicks and dates for the selected bookmarks. The bookmarks stay.">Erase clicks of selected</button>
    <button type="button" class="ch-clear" hidden>Clear selection</button>
    <span class="ch-spacer"></span>
    <span class="ch-recstate"></span>
    <button type="button" class="nm-btn ch-turn-on" hidden title="Start counting bookmark use in Navmark (this computer only).">Turn on</button>
    <button type="button" class="nm-btn ch-erase-all" title="Erase every bookmark click and date recorded by Navmark on this computer. Bookmarks are not touched.">Erase all bookmark use…</button>
  </div>
  <div class="ch-scroll">
    <table class="ch-table">
      <thead><tr>
        <th class="ch-check"></th>
        <th class="ch-name-h">Bookmark</th>
        ${COLUMNS.map((c) => headerCell(c, pmPending ? perWeekPendingTip(usage.trackingSince) : '')).join('')}
      </tr></thead>
      <tbody></tbody>
    </table>
  </div>
  <div class="ch-foot">Click a column name to sort by it; ▼ ▲ set the direction. Hover a column name to see how it's counted. Click a title to open it (not counted).</div>
</div>`;
     document.body.appendChild(panel);
     document.documentElement.classList.add('dropdown-lock');
     document.body.classList.add('dropdown-lock');

     const tbody = panel.querySelector('tbody');
     const delBtn = panel.querySelector('.ch-delete');
     const clearBtn = panel.querySelector('.ch-clear');
     const eraseSelBtn = panel.querySelector('.ch-erase-sel');
     const recStateEl = panel.querySelector('.ch-recstate');

     // Paused or off: say so (Settings has the switch).
     const turnOnBtn = panel.querySelector('.ch-turn-on');
     if (recState.mode === 'off') {
          recStateEl.textContent = 'Bookmark use is off.';
          turnOnBtn.hidden = false;
     }
     else if (recState.mode === 'paused')
          recStateEl.textContent = `Paused until ${new Date(recState.pausedUntil).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`;

     // Purpose: update the Delete button and "n selected" text.
     const updateSelectionUI = () => {
          const n = selected.size;
          delBtn.disabled = n === 0;
          delBtn.textContent = n ? `Delete ${n} selected bookmark${n === 1 ? '' : 's'}` : 'Delete selected bookmarks';
          delBtn.title = n === 1 ? 'Deletes the selected bookmark and its clicks and dates.' : 'Deletes the selected bookmarks and their clicks and dates.';
          eraseSelBtn.disabled = n === 0;
          eraseSelBtn.textContent = n ? `Erase clicks of ${n} selected` : 'Erase clicks of selected';
          clearBtn.hidden = n === 0;
     };

     // Purpose: redraw summary, rows, and the highlighted column/arrow.
     const render = () => {
          panel.querySelector('.ch-summary').textContent = summaryText(rows, usage.trackingSince);
          tbody.innerHTML = rowsHtml(rows);
          panel.querySelectorAll('th[data-col]').forEach((th) => {
               const on = th.dataset.col === view.sort;
               th.classList.toggle('ch-sorted', on);
               th.querySelectorAll('.ch-arrows button').forEach((b) =>
                    b.classList.toggle('on', on && b.dataset.dir === view.dir)
               );
          });
          updateSelectionUI();
     };
     render();

     // Column name = choose that column (high to low); arrow = choose column + direction.
     panel.querySelector('thead').addEventListener('click', (e) => {
          if (e.target.closest('.ch-period')) return; // the period list has its own handler
          const th = e.target.closest('th[data-col]');
          const btn = e.target.closest('button');
          if (!th || !btn) return;
          view.sort = th.dataset.col;
          view.dir = btn.dataset.dir || 'desc';
          saveSort();
          render();
     });

     // Changing the Opened period recounts and regraphs that column (and sorts by it).
     panel.querySelector('.ch-period').addEventListener('change', (e) => {
          view.period = Number(e.target.value) || 0;
          view.sort = 'opens';
          computeRecent();
          saveSort();
          render();
     });

     // Row checkboxes and title clicks.
     tbody.addEventListener('click', (e) => {
          const tr = e.target.closest('tr');
          if (!tr) return;
          if (e.target.matches('input[type="checkbox"]')) {
               const id = tr.dataset.id;
               if (e.target.checked) selected.add(id);
               else selected.delete(id);
               tr.classList.toggle('ch-selected', e.target.checked);
               updateSelectionUI();
               return;
          }
          if (e.target.closest('.ch-title') && tr.dataset.url) {
               chrome.tabs.create({ url: tr.dataset.url, active: false }); // not counted
          }
     });

     // Purpose: reload usage after an erase and redraw everything.
     const reloadUsage = async () => {
          usage = await getBookmarkUsage();
          buildRows(rows.map((r) => r.b));
          computeRecent();
          render();
     };

     // Turn on: start counting from here (shown only while click history is off).
     turnOnBtn.addEventListener('click', async () => {
          await setRecordingMode('on');
          turnOnBtn.hidden = true;
          await reloadUsage();
          recStateEl.textContent = 'On. It stays on this computer, and you can erase it any time.'; // one-time reassurance
     });

     // Erase the counts of the checked bookmarks (the bookmarks themselves stay).
     eraseSelBtn.addEventListener('click', async () => {
          const ids = [...selected];
          if (!ids.length) return;
          const n = ids.length;
          const ok = await (window.navmarkConfirm
               ? window.navmarkConfirm({
                      title: `Erase clicks and dates for ${n} bookmark${n === 1 ? '' : 's'}?`,
                      messageText: `The bookmark${n === 1 ? "" : "s"} will stay. Only the record of use is erased.`,
                      showCannotBeUndone: true,
                      okText: 'Erase',
                      okDanger: true,
                      safeDefault: true,
                 })
               : Promise.resolve(confirm(`Erase clicks and dates for ${n} bookmarks? This cannot be undone.`)));
          if (!ok) return;
          await eraseUsageFor(ids);
          selected.clear();
          await reloadUsage();
     });

     // Erase everything and restart counting from today.
     panel.querySelector('.ch-erase-all').addEventListener('click', async () => {
          const ok = await (window.navmarkConfirm
               ? window.navmarkConfirm({
                      title: 'Erase all bookmark use?',
                      messageText:
                           'This erases every record of bookmark use (counts and dates) that Navmark has kept on this computer. Your bookmarks are not touched. Recording starts again today, unless bookmark use is turned off.',
                      showCannotBeUndone: true,
                      okText: 'Erase all',
                      okDanger: true,
                      safeDefault: true,
                 })
               : Promise.resolve(confirm('Erase all bookmark use? This cannot be undone.')));
          if (!ok) return;
          await eraseAllUsage();
          selected.clear();
          await reloadUsage();
     });

     clearBtn.addEventListener('click', () => {
          selected.clear();
          render();
     });

     // Delete: one severe confirmation, then permanent removal from the browser's bookmarks.
     delBtn.addEventListener('click', async () => {
          const ids = [...selected];
          if (!ids.length) return;
          const n = ids.length;
          const ok = await (window.navmarkConfirm
               ? window.navmarkConfirm({
                      title: `Delete ${n} bookmark${n === 1 ? '' : 's'}?`,
                      messageText: `Are you sure? You are about to permanently delete ${n} bookmark${n === 1 ? '' : 's'} and ${n === 1 ? 'its clicks and dates' : 'their clicks and dates'}.`,
                      showCannotBeUndone: true,
                      okText: `Delete ${n}`,
                      cancelText: 'Cancel',
                      okDanger: true,
                      safeDefault: true,
                 })
               : Promise.resolve(confirm(`Permanently delete ${n} bookmarks? This cannot be undone.`)));
          if (!ok) return;

          const failed = [];
          for (const id of ids) {
               try {
                    await chrome.bookmarks.remove(id);
               } catch (err) {
                    failed.push(id);
                    console.warn('[click history] delete failed', id, err);
               }
          }
          const gone = new Set(ids.filter((id) => !failed.includes(id)));
          rows = rows.filter((r) => !gone.has(String(r.b.id)));
          selected.clear();
          failed.forEach((id) => selected.add(id));
          render();
          if (failed.length) showNotice(`${failed.length} bookmark(s) could not be deleted and are still selected.`);
     });

     panel.querySelector('.ch-close').addEventListener('click', closeClickHistory);
     panel.addEventListener('mousedown', (e) => e.stopPropagation());

     // Outside click closes, except clicks in the confirm dialog shown above the pop-up.
     onDocMouseDown = (e) => {
          if (!panel || panel.contains(e.target)) return;
          if (e.target.closest?.('#nm-confirm-modal')) return;
          closeClickHistory();
     };
     // Esc closes the pop-up, unless the delete confirmation is showing on top of it.
     onKeyDown = (e) => {
          if (e.key !== 'Escape') return;
          const confirmOpen = document.getElementById('nm-confirm-modal')?.style.display === 'flex';
          if (!confirmOpen) closeClickHistory();
     };
     document.addEventListener('mousedown', onDocMouseDown, true);
     document.addEventListener('keydown', onKeyDown, true);
}
