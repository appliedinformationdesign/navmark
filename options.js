//options.js for options.html and howto.html

import { setupMessageRouter } from './messageRouter.js';

import { dlog, dwarn, derr } from './utils/logger.js';

dlog('✅ options.js loaded'); // prints in dev, silent in production

// Best-effort runtime message -- swallows "no receiver" errors silently.
function safeSendMessage(message) {
     try {
          chrome.runtime.sendMessage(message, () => void chrome.runtime.lastError);
     } catch (_) {
          // Extension context may be invalidated; ignore.
     }
}
//console.error('real errors');       // keep error logs as errors


const KEY_HIDE_CLOCK = 'hideClock'; //
const $ = (id) => document.getElementById(id);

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
          applySettings(newSettings);
     },
     onThemeChange: (theme) => {
          dlog('🌓 Theme changed (received via router):', theme);
          document.documentElement.setAttribute('data-theme', theme);
     },
});

// Run a setup function only if a required element exists (by id or selector).
function guardSetupBySelector(selectorOrId, setupFn, label = selectorOrId) {
     const el =
          selectorOrId.startsWith('#') || selectorOrId.startsWith('.')
               ? document.querySelector(selectorOrId)
               : document.getElementById(selectorOrId);

     if (el) {
          setupFn(); // our setupFn will do its own internal DOM lookups
          dlog?.(`✓ wired: ${label}`);
          return true;
     } else {
          dlog?.(`✗ missing: ${label}`);
          return false;
     }
}

/** ─────────── Reusable Utility Functions ─────────── **/

///3
// RESUME-LAST-FOLDER TOGGLE on first use set to true ... see initOptions too
function setupResumeMostRecentFolderToggle() {
     const resumeToggle = $('resume-last-folder-toggle');
     if (!resumeToggle) {
          console.debug('[options] resume-last-folder-toggle not in DOM yet; skipping bind');
          return;
     }

     //on first use
     chrome.storage.local.get({ resumeLastFolder: true }, ({ resumeLastFolder }) => {
          if (!resumeToggle) return;
          // checkbox represents "resume last folder"
          resumeToggle.checked = !!resumeLastFolder;
     });

     resumeToggle.addEventListener('change', (e) => {
          chrome.storage.local.set({ resumeLastFolder: e.target.checked });
     });
}

///4
function setupColorPicker() {
     const colorPicker = document.getElementById('bg-color-picker');
     const resetColorBtn = document.getElementById('reset-bg-color');
     if (!colorPicker || !resetColorBtn) return;

     // 1) Initialize the swatch from either active override or stored preset
     const active = localStorage.getItem('customBackgroundColor');
     const preset = localStorage.getItem('savedOverrideColor');
     colorPicker.value = (active || preset || '#FFFFFF').toUpperCase();

     // 2) When user picks a color: apply + make it the new preset
     colorPicker.addEventListener('input', () => {
          const color = colorPicker.value.toUpperCase();
          document.documentElement.style.setProperty('--background-color', color);
          localStorage.setItem('customBackgroundColor', color); // active override
          localStorage.setItem('savedOverrideColor', color); // remembered preset
     });

     // 3) Reset: stop using override, keep the preset and swatch as-is
     resetColorBtn.addEventListener('click', () => {
          const last =
               localStorage.getItem('customBackgroundColor') || colorPicker.value.toUpperCase();
          localStorage.setItem('savedOverrideColor', last); // remember it
          localStorage.removeItem('customBackgroundColor'); // stop applying it
          document.documentElement.style.removeProperty('--background-color');
          loadBackgroundTheme(); // restore theme default; swatch still shows the preset
     });
}

///5
// --- when a file is chosen (keep existing reader logic, plus button update)
// Max background image size in bytes (2 MB here; adjust to taste)
const MAX_BG_IMAGE_BYTES = 2 * 1024 * 1024; // 2,097,152 bytes

