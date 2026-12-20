// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// howto.js — script for howto.html, the How-To / help page.
// Shows the version number, wires the floating Back button, applies the saved
// theme and background, and shows Chrome- or Firefox-specific text.
import { applyThemeSetting, followSystemTheme } from './utils/theme.js';

// Sets up the page once it has loaded.
document.addEventListener('DOMContentLoaded', async () => {
  // Version label
  const versionLabel = document.getElementById('version-label');
  if (versionLabel) {
    versionLabel.textContent = 'v' + chrome.runtime.getManifest().version;
  }

  // Back button
  const btn = document.getElementById('return-floating');
  if (btn) {
    btn.addEventListener('click', () => {
      window.location.href = chrome.runtime.getURL('index.html') + '?source=back';
    });
  }

  // Apply theme (matches your options behavior)
  try {
    const { theme } = await chrome.storage.sync.get('theme');
    applyThemeSetting(theme || 'light');
    followSystemTheme();
  } catch {
    document.documentElement.setAttribute('data-theme', 'light');
  }

  // Show browser-specific content (chrome-only / firefox-only spans and divs)
  if (globalThis.NAVMARK_IS_FIREFOX) {
    document.querySelectorAll('.chrome-only').forEach(el => { el.hidden = true; });
    document.querySelectorAll('.firefox-only').forEach(el => { el.hidden = false; });
  }

  // Apply background color / image (same logic as loadBackgroundTheme in options.js)
  const savedImage = localStorage.getItem('backgroundImage');
  const savedColor = localStorage.getItem('customBackgroundColor');
  if (savedImage) {
    document.documentElement.style.setProperty('--background-image', `url(${savedImage})`);
  } else {
    document.documentElement.style.removeProperty('--background-image');
    if (savedColor) {
      document.documentElement.style.setProperty('--background-color', savedColor);
    } else {
      document.documentElement.style.removeProperty('--background-color');
    }
  }
});

