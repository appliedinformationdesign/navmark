// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// settingsForm.js
// The Settings form, shown in the Settings panel that slides in over the right
// side of index.html (settingsPanel.js calls renderSettingsForm(container)).
// The markup and all the wiring live here. (It used to be shared with a
// separate options.html page, which was retired as a duplicate.)
//
// "Live preview": every control saves as soon as it changes. Theme and
// background are applied straight to the current page. Other open Navmark
// tabs pick changes up through chrome.storage.onChanged (sync settings),
// runtime messages, or the window "storage" event (background, which lives
// in localStorage).

import { dlog } from './utils/logger.js';
import { applyThemeSetting } from './utils/theme.js';
import {
     getRecordingState,
     setRecordingMode,
     eraseAllUsage,
     formatShortDate,
     MODE_KEY,
     PAUSE_KEY,
} from './utils/usageStats.js';
import {
     pickBookmarksBar,
     rememberRootFolders,
     rootFolderSuffix,
     isHiddenRootFolder,
} from './utils/bookmarkRoots.js';

// Shows a notice in the Navmark dialog when it is on the page (new tab), else the browser's alert (full Settings page).
function showNotice(text) {
     if (typeof window.navmarkAlert === 'function') return window.navmarkAlert({ title: 'Navmark', messageText: String(text) });
     window.alert(text);
}

// ---------- keys and limits ----------
const KEY_HIDE_CLOCK = 'hideClock';
const KEY_HIDE_FOLDER_DOTS = 'hideFolderDots';
const KEY_HIDE_HOVERCARD = 'opt.hideHovercard';
const KEY_HIDE_FOLDER_HOVERCARD = 'opt.hideFolderHovercard';
const MAX_BG_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB

// localStorage keys that make up the custom background
export const BACKGROUND_KEYS = [
     'customBackgroundColor',
     'savedOverrideColor',
     'backgroundImage',
     'backgroundImageName',
];

// Best-effort runtime message; swallows "no receiver" errors silently.
function safeSendMessage(message) {
     try {
          chrome.runtime.sendMessage(message, () => void chrome.runtime.lastError);
     } catch (_) {
          // Extension context may be invalidated; ignore.
     }
}

// ---------- markup ----------

// Choices for the button-group settings: [stored value, button text].
const THEME_CHOICES = [
     ['light', 'Light'],
     ['dark', 'Dark'],
     ['system', 'System'],
];
const SIZE_CHOICES = [
     ['large', 'Large'],
     ['medium', 'Medium'],
     ['compact', 'Compact'],
];
const PLACEMENT_CHOICES = [
     ['below', 'Below'],
     ['grid', 'In grid'],
     ['both', 'Both'],
];

// One-line explanation under the Folders buttons, per choice.
const PLACEMENT_HINTS = {
     below: 'Folders sit below your bookmarks, A to Z.',
     grid: 'Folders mix and move with bookmarks in grid.',
     both: 'Folders show in the grid and again below, A to Z.',
};

const GRID_MAX_COLUMNS = 19;
const GRID_FALLBACK_COLUMNS = 8; // where the stepper starts from Auto if the grid can't be measured

// Markup for a row of buttons that act like radio buttons (one is pressed).
// extra: optional markup placed under the buttons (e.g. a hint line).
function segmentedHtml(id, label, choices, extra = '') {
     const buttons = choices
          .map(
               ([value, text]) =>
                    `<button type="button" data-value="${value}" aria-pressed="false">${text}</button>`
          )
          .join('');
     return `
  <div class="form-row">
    <label id="${id}-label">${label}</label>
    <div id="${id}" class="seg" role="group" aria-labelledby="${id}-label">${buttons}</div>${extra}
  </div>`;
}

