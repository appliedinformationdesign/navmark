// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// options.js for options.html (the full Settings page).
// The settings form and its wiring live in settingsForm.js, shared with the
// Settings panel on the main Navmark page.

import { setupMessageRouter } from './messageRouter.js';
import { dlog } from './utils/logger.js';
import { applyThemeSetting, followSystemTheme } from './utils/theme.js';
import { renderSettingsForm, watchBackgroundChanges } from './settingsForm.js';

dlog('✅ options.js loaded'); // prints in dev, silent in production

// Runs fn now if the page has loaded, or as soon as it has.
const onReady = (fn) =>
     document.readyState === 'loading'
          ? document.addEventListener('DOMContentLoaded', fn, { once: true })
          : fn();

setupMessageRouter({
     onBookmarkChange: (action, data) => {
          // Options page has no folder view to refresh; log only.
          dlog(`🔁 Bookmark ${action}`, data);
     },
     onSettingsChange: (newSettings) => {
          dlog('⚙️ Settings changed:', newSettings);
     },
     onThemeChange: (theme) => {
          dlog('🌓 Theme changed (received via router):', theme);
          applyThemeSetting(theme);
     },
});

onReady(() => {
     // Apply the saved theme to this page
     chrome.storage.sync.get('theme', ({ theme }) => applyThemeSetting(theme || 'light'));
     followSystemTheme();

     const mount = document.getElementById('settings-form');
     if (mount) renderSettingsForm(mount);

     // Background changed in another Navmark tab: re-apply here
     watchBackgroundChanges();

     // Floating "Back" button returns to Navmark
     document.getElementById('return-floating')?.addEventListener('click', () => {
          window.location.href = chrome.runtime.getURL('index.html') + '?source=back';
     });

     // Show the real version from manifest.json in the footer
     const el = document.getElementById('version-label');
     if (el) el.textContent = 'v' + chrome.runtime.getManifest().version;
});

// Navmark by Applied Information Design - Helping people get organized and happy
// https://appliedinformationdesign.com
