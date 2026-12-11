//aipublic.js
import { AI_ENGINES, DEFAULT_ENGINE_ID } from './aiEngines.js';

const STANDARD_PROMPT = `Act as an expert website recommender and connection finder. Review & analyze this URL list thematically. Describe each thematic area. Suggest websites or other resources, with live hyperlinks, that deepen understanding of the themes, domains, subject areas, or services of these websites. Conclude with a new not-to-be-missed URL that is the perfect next step for someone with these interests.`;

// Basic multi-label TLD heuristic (swap for tldts if you like)
const MULTILABEL_TLDS = new Set([
     'co.uk',
     'org.uk',
     'ac.uk',
     'gov.uk',
     'co.jp',
     'ne.jp',
     'or.jp',
     'com.au',
     'net.au',
     'org.au',
     'co.nz',
     'com.br',
     'com.mx',
     'com.ar',
     'com.tr',
     'com.sg',
     'com.my',
]);

// Add this right after function openPublicAIModal(...) {
const state = {
     engineId: DEFAULT_ENGINE_ID || (AI_ENGINES[0] && AI_ENGINES[0].id) || 'perplexity',
     charLimit:
          AI_ENGINES.find((e) => e.id === DEFAULT_ENGINE_ID)?.charLimit ||
          (AI_ENGINES[0] && AI_ENGINES[0].charLimit) ||
          1900,
     finalText: '', // will be filled with assembled prompt
     overflowCount: 0, // optional
};

const ENGINE_STORAGE_KEY = 'aiPreferredEngine';

const storage = {
     async get(key) {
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
     },
     async set(key, value) {
          try {
               if (typeof chrome !== 'undefined' && chrome.storage?.local) {
                    await chrome.storage.local.set({ [key]: value });
                    return;
               }
          } catch {}
          try {
               localStorage.setItem(key, value);
          } catch {}
     },
};

function getEngineById(id) {
     // If you have AI_ENGINES imported as an array of {id, name, charLimit}
     const arr = Array.isArray(AI_ENGINES) ? AI_ENGINES : [];

     const found = arr.find((e) => e.id === id);
     if (found) return found;

     // Fallbacks if missing from the array
     if (id === 'chatgpt') return { id, name: 'ChatGPT', charLimit: 1500 };
     // default to Perplexity if unknown
     return { id: 'perplexity', name: 'Perplexity', charLimit: 1900 };
}

const initialEngine = state?.engineId || 'perplexity';
const eng = getEngineById(initialEngine);

state.engineId = eng.id;
state.charLimit = eng.charLimit;

// Extract a registrable-ish domain (simple, good enough for UI dedupe)
function baseDomain(u) {
     try {
          const h = new URL(u).hostname.toLowerCase();
          return h
               .replace(/^www\./, '')
               .split('.')
               .slice(-2)
               .join('.');
     } catch {
          return u;
     }
}

// --- BUILDERS ---
// Full = titles + ORIGINAL urls (no trimming, no dedupe)
function buildFullList({ bookmarks, standardPrompt, userPrompt }) {
     const lines = [];
     if (standardPrompt?.trim()) lines.push(standardPrompt.trim());
     if (userPrompt?.trim()) lines.push(userPrompt.trim());
     if (bookmarks?.length) {
          const rows = bookmarks.map((b) => `${b.title} | ${b.url}`);
          lines.push(rows.join('\n\n')); // ← blank line between pairs
     }
     return lines.join('\n\n');
}

// Short = title + TRIMMED url (no dedupe)
function buildShortUrls({ bookmarks, standardPrompt, userPrompt }) {
     const lines = [];
     if (standardPrompt?.trim()) lines.push(standardPrompt.trim());
     if (userPrompt?.trim()) lines.push(userPrompt.trim());
     if (bookmarks?.length) {
          const rows = bookmarks.map((b) => `${b.title} ${smartTrimUrl(b.url)}`);
          lines.push(rows.join('\n\n')); // ← blank line between pairs
     }
     return lines.join('\n\n');
}