const FORM_HTML = `
<div class="options-section settings-form">
${segmentedHtml('theme-buttons', 'Theme', THEME_CHOICES)}

  <div class="form-row">
    <label for="bg-color-picker">Background color</label>
    <div class="ctl-line">
      <input id="bg-color-picker" type="color" value="#e3f2fd">
      <button id="reset-bg-color" type="button">Reset</button>
    </div>
  </div>

  <div class="form-row">
    <label>Background image (under 2 MB)</label>
    <div class="ctl-line">
      <input id="bg-image-input" type="file" accept="image/*" class="sr-only">
      <button id="bg-image-toggle" class="imageToggleBtn" type="button">Select Background Image</button>
      <span id="file-name-display" class="file-name" style="display:none;"></span>
    </div>
  </div>

  <div class="form-row">
    <label id="grid-columns-label">Grid columns</label>
    <div class="ctl-line" role="group" aria-labelledby="grid-columns-label">
      <div class="stepper">
        <button type="button" id="grid-columns-down" aria-label="Fewer columns">&minus;</button>
        <output id="grid-columns-value" aria-live="polite">Auto</output>
        <button type="button" id="grid-columns-up" aria-label="More columns">+</button>
      </div>
      <button type="button" id="grid-columns-auto" class="auto-chip" hidden
              title="Back to Auto: as many columns as fit the window">Auto</button>
    </div>
  </div>
${segmentedHtml('icon-size-buttons', 'Bookmark size', SIZE_CHOICES)}

${segmentedHtml(
     'folder-placement-buttons',
     'Folders',
     PLACEMENT_CHOICES,
     '<div id="folder-placement-hint" class="setting-hint"></div>'
)}

  <div class="form-row row-default-folder">
    <label for="default-folder-select">Default start folder</label>
    <select id="default-folder-select"></select>
  </div>

  <div class="form-row checkbox">
    <label>
      <input id="resume-last-folder-toggle" type="checkbox">Resume in the last open folder (recommended). Overrides the start folder.
    </label>
  </div>

  <div class="form-row checkbox">
    <label>
      <input type="checkbox" id="opt-show-clock">Show date and time clock
    </label>
  </div>

  <div class="form-row checkbox">
    <label>
      <input type="checkbox" id="opt-show-folder-dots">Show neighbor-folder dots (step between folders at the same level)
    </label>
  </div>

  <div class="form-row checkbox">
    <label>
      <input type="checkbox" id="opt-show-hoverhint">Show Bookmark Manager pop-up
    </label>
  </div>

  <div class="form-row checkbox">
    <label>
      <input type="checkbox" id="opt-show-folder-hoverhint">Show Folder Manager pop-up
    </label>
  </div>

  <div class="form-row checkbox">
    <label class="option-toggle">
      <input type="checkbox" id="use-favicon-service">Show site icons (from websites and Google’s favicon service). Off: letter icons only.
    </label>
  </div>

${segmentedHtml(
     'click-history-buttons',
     'Bookmark use',
     [
          ['on', 'On'],
          ['paused', 'Pause 24 hours'],
          ['off', 'Off'],
     ],
     `<div id="click-history-hint" class="setting-hint"></div>
    <div class="ctl-line ctl-under"><button id="erase-click-history" type="button">Erase all bookmark use…</button></div>`
)}

</div>`;

// ---------- background (shared with index.js) ----------

// Apply the saved background image or color to this page.
// Image wins over color; with neither, the theme's default shows.
export function applyStoredBackground() {
     const rootStyle = document.documentElement.style;
     const savedColor = localStorage.getItem('customBackgroundColor');
     const savedImage = localStorage.getItem('backgroundImage');

     if (savedImage) {
          rootStyle.setProperty('--background-image', `url(${savedImage})`);
     } else {
          rootStyle.removeProperty('--background-image');
          if (savedColor) rootStyle.setProperty('--background-color', savedColor);
          else rootStyle.removeProperty('--background-color');
     }
}

// Re-apply the background whenever another Navmark page changes it.
// (The browser fires "storage" only in the *other* pages, never the one that wrote.)
export function watchBackgroundChanges(onChange) {
     window.addEventListener('storage', (e) => {
          if (e.key !== null && !BACKGROUND_KEYS.includes(e.key)) return;
          applyStoredBackground();
          onChange?.();
     });
}

// ---------- form wiring ----------
// Each setup function gets the form's root element and wires one setting.

