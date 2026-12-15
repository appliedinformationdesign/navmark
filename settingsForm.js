// settingsForm.js
// The Settings form, shared by two places:
//   - options.html (the full Settings page)
//   - the Settings panel that slides in over the right side of index.html
// Both call renderSettingsForm(container). The markup and all the wiring live
// only here, so a new setting is added once and shows up in both places.
//
// "Live preview": every control saves as soon as it changes. Theme and
// background are applied straight to the current page. Other open Navmark
// tabs pick changes up through chrome.storage.onChanged (sync settings),
// runtime messages, or the window "storage" event (background, which lives
// in localStorage).

import { dlog } from './utils/logger.js';

// ---------- keys and limits ----------
const KEY_HIDE_CLOCK = 'hideClock';
const KEY_HIDE_FOLDER_DOTS = 'hideFolderDots';
const KEY_HIDE_HOVERCARD = 'opt.hideHovercard';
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
function gridColumnOptions() {
     let html = '<option value="auto">Auto</option>';
     for (let n = 1; n <= 19; n++) html += `<option value="${n}">${n}</option>`;
     return html;
}

const FORM_HTML = `
<div class="options-section settings-form">

  <div class="form-row">
    <label for="theme-selector">Set Light or Dark Color Theme:</label>
    <select id="theme-selector" class="grow">
      <option value="light">Light</option>
      <option value="dark">Dark</option>
    </select>
  </div>

  <div class="form-row">
    <label for="bg-color-picker">Background Override Color:</label>
    <input id="bg-color-picker" type="color" value="#e3f2fd"
           style="width:48px; height:32px; vertical-align:middle; margin-right:4px;">
    <button id="reset-bg-color" type="button">Reset</button>
  </div>

  <div class="form-row">
    <label>Background Image (Under 2MB):</label>
    <input id="bg-image-input" type="file" accept="image/*" class="sr-only">
    <button id="bg-image-toggle" class="imageToggleBtn" type="button">Select Background Image</button>
    <span id="file-name-display" class="file-name" style="display:none;"></span>
  </div>

  <div class="form-row">
    <label for="grid-columns-select">Grid Columns:</label>
    <select id="grid-columns-select" class="grow">${gridColumnOptions()}</select>
  </div>

  <div class="form-row">
    <label for="icon-size-select">Bookmark Size:</label>
    <select id="icon-size-select" class="grow">
      <option value="large">Large</option>
      <option value="medium">Medium</option>
      <option value="compact">Compact</option>
    </select>
  </div>

  <div class="form-row">
    <label for="folder-placement-select">Folders:</label>
    <select id="folder-placement-select" class="grow">
      <option value="below">Below the bookmarks, A to Z</option>
      <option value="grid">In the bookmark grid, where you drag them</option>
      <option value="both">Both</option>
    </select>
  </div>

  <div class="form-row row-default-folder">
    <label for="default-folder-select">Default Start Folder:</label>
    <select id="default-folder-select" class="grow"
            style="box-sizing:border-box; text-overflow:ellipsis; white-space:nowrap; overflow:hidden;">
      <option value="">(Choose on next use)</option>
    </select>
  </div>

  <div class="form-row checkbox">
    <label>
      <input id="resume-last-folder-toggle" type="checkbox">Resume in last open folder (recommended). Overrides default start folder.
    </label>
  </div>

  <div class="form-row checkbox">
    <label>
      <input type="checkbox" id="opt-show-clock">Show Date/Time Clock - uncheck to hide.
    </label>
  </div>

  <div class="form-row checkbox">
    <label>
      <input type="checkbox" id="opt-show-folder-dots">Show neighbor-folder dots (dots and arrows to step between folders at the same level) - uncheck to hide.
    </label>
  </div>

  <div class="form-row checkbox">
    <label>
      <input type="checkbox" id="opt-show-hoverhint">Show Bookmark Manager pop-up - uncheck to hide.
    </label>
  </div>

  <div class="form-row checkbox">
    <label class="option-toggle">
      <input type="checkbox" id="use-favicon-service">Show site icons (favicons from websites and Google’s favicon service). Uncheck to show locally generated letter icons only.
    </label>
  </div>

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

function setupThemeSelector(root) {
     const sel = root.querySelector('#theme-selector');
     const applyTheme = (t) => document.documentElement.setAttribute('data-theme', t || 'light');

     chrome.storage.sync.get('theme', ({ theme }) => {
          sel.value = theme || 'light';
     });

     sel.addEventListener('change', () => {
          chrome.storage.sync.set({ theme: sel.value });
          applyTheme(sel.value);
          safeSendMessage({ type: 'themeChanged', theme: sel.value });
     });
}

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

const hasBgImage = () => !!localStorage.getItem('backgroundImage');

// Button label and file name follow whether an image is saved
function showImageState(root) {
     const btn = root.querySelector('#bg-image-toggle');
     const nameSpan = root.querySelector('#file-name-display');
     const on = hasBgImage();
     btn.textContent = on ? 'Clear Image' : 'Select Background Image';
     btn.setAttribute('aria-pressed', on ? 'true' : 'false');
     nameSpan.textContent = on ? localStorage.getItem('backgroundImageName') || '(custom image)' : '';
     nameSpan.style.display = on ? 'inline' : 'none';
}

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
               alert(
                    `This image is too large (${Math.round(file.size / 1024)} KB).\n` +
                         `Please choose a background image under ${maxKb} KB.`
               );
               return;
          }

          const reader = new FileReader();
          reader.onload = (e) => {
               try {
                    localStorage.setItem('backgroundImage', e.target.result);
                    localStorage.setItem('backgroundImageName', file.name);
               } catch (err) {
                    console.error('Failed to store background image in localStorage:', err);
                    localStorage.removeItem('backgroundImage');
                    alert(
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

function setupGridSelect(root) {
     const sel = root.querySelector('#grid-columns-select');
     chrome.storage.sync.get('gridColumns').then(({ gridColumns }) => {
          sel.value = !gridColumns || gridColumns === 'auto-fit' ? 'auto' : gridColumns;
     });
     sel.addEventListener('change', () => {
          chrome.storage.sync.set({ gridColumns: sel.value });
     });
}

function setupIconSizeSelect(root) {
     const sel = root.querySelector('#icon-size-select');
     chrome.storage.sync.get({ iconSize: 'large' }).then(({ iconSize }) => {
          sel.value = iconSize;
     });
     sel.addEventListener('change', () => {
          chrome.storage.sync.set({ iconSize: sel.value });
     });
}

// Where folder cards appear (gridFolders.js reads this and redraws the page).
function setupFolderPlacementSelect(root) {
     const sel = root.querySelector('#folder-placement-select');
     chrome.storage.sync.get({ folderPlacement: 'below' }).then(({ folderPlacement }) => {
          sel.value = folderPlacement;
     });
     sel.addEventListener('change', () => {
          chrome.storage.sync.set({ folderPlacement: sel.value });
     });
}

// Fill the Default Start Folder list. New users default to the Bookmarks bar.
async function setupDefaultFolderSelect(root) {
     const sel = root.querySelector('#default-folder-select');
     sel.addEventListener('change', () => {
          chrome.storage.local.set({ defaultFolderId: sel.value });
     });

     const [treeRoot] = await chrome.bookmarks.getTree();
     const folders = [];
     let bookmarksBarId = null;

     (function collect(node, path) {
          if (node.url) return;
          const newPath = [...path, node.title || ''];
          const label = newPath.join(' / ');
          folders.push({ id: node.id, label });

          // Chrome: "Bookmarks bar" (id "1"); Firefox: "Bookmarks Toolbar" (id "toolbar_____")
          if (
               !bookmarksBarId &&
               (node.title === 'Bookmarks bar' ||
                    node.title === 'Bookmarks Toolbar' ||
                    node.id === 'toolbar_____')
          ) {
               bookmarksBarId = node.id;
          }
          node.children?.forEach((child) => collect(child, newPath));
     })(treeRoot, []);

     if (!bookmarksBarId && treeRoot.children?.[0]) bookmarksBarId = treeRoot.children[0].id;

     sel.innerHTML = '<option value="">(Choose on next use)</option>';
     for (const f of folders) {
          const opt = document.createElement('option');
          opt.value = f.id;
          opt.textContent = f.label;
          sel.appendChild(opt);
     }

     const { defaultFolderId } = await chrome.storage.local.get('defaultFolderId');
     if (defaultFolderId) {
          sel.value = defaultFolderId;
     } else if (bookmarksBarId) {
          sel.value = bookmarksBarId;
          chrome.storage.local.set({ defaultFolderId: bookmarksBarId });
          dlog('💾 Initialized defaultFolderId to Bookmarks bar:', bookmarksBarId);
     }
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

// Build the form inside `container` and wire every control.
export function renderSettingsForm(container) {
     container.innerHTML = FORM_HTML;
     const root = container;

     setupThemeSelector(root);
     setupColorPicker(root);
     setupBackgroundImage(root);
     setupGridSelect(root);
     setupIconSizeSelect(root);
     setupFolderPlacementSelect(root);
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
          id: 'use-favicon-service',
          area: 'sync',
          key: 'useFaviconService',
          defaultValue: true,
     });

     applyStoredBackground();
     return root;
}
