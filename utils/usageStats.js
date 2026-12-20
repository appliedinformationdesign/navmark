// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// utils/usageStats.js
// Counts how often each bookmark is opened from Navmark, for the future
// "unused bookmarks" review. Data stays on this computer (chrome.storage.local),
// keyed by bookmark id, and is never shown in or written to the bookmark itself.
//
// Stored shape, one key:
//   bookmarkUsage = {
//     version: 3,
//     trackingSince: <ms>,              // when counting started on this computer
//     items: { [bookmarkId]: {
//       n: <opens>, last: <ms of last open>,
//       w: { 'YYYY-MM-DD' (Sunday that starts the week, local time): <opens that week> }
//     } }
//   }
// Weekly counts feed "last busy week" (3+ opens in one Sunday-to-Saturday week)
// and "opens in the last 4 weeks". Only weeks with opens are stored.
// Version 2 keyed weeks by their Monday; reading a v2 record moves each week to
// the Sunday just before it (version 3). Only that week's Sunday opens can land
// one week early, which is harmless.

const KEY = 'bookmarkUsage';
const VERSION = 3;

// A week counts as "busy" for a bookmark when it was opened this many times or more.
export const BUSY_WEEK_MIN_OPENS = 3;

// Privacy controls (chrome.storage.local, this computer only):
//   clickHistoryMode: 'on' (default) | 'paused' | 'off'
//   clickHistoryPausedUntil: ms; a pause ends on its own at this time
export const MODE_KEY = 'clickHistoryMode';
export const PAUSE_KEY = 'clickHistoryPausedUntil';
export const PAUSE_MS = 24 * 60 * 60 * 1000;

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

// Purpose: turn whatever is stored (or nothing) into a valid usage record,
// moving older Monday-keyed weeks to Sunday keys on the way.
function normalize(raw) {
     const data = raw && typeof raw === 'object' ? raw : {};
     const items = data.items && typeof data.items === 'object' ? data.items : {};
     if ((Number(data.version) || 0) < VERSION) {
          for (const it of Object.values(items)) {
               if (it && it.w && typeof it.w === 'object') it.w = mondayWeeksToSunday(it.w);
          }
     }
     return {
          version: VERSION,
          trackingSince: Number(data.trackingSince) || Date.now(),
          items,
     };
}

// Purpose: re-key weekly counts from Monday dates (version 2) to the Sunday before each.
function mondayWeeksToSunday(w) {
     const out = {};
     for (const [k, c] of Object.entries(w)) {
          const [y, m, d] = k.split('-').map(Number);
          const key = dateKey(new Date(y, m - 1, d - 1));
          out[key] = (out[key] || 0) + (Number(c) || 0);
     }
     return out;
}

// Purpose: one bookmark's weekly counts, Sunday-keyed even if the record is still version 2.
function weeksOf(data, it) {
     const w = it?.w && typeof it.w === 'object' ? it.w : {};
     return (Number(data?.version) || 0) < VERSION ? mondayWeeksToSunday(w) : w;
}

