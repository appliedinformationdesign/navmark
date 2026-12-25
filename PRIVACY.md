# Navmark privacy map

This file lists every way Navmark can contact the internet, with the file and
function that does it, so anyone can check Navmark's privacy claims against the
code. It is written for people reviewing the code, and for AI assistants that
people ask to review it.

The plain-language policy is at
https://navmarkstartpage.com/navmark-privacy-and-terms/

## The claims

1. Navmark has no server. It never sends your bookmarks, tabs, history, or
   settings to the developer or to any Navmark server.
2. Navmark has no analytics, ads, tracking, or third-party scripts.
3. The only things that leave your browser are listed below. Site icons are
   the only automatic one while you use Navmark. The rest happen when you
   search, click, or send, or when you have turned Navmark off for new tabs.

## Everything that can reach the network

| What | When | What is sent, and to whom | Where in the code |
| --- | --- | --- | --- |
| Site icons | Automatically, while **Site icons** is on (the default). Turn it off in Settings and none of these requests happen. | The host names (for example `github.com`) of sites in your bookmarks, open tabs, and recent history, to Google's favicon service, `https://www.google.com/s2/favicons`, which may redirect to `t0`-`t9.gstatic.com`. Google also sees your IP address, as with any web request. No titles, full URLs, or paths are sent. | `getInitialIconSrc()` in `index.js`, used for bookmark cards, folder lists, and the Tabs and Recent dropdowns. |
| Web search | Only when you search from the top bar, or choose "Search selection" from the right-click menu. | Your search words to the engine you picked: DuckDuckGo, Google, Bing, Brave, or your browser's default engine (through `chrome.search.query`). | `runWebSearch()` and the engine list in `utils/searchEngines.js`; right-click item in `background.js`. |
| Discover | Only when you open Discover and click Send. | The bookmark titles and links shown in the Discover box, plus your instructions, to the AI service you pick (ChatGPT, Perplexity, or Claude), in the address of a new tab. You can read and edit the text before sending. | `composeUrl()` in `aiEngines.js`; Send button in `aipublic.js`. |
| Opening your bookmarks, tabs, and recent sites | When you click one. | Your browser opens that website, as it would from its own bookmarks bar. | `openLink()` in `utils/openLink.js`, used by `index.js` and `clickHistory.js`; links the browser won't let an extension open are copied to the clipboard instead. |
| New tabs while Navmark is turned off | Only if you turn off "Use Navmark for new tabs" in the pop-up on Navmark's toolbar button. Each new tab then goes to a standard page instead of Navmark. | Navmark adds no data of its own; your browser loads the page as it would any other. Edge: Microsoft's new tab page, `https://ntp.msn.com/edge/ntp`. Firefox: `https://www.google.com/`. Chrome: its own built-in new tab page, `chrome://new-tab-page/`. | `browserNewTabUrl()` and `restoreDefaultNewTabPage()` in `index.js`. |
| Links in the How-To page | When you click one. | Opens the linked page (GitHub, navmarkstartpage.com, appliedinformationdesign.com, Buy Me a Coffee). | `howto.html`. |

Nothing else in the code makes network requests. There is no `XMLHttpRequest`,
`sendBeacon`, `WebSocket`, or `EventSource`, and the only `fetch()` loads an
SVG icon bundled inside the extension (`loadSvgInto` in `index.js`).

## Guard rails you can check

- **Manifest permissions** (`manifest.json`): `bookmarks`, `storage`, `tabs`,
  `history`, `contextMenus`, `search`. No host permissions, so Navmark cannot
  read or change the pages you visit, and it injects nothing into them.
- **Content security policy** (`manifest.json`, and the same in
  `manifest.firefox.json`): `script-src 'self'` means only scripts shipped
  inside the extension can run. No remote code, no `eval`.
  `connect-src 'self'` means Navmark's code can fetch data only from its own
  bundled files, so the browser itself blocks any attempt to send data to a
  server with `fetch()`, `XMLHttpRequest`, `sendBeacon`, or a `WebSocket`.
  `img-src` allows images only from the extension itself, images stored in your
  browser (such as your custom background), and Google's icon hosts.
- **Firefox data declaration** (`manifest.firefox.json`): Firefox asks every
  add-on to declare any data that leaves the browser, even when it goes to a
  service the user picks rather than to the developer. Navmark declares the
  three items in the table above: `browsingActivity` (website names sent to
  Google's favicon service for site icons), `searchTerms` (web searches you
  type), and `bookmarksInfo` (titles and links you choose to send with
  Discover). None of it goes to the developer.

## Data Navmark keeps, all inside your browser

| Data | Where it is stored | Notes |
| --- | --- | --- |
| Settings (theme, sizes, columns, search engine, and so on) | `chrome.storage.sync` | If browser sync is on, the browser syncs these with your browser account, the same way it syncs bookmarks. Navmark never sees that account. |
| Bookmark arrangement, last open folder | `chrome.storage.local` | Stays on this computer. |
| Background color and image | The extension's `localStorage` | Stays on this computer. |
| My Bookmark Use (off by default) | `chrome.storage.local`, key `bookmarkUsage` | When you turn it on: for each bookmark you open from Navmark, a total count, the time of the last open, and counts per week (`utils/usageStats.js`). Erase it in My Bookmark Use or Settings. Removing Navmark deletes it. |

Navmark reads your bookmarks (`chrome.bookmarks`), open tabs (`chrome.tabs`),
and recent history (`chrome.history`) only to show them on screen.

## Checking a store release

Each store release is built from a tagged release on GitHub (for example
`v3.0`) with `node build.js`. To compare an installed copy with the source,
open `chrome://extensions`, turn on Developer mode, and use the extension's ID
to find its folder on disk, or inspect the store package with a CRX viewer.

## Check it yourself with an AI assistant

**Quick check.** Paste this into an AI assistant that can read web pages. It may
not open every file, so it should tell you what it missed.

> Review the browser extension at
> https://github.com/appliedinformationdesign/navmark. Read the code itself,
> not just PRIVACY.md. List every network request it can make, with the file
> where each one happens, and say whether it ever sends my bookmarks, tabs,
> or browsing history to any server. Tell me about any files you couldn't
> read.

**Full check.** Download
[all of the code as a ZIP file](https://github.com/appliedinformationdesign/navmark/archive/refs/heads/main.zip)
(under 1 MB), attach it to a new chat, and paste the text below. In Claude, turn
on "Code execution and file creation" in Settings first.

> Review the browser extension in the attached ZIP file. Search every file,
> and rely on the code itself, not just PRIVACY.md. List every network
> request it can make, with the file where each one happens, and say whether
> it ever sends my bookmarks, tabs, or browsing history to any server.

AI assistants can make mistakes, and the code on GitHub may be slightly newer
than the version in the stores. If a check finds something this file doesn't
list, please say so at https://navmarkstartpage.com/#contact.