// Wire a row of segmented buttons to one stored setting.
// Shows the saved choice as pressed; a click saves it and calls onChoose.
function setupSegmented(root, { id, area, key, defaultValue, onChoose }) {
     const group = root.querySelector('#' + id);
     const buttons = [...group.querySelectorAll('button[data-value]')];

     // Mark one button as pressed
     const show = (value) => {
          buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === value)));
     };

     chrome.storage[area].get({ [key]: defaultValue }, (res) => {
          const value = buttons.some((b) => b.dataset.value === res[key]) ? res[key] : defaultValue;
          show(value);
          onChoose?.(value, { initial: true });
     });

     group.addEventListener('click', (e) => {
          const btn = e.target.closest('button[data-value]');
          if (!btn || btn.getAttribute('aria-pressed') === 'true') return;
          const value = btn.dataset.value;
          show(value);
          chrome.storage[area].set({ [key]: value });
          onChoose?.(value, { initial: false });
     });
}

// Theme: Light / Dark / System. Applies to this page at once and tells other pages.
function setupThemeButtons(root) {
     setupSegmented(root, {
          id: 'theme-buttons',
          area: 'sync',
          key: 'theme',
          defaultValue: 'light',
          // When the user picks a theme: apply it here and tell other Navmark pages.
          onChoose: (theme, { initial }) => {
               if (initial) return;
               applyThemeSetting(theme);
               safeSendMessage({ type: 'themeChanged', theme });
          },
     });
}

// Wires the background color swatch and its Reset button. The color is kept in
// localStorage ('customBackgroundColor'); Reset stops using it but remembers it.
function setupColorPicker(root) {
     const picker = root.querySelector('#bg-color-picker');
     const resetBtn = root.querySelector('#reset-bg-color');

     // Swatch shows the active override, or the remembered preset
     const active = localStorage.getItem('customBackgroundColor');
     const preset = localStorage.getItem('savedOverrideColor');
     picker.value = (active || preset || '#FFFFFF').toLowerCase();

     // Picking a color: apply it and remember it as the preset
     picker.addEventListener('input', () => {
          const color = picker.value.toUpperCase();
          localStorage.setItem('customBackgroundColor', color); // active override
          localStorage.setItem('savedOverrideColor', color); // remembered preset
          applyStoredBackground();
     });

     // Reset: stop using the override, but keep the preset in the swatch
     resetBtn.addEventListener('click', () => {
          const last = localStorage.getItem('customBackgroundColor') || picker.value.toUpperCase();
          localStorage.setItem('savedOverrideColor', last);
          localStorage.removeItem('customBackgroundColor');
          applyStoredBackground();
     });
}

// True if a background image is saved.
const hasBgImage = () => !!localStorage.getItem('backgroundImage');

// Button label and file name follow whether an image is saved
function showImageState(root) {
     const btn = root.querySelector('#bg-image-toggle');
     const nameSpan = root.querySelector('#file-name-display');
     const on = hasBgImage();
     btn.textContent = on ? 'Clear Image' : 'Select Background Image';
     btn.setAttribute('aria-pressed', on ? 'true' : 'false');
     nameSpan.textContent = on
          ? localStorage.getItem('backgroundImageName') || '(custom image)'
          : '';
     nameSpan.style.display = on ? 'inline' : 'none';
}

// Wires the Select / Remove Background Image button: reads the chosen file,
// refuses ones over the size limit, saves it in localStorage and applies it.
function setupBackgroundImage(root) {
     const btn = root.querySelector('#bg-image-toggle');
     const input = root.querySelector('#bg-image-input');
     const maxKb = Math.round(MAX_BG_IMAGE_BYTES / 1024);

     showImageState(root);

     // One button: "Select" when there is no image, "Clear" when there is
     btn.addEventListener('click', () => {
          if (!hasBgImage()) {
               input.click();
               return;
          }
          localStorage.removeItem('backgroundImage');
          localStorage.removeItem('backgroundImageName');
          applyStoredBackground();
          showImageState(root);
          safeSendMessage({ type: 'backgroundChanged' });
     });

     input.addEventListener('change', () => {
          const file = input.files && input.files[0];
          input.value = ''; // allow picking the same file again later
          if (!file) return;

          if (file.size > MAX_BG_IMAGE_BYTES) {
               showNotice(
                    `This image is too large (${Math.round(file.size / 1024)} KB).\n` +
                         `Please choose a background image under ${maxKb} KB.`
               );
               return;
          }

          const reader = new FileReader();
          // File read: save the image (or explain it's too large), apply it and tell other pages.
          reader.onload = (e) => {
               try {
                    localStorage.setItem('backgroundImage', e.target.result);
                    localStorage.setItem('backgroundImageName', file.name);
               } catch (err) {
                    console.error('Failed to store background image in localStorage:', err);
                    localStorage.removeItem('backgroundImage');
                    showNotice(
                         'This image is too large to save for future sessions.\n' +
                              `Please choose a smaller file (under ${maxKb} KB).`
                    );
               }
               applyStoredBackground();
               showImageState(root);
               safeSendMessage({ type: 'backgroundChanged' });
          };
          reader.readAsDataURL(file);
     });
}