// Purpose: 'YYYY-MM-DD' for a local date.
function dateKey(d) {
     const pad = (x) => String(x).padStart(2, '0');
     return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Purpose: key for the week (Sunday to Saturday) containing a time: that Sunday's local date, 'YYYY-MM-DD'.
export function weekKey(ms) {
     const d = new Date(ms);
     d.setHours(0, 0, 0, 0);
     d.setDate(d.getDate() - d.getDay()); // back to Sunday
     return dateKey(d);
}

// Purpose: current recording state: { mode: 'on'|'paused'|'off', pausedUntil }.
// An expired pause reads as 'on'.
export async function getRecordingState(now = Date.now()) {
     const got = await chrome.storage.local.get({ [MODE_KEY]: 'off', [PAUSE_KEY]: 0 }); // off until the user turns it on
     const mode = got[MODE_KEY];
     const until = Number(got[PAUSE_KEY]) || 0;
     if (mode === 'off') return { mode: 'off', pausedUntil: 0 };
     if (mode === 'paused' && until > now) return { mode: 'paused', pausedUntil: until };
     return { mode: 'on', pausedUntil: 0 };
}

// Purpose: turn recording on, off, or pause it for 24 hours from now (turning on with no data restarts the "since" date).
export function setRecordingMode(mode) {
     if (mode === 'paused') {
          return chrome.storage.local.set({ [MODE_KEY]: 'paused', [PAUSE_KEY]: Date.now() + PAUSE_MS });
     }
     const on = mode !== 'off';
     const saved = chrome.storage.local.set({ [MODE_KEY]: on ? 'on' : 'off', [PAUSE_KEY]: 0 });
     if (!on) return saved;
     // Nothing recorded yet: "since" starts now, not at install time.
     return saved.then(() =>
          updateUsage((data) => {
               if (!Object.keys(data.items).length) data.trackingSince = Date.now();
          })
     );
}

// Purpose: erase ALL click history and restart counting from now (cannot be undone).
export function eraseAllUsage() {
     return updateUsage((data) => {
          data.items = {};
          data.trackingSince = Date.now();
     });
}

// Purpose: erase the click history of the given bookmarks only (bookmarks stay).
export function eraseUsageFor(ids) {
     const list = (Array.isArray(ids) ? ids : [ids]).map(String);
     return updateUsage((data) => {
          for (const id of list) delete data.items[id];
     });
}

// Purpose: add one open to each given bookmark id (duplicates count once each time listed).
// Does nothing while recording is paused or off.
export async function recordBookmarkOpens(ids) {
     const list = (Array.isArray(ids) ? ids : [ids]).filter((id) => id != null).map(String);
     if (!list.length) return;
     if ((await getRecordingState()).mode !== 'on') return;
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

// Purpose: make sure the "counting started" date exists and the record is the
// current version (called once at startup).
export function ensureUsageTrackingStarted() {
     writeChain = writeChain
          .then(async () => {
               const got = await chrome.storage.local.get(KEY);
               if (got[KEY]?.trackingSince && Number(got[KEY].version) >= VERSION) return; // up to date
               await chrome.storage.local.set({ [KEY]: normalize(got[KEY]) });
          })
          .catch((err) => console.warn('[usage] start failed', err));
     return writeChain;
}

// Purpose: drop counts for bookmarks that were deleted (a removed folder takes its whole subtree).
export function forgetBookmarkUsage(removedNode, removedId) {
     const ids = [];
     // Collects the ids of the removed item and everything inside it.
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

// ----- reading the numbers (shared by the pop-ups and My Click History) -----

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
// Per-week rates stay hidden until counting has run this long (too noisy before).
export const PER_WEEK_MIN_DAYS = 7;

// Purpose: turn one bookmark's raw counts into the numbers people see.
// `data` = getBookmarkUsage() result; `bookmark` needs id and dateAdded.
export function summarizeUsage(data, bookmark, now = Date.now()) {
     const it = data?.items?.[String(bookmark?.id)] || null;
     const since = Number(data?.trackingSince) || now;
     const opens = Number(it?.n) || 0;
     const last = Number(it?.last) || 0;

     // Per week: opens over the COMPLETE weeks since start (the later of "saved" and
     // "counting started"), never less than one week so a brand-new bookmark doesn't
     // read as a huge rate.
     const countingDays = (now - since) / DAY_MS;
     let perWeek = null;
     if (countingDays >= PER_WEEK_MIN_DAYS) {
          const start = Math.max(since, Number(bookmark?.dateAdded) || 0);
          perWeek = opens / Math.max(1, Math.floor((now - start) / WEEK_MS));
     }

     // Weekly counts: last week with 3+ opens, and opens in the last 4 weeks (this week + 3 before).
     const weeks = weeksOf(data, it);
     let lastBusyWeek = null;
     for (const [wk, c] of Object.entries(weeks)) {
          if (Number(c) >= BUSY_WEEK_MIN_OPENS && (!lastBusyWeek || wk > lastBusyWeek)) lastBusyWeek = wk;
     }
     const recentKeys = new Set([0, 1, 2, 3].map((i) => weekKey(now - i * 7 * DAY_MS)));
     let recent4w = 0;
     for (const [wk, c] of Object.entries(weeks)) if (recentKeys.has(wk)) recent4w += Number(c) || 0;

     return {
          opens,
          perWeek,
          daysSinceLast: last ? Math.floor((startOfDay(now) - startOfDay(last)) / DAY_MS) : null,
          lastBusyWeek,
          recent4w,
          trackingSince: since,
     };
}

// Purpose: opens in roughly the last `days` days, from the weekly counts
// (a week counts if its Sunday is within the period, so it's week-accurate).
export function opensInLastDays(data, bookmarkId, days, now = Date.now()) {
     const it = data?.items?.[String(bookmarkId)];
     if (!it?.w || typeof it.w !== 'object') return 0;
     const w = weeksOf(data, it);
     const firstWeek = weekKey(now - (days - 1) * DAY_MS);
     let n = 0;
     for (const [wk, c] of Object.entries(w)) if (wk >= firstWeek) n += Number(c) || 0;
     return n;
}

// Purpose: local midnight for a time, so "days since" counts calendar days.
function startOfDay(ms) {
     const d = new Date(ms);
     d.setHours(0, 0, 0, 0);
     return d.getTime();
}

// Purpose: short date like "Dec 15, 2026" for messages and tooltips.
export function formatShortDate(ms) {
     return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

// Purpose: "Dec 7" style label for a week key ('YYYY-MM-DD' Sunday).
export function formatWeekLabel(wk) {
     if (!wk) return '';
     const [y, m, d] = wk.split('-').map(Number);
     const dt = new Date(y, m - 1, d);
     const sameYear = dt.getFullYear() === new Date().getFullYear();
     return dt.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
}

// Purpose: per-week number as text, always one decimal ("0.0", "1.4", "12.0");
// null = not enough counting yet.
export function formatPerWeek(v) {
     if (v == null) return null;
     return v.toFixed(1);
}

// Purpose: tooltip that explains why per-week is still blank.
export function perWeekPendingTip(trackingSince) {
     return `Appears after ${PER_WEEK_MIN_DAYS} days of counting (started ${formatShortDate(trackingSince)}).`;
}

// NOT USED for now (hover strip removed Dec 20, 2026; consider for future
// implementation, see usageStripFor in index.js).
// Purpose: the three-number stats strip (Opens | Per week | Since last) as HTML.
// Only numbers and fixed words go in, so no escaping is needed.
export function usageStatsHtml(s) {
     const pm = formatPerWeek(s.perWeek);
     const pmCell = pm == null
          ? `<b class="nm-usage__pending" title="${perWeekPendingTip(s.trackingSince)}">–</b>`
          : `<b>${pm}</b>`;
     let lastVal;
     let lastLbl = 'days since last';
     if (s.daysSinceLast == null) { lastVal = 'never'; lastLbl = 'opened'; }
     else if (s.daysSinceLast === 0) { lastVal = 'today'; lastLbl = 'last opened'; }
     else if (s.daysSinceLast === 1) { lastVal = '1'; lastLbl = 'day since last'; }
     else lastVal = String(s.daysSinceLast);
     const pmTitle = pm == null ? perWeekPendingTip(s.trackingSince) : 'Bookmark opens divided by complete weeks since start';
     return `
<div class="nm-usage" title="Opens from Navmark on this computer, counted since ${formatShortDate(s.trackingSince)}">
  <div class="nm-usage__cell"><b>${s.opens}</b><span>${s.opens === 1 ? 'open' : 'opens'}</span></div>
  <div class="nm-usage__cell" title="${pmTitle}">${pmCell}<span>per week</span></div>
  <div class="nm-usage__cell"><b>${lastVal}</b><span>${lastLbl}</span></div>
</div>`;
}

// NOT USED for now (Bookmark Manager line removed Dec 20, 2026; consider for future
// implementation, see usageLineFor in index.js).
// One short line for the Bookmark Manager, in label-size text, that reads
// sensibly from zero up: "0 opens · Rate: – per week · Days since last
// opened: –", filling in as numbers appear ("1 open · Rate: 0.5 per week ·
// Days since last opened: 0"). Rate stays "–" before 7 days of counting.
export function usageLineHtml(s) {
     const pm = formatPerWeek(s.perWeek);
     const rate = pm == null || !s.opens
          ? `<span class="nm-usage__pending" title="${perWeekPendingTip(s.trackingSince)}">–</span>`
          : pm;
     const since = s.daysSinceLast == null ? '–' : String(s.daysSinceLast);
     return `<div class="bm-usage-line" title="Opens from Navmark on this computer, counted since ${formatShortDate(s.trackingSince)}">${s.opens} ${s.opens === 1 ? 'open' : 'opens'} · Rate: ${rate} per week · Days since last opened: ${since}</div>`;
}

// Purpose: the hover pop-up's one small line: "Last opened today", "Last opened
// yesterday" or "Last opened N days ago"; '' when the bookmark was never opened.
export function lastOpenedLineHtml(s) {
     const d = s.daysSinceLast;
     if (d == null) return '';
     const when = d === 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
     return `<div class="nm-last-opened" title="Opens from Navmark on this computer, counted since ${formatShortDate(s.trackingSince)}">Last opened ${when}</div>`;
}