function setupImageUpload() {
     const imageInput = document.getElementById('bg-image-input');
     const fileNameSpan = document.getElementById('file-name-display');
     if (!imageInput) return;

     imageInput.addEventListener('change', () => {
          const file = imageInput.files && imageInput.files[0];
          if (!file) return;

          // 1) Enforce a size limit
          if (file.size > MAX_BG_IMAGE_BYTES) {
               // we can swap this alert for a different toast UI
               alert(
                    `This image is too large (${Math.round(file.size / 1024)} KB).\n` +
                         `Please choose a background image under ${Math.round(
                              MAX_BG_IMAGE_BYTES / 1024
                         )} KB.`
               );

               // Reset input and filename display
               imageInput.value = '';
               if (fileNameSpan) {
                    fileNameSpan.textContent = '';
                    fileNameSpan.style.display = 'none';
               }
               return;
          }

          // 2) Show & persist filename
          if (fileNameSpan) {
               fileNameSpan.textContent = file.name;
               fileNameSpan.style.display = 'inline';
          }
          localStorage.setItem('backgroundImageName', file.name);

          // 3) Read & apply image
          const reader = new FileReader();

          reader.onload = (e) => {
               const dataUrl = e.target.result;

               // Apply immediately
               document.documentElement.style.setProperty('--background-image', `url(${dataUrl})`);

               // Try to persist; guard against quota problems
               try {
                    localStorage.setItem('backgroundImage', dataUrl);
               } catch (err) {
                    console.error('Failed to store background image in localStorage:', err);
                    alert(
                         'This image is too large to save for future sessions.\n' +
                              'Please choose a smaller file (under ' +
                              Math.round(MAX_BG_IMAGE_BYTES / 1024) +
                              ' KB).'
                    );
                    // Optional: clear the CSS var so it doesn't "pretend" to be saved
                    document.documentElement.style.removeProperty('--background-image');
                    return;
               }

               setToggleButtonState();
               safeSendMessage({ type: 'backgroundChanged' });
          };

          reader.readAsDataURL(file);

          // Allow selecting the same file again later
          imageInput.value = '';
     });
}

// 7

// --- on load: ensure button label matches saved state (and  existing load applies bg)
// DEFAULT 2 AND 3 - SET DEFAULT CUSTOM BACKGROUND COLOR AND IMAGE... IF EMPTY WE START EMPTY
function loadBackgroundTheme() {
     const savedColor = localStorage.getItem('customBackgroundColor');
     const savedImage = localStorage.getItem('backgroundImage');
     const fileNameSpan = document.getElementById('file-name-display');

     if (savedImage) {
          document.documentElement.style.setProperty('--background-image', `url(${savedImage})`);
          if (fileNameSpan) {
               fileNameSpan.textContent =
                    localStorage.getItem('backgroundImageName') || '(custom image)';
               fileNameSpan.style.display = 'inline';
          }
     } else {
          document.documentElement.style.removeProperty('--background-image');
          if (savedColor) {
               document.documentElement.style.setProperty('--background-color', savedColor);
          } else {
               document.documentElement.style.removeProperty('--background-color'); // theme default
          }
          if (fileNameSpan) {
               fileNameSpan.textContent = '';
               fileNameSpan.style.display = 'none';
          }
     }
     setToggleButtonState(); // <-- reflect current state
}

//8 DEFAULT 4 - Default grid value Auto on first use
function setupGridSelect() {
     const gridSelect = document.getElementById('grid-columns-select');
     if (!gridSelect) {
          console.warn('⚠️ grid-columns-select element not found');
          return;
     }

     // Load and set initial value (use sync, match onReady)
     chrome.storage.sync.get('gridColumns').then(({ gridColumns }) => {
          gridSelect.value = gridColumns || 'auto-fit';
     });

     // Save changes
     gridSelect.addEventListener('change', () => {
          const value = gridSelect.value;
          chrome.storage.sync.set({ gridColumns: value });
     });
}

