// clickHistory.js
// "My Click History": a pop-up (same frame and size as Discover) listing every
// bookmark with its Navmark open counts, sortable three ways, high-to-low or
// low-to-high. Opened from the Settings ▾ menu. Reads the data recorded by
// utils/usageStats.js; never changes bookmarks.

import {
     getBookmarkUsage,
     summarizeUsage,
     formatPerMonth,
     formatWeekLabel,
     formatShortDate,
     perMonthPendingTip,
     PER_MONTH_MIN_DAYS,
} from './utils/usageStats.js';

const PANEL_ID = 'click-history-dropdown';

const SORTS = [
     { key: 'opens', label: 'Most opened', tip: 'All-time favorites: total opens since counting started' },
     { key: 'perMonth', label: 'Most per month', tip: 'Steady favorites: opens per month since saved' },
     { key: 'recent', label: 'Active now', tip: 'Opens in the last 4 weeks' },
];

// Remembered while the page is open, so reopening keeps your last view.
const view = { sort: 'opens', dir: 'desc' };

let panel = null;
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

// Purpose: sort rows by the chosen view; ties fall back to opens, then title.
function sortRows(rows) {
     const pick = (r) =>
          view.sort === 'perMonth' ? (r.s.perMonth ?? r.s.opens) : view.sort === 'recent' ? r.s.recent4w : r.s.opens;
     const sign = view.dir === 'desc' ? -1 : 1;
     return rows.slice().sort((a, b) => {
          const d = pick(a) - pick(b);
          if (d) return d * sign;
          const o = a.s.opens - b.s.opens;
          if (o) return o * sign;
          return (a.b.title || '').localeCompare(b.b.title || '');
     });
}

