// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// settingsPanel.js
// The Settings panel: slides in over the right side of the Navmark page
// (it overlays the grid; nothing moves underneath). Every change applies
// right away, so the page behind it is the live preview.
// Closes with the X button, the Escape key, or a click anywhere outside it.
// The form itself comes from settingsForm.js, shared with options.html.

import { renderSettingsForm } from './settingsForm.js';

let panel = null;
let returnFocusTo = null;

// Builds the panel once (header with ×, body for the form, footer with a link to
// the full Settings page and the version) and wires Esc and click-outside to close it.
function buildPanel() {
     panel = document.createElement('aside');
     panel.id = 'settings-panel';
     panel.className = 'settings-panel';
     panel.setAttribute('role', 'dialog');
     panel.setAttribute('aria-modal', 'false');
     panel.setAttribute('aria-labelledby', 'settings-panel-title');
     panel.hidden = true;
     panel.innerHTML = `
          <div class="settings-panel-header">
               <h2 id="settings-panel-title">Settings</h2>
               <button type="button" class="settings-panel-close" aria-label="Close settings" title="Close (Esc)">&times;</button>
          </div>
          <div class="settings-panel-body"></div>
          <div class="settings-panel-footer">
               <a href="options.html" class="settings-panel-fullpage">Open the full Settings page</a>
               <span class="settings-panel-version"></span>
          </div>`;
     document.body.appendChild(panel);

     panel.querySelector('.settings-panel-close').addEventListener('click', closeSettingsPanel);
     panel.querySelector('.settings-panel-version').textContent =
          'Navmark v' + chrome.runtime.getManifest().version;

     // Escape closes (capture, so it wins over other Escape handlers while open)
     document.addEventListener(
          'keydown',
          (e) => {
               if (e.key === 'Escape' && isSettingsPanelOpen()) {
                    e.stopPropagation();
                    closeSettingsPanel();
               }
          },
          true
     );

     // A click outside closes. The click still goes through to whatever was clicked.
     document.addEventListener(
          'pointerdown',
          (e) => {
               if (isSettingsPanelOpen() && !panel.contains(e.target)) {
                    // Same signal dropdowns give: this press only closes Settings,
                    // so index.js leaves the bookmark/folder selection alone.
                    window.__settingsJustClosedAt = Date.now();
                    closeSettingsPanel();
               }
          },
          true
     );
}

// True while the Settings panel is showing.
export function isSettingsPanelOpen() {
     return !!panel && !panel.hidden;
}

// Opens the panel with a freshly built form (so it shows current values) and
// slides it in. Remembers where focus was, to put it back on close.
export function openSettingsPanel() {
     if (!panel) buildPanel();
     if (isSettingsPanelOpen()) return;

     // Rebuild the form each time so it shows current values,
     // even if settings changed in another tab since last time.
     renderSettingsForm(panel.querySelector('.settings-panel-body'));

     returnFocusTo = document.activeElement;
     panel.hidden = false;
     // next frame, so the slide-in transition runs
     requestAnimationFrame(() => panel.classList.add('open'));
     panel.querySelector('.settings-panel-close').focus();
}

// Hides the panel and returns focus to where it was before it opened.
export function closeSettingsPanel() {
     if (!isSettingsPanelOpen()) return;
     panel.classList.remove('open');
     panel.hidden = true;
     if (returnFocusTo && document.contains(returnFocusTo)) returnFocusTo.focus?.();
     returnFocusTo = null;
}