// How many columns the grid shows right now (Auto mode), or a fallback
// when there is no grid on the page.
function currentGridColumnCount() {
     const grid = document.getElementById('bookmark-grid');
     if (!grid) return GRID_FALLBACK_COLUMNS;
     const tracks = getComputedStyle(grid)
          .gridTemplateColumns.split(' ')
          .filter((t) => parseFloat(t) > 0);
     return Math.min(GRID_MAX_COLUMNS, Math.max(1, tracks.length || GRID_FALLBACK_COLUMNS));
}

// Grid columns stepper: [− n +]. Shows "Auto" in Auto mode; once a number is
// chosen, an Auto button appears beside it to go back. Stored as 'auto' or '1'..'19'.
function setupGridStepper(root) {
     const out = root.querySelector('#grid-columns-value');
     const down = root.querySelector('#grid-columns-down');
     const up = root.querySelector('#grid-columns-up');
     const autoBtn = root.querySelector('#grid-columns-auto');
     let value = 'auto';

     // Show a value; save it unless this is the first load
     const set = (next, save = true) => {
          value = next;
          const isAuto = value === 'auto';
          out.textContent = isAuto ? 'Auto' : value;
          autoBtn.hidden = isAuto; // the stepper already says "Auto"
          down.disabled = !isAuto && Number(value) <= 1;
          up.disabled = !isAuto && Number(value) >= GRID_MAX_COLUMNS;
          if (save) chrome.storage.sync.set({ gridColumns: value });
     };

     chrome.storage.sync.get('gridColumns').then(({ gridColumns }) => {
          const n = parseInt(gridColumns, 10);
          set(Number.isFinite(n) && n > 0 ? String(Math.min(n, GRID_MAX_COLUMNS)) : 'auto', false);
     });

     // From Auto, the first step starts at the number of columns showing now
     const step = (delta) => {
          const from = value === 'auto' ? currentGridColumnCount() : Number(value);
          const target = value === 'auto' ? from + (delta > 0 ? 1 : -1) : from + delta;
          set(String(Math.min(GRID_MAX_COLUMNS, Math.max(1, target))));
     };
     down.addEventListener('click', () => step(-1));
     up.addEventListener('click', () => step(1));
     autoBtn.addEventListener('click', () => {
          if (value !== 'auto') set('auto');
     });
}

// Bookmark size: Large / Medium / Compact.
function setupIconSizeButtons(root) {
     setupSegmented(root, {
          id: 'icon-size-buttons',
          area: 'sync',
          key: 'iconSize',
          defaultValue: 'large',
     });
}

// Where folder cards appear (gridFolders.js reads this and redraws the page).
// The hint line under the buttons follows the choice.
function setupFolderPlacementButtons(root) {
     const hint = root.querySelector('#folder-placement-hint');
     setupSegmented(root, {
          id: 'folder-placement-buttons',
          area: 'sync',
          key: 'folderPlacement',
          defaultValue: 'below',
          // Updates the hint under the Folders setting for the chosen placement.
          onChoose: (value) => {
               hint.textContent = PLACEMENT_HINTS[value] || '';
          },
     });
}