function extractTopDomainsFromUrls(urls) {
     const out = new Set();
     for (const raw of urls) {
          try {
               const host = new URL(raw).hostname.toLowerCase();
               const p = host.split('.').filter(Boolean);
               if (p.length < 2) continue;
               const lastTwo = p.slice(-2).join('.');
               const domain =
                    MULTILABEL_TLDS.has(lastTwo) && p.length >= 3
                         ? p.slice(-3).join('.')
                         : p.slice(-2).join('.');
               out.add(domain);
          } catch {}
     }
     return [...out];
}

////get rid of id crud and long letter number strings, keep good stuff
// Heuristics
const LONG_DIGITS = /\d{5,}/; // 5+ digit run → looks like IDs
const LONG_ALNUM = /[A-Za-z0-9]{7,}/; // 7+ unbroken alnum → looks like hashes/ids
const TRACKER_KEY = /^(utm_|fbclid$|gclid$|mc_eid$|mkt_tok$|igshid$|si$|vero_id$)/i;
const HUMAN_KEYS = /^(q|query|s|search|title|keywords)$/i;

// normalize and trim a single URL into a short, wordy form
export function smartTrimUrl(raw) {
     try {
          const u = new URL(raw);
          // keep scheme+host
          const base = u.origin;

          // PATH: keep only wordy segments until we hit an id-ish segment
          const segs = u.pathname.split('/').filter(Boolean);
          const kept = [];
          for (const seg of segs) {
               const plain = seg.replace(/[-_]/g, ''); // treat hyphenated words as one for id check
               if (LONG_DIGITS.test(seg) || LONG_ALNUM.test(plain)) break;
               // allow segments that have letters or short numbers
               if (/[A-Za-z]/.test(seg) || /\d{1,4}/.test(seg)) kept.push(seg);
               else break; // e.g., segment is only symbols or numbers >4—bail
          }

          // QUERY: default drop; optionally keep human-word params until they look id-ish
          const keptQs = [];
          u.searchParams.forEach((val, key) => {
               if (TRACKER_KEY.test(key)) return; // drop trackers
               if (!HUMAN_KEYS.test(key)) return; // only keep human-ish keys
               const cleaned = String(val).trim();
               if (!cleaned) return;
               const compact = cleaned.replace(/[\s-_.]/g, ''); // ignore separators for id check
               if (LONG_DIGITS.test(compact) || LONG_ALNUM.test(compact)) return; // looks like id/hash
               keptQs.push(`${encodeURIComponent(key)}=${encodeURIComponent(cleaned)}`);
          });

          const path = kept.length ? '/' + kept.join('/') : '/';
          const query = keptQs.length ? '?' + keptQs.join('&') : '';
          return base + path + query;
     } catch {
          return raw; // if URL() fails, return as-is
     }
}

//get urls from this folder only
async function collectUrlsFromFolderShallow(folderId) {
     const kids = await chrome.bookmarks.getChildren(String(folderId));
     return kids.filter((n) => !!n.url).map((n) => n.url);
}

// New helpers: title-aware collection and domain→representative mapping
async function collectBookmarksFromFolderShallow(folderId) {
     const kids = await chrome.bookmarks.getChildren(String(folderId));
     return kids
          .filter((n) => !!n.url)
          .map((n) => ({ title: (n.title || '').trim() || '(Untitled)', url: n.url }));
}

async function buildFinalTextForFolder({ folderId, standardPrompt, userPrompt }) {
     const bookmarks = await collectBookmarksFromFolderShallow(folderId); // title+url
     const lines = [];
     if (standardPrompt?.trim()) lines.push(standardPrompt.trim());
     if (userPrompt?.trim()) lines.push(userPrompt.trim());

     if (bookmarks.length) {
          // one line per bookmark, no dedupe
          lines.push(bookmarks.map((b) => `${b.title} | ${b.url}`).join('\n'));
     }
     const text = lines.join('\n\n');
     return { text, overflow: 0 };
}

