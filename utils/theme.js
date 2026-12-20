// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// utils/theme.js
// One place that turns the saved theme setting into the page's look.
// The setting is 'light', 'dark' or 'system'. 'system' follows the
// computer's light/dark mode and switches live when that changes.

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
let followingSystem = false;

// Turn a saved setting into 'light' or 'dark'. Unknown or missing = light.
export function resolveTheme(setting) {
     if (setting === 'dark') return 'dark';
     if (setting === 'system') return darkQuery.matches ? 'dark' : 'light';
     return 'light';
}

// Apply a saved setting to this page (sets <html data-theme>).
export function applyThemeSetting(setting) {
     document.documentElement.setAttribute('data-theme', resolveTheme(setting));
}

// Re-apply the theme when the computer's mode changes, if the saved setting
// is 'system'. Safe to call more than once; only one listener is added.
export function followSystemTheme() {
     if (followingSystem) return;
     followingSystem = true;
     darkQuery.addEventListener('change', () => {
          chrome.storage.sync.get('theme', ({ theme }) => {
               if (theme === 'system') applyThemeSetting('system');
          });
     });
}
