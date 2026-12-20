// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// utils/searchEngines.js
// One list of web search engines for the top-bar search box (index.js) and the
// "Search selection" right-click menu (background.js).

// Storage key (chrome.storage.local) that holds the chosen engine's key.
export const ENGINE_STORAGE_KEY = 'web.selectedEngine';

// Engine for new installs. Existing users keep their saved choice.
export const DEFAULT_ENGINE_KEY = 'ddg';

// Menu order. 'browser' has no URL: it hands the query to the browser's own
// default search engine through the search API ("search" permission).
// icon = bundled logo in icons/engines/ (shown on the button and in the menu).
export const SEARCH_ENGINES = [
     { key: 'google', label: 'Google', url: 'https://www.google.com/search?q={q}' },
     { key: 'ddg', label: 'DuckDuckGo', url: 'https://duckduckgo.com/?q={q}' },
     { key: 'bing', label: 'Bing', url: 'https://www.bing.com/search?q={q}' },
     { key: 'brave', label: 'Brave', url: 'https://search.brave.com/search?q={q}' },
     {
          key: 'browser',
          label: 'Browser default',
          tooltipName: "your browser's default search engine",
          url: null,
     },
];

// Path of an engine's bundled icon.
export function engineIconUrl(key) {
     return `icons/engines/${key}.svg`;
}

// Engines that are gone, and what users who had picked them now get.
const RETIRED_ENGINES = { yahoo: 'ddg' };

// Returns a usable engine key: retired keys are mapped, unknown keys fall back to the default.
export function normalizeEngineKey(key) {
     const k = String(key || '').toLowerCase();
     if (RETIRED_ENGINES[k]) return RETIRED_ENGINES[k];
     if (k === 'browser' && !hasBrowserSearch()) return DEFAULT_ENGINE_KEY;
     return SEARCH_ENGINES.some((e) => e.key === k) ? k : DEFAULT_ENGINE_KEY;
}

// Looks up an engine's details by key (after normalizing it).
export function getEngine(key) {
     const k = normalizeEngineKey(key);
     return SEARCH_ENGINES.find((e) => e.key === k);
}

// True when this browser lets Navmark run a search with its default engine.
export function hasBrowserSearch() {
     return typeof chrome !== 'undefined' && typeof chrome.search?.query === 'function';
}

// Engines to show in the menu: hides "Browser default" where the search API is missing.
export function availableEngines() {
     return SEARCH_ENGINES.filter((e) => e.key !== 'browser' || hasBrowserSearch());
}

// Reads the saved engine key. Never-chosen means the new-install default;
// a retired engine (Yahoo) is switched to its replacement and saved.
export async function loadEngineKey() {
     const got = await chrome.storage.local.get(ENGINE_STORAGE_KEY);
     const saved = got[ENGINE_STORAGE_KEY];
     const key = normalizeEngineKey(saved);
     if (saved && saved !== key) {
          await chrome.storage.local.set({ [ENGINE_STORAGE_KEY]: key });
     }
     return key;
}

// On extension update: users who never picked an engine were on Google (the old
// default), so save 'google' for them before the new default could switch them.
// Also moves anyone saved on Yahoo to DuckDuckGo.
export async function migrateEngineOnUpdate() {
     const got = await chrome.storage.local.get(ENGINE_STORAGE_KEY);
     const saved = got[ENGINE_STORAGE_KEY];
     const key = saved ? normalizeEngineKey(saved) : 'google';
     if (saved !== key) await chrome.storage.local.set({ [ENGINE_STORAGE_KEY]: key });
}

// Runs a web search for text in a new tab with the given engine.
export async function runWebSearch(key, text) {
     const q = String(text || '').trim();
     if (!q) return;
     const engine = getEngine(key);
     if (engine.key === 'browser') {
          await chrome.search.query({ text: q, disposition: 'NEW_TAB' });
          return;
     }
     const url = engine.url.replace('{q}', encodeURIComponent(q));
     if (chrome?.tabs?.create) await chrome.tabs.create({ url });
     else window.open(url, '_blank', 'noopener,noreferrer');
}