//9  DEFAULT 8 - set the visible selector and the preferred folder to Bookmark bar, pending user changes
function populateDefaultFolderDropdown() {
     dlog('🚀 populateDefaultFolderDropdown called');

     const folderSelect = document.getElementById('default-folder-select');
     if (!folderSelect) {
          console.warn('⚠️ default-folder-select element not found');
          return;
     }

     chrome.bookmarks.getTree().then((treeNodes) => {
          const root = treeNodes[0];
          const folders = [];
          let bookmarksBarId = null; // 🆕 track Bookmarks bar id

          function collectFolders(node, path = []) {
               if (!node.url) {
                    const newPath = [...path, node.title || ''];
                    const pathLabel = newPath.join(' / ');

                    folders.push({ id: node.id, path: newPath, label: pathLabel });

                    // Recognize the Bookmarks Bar / Toolbar across browsers:
                    // Chrome: title "Bookmarks bar", id "1"
                    // Firefox: title "Bookmarks Toolbar", id "toolbar_____"
                    if (!bookmarksBarId) {
                         if (
                              node.title === 'Bookmarks bar' ||
                              node.title === 'Bookmarks Toolbar' ||
                              node.id === 'toolbar_____' ||
                              pathLabel === 'Bookmarks bar' ||
                              pathLabel.endsWith(' / Bookmarks bar')
                         ) {
                              bookmarksBarId = node.id;
                         }
                    }

                    if (node.children) {
                         node.children.forEach((child) => collectFolders(child, newPath));
                    }
               }
          }
          collectFolders(root);

          // Fallback: if we still don't have bookmarksBarId but there is at least one child,
          // use the first child of root as a best guess:
          if (!bookmarksBarId && root.children && root.children[0]) {
               bookmarksBarId = root.children[0].id;
          }

          // Clear existing options
          folderSelect.innerHTML = '';

          // Optional "(Choose on next use)" entry
          const defaultOption = document.createElement('option');
          defaultOption.value = '';
          defaultOption.textContent = '(Choose on next use)';
          folderSelect.appendChild(defaultOption);

          folders.forEach((folder) => {
               const option = document.createElement('option');
               option.value = folder.id;
               option.textContent = folder.label;
               folderSelect.appendChild(option);
          });

          // Restore previously selected default OR set to Bookmarks bar for new users
          chrome.storage.local.get('defaultFolderId', ({ defaultFolderId }) => {
               if (defaultFolderId) {
                    folderSelect.value = defaultFolderId;
               } else if (bookmarksBarId) {
                    // 🆕 first-run default = Bookmarks bar
                    folderSelect.value = bookmarksBarId;
                    chrome.storage.local.set({ defaultFolderId: bookmarksBarId }, () => {
                         dlog(
                              '💾 Initialized defaultFolderId to Bookmarks bar:',
                              bookmarksBarId
                         );
                    });
               }
          });
     });
}

//13  SELECT LIGHT OR DARK THEME - DEFAULT LIGHT THEME ON FIRST USE
function setupThemeSelector() {
     const themeSelector = document.getElementById('theme-selector');
     const applyTheme = (t) => document.documentElement.setAttribute('data-theme', t || 'light');
     chrome.storage.sync.get('theme', ({ theme }) => {
          themeSelector.value = theme || 'light';
          applyTheme(themeSelector.value);
     });

     themeSelector.addEventListener('change', () => {
          chrome.storage.sync.set({ theme: themeSelector.value });
          applyTheme(themeSelector.value);
          //dlog('doing theme selector', themeSelector.value);
          chrome.runtime.sendMessage({
               type: 'themeChanged',
               theme: themeSelector.value,
          });
     });
}

//14
function setupDefaultFolderDropdown() {
     const folderSelect = document.getElementById('default-folder-select');
     if (!folderSelect) {
          console.warn('❌ default-folder-select element not found');
          return;
     }

     // Populate options
     populateDefaultFolderDropdown(folderSelect);

     // Save user's selected default
     folderSelect.addEventListener('change', () => {
          const selectedId = folderSelect.value;
          chrome.storage.local.set({ defaultFolderId: selectedId }, () => {
               //dlog('💾 Saved defaultFolderId:', selectedId);
          });
     });
}