// Folder path for the start-folder list, shortened in the middle when long:
// "Bookmarks bar › … › Recipes". Keeps the list about as wide as the panel.
const PATH_SEPARATOR = ' › ';
const PATH_MAX_CHARS = 48;
// Shortens a long folder path in the middle (see the note above).
function shortFolderLabel(parts) {
     const full = parts.join(PATH_SEPARATOR);
     if (full.length <= PATH_MAX_CHARS || parts.length < 2) return clipEnd(full, PATH_MAX_CHARS);
     const first = parts[0];
     const last = parts[parts.length - 1];
     const head =
          parts.length > 2 ? first + PATH_SEPARATOR + '…' + PATH_SEPARATOR : first + PATH_SEPARATOR;
     return head + clipEnd(last, Math.max(12, PATH_MAX_CHARS - head.length));
}

// Cut text to max characters, ending with "…" when cut.
function clipEnd(text, max) {
     return text.length <= max ? text : text.slice(0, max - 1).trimEnd() + '…';
}

// Fill the Default Start Folder list. New users default to the Bookmarks bar.
async function setupDefaultFolderSelect(root) {
     const sel = root.querySelector('#default-folder-select');
     // Hovering the closed list shows the chosen folder's full path
     const showFullPath = () => {
          sel.title = sel.selectedOptions[0]?.title || '';
     };
     sel.addEventListener('change', () => {
          chrome.storage.local.set({ defaultFolderId: sel.value });
          showFullPath();
     });

     const [treeRoot] = await chrome.bookmarks.getTree();
     const folders = [];
     // Bookmarks Bar by folder type (Chrome can have a Google-account and a this-device copy)
     const bookmarksBarId = pickBookmarksBar(treeRoot)?.id || null;
     rememberRootFolders(treeRoot);

     // Walk the tree. The invisible root (no title) is listed as "Top level".
     (function collect(node, path) {
          if (node.url) return;
          if (path.length === 0 && isHiddenRootFolder(node.id)) return; // empty this-computer-only twin
          const isRoot = path.length === 0 && !node.title;
          // The this-computer-only copy of a duplicated top folder gets "(not synced)"
          const name = (node.title || '(untitled)') + (path.length === 0 ? rootFolderSuffix(node.id) : '');
          const newPath = isRoot ? [] : [...path, name];
          folders.push({
               id: node.id,
               label: isRoot ? 'Top level (all bookmarks)' : shortFolderLabel(newPath),
               full: isRoot ? 'Top level (all bookmarks)' : newPath.join(PATH_SEPARATOR),
          });

          node.children?.forEach((child) => collect(child, newPath));
     })(treeRoot, []);

     sel.innerHTML = '';
     for (const f of folders) {
          const opt = document.createElement('option');
          opt.value = f.id;
          opt.textContent = f.label;
          opt.title = f.full; // full path on hover
          sel.appendChild(opt);
     }

     // Show the saved folder. If none is saved, or it was deleted, use the Bookmarks bar.
     const { defaultFolderId } = await chrome.storage.local.get('defaultFolderId');
     if (defaultFolderId && folders.some((f) => f.id === defaultFolderId)) {
          sel.value = defaultFolderId;
     } else if (bookmarksBarId) {
          sel.value = bookmarksBarId;
          chrome.storage.local.set({ defaultFolderId: bookmarksBarId });
          dlog('💾 Initialized defaultFolderId to Bookmarks bar:', bookmarksBarId);
     }
     showFullPath();
}

// A checkbox backed by one stored value.
// invert: the box shows "show X" while storage keeps "hide X".
function setupCheckbox(root, { id, area, key, defaultValue, invert = false, message }) {
     const cb = root.querySelector('#' + id);
     const store = chrome.storage[area];

     store.get({ [key]: defaultValue }, (res) => {
          cb.checked = invert ? !res[key] : !!res[key];
     });

     cb.addEventListener('change', () => {
          const value = invert ? !cb.checked : cb.checked;
          store.set({ [key]: value }, () => {
               if (message) safeSendMessage({ type: message, value });
          });
     });
}