// ===== Public entry point: called from index.js =====

// aipublic.js
export async function openPublicAIModal({
     currentFolderId,
     folderTitle,
     mountId = 'ai-public-modal',
}) {
     const state = {
          selectedFolderId: String(currentFolderId || ''),
          selectedFolderTitle: folderTitle || '',

          engineId: DEFAULT_ENGINE_ID || AI_ENGINES[0]?.id || 'perplexity',
          charLimit:
               AI_ENGINES.find((e) => e.id === (DEFAULT_ENGINE_ID || 'perplexity'))?.charLimit ||
               AI_ENGINES[0]?.charLimit ||
               1900,
          finalText: '',
          overflowCount: 0,

          // NEW:
          mode: 'short', // 'short' | 'full'
          bookmarks: [], // fetched once
          standardPrompt: STANDARD_PROMPT,
          userPrompt: '', // wire this if you have a separate small prompt
     };

     function getEngineById(id) {
          return AI_ENGINES.find((e) => e.id === id) || AI_ENGINES[0];
     }

     // 🧱 Build prompt text (awaits bookmarks → domains → base text)
     let domains = [];
     if (currentFolderId) {
          const urls = await collectUrlsFromFolderShallow(currentFolderId);
          domains = extractTopDomainsFromUrls(urls);
          state.bookmarks = await collectBookmarksFromFolderShallow(currentFolderId);
     }

     let composed = STANDARD_PROMPT;

     if (currentFolderId) {
          const { text, overflow } = await buildFinalTextForFolder({
               folderId: currentFolderId,
               standardPrompt: STANDARD_PROMPT, // or whatever variable you already use
               charLimit: state.charLimit,
          });
          composed = text;
          state.overflowCount = overflow;
     }

     state.finalText = composed;

     // Clear any leftovers
     document.getElementById(mountId)?.remove();
     //test if above required.


     document.querySelectorAll('.dropdown-modal.__ai_shield').forEach((n) => n.remove());

     const panel = document.createElement('div');

     panel.addEventListener('mousedown', (e) => e.stopPropagation());
     panel.addEventListener('click', (e) => e.stopPropagation());

     panel.id = 'ai-suggestions-dropdown';
     panel.className = 'dropdown-panel open'; // "open" shows it via CSS
     document.body.appendChild(panel);

     /////try this
 
     // lock background scrolling (same as other dropdowns)
document.documentElement.classList.add('dropdown-lock');
document.body.classList.add('dropdown-lock');

     // Compose using current mode (default 'full')

     function composeByMode() {
          return state.mode === 'full'
               ? buildFullList({
                      bookmarks: state.bookmarks,
                      standardPrompt: state.standardPrompt,
                      userPrompt: state.userPrompt,
                 })
               : buildShortUrls({
                      bookmarks: state.bookmarks,
                      standardPrompt: state.standardPrompt,
                      userPrompt: state.userPrompt,
                 });
     }

     async function loadFolderIntoState(folderId) {
          const id = String(folderId || '');
          if (!id) return;

          // Grab folder title from the API (in case the dropdown label is stale)
          let title = '';
          try {
               const node = (await chrome.bookmarks.get(id))?.[0];
               title = (node?.title || '').trim();
          } catch {}

          state.selectedFolderId = id;
          state.selectedFolderTitle = title || state.selectedFolderTitle || 'Navmark';

          // Refresh bookmarks used by composeByMode()
          state.bookmarks = await collectBookmarksFromFolderShallow(id);
     }

     function escapeHtmlStrict(s = '') {
          return String(s).replace(/[&<>"']/g, (c) =>
               c === '&'
                    ? '&amp;'
                    : c === '<'
                      ? '&lt;'
                      : c === '>'
                        ? '&gt;'
                        : c === '"'
                          ? '&quot;'
                          : '&#39;'
          );
     }

     const safeTitle = escapeHtmlStrict(folderTitle ?? 'Navmark');

     /* <div id="ai-public-modal" class="ai-modal-host is-open">*/

     panel.innerHTML = `

    

     <div class="ai-suggest-card">
 
          <div class="modal-header">
          <span class="ai-title-line">
          <b>Discover</b> New Websites Using Content of <span class="folder-chip" title="${safeTitle}">${safeTitle}</span> folder
          </span>
          </div>

          <div class="modal-row row-options">
          
          <div class="row-options-inner">


          <div class="segmented" role="group" aria-label="Include mode">
               <button type="button" class="seg-btn active"
                    data-mode="short"
                    title="All URLs, trimmed to remove trackers and ID-like parts">
               Shortened URLs
               </button>

               <button type="button" class="seg-btn"
                    data-mode="full"
                    title="Use full text of all bookmarks in this folder (Title + full URL)">
               Full Bookmark Content
               </button>
          </div>


<div class="instruction-holder">Select a Folder</div>

          <div class="folder-picker">
               <label class="sr-only" for="ai-folder">Folder</label>
               <select id="ai-folder" title="Choose a folder to analyze"></select>
          </div>
          </div>
          </div>


          
     <div class="modal-row row-engine">
          <label for="ai-engine">Select LLM Service</label>
          <select id="ai-engine">
          <option value="perplexity" selected>Perplexity</option>
          <option value="chatgpt">ChatGPT</option>
          </select>
          <span id="ai-len" class="char-len">Current Length / Max Length: 0/1900</span>
     </div>



<div class="ai-instructions">
<div class="ai-step">
  <span class="ai-step-num">1</span>
  <span class="ai-step-text">Select folder with related websites</span>
</div>

<div class="ai-arrow">›</div>

<div class="ai-step">
  <span class="ai-step-num">2</span>
  <span class="ai-step-text">Edit prompt text (below)</span>
</div>

<div class="ai-arrow">›</div>

<div class="ai-step">
  <span class="ai-step-num">3</span>
  <span class="ai-step-text">Stay under max length (above)</span>
</div>

<div class="ai-arrow">›</div>

<div class="ai-step">
  <span class="ai-step-num">4</span>
  <span class="ai-step-text">Send prompt + sites (bottom)</span>
</div>
</div>



     <div class="userinstruction">Edit your instructions to the LLM service:</div>
     <div class="modal-row row-editor">
               <textarea id="ai-final" placeholder="Write or paste your prompt here..."></textarea>
     </div>
     <div class="modal-actions">
          <button id="ai-submit" class="btn primary">Send Query to Perplexity</button>
          <button id="ai-cancel" class="btn">Cancel</button>
     </div>
     </div>
    
     `;

     /* </div>*/

     {
          const label = panel.querySelector('#ai-folder-label');
          const title = folderTitle && folderTitle !== '0' ? folderTitle : 'Navmark';
          if (label) {
               label.textContent = title; // ← safe, no HTML parsing
               label.title = title;
          }
     }

     const finalEl = panel.querySelector('#ai-final');
     const lenEl = panel.querySelector('#ai-len');
     const engineEl = panel.querySelector('#ai-engine');
     const submit = panel.querySelector('#ai-submit');
     const cancel = panel.querySelector('#ai-cancel');
     const segBtns = panel.querySelectorAll('.seg-btn');

     const folderSel = panel.querySelector('#ai-folder');

     // after you set finalEl.value:
     finalEl.style.height = 'auto'; // let CSS govern
     // optional: nudge height but cap at ~60% of viewport so footer stays visible
     const cap = Math.round(window.innerHeight * 0.8);
     finalEl.style.height = Math.min(finalEl.scrollHeight, cap) + 'px';

     ////////////
     // Fill folder dropdown
     // Fill folder dropdown (tree/indented, alpha within siblings)
     if (folderSel) {
          // This function already clears & fills options and returns the list (optional)
          await populateFolderDropdownAlphaIndented(folderSel, state.selectedFolderId);

          // Default selection = folder we launched from
          folderSel.value = String(state.selectedFolderId || '');

          folderSel.addEventListener('change', async (e) => {
               e.preventDefault();
               e.stopPropagation();

               const newId = folderSel.value;
               if (!newId) return;

               folderSel.disabled = true;

               try {
                    await loadFolderIntoState(newId);

                    // Update the header chip to the selected folder title
                    const chip = panel.querySelector('.folder-chip');
                    if (chip) {
                         const t = state.selectedFolderTitle || 'Navmark';
                         chip.textContent = t;
                         chip.title = t;
                    }

                    // IMPORTANT: reapply mode so the textarea gets rebuilt consistently
                    // (applyMode already composes + sets textarea + refreshes UI)
                    applyMode(state.mode);
               } finally {
                    folderSel.disabled = false;
               }
          });
     }

/////////////////////////////////////
     function bindBackdropClose(panel, closeFn) {
          if (panel.__aiBackdropBound) return;
          panel.__aiBackdropBound = true;

          panel.addEventListener('pointerdown', (e) => {
               // Close ONLY if they clicked on the backdrop itself (not inside the card)
               if (e.target === panel) closeFn();
          });
     }
///////////////////////////////////////


     ///////////

     // --- click-outside-to-close wiring ---
     const card = panel.querySelector('.ai-suggest-card');

     function closeModal() {

          //document.body.classList.remove('ai-modal-open');  //add this to remove
          document.documentElement.classList.remove('dropdown-lock');
          document.body.classList.remove('dropdown-lock');

          document.removeEventListener('mousedown', onDocClick, true);
          panel.remove();
          document.getElementById('ai-suggestions-btn')?.focus();
     }

     function onDocClick(ev) {
          if (!panel.contains(ev.target)) {
               closeModal();
          }
     }
     document.addEventListener('mousedown', onDocClick, true); // keep capture

     // expose a global hook so other UI can close AI Assist
     window.__closeAIModal = () => {
          try {
               closeModal();
          } catch (e) {
               console.warn('[AI] __closeAIModal failed', e);
          }
     };

     if (!finalEl || !lenEl || !engineEl || !submit || !cancel) {
          console.error('[AI] missing modal parts', {
               finalEl: !!finalEl,
               lenEl: !!lenEl,
               engineEl: !!engineEl,
               submit: !!submit,
               cancel: !!cancel,
          });
          panel.remove();

          document.documentElement.classList.remove('dropdown-lock');
          document.body.classList.remove('dropdown-lock');

          return;
     }

     setupAutosize(finalEl, { minRows: 3, maxRows: 100 });
     finalEl.__setValueAndAutosize(state.finalText || '');

     function refreshUI() {
          const txt = finalEl.value;
          const over = txt.length > state.charLimit;
          lenEl.textContent = `Length/Max Length: ${txt.length}/${state.charLimit}`;
          lenEl.textContent = `Length = ${txt.length} / Max Length = ${state.charLimit}`;
          

          finalEl.classList.toggle('over-limit', over);
          submit.disabled = over || !txt.length;
          submit.textContent = `Send Query to ${getEngineById(state.engineId).name}`;
     }

     finalEl.addEventListener('input', () => {
          state.finalText = finalEl.value;
          refreshUI();
     });

     //When user switches engines, save preference and refresh the UI
     engineEl.addEventListener('change', async () => {
          const v = engineEl.value;
          state.engineId = v;
          state.charLimit = v === 'chatgpt' ? 1500 : 1900;

          await storage.set(ENGINE_STORAGE_KEY, v); // persist choice
          refreshUI();
     });

     submit.addEventListener('click', async (e) => {
          e.preventDefault();
          e.stopPropagation();
          const prompt = finalEl.value.trim();
          if (!prompt) return;
          await window.onAISubmit?.({ engineId: state.engineId, prompt });
     });

     cancel.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          window.cancelAISend?.();
          closeModal();

          // Delete
          //panel.remove();
          //document.getElementById('ai-suggestions-btn')?.focus();
     });

     function applyMode(mode) {
          state.mode = mode;
          //button UI
          segBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
          const txt = composeByMode();
          state.finalText = txt;
          finalEl.__setValueAndAutosize(txt);
          refreshUI();

          //console.debug('[AI] applyMode()', { mode, len: txt.length });
     }

     segBtns.forEach((b) => {
          b.addEventListener('click', () => applyMode(b.dataset.mode));
     });

     segBtns.forEach((b) =>
          b.addEventListener('click', (e) => {
               e.preventDefault();
               e.stopPropagation(); // <- prevent outside-close
               applyMode(b.dataset.mode); // rebuild text in place
          })
     );

     // ...after finalEl/segBtns are obtained and state.bookmarks is filled:
     applyMode('short');

     // after: const engineEl = panel.querySelector('#ai-engine');

     const VALID_ENGINES = ['perplexity', 'chatgpt'];

     const saved = await storage.get(ENGINE_STORAGE_KEY);
     const initialEngine = VALID_ENGINES.includes(saved) ? saved : 'perplexity';

     // reflect in UI
     if (engineEl) engineEl.value = initialEngine;

     // reflect in state / limits
     state.engineId = initialEngine;
     state.charLimit = initialEngine === 'chatgpt' ? 1500 : 1900;

     // make sure button text/length indicator agree
     refreshUI();
}