// Purpose: the table body HTML for the current sort.
function rowsHtml(rows) {
     const max = Math.max(1, ...rows.map((r) => r.s.opens));
     return sortRows(rows)
          .map(({ b, s }) => {
               const pm = formatPerMonth(s.perMonth);
               const zero = s.opens === 0 ? ' ch-dim' : '';
               const bar = s.opens ? `<span class="ch-bar" style="width:${Math.max(3, Math.round((s.opens / max) * 70))}px"></span>` : '';
               return `
<tr data-url="${esc(b.url)}">
  <td class="ch-name"><a class="ch-title" title="${esc(b.title || b.url)}\n${esc(b.url)}">${esc(b.title || hostOf(b.url))}</a>
    <div class="ch-sub">${esc(hostOf(b.url))}${b.path ? ` · ${esc(b.path)}` : ''}</div></td>
  <td class="ch-num${zero}">${bar}${s.opens}</td>
  <td class="ch-num${zero}">${pm == null ? '<span class="ch-pending">–</span>' : pm}</td>
  <td class="ch-num${s.recent4w ? '' : ' ch-dim'}">${s.recent4w}</td>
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
     const days = Math.floor((Date.now() - since) / 86400000);
     const pmNote =
          days < PER_MONTH_MIN_DAYS ? ` Per-month numbers appear after ${PER_MONTH_MIN_DAYS} days of counting.` : '';
     return `Opens from Navmark on this computer since ${formatShortDate(since)}. ${used} of ${total} bookmarks opened so far.${pmNote}`;
}

// Purpose: close the pop-up and undo the page scroll lock.
export function closeClickHistory() {
     if (!panel) return;
     panel.remove();
     panel = null;
     document.removeEventListener('mousedown', onDocMouseDown, true);
     document.removeEventListener('keydown', onKeyDown, true);
     document.documentElement.classList.remove('dropdown-lock');
     document.body.classList.remove('dropdown-lock');
}

// Purpose: open (or close, if already open) the My Click History pop-up.
export async function openClickHistory() {
     if (panel) return closeClickHistory();

     const [bookmarks, usage] = await Promise.all([loadAllBookmarks(), getBookmarkUsage()]);
     const now = Date.now();
     const rows = bookmarks.map((b) => ({ b, s: summarizeUsage(usage, b, now) }));
     const pmPending = now - usage.trackingSince < PER_MONTH_MIN_DAYS * 86400000;

     panel = document.createElement('div');
     panel.id = PANEL_ID;
     panel.className = 'dropdown-panel open';
     panel.setAttribute('role', 'dialog');
     panel.setAttribute('aria-label', 'My Click History');
     panel.innerHTML = `
<div class="ch-card">
  <div class="ch-head">
    <div>
      <div class="ch-h1">My Click History</div>
      <div class="ch-summary">${esc(summaryText(rows, usage.trackingSince))}</div>
    </div>
    <button type="button" class="ch-close" aria-label="Close">×</button>
  </div>
  <div class="ch-controls">
    <div class="ch-seg" data-group="sort">
      ${SORTS.map((s) => `<button type="button" data-v="${s.key}" title="${esc(s.tip)}">${s.label}</button>`).join('')}
    </div>
    <div class="ch-seg" data-group="dir">
      <button type="button" data-v="desc">High to low</button>
      <button type="button" data-v="asc">Low to high</button>
    </div>
  </div>
  <div class="ch-scroll">
    <table class="ch-table">
      <thead><tr>
        <th>Bookmark</th>
        <th class="ch-num" data-col="opens">Opens</th>
        <th class="ch-num" data-col="perMonth"${pmPending ? ` title="${esc(perMonthPendingTip(usage.trackingSince))}"` : ''}>Per month</th>
        <th class="ch-num" data-col="recent" title="Opens in the last 4 weeks">Last 4 weeks</th>
        <th class="ch-num">Last opened</th>
        <th class="ch-num" title="Most recent week (Mon to Sun) with 2 or more opens">Last busy week</th>
      </tr></thead>
      <tbody></tbody>
    </table>
  </div>
  <div class="ch-foot">Click a title to open it. Opening from this list is not counted, so checking a bookmark doesn't change its numbers.</div>
</div>`;
     document.body.appendChild(panel);
     document.documentElement.classList.add('dropdown-lock');
     document.body.classList.add('dropdown-lock');

     const tbody = panel.querySelector('tbody');

     // Purpose: redraw rows and highlight the active sort buttons and column.
     const render = () => {
          tbody.innerHTML = rowsHtml(rows);
          panel.querySelectorAll('.ch-seg button').forEach((btn) => {
               const group = btn.parentElement.dataset.group;
               btn.classList.toggle('on', btn.dataset.v === (group === 'sort' ? view.sort : view.dir));
          });
          panel.querySelectorAll('th[data-col]').forEach((th) => {
               th.classList.toggle('ch-sorted', th.dataset.col === view.sort);
               th.dataset.arrow = th.dataset.col === view.sort ? (view.dir === 'desc' ? ' ▾' : ' ▴') : '';
          });
     };
     render();

     panel.querySelectorAll('.ch-seg').forEach((seg) =>
          seg.addEventListener('click', (e) => {
               const btn = e.target.closest('button');
               if (!btn) return;
               if (seg.dataset.group === 'sort') view.sort = btn.dataset.v;
               else view.dir = btn.dataset.v;
               render();
          })
     );

     // Clicking a sortable column header picks that sort (click again to flip direction).
     panel.querySelectorAll('th[data-col]').forEach((th) =>
          th.addEventListener('click', () => {
               if (view.sort === th.dataset.col) view.dir = view.dir === 'desc' ? 'asc' : 'desc';
               else view.sort = th.dataset.col;
               render();
          })
     );

     tbody.addEventListener('click', (e) => {
          const a = e.target.closest('.ch-title');
          if (!a) return;
          const url = a.closest('tr')?.dataset.url;
          if (url) chrome.tabs.create({ url, active: false }); // not counted (see footer)
     });

     panel.querySelector('.ch-close').addEventListener('click', closeClickHistory);
     panel.addEventListener('mousedown', (e) => e.stopPropagation());

     onDocMouseDown = (e) => {
          if (panel && !panel.contains(e.target)) closeClickHistory();
     };
     onKeyDown = (e) => {
          if (e.key === 'Escape') closeClickHistory();
     };
     document.addEventListener('mousedown', onDocMouseDown, true);
     document.addEventListener('keydown', onKeyDown, true);
}
