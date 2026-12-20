// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// aipublic.js
// Discover pop-up: turns the bookmarks of one folder into a prompt and opens an AI
// chat service (ChatGPT, Perplexity or Claude; list in aiEngines.js) with it in the link.
// Navmark sends nothing itself; the browser opens the service's page.
import { AI_ENGINES, getEngine } from './aiEngines.js';

const STANDARD_PROMPT = `Act as an expert website recommender and connection finder. Review & analyze this URL list thematically. Describe each thematic area. Suggest websites or other resources, with live hyperlinks, that deepen understanding of the themes, domains, subject areas, or services of these websites. Conclude with a new not-to-be-missed URL that is the perfect next step for someone with these interests.`;

const ENGINE_STORAGE_KEY = 'aiPreferredEngine';
const MODE_STORAGE_KEY = 'aiDiscoverMode';
const MODES = ['urls', 'full']; // urls = trimmed URLs only; full = title | full URL
const NEAR_LIMIT = 0.9; // meter turns amber from 90% of the limit

// Reads one value from extension storage (falls back to localStorage).
async function storageGet(key) {
     try {
          if (typeof chrome !== 'undefined' && chrome.storage?.local) {
               const res = await chrome.storage.local.get(key);
               return res?.[key] ?? null;
          }
     } catch {}
     try {
          return localStorage.getItem(key);
     } catch {}
     return null;
}

// Saves one value to extension storage (falls back to localStorage).
async function storageSet(key, value) {
     try {
          if (typeof chrome !== 'undefined' && chrome.storage?.local) {
               await chrome.storage.local.set({ [key]: value });
               return;
          }
     } catch {}
     try {
          localStorage.setItem(key, value);
     } catch {}
}

// ----- Shortening URLs -----
// Heuristics for "this looks like an ID, not a word"
const LONG_DIGITS = /\d{5,}/; // 5+ digit run
const LONG_ALNUM = /[A-Za-z0-9]{7,}/; // 7+ unbroken letters/digits...
// ...that mix letters AND digits (a1b2c3d4), so plain words like "science" stay.
// Returns true when a path segment or query value looks like an ID or hash.
function looksLikeId(raw) {
     const plain = String(raw).replace(/[\s\-_.]/g, '');
     if (LONG_DIGITS.test(plain)) return true;
     return LONG_ALNUM.test(plain) && /\d/.test(plain) && /[A-Za-z]/.test(plain);
}
const TRACKER_KEY = /^(utm_|fbclid$|gclid$|mc_eid$|mkt_tok$|igshid$|si$|vero_id$)/i;
const HUMAN_KEYS = /^(q|query|s|search|title|keywords)$/i;

// Shortens a URL to its readable part: host, wordy path segments up to the
// first ID-like one, and only human search words from the query string.
export function smartTrimUrl(raw) {
     try {
          const u = new URL(raw);
          const segs = u.pathname.split('/').filter(Boolean);
          const kept = [];
          for (const seg of segs) {
               if (looksLikeId(seg)) break;
               if (/[A-Za-z]/.test(seg) || /\d{1,4}/.test(seg)) kept.push(seg);
               else break;
          }
          const keptQs = [];
          u.searchParams.forEach((val, key) => {
               if (TRACKER_KEY.test(key) || !HUMAN_KEYS.test(key)) return;
               const cleaned = String(val).trim();
               if (!cleaned || looksLikeId(cleaned)) return;
               keptQs.push(`${encodeURIComponent(key)}=${encodeURIComponent(cleaned)}`);
          });
          const path = kept.length ? '/' + kept.join('/') : '/';
          const query = keptQs.length ? '?' + keptQs.join('&') : '';
          return u.origin + path + query;
     } catch {
          return raw;
     }
}

// ----- Building the prompt text -----

// Lists the bookmarks directly in a folder (not in its subfolders).
async function getFolderBookmarks(folderId) {
     const kids = await chrome.bookmarks.getChildren(String(folderId));
     return kids
          .filter((n) => !!n.url)
          .map((n) => ({ title: (n.title || '').trim() || '(Untitled)', url: n.url }));
}

// One line per bookmark: a shortened URL (duplicates dropped) or "Title | URL".
function bookmarkLines(bookmarks, mode) {
     if (mode === 'full') return bookmarks.map((b) => `${b.title} | ${b.url}`);
     return [...new Set(bookmarks.map((b) => smartTrimUrl(b.url)))];
}

// True for a line of the bookmark list (it carries a web address).
function isBookmarkLine(line) {
     return line.includes('://');
}

