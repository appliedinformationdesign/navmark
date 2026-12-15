//howto.js
import { applyThemeSetting, followSystemTheme } from './utils/theme.js';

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