// utility function to populate indented folder tree (sorted alpha within siblings)
async function populateFolderDropdownAlphaIndented(dropdownEl, preselectId) {
     if (!dropdownEl) return [];

     const [root] = await chrome.bookmarks.getTree();

     const placeholderText =
          dropdownEl.querySelector('option[value=""]')?.textContent || 'Select folder...';

     dropdownEl.innerHTML = '';
     const placeholder = document.createElement('option');
     placeholder.value = '';
     placeholder.textContent = placeholderText;
     dropdownEl.appendChild(placeholder);

     const folders = [];

     function folderTitle(node) {
          // Make sure undefined/empty titles sort consistently
          return (node.title || '').trim().toLowerCase();
     }

     function walk(node, depth = 0) {
          const isFolder = node.children && node.url === undefined;
          if (!isFolder) return;

          // Skip synthetic root "0" if you don’t want it
          if (String(node.id) !== '0') {
               const indent = '— '.repeat(Math.max(0, depth)); // match your current visual style
               const label = indent + ((node.title || '').trim() || 'Untitled');
               folders.push({ id: String(node.id), title: label });
          }

          // SORT siblings alpha by title, but only folder children
          const kids = (node.children || [])
               .filter((ch) => ch.children && ch.url === undefined)
               .slice()
               .sort((a, b) => folderTitle(a).localeCompare(folderTitle(b)));

          for (const child of kids) walk(child, depth + 1);
     }

     // Start from root’s children
     for (const child of root.children || []) {
          walk(child, 0);
     }

     for (const f of folders) {
          const opt = document.createElement('option');
          opt.value = f.id;
          opt.textContent = f.title;
          dropdownEl.appendChild(opt);
     }

     // Preselect if possible
     const prefer = String(preselectId ?? '');
     if (prefer && [...dropdownEl.options].some((o) => o.value === prefer)) {
          dropdownEl.value = prefer;
     }

     return folders;
}