//image handling below
const hasBgImage = () => !!localStorage.getItem('backgroundImage');

function setToggleButtonState() {
     const btn = document.getElementById('bg-image-toggle');
     if (!btn) return;
     const on = hasBgImage();
     btn.textContent = on ? 'Clear Image' : 'Select Background Image';
     btn.setAttribute('aria-pressed', on ? 'true' : 'false'); // optional
}

// --- when user clicks the toggle button
function setupImageToggle() {
     const btn = document.getElementById('bg-image-toggle');
     const input = document.getElementById('bg-image-input');
     const fileNameSpan = document.getElementById('file-name-display');
     if (!btn || !input) return;

     btn.addEventListener('click', () => {
          if (hasBgImage()) {
               // CLEAR image
               localStorage.removeItem('backgroundImage');
               localStorage.removeItem('backgroundImageName');

               // be explicit: no image
               document.documentElement.style.setProperty('--background-image', 'none');
               // defensive: make sure no direct background-image lingers
               document.documentElement.style.removeProperty('background-image');

               const savedColor = localStorage.getItem('customBackgroundColor');
               if (savedColor) {
                    document.documentElement.style.setProperty('--background-color', savedColor);
               } else {
                    document.documentElement.style.removeProperty('--background-color'); // theme default
               }

               if (fileNameSpan) {
                    fileNameSpan.textContent = '';
                    fileNameSpan.style.display = 'none';
               }

               // re-apply the precedence just in case
               loadBackgroundTheme();

               setToggleButtonState();
               safeSendMessage({ type: 'backgroundChanged' });
          } else {
               input.click();
          }
     });
}
//image handling above

//date/time clock visibility control

//DEFAULT 7 - on first use date time clock is visible
function setupHideClockToggle() {
     // If you renamed the checkbox:
     const cb = document.getElementById('opt-show-clock');
     // If you kept the old id, use: const cb = document.getElementById('opt-hide-clock');

     if (!cb) return; // element not on this page/variant — safe no-op

     let initializing = true;

     // 1) Load current value from storage
     chrome.storage.sync.get({ [KEY_HIDE_CLOCK]: false }, (res) => {
          const hidden = !!res[KEY_HIDE_CLOCK];

          // ✅ Checkbox represents "show clock"
          cb.checked = !hidden;

          initializing = false;
          // dlog?.('[options] init hideClock =', hidden, ' → showClock =', cb.checked);
     });

     // 2) Save on toggle
     const onToggle = (e) => {
          if (initializing) return; // ignore programmatic set during init

          const showClock = !!e.target.checked;
          const hideClock = !showClock;

          chrome.storage.sync.set({ [KEY_HIDE_CLOCK]: hideClock }, () => {
               // dlog?.('[options] saved hideClock =', hideClock, ' (showClock =', showClock, ')');

               // Live-notify the app; swallow "no receiver" noise
               chrome.runtime.sendMessage(
                    { type: 'HIDE_CLOCK_CHANGED', value: hideClock },
                    () => void chrome.runtime.lastError
               );
          });
     };

     cb.addEventListener('change', onToggle);
     cb.addEventListener('input', onToggle);
}

// DEFAULT 6 - use favicon service is default on first use
function setupFaviconToggle() {
     const faviconCheckbox = document.getElementById('use-favicon-service');
     if (!faviconCheckbox) {
          console.warn('use-favicon-service checkbox not found in DOM');
          return;
     }

     // Load stored value
     chrome.storage.sync.get(
          { useFaviconService: true }, // default ON
          (items) => {
               faviconCheckbox.checked = !!items.useFaviconService;
          }
     );

     // Save on change
     faviconCheckbox.addEventListener('change', () => {
          chrome.storage.sync.set({
               useFaviconService: faviconCheckbox.checked,
          });
     });
}

//floating return button
document.getElementById('return-floating').addEventListener('click', () => {
     window.location.href = chrome.runtime.getURL('index.html') + '?source=back';
});