// The user's instructions = everything before the first bookmark line, so
// edits to them survive switching folder or format.
function promptPart(text) {
     const lines = text.split('\n');
     const first = lines.findIndex(isBookmarkLine);
     return (first < 0 ? text : lines.slice(0, first).join('\n')).trim();
}

// Joins the instructions and the bookmark list into the text that is sent.
function composeText(prompt, lines) {
     return [prompt.trim(), lines.join('\n')].filter(Boolean).join('\n\n');
}

// Formats a number with thousands separators (1,240).
function fmt(n) {
     return n.toLocaleString('en-US');
}

// ----- Folder list -----

// Fills the folder <select> with every folder as an indented tree,
// siblings sorted A to Z.
async function populateFolderSelect(selectEl, preselectId) {
     const [root] = await chrome.bookmarks.getTree();
     selectEl.innerHTML = '';
     // A to Z compare of folder titles, ignoring case.
     const byTitle = (a, b) =>
          (a.title || '').trim().toLowerCase().localeCompare((b.title || '').trim().toLowerCase());

     // Adds this folder as an option (indented by depth), then its subfolders A to Z.
     const walk = (node, depth) => {
          if (!node.children || node.url !== undefined) return;
          const opt = document.createElement('option');
          opt.value = String(node.id);
          opt.textContent = '\u2014 '.repeat(depth) + ((node.title || '').trim() || 'Untitled');
          selectEl.appendChild(opt);
          node.children
               .filter((ch) => ch.children && ch.url === undefined)
               .slice()
               .sort(byTitle)
               .forEach((ch) => walk(ch, depth + 1));
     };
     (root.children || []).forEach((ch) => walk(ch, 0));

     const want = String(preselectId ?? '');
     if ([...selectEl.options].some((o) => o.value === want)) selectEl.value = want;
}

// ----- Public entry point (called from index.js) -----

