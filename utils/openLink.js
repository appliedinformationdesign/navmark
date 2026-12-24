// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// openLink.js
// The one place that opens a saved link in a new tab. Browsers don't let an
// extension open some links (local files, network drives, and in Firefox also
// data: links and browser pages). For those the URL is copied and a pop-up says to
// paste it in the address bar. Bookmarklets can't be pasted either, so their
// pop-up says where they do work.

// True for a bookmarklet: a javascript: link that acts on the website you have open.
function isBookmarklet(url) {
     return /^\s*javascript:/i.test(url);
}

// Makes text safe to place inside the pop-up's HTML.
function escapeText(text) {
     const div = document.createElement('div');
     div.textContent = text;
     return div.innerHTML;
}

// Copies the URL; returns false if the browser refused.
async function copyUrl(url) {
     try {
          await navigator.clipboard.writeText(url);
          return true;
     } catch {
          return false;
     }
}

// Shows the pop-up for a link the browser would not open: reason, URL box, what to do.
async function showBlockedLinkNotice(url) {
     // Let the click or Enter that got us here finish first; otherwise that same
     // Enter press would also press the pop-up's OK button.
     await new Promise((resolve) => setTimeout(resolve, 0));
     let title = "This link can't be opened from here";
     let advice;
     if (isBookmarklet(url)) {
          title = 'This bookmark is a tool, not a web page';
          advice =
               "This bookmark only works from your browser's own bookmarks bar, while you're on the website you want to use it on.";
     } else {
          if (/^file:/i.test(url)) title = 'Local file link';
          advice = (await copyUrl(url))
               ? '✓ URL copied. Paste it in the browser address bar.'
               : 'Copy this URL and paste it in the browser address bar.';
     }
     window.navmarkAlert({
          title,
          message:
               `<div class="nm-confirm-para">Your browser doesn't let Navmark Start Page open this type of link directly.</div>` +
               `<div class="nm-link-box">${escapeText(url)}</div>` +
               `<div class="nm-link-advice">${advice}</div>`,
     });
}

// Tries to open the URL in a new tab, without showing anything if it is blocked.
// Returns true if the tab opened.
async function tryOpenLink(url, { active = true } = {}) {
     if (isBookmarklet(url)) return false;
     try {
          await chrome.tabs.create({ url, active });
          return true;
     } catch (err) {
          console.warn('[openLink] blocked by the browser:', err);
          return false;
     }
}

// Opens one link in a new tab, or shows the pop-up if the browser blocks it.
// Returns true if the tab opened. Does not wait for the pop-up to be closed.
export async function openLink(url, options) {
     if (await tryOpenLink(url, options)) return true;
     await showBlockedLinkNotice(url);
     return false;
}

// Opens several links, each in its own tab. One blocked link gets the usual pop-up;
// more than one are listed together, because only one URL can be pasted at a time.
export async function openLinks(urls) {
     const results = await Promise.all(urls.map((url) => tryOpenLink(url)));
     const blocked = urls.filter((_, i) => !results[i]);
     if (blocked.length === 0) return;
     if (blocked.length === 1) {
          await showBlockedLinkNotice(blocked[0]);
          return;
     }
     window.navmarkAlert({
          title: `${blocked.length} links can't be opened from here`,
          message:
               `<div class="nm-confirm-para">Your browser doesn't let Navmark Start Page open these links directly.</div>` +
               `<div class="nm-link-box">${blocked.map((url) => `<div>${escapeText(url)}</div>`).join('')}</div>` +
               `<div class="nm-link-advice">Click each bookmark by itself to see what to do.</div>`,
     });
}