async function initOptions() {
     dlog('Options: DOM ready, wiring UI (minimal)');

     // 1) Resume-last-folder toggle (we know this is present)
     const resumeToggle = $('resume-last-folder-toggle');
     if (resumeToggle) {
          const { resumeLastFolder } = await chrome.storage.local.get({ resumeLastFolder: true });
          resumeToggle.checked = !!resumeLastFolder;
          resumeToggle.addEventListener('change', (e) => {
               chrome.storage.local.set({ resumeLastFolder: e.target.checked });
          });
          dlog('✓ wired: resume-last-folder-toggle');
     } else {
          dlog('✗ missing: resume-last-folder-toggle');
     }

     // 3) Theme selector (only if present)
     const themeSel = $('theme-selector');
     if (themeSel) {
          const applyTheme = (t) =>
               document.documentElement.setAttribute('data-theme', t || 'light');
          const { theme } = await chrome.storage.sync.get('theme');
          themeSel.value = theme || 'light';
          applyTheme(themeSel.value);
          themeSel.addEventListener('change', () => {
               chrome.storage.sync.set({ theme: themeSel.value });
               applyTheme(themeSel.value);
               // best-effort notify; ignore if no listener
               chrome.runtime.sendMessage(
                    { type: 'themeChanged', theme: themeSel.value },
                    () => void chrome.runtime.lastError
               );
          });

          dlog('✓ wired: theme-selector');
     } else {
          dlog('✗ missing: theme-selector');
     }

     // Options controls — guarded wiring
     guardSetupBySelector(
          'resume-last-folder-toggle',
          setupResumeMostRecentFolderToggle,
          'Resume last folder'
     );
     guardSetupBySelector('bg-color-picker', setupColorPicker, 'Background color picker');
     guardSetupBySelector('bg-image-input', setupImageUpload, 'Background image upload');
     guardSetupBySelector('grid-columns-select', setupGridSelect, 'Grid columns select');
     guardSetupBySelector(
          'default-folder-select',
          setupDefaultFolderDropdown,
          'Default folder dropdown'
     );
     guardSetupBySelector(
          'resume-last-folder-toggle',
          setupResumeMostRecentFolderToggle,
          'Resume last folder'
     );
     guardSetupBySelector('theme-selector', setupThemeSelector, 'Theme selector');
     guardSetupBySelector('bg-image-toggle', setupImageToggle, 'Background image toggle');
     guardSetupBySelector('opt-show-clock', setupHideClockToggle, 'Show clock toggle');
     // Idempotent “apply” step; no anchor required
     loadBackgroundTheme();

     setupFaviconToggle();
}

onReady(initOptions);

// DEFAULT: hover hint is visible
const KEY_HIDE_HOVERCARD = 'opt.hideHovercard'; // pick your key naming style

// hover hint toggle on options.js hovercard affordance
function setupShowHoverHintToggle() {
     const cb = document.getElementById('opt-show-hoverhint');
     if (!cb) return;

     let initializing = true;

     // Load persisted value
     chrome.storage.sync.get({ [KEY_HIDE_HOVERCARD]: false }, (res) => {
          const hidden = !!res[KEY_HIDE_HOVERCARD];
          cb.checked = !hidden; // checked means "show"
          initializing = false;
     });

     const onToggle = (e) => {
          if (initializing) return;

          const show = !!e.target.checked;
          const hide = !show;

          chrome.storage.sync.set({ [KEY_HIDE_HOVERCARD]: hide }, () => {
               // optional live-notify
               chrome.runtime.sendMessage(
                    { type: 'HIDE_HOVERCARD_CHANGED', value: hide },
                    () => void chrome.runtime.lastError
               );
          });
     };

     cb.addEventListener('change', onToggle);
     cb.addEventListener('input', onToggle);
}

onReady(() => {
     setupShowHoverHintToggle();
});

// Navmark by Applied Information Design - Helping people get organized and happy
// https://appliedinformationdesign.com

// Show the real version from manifest.json in the footer
onReady(() => {
     const el = document.getElementById('version-label');
     if (el) el.textContent = 'v' + chrome.runtime.getManifest().version;
});