// Opens the Discover pop-up for a folder, anchored like the other dropdowns.
export async function openPublicAIModal({ currentFolderId, folderTitle, mountId = 'ai-suggestions-dropdown' }) {
     const savedEngine = await storageGet(ENGINE_STORAGE_KEY);
     const savedMode = await storageGet(MODE_STORAGE_KEY);

     const state = {
          folderId: String(currentFolderId || ''),
          folderTitle: folderTitle && folderTitle !== '0' ? folderTitle : 'this folder',
          engineId: getEngine(savedEngine).id,
          mode: MODES.includes(savedMode) ? savedMode : 'urls',
          bookmarks: [],
          prompt: STANDARD_PROMPT,
     };
     if (state.folderId) state.bookmarks = await getFolderBookmarks(state.folderId);

     // Remove any earlier copy of the pop-up before building a new one
     document.getElementById(mountId)?.remove();

     const panel = document.createElement('div');
     panel.id = mountId;
     panel.className = 'dropdown-panel open discover-panel';
     panel.setAttribute('role', 'dialog');
     panel.setAttribute('aria-label', 'Discover');
     panel.addEventListener('mousedown', (e) => e.stopPropagation());
     panel.addEventListener('click', (e) => e.stopPropagation());

     // Service buttons; services that need (or may need) an account get a small tag
     const engineButtons = AI_ENGINES.map(
          (e) =>
               `<button type="button" data-engine="${e.id}" aria-pressed="false" title="${e.hint}">${e.name}` +
               (e.tag ? `<span class="dv-tag">${e.tag}</span>` : '') +
               `</button>`
     ).join('');

     panel.innerHTML = `
      <div class="dv-card">
        <div class="dv-head">
          <div class="dv-title">Discover sites like the ones in <span class="dv-folder-name"></span></div>
          <div class="dv-sub">Sends this folder's bookmarks to an AI chat service and asks it for related websites.</div>
        </div>

        <div class="dv-row">
          <span class="dv-num" aria-hidden="true">1</span>
          <label class="dv-label" for="ai-folder">Folder</label>
          <select id="ai-folder" class="dv-select" title="Folder whose bookmarks are sent"></select>
        </div>

        <div class="dv-row">
          <span class="dv-num" aria-hidden="true">2</span>
          <span class="dv-label" id="ai-mode-label">Send</span>
          <div class="dv-seg" role="group" aria-labelledby="ai-mode-label">
            <button type="button" data-mode="urls" aria-pressed="false" title="Shortened web addresses only, no titles. Fits the most bookmarks.">URLs only</button>
            <button type="button" data-mode="full" aria-pressed="false" title="Each bookmark's title and full web address">Titles + URLs</button>
          </div>
        </div>

        <div class="dv-row">
          <span class="dv-num" aria-hidden="true">3</span>
          <span class="dv-label" id="ai-engine-label">Service</span>
          <div class="dv-seg" role="group" aria-labelledby="ai-engine-label">${engineButtons}</div>
          <span class="dv-hint dv-engine-hint"></span>
        </div>

        <div class="dv-row">
          <span class="dv-num" aria-hidden="true">4</span>
          <label class="dv-label" for="ai-final">Prompt</label>
          <span class="dv-hint">Edit the instructions or the list as you like.</span>
        </div>
        <textarea id="ai-final" class="dv-text" spellcheck="false"></textarea>

        <div class="dv-meter-row">
          <div class="dv-meter" aria-hidden="true"><div class="dv-meter-fill"></div></div>
          <span id="ai-len" class="dv-count" aria-live="polite"></span>
          <button type="button" id="ai-fit" class="nm-btn dv-fit" hidden title="Leave out bookmarks from the end of the list until the text fits">Fit to limit</button>
          <button type="button" id="ai-copy" class="nm-btn" title="Copy this prompt, at any length, and paste it yourself into any AI chat you like">Copy/paste prompt</button>
        </div>
        <div id="ai-status" class="dv-status" aria-live="polite"></div>

        <div class="dv-foot">
          <span class="dv-note"></span>
          <div class="dv-actions">
            <button type="button" id="ai-submit" class="nm-btn nm-btn-primary"></button>
            <button type="button" id="ai-cancel" class="nm-btn">Cancel</button>
          </div>
        </div>
      </div>`;

     document.body.appendChild(panel);
     document.documentElement.classList.add('dropdown-lock');
     document.body.classList.add('dropdown-lock');

     // Shorthand: find an element inside the pop-up.
     const $ = (sel) => panel.querySelector(sel);
     const folderSel = $('#ai-folder');
     const textEl = $('#ai-final');
     const lenEl = $('#ai-len');
     const fillEl = $('.dv-meter-fill');
     const fitBtn = $('#ai-fit');
     const statusEl = $('#ai-status');
     const noteEl = $('.dv-note');
     const submitBtn = $('#ai-submit');
     const modeBtns = panel.querySelectorAll('[data-mode]');
     const engineBtns = panel.querySelectorAll('[data-engine]');

     // Shows a short message under the meter ('' clears it).
     function setStatus(msg, kind = '') {
          statusEl.textContent = msg;
          statusEl.dataset.kind = kind;
     }

     // Puts the folder name in the title line (as text, never as HTML).
     function showFolderName() {
          const el = $('.dv-folder-name');
          el.textContent = `\u201C${state.folderTitle}\u201D`;
          el.title = state.folderTitle;
     }

     // Rebuilds the text from the current instructions, folder and format.
     function rebuildText() {
          textEl.value = composeText(state.prompt, bookmarkLines(state.bookmarks, state.mode));
          textEl.scrollTop = 0;
          setStatus('');
          refresh();
     }

     // Updates the meter, counts, Fit button, note and Send button.
     function refresh() {
          const engine = getEngine(state.engineId);
          const text = textEl.value;
          const len = text.length;
          const ratio = len / engine.charLimit;
          const over = ratio > 1;
          const included = text.split('\n').filter(isBookmarkLine).length;
          const total = bookmarkLines(state.bookmarks, state.mode).length;

          fillEl.style.width = `${Math.min(ratio, 1) * 100}%`;
          panel.dataset.level = over ? 'over' : ratio >= NEAR_LIMIT ? 'near' : 'ok';
          lenEl.textContent =
               `${fmt(len)} of ${fmt(engine.charLimit)} characters` +
               (total ? ` \u00B7 ${fmt(included)} of ${fmt(total)} bookmarks` : '');
          fitBtn.hidden = !over;

          if (!total) {
               setStatus('This folder has no bookmarks directly in it. Pick another folder.', 'warn');
          } else if (over && statusEl.dataset.kind !== 'info') {
               const hint = state.mode === 'full' ? 'switch to URLs only, ' : '';
               setStatus(
                    `Too long for ${engine.name}: ${hint}press Fit to limit, delete some lines, or use Copy/paste prompt to paste it into any AI chat.`,
                    'warn'
               );
          } else if (!over && statusEl.dataset.kind === 'warn') {
               setStatus('');
          }

          $('.dv-engine-hint').textContent = engine.hint;
          noteEl.textContent = `Opens ${engine.name} in a new tab with this text. The bookmark addresses go to ${engine.name}.`;
          submitBtn.textContent = `Send to ${engine.name}`;
          submitBtn.disabled = over || !text.trim() || !included;
          submitBtn.title = over ? `Over ${engine.name}'s limit of ${fmt(engine.charLimit)} characters` : '';
     }

     // Marks the chosen button in a segmented group as pressed.
     function pressIn(buttons, attr, value) {
          buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[attr] === value)));
     }

     // Leaves out bookmark lines from the end until the text fits the limit.
     function fitToLimit() {
          const limit = getEngine(state.engineId).charLimit;
          const lines = textEl.value.split('\n');
          let dropped = 0;
          while (lines.join('\n').length > limit) {
               let i = lines.length - 1;
               while (i >= 0 && !isBookmarkLine(lines[i])) i--;
               if (i < 0) break; // only instructions left
               lines.splice(i, 1);
               dropped++;
          }
          textEl.value = lines.join('\n').replace(/\s+$/, '');
          if (textEl.value.length > limit) {
               setStatus('Your instructions alone are over the limit. Shorten them.', 'warn');
          } else {
               setStatus(`Left out ${dropped} bookmark${dropped === 1 ? '' : 's'} from the end so it fits.`, 'info');
          }
          refresh();
     }

     // Closes the pop-up and undoes everything opening it set up.
     function closeModal() {
          document.documentElement.classList.remove('dropdown-lock');
          document.body.classList.remove('dropdown-lock');
          document.removeEventListener('mousedown', onDocMouseDown, true);
          document.removeEventListener('keydown', onKeyDown, true);
          panel.remove();
     }

     // Click anywhere outside the pop-up closes it.
     function onDocMouseDown(ev) {
          if (!panel.contains(ev.target)) closeModal();
     }

     // Esc closes the pop-up.
     function onKeyDown(ev) {
          if (ev.key === 'Escape') {
               ev.stopPropagation();
               closeModal();
          }
     }

     document.addEventListener('mousedown', onDocMouseDown, true);
     document.addEventListener('keydown', onKeyDown, true);
     window.__closeAIModal = closeModal; // lets other menus close Discover

     // ----- Wiring -----
     await populateFolderSelect(folderSel, state.folderId);

     folderSel.addEventListener('change', async () => {
          const id = folderSel.value;
          if (!id) return;
          state.prompt = promptPart(textEl.value) || STANDARD_PROMPT;
          folderSel.disabled = true;
          try {
               state.folderId = id;
               state.folderTitle = folderSel.selectedOptions[0]?.textContent.replace(/^(\u2014 )+/, '') || 'this folder';
               state.bookmarks = await getFolderBookmarks(id);
               showFolderName();
               rebuildText();
          } finally {
               folderSel.disabled = false;
          }
     });

     modeBtns.forEach((b) =>
          b.addEventListener('click', () => {
               if (b.dataset.mode === state.mode) return;
               state.prompt = promptPart(textEl.value) || STANDARD_PROMPT;
               state.mode = b.dataset.mode;
               pressIn(modeBtns, 'mode', state.mode);
               storageSet(MODE_STORAGE_KEY, state.mode);
               rebuildText();
          })
     );

     engineBtns.forEach((b) =>
          b.addEventListener('click', () => {
               state.engineId = getEngine(b.dataset.engine).id;
               pressIn(engineBtns, 'engine', state.engineId);
               storageSet(ENGINE_STORAGE_KEY, state.engineId);
               if (statusEl.dataset.kind === 'info') setStatus('');
               refresh();
          })
     );

     textEl.addEventListener('input', () => {
          if (statusEl.dataset.kind === 'info') setStatus('');
          refresh();
     });

     fitBtn.addEventListener('click', fitToLimit);

     $('#ai-copy').addEventListener('click', async () => {
          try {
               await navigator.clipboard.writeText(textEl.value);
               setStatus('Copied. Open any AI chat and paste it there (Ctrl+V).', 'info');
          } catch {
               textEl.select();
               setStatus('Copy failed. The text is selected: press Ctrl+C.', 'warn');
          }
     });

     $('#ai-cancel').addEventListener('click', closeModal);

     submitBtn.addEventListener('click', () => {
          const engine = getEngine(state.engineId);
          const text = textEl.value.trim();
          if (!text || text.length > engine.charLimit) return;
          window.open(engine.composeUrl(text), '_blank', 'noopener,noreferrer');
          closeModal();
     });

     // First paint
     showFolderName();
     pressIn(modeBtns, 'mode', state.mode);
     pressIn(engineBtns, 'engine', state.engineId);
     rebuildText();
}
