// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// popup.js — the small window that opens from Navmark's toolbar button (popup.html).
// It has a switch for "Use Navmark on new tabs" (saved in storage.sync under the
// old key 'useTabmarkOnNewTab') and an "Open Navmark" button. index.js reads the
// same key at startup to decide whether to show Navmark in a new tab.

// Wires the switch and the button once the pop-up has loaded.
document.addEventListener('DOMContentLoaded', () => {
  const toggle = document.getElementById('toggle-newtab');

  const openBtn = document.getElementById('open-tabmark'); // "Open Navmark" button (old id)

  if (!toggle || !openBtn) return;

  // Legacy storage key (keep for backwards compatibility)
  const KEY_USE_NAVMARK_ON_NEW_TAB = 'useTabmarkOnNewTab';

  // Load current setting
  chrome.storage.sync.get({ [KEY_USE_NAVMARK_ON_NEW_TAB]: true }, (items) => {
    toggle.checked = !!items[KEY_USE_NAVMARK_ON_NEW_TAB];
  });

  // Save when user flips it
  toggle.addEventListener('change', () => {
    chrome.storage.sync.set({ [KEY_USE_NAVMARK_ON_NEW_TAB]: !!toggle.checked });
  });

  // Let user open Navmark in a normal tab at any time
  openBtn.addEventListener('click', () => {
    chrome.tabs.create({
      url: chrome.runtime.getURL('index.html?source=popup'),
    });
  });
});