function formatFolderLabel(f) {
     const indent = '\u00A0'.repeat(Math.max(0, f.depth) * 2);
     return `${indent}${f.title}`;
}

function resolveEngine(engineId) {
     const list = Array.isArray(AI_ENGINES) ? AI_ENGINES : [];
     let engine =
          list.find((e) => e.id === engineId) ||
          list.find((e) => e.id === (DEFAULT_ENGINE_ID || '')) ||
          list[0];

     if (!engine) throw new Error('No AI engines registered.');
     if (typeof engine.composeUrl !== 'function') {
          throw new Error(`Engine "${engine.id}" missing composeUrl(finalText).`);
     }
     if (typeof engine.charLimit !== 'number') {
          throw new Error(`Engine "${engine.id}" missing numeric charLimit.`);
     }
     return engine;
}

/**
 * Self-contained sender for the public-link model:
 * - validates length
 * - composes final URL via engine.composeUrl
 * - opens a new tab
 */
window.onAISubmit = async ({ engineId, prompt }) => {
     const engine = resolveEngine(engineId);
     const finalText = String(prompt || '').trim();

     if (!finalText) {
          // keep your modal open; just notify
          console.warn('Empty prompt; not sending.');
          return;
     }

     if (finalText.length > engine.charLimit) {
          // You can swap this for your toast UI message if you have one
          const over = finalText.length - engine.charLimit;
          alert(
               `${engine.name} limit is ${engine.charLimit} chars. You are ${over} over.\n` +
                    `Please shorten your prompt and try again.`
          );
          return;
     }

     const { url } = engine.composeUrl(finalText);
     if (!url) throw new Error(`Engine "${engine.id}" composeUrl returned no URL`);

     // Open target in a new tab; noopener for safety
     window.open(url, '_blank', 'noopener,noreferrer');
     // If you want to close the modal upon success:
     try {
          const modal =
               document.getElementById('ai-public-modal') ||
               document.querySelector('[data-ai-public-modal]');
          modal?.remove();
     } catch {}
};