// Bookmark use (click history): On / Pause 24 hours / Off, plus "Erase all". Stored on this
// computer only. A pause ends by itself; the hint says when.
function setupClickHistoryControls(root) {
     const group = root.querySelector('#click-history-buttons');
     const hint = root.querySelector('#click-history-hint');
     const buttons = [...group.querySelectorAll('button[data-value]')];

     // Purpose: show the current state on the buttons and in the hint line.
     const show = async () => {
          const st = await getRecordingState();
          buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === st.mode)));
          const time = st.pausedUntil
               ? new Date(st.pausedUntil).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
               : '';
          hint.textContent =
               st.mode === 'off'
                    ? 'Off. Bookmark use is not counted. Anything already recorded is kept until you erase it.'
                    : st.mode === 'paused'
                      ? `Paused until ${time}. Bookmark use is not counted.`
                      : 'Counts bookmark use in Navmark.';
     };
     show();

     group.addEventListener('click', async (e) => {
          const btn = e.target.closest('button[data-value]');
          if (!btn) return;
          const wasOff = (await getRecordingState()).mode === 'off';
          await setRecordingMode(btn.dataset.value); // Pause again restarts the 24 hours
          await show();
          // First turn-on from Off: a one-time reassurance in the hint line.
          if (wasOff && btn.dataset.value === 'on') hint.textContent = 'On. It stays on this computer, and you can erase it any time.';
     });

     // Another page (or the pause running out) may change it.
     chrome.storage.onChanged.addListener((changes, area) => {
          if (area === 'local' && (changes[MODE_KEY] || changes[PAUSE_KEY])) show();
     });

     root.querySelector('#erase-click-history').addEventListener('click', async () => {
          const ask = window.navmarkConfirm
               ? window.navmarkConfirm({
                      title: 'Erase all bookmark use?',
                      messageText:
                           'This erases every record of bookmark use (counts and dates) that Navmark has kept on this computer. Your bookmarks are not touched. Recording starts again today, unless bookmark use is turned off.',
                      showCannotBeUndone: true,
                      okText: 'Erase all',
                      okDanger: true,
                      safeDefault: true,
                 })
               : Promise.resolve(confirm('Erase all bookmark use? Your bookmarks are not touched. This cannot be undone.'));
          if (!(await ask)) return;
          await eraseAllUsage();
          hint.textContent = `Bookmark use erased (${formatShortDate(Date.now())}).`;
          setTimeout(show, 4000);
     });
}

// Build the form inside `container` and wire every control.
export function renderSettingsForm(container) {
     container.innerHTML = FORM_HTML;
     const root = container;

     setupThemeButtons(root);
     setupColorPicker(root);
     setupBackgroundImage(root);
     setupGridStepper(root);
     setupIconSizeButtons(root);
     setupFolderPlacementButtons(root);
     setupDefaultFolderSelect(root).catch((err) =>
          console.warn('[settings] could not load folders', err)
     );

     setupCheckbox(root, {
          id: 'resume-last-folder-toggle',
          area: 'local',
          key: 'resumeLastFolder',
          defaultValue: true,
     });
     setupCheckbox(root, {
          id: 'opt-show-clock',
          area: 'sync',
          key: KEY_HIDE_CLOCK,
          defaultValue: false,
          invert: true,
          message: 'HIDE_CLOCK_CHANGED',
     });
     setupCheckbox(root, {
          id: 'opt-show-folder-dots',
          area: 'sync',
          key: KEY_HIDE_FOLDER_DOTS,
          defaultValue: false,
          invert: true,
          message: 'HIDE_FOLDER_DOTS_CHANGED',
     });
     setupCheckbox(root, {
          id: 'opt-show-hoverhint',
          area: 'sync',
          key: KEY_HIDE_HOVERCARD,
          defaultValue: false,
          invert: true,
          message: 'HIDE_HOVERCARD_CHANGED',
     });
     setupCheckbox(root, {
          id: 'opt-show-folder-hoverhint',
          area: 'sync',
          key: KEY_HIDE_FOLDER_HOVERCARD,
          defaultValue: false,
          invert: true,
     });
     setupCheckbox(root, {
          id: 'use-favicon-service',
          area: 'sync',
          key: 'useFaviconService',
          defaultValue: true,
     });

     setupClickHistoryControls(root);

     applyStoredBackground();
     return root;
}