//autosize
function setupAutosize(textarea, { minRows = 1, maxRows = 0 } = {}) {
     // Cache computed line-height for accurate row math
     const lineHeight = (() => {
          const cs = window.getComputedStyle(textarea);
          const lh = parseFloat(cs.lineHeight);
          if (!isNaN(lh) && lh > 0) return lh;
          // fallback: measure by cloning
          const clone = textarea.cloneNode();
          clone.style.visibility = 'hidden';
          clone.style.position = 'absolute';
          clone.style.height = 'auto';
          clone.style.lineHeight = 'normal';
          clone.value = 'A';
          document.body.appendChild(clone);
          const h = clone.scrollHeight;
          clone.remove();
          return h || 20;
     })();

     function resize() {
          // Reset to auto to get correct scrollHeight
          textarea.style.height = 'auto';
          // Base natural height
          let newH = textarea.scrollHeight;

          // Respect min/max rows if supplied
          if (minRows > 0) {
               const minH = Math.ceil(minRows * lineHeight + getVertPadding(textarea));
               if (newH < minH) newH = minH;
          }
          if (maxRows > 0) {
               const maxH = Math.floor(maxRows * lineHeight + getVertPadding(textarea));
               if (newH > maxH) newH = maxH;
          }
          textarea.style.height = `${newH}px`;
     }

     function getVertPadding(el) {
          const cs = window.getComputedStyle(el);
          const pt = parseFloat(cs.paddingTop) || 0;
          const pb = parseFloat(cs.paddingBottom) || 0;
          const bt = parseFloat(cs.borderTopWidth) || 0;
          const bb = parseFloat(cs.borderBottomWidth) || 0;
          return pt + pb + bt + bb;
     }

     // Make it feel natural
     textarea.style.overflow = 'hidden';
     textarea.style.resize = 'none';

     // User edits
     textarea.addEventListener('input', resize);
     textarea.addEventListener('change', resize);
     textarea.addEventListener('cut', () => setTimeout(resize, 0));
     textarea.addEventListener('paste', () => setTimeout(resize, 0));

     textarea.__setValueAndAutosize = (v) => {
          textarea.value = v ?? '';
          textarea.dispatchEvent(new Event('input'));
     };

     // First paint
     resize();
}

const engineName = ENGINE_STORAGE_KEY;
