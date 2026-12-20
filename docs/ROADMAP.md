# Navmark roadmap

_Snapshot of the next-stage feature plan as of December 14, 2026. The working copy is kept elsewhere and this file is refreshed when plans change._

Navmark 3.0 is the free, open source (GPL) release. This plan lists the features for the stage after it: ten so far, with more to be added as ideas come up. Each feature has a short description, how Navmark behaves today (checked against the 3.0 code), feasibility, and open questions. Order of work is deliberately left open; see the ordering section near the end.

| # | Feature | Effort (rough) | Depends on |
| --- | --- | --- | --- |
| 1 | Adjustable bookmark icon sizes | Small to medium | None |
| 2 | Folder icons that behave like bookmarks bar folders | Medium | None |
| 3 | Folder icons inside the bookmark grid | Large | None |
| 4 | Setting: where folders appear | Small, once 3 exists | 3 |
| 5 | Settings as an overlay with live preview | Medium | None |
| 6 | Animated opening of the folder list | Small | 2 |
| 7 | Settings links: feedback, rating, tip jar | Small | None (fits with 5) |
| 8 | One-click Close Unpinned Tabs button | Small | None |
| 9 | Header size adjustments | Small to medium | None (setting fits with 5) |
| 10 | User-defined web search engines | Small to medium | None (setting fits with 5) |

## 1. Adjustable bookmark icon sizes

**Decided:** three discrete sizes: Large (today's size, the default), Medium and Compact, chosen from a dropdown in Settings next to Grid Columns. The grid itself gets tighter at the smaller sizes, with smaller gaps and padding, not just smaller cards. No size larger than today's is planned.

**What it means.** Users can shrink bookmark cards so more fit on screen. At smaller sizes the favicon shrinks, the title gets smaller or shorter, and padding tightens, so each size is designed rather than just scaled down.

**How it works today.** Every bookmark card is a fixed 100 x 120 px with a 48 px favicon and 6 px padding (`css/style.css`). The grid math in `applyGridColumns()` (`index.js`) hard-codes a 120 px column. Favicons are fetched from Google's service at 48 px, so they stay sharp at any smaller size.

**Options compared.**

| Option | User experience | Build and test cost | Visual quality |
| --- | --- | --- | --- |
| Continuous slider | Most flexible; fiddly, and the grid reflows on every drag | Every size must look right: titles, letter icons, hover card, selection outline | Some in-between sizes will look awkward (cut-off titles, blurry letters) |
| 2 to 3 discrete sizes (chosen: 3) | One clear choice, easy to explain | Design and test 3 fixed layouts | Each size hand-tuned |
| One extra smaller size | Simplest; a "compact" toggle | Design and test 2 layouts | Good, but may leave people wanting a middle step |

**Why discrete.** The cards carry more than an icon: a title, a selection checkmark, edit controls and a hover preview. A slider means every pixel value has to look acceptable, while three presets let each size be tuned. Discrete sizes also map cleanly onto the existing grid column math. If three proves too many, dropping Medium later is trivial.

**Rough sizes to try.**

| Size | Card (px) | Favicon (px) | Title |
| --- | --- | --- | --- |
| Large (today) | 100 x 120 | 48 | Current font, 2 lines |
| Medium | 84 x 100 | 36 | Slightly smaller, 2 lines |
| Compact | 68 x 80 | 24 to 28 | Smaller, 1 line |

**Feasibility.** Straightforward. Move card and favicon sizes into CSS variables, switch them with a class on the page, and make the grid math read the current card width instead of the fixed 120 px. Grid gaps and card margins shrink with each size so the whole grid gets more compact.

**Open questions.**

- Should folder cards shrink too, especially once folders sit in the grid (feature 3)?
- At Compact, show titles at all, or only on hover?

## 2. Folder icons that behave like bookmarks bar folders

Folder icons should work as much as possible like folders on Chrome's bookmarks bar. Left-click pops open a clickable list of the folder's contents, so you can open a bookmark without leaving the page. Right-click goes straight to rename.

**Mouse actions.**

| Action on a folder icon | New behavior | Chrome bookmarks bar | Navmark today |
| --- | --- | --- | --- |
| Left button down and drag | Move the folder to a new position | Same | Same (drag already works) |
| Left-click | Pop open a list of the items in the folder | Same | Opens the folder's full page (moves to double-click) |
| Left-click a bookmark in the list | Open that bookmark | Same | Not available |
| Second left-click on the folder, X in the list's upper right corner, Escape, or clicking outside | Close the list | Click again or click outside | Not available |
| Right-click | Rename the folder directly | Menu that includes Rename | Browser's standard menu |
| X on the folder icon | Delete the folder | Delete is in the right-click menu | Same (X button already exists) |

**Chrome right-click items not carried over.** Open all in a new window, incognito window or new tab group; Copy; Add page; Add folder; Open bookmarks manager (Navmark is the bookmarks manager); Show bookmarks bar (stays a browser setting).

**How it works today.** Folder cards already have a pencil button for rename and an X for delete, and dragging already works. Left-click currently navigates into the folder's page. Right-clicking a bookmark card already opens Navmark's own menu instead of the browser's (`bindContextMenu()` in `index.js`), which proves the browser menu can be replaced here. Navmark's existing dropdown panels (search, tabs, history) already have a close X, scroll lock and Escape handling that the list can reuse.

**The list.**

1. Opens next to the folder icon, kept inside the window, and scrolls if long.
2. Shows the folder's bookmarks in Navmark's saved order, with favicon and title.
3. Left-click opens the bookmark in the current tab; Ctrl/Cmd-click or middle-click opens a new tab.
4. Only one list is open at a time; opening another closes the first.

**Feasibility.** Medium. The data, rename code and dropdown plumbing exist. The work is the popup, telling a click from the start of a drag, and moving rename onto right-click.

**Decisions.**

- **Getting to the folder's full page:** double-click the folder icon. The list also has an "Open folder" link at the top.
- **Subfolders in the list:** shown as plain entries that open that folder's page, not nested fly-outs. The list is a quick way to reach a bookmark one level down; moving down folder by folder stays the job of the main interface.
- **Dropdown bug first:** fix the bug where a second dropdown opens behind the first without the first closing, early in the process and before building the list. The same "one list at a time" rule then covers every dropdown.

**Still undecided.**

- **Pencil button:** keeping it alongside right-click rename shows users that renaming is possible. Removing it makes the icon cleaner, which matters at the smaller icon sizes in feature 1.

**To do with this feature.** Bring every dropdown under one shared popup system. Today Open Tabs is run by a separate Dropdowns manager, while the Bookmarks, Folders and Recent dropdowns use their own logic. The folder list should use the same shared system, so all popups open, close and stay one-at-a-time the same way. See the code quality log.

## 3. Folder icons inside the bookmark grid

At minimum, folder icons should be able to sit in the main grid, mixed in with bookmarks, so a folder can live right next to the bookmarks it relates to.

**How it works today.** The page has two separate grids. Bookmarks go in the upper grid in an order the user sets by dragging, saved per folder by Navmark. Subfolders go in a lower section, labeled "Subfolders of (folder name)", always sorted alphabetically. The saved order holds bookmark IDs only, so folders have no position among bookmarks yet.

**What has to change.**

- The saved order must hold both bookmarks and folders.
- The grid must render folder cards alongside bookmark cards, at matching sizes (see feature 1).
- Dragging needs a clear rule for "move next to this folder" versus "drop into this folder". A common pattern: dropping on the middle of a folder puts the item inside; dropping on its edge reorders.
- New folders need a default position (end of the grid, or first).

**Feasibility.** Large. This touches rendering, saved order and drag and drop, the most intricate code in Navmark. Worth building behind the setting in feature 4 so the current layout stays available while it matures.

**Keep the lower subfolder section?** Yes, at least as an option. Existing users know it, and some people think of folders as an alphabetical index. Feature 4 covers how to offer the choice.

### Folder icon design for the mixed grid

Recommendation: keep every card in the same 100 x 120 px grid slot and draw the folder as a file-folder shape inside it, with a tab on the upper left replacing today's small folder image. Today the shapes don't match: bookmark cards are 100 x 120 px, folder cards 120 x 120 px.

![Mockup: folder icons mixed with bookmarks in one grid row](images/folder-icon-mockup.png)

**Miles's idea.**

- Same width as bookmark icons, slightly shorter, centered vertically in the row.
- The card outline itself has a tab bump on the upper left, like a paper file folder, instead of a folder picture inside a square.
- A slightly different background color from bookmarks.

**Recommendations.**

| Topic | Recommendation | Why |
| --- | --- | --- |
| Grid slot | Folder shape about 100 x 108 px including the tab, centered in the 100 x 120 slot | Grid math, drag and drop, and the three sizes treat both kinds alike |
| Tab | Part of the card outline (an SVG or CSS shape), not a separate element | Hover, selection and drop highlight follow the folder shape, tab included |
| Color | A light tint for folders, separate tints for light and dark theme | Distinguishes at a glance; the tab carries the meaning if a background override makes colors clash |
| Contents | Folder name (up to 2 lines); how to show what's inside is an open question (below) | Less room than today, especially at Medium and Compact |
| Pencil and X | Corners at Large; on hover only at Medium and Compact | Saves space at small sizes; ties to the pencil question in feature 2 |
| Drop target | When a bookmark is dragged over a folder, highlight the whole folder shape | Signals "drop inside" versus "move next to" |
| Compact size | Tab keeps its proportions | Folders stay recognizable when small |

### Showing what's inside a folder

**Decided (Dec 13):** empty folders get a slightly faded look, and hovering a folder shows its exact counts (bookmarks and subfolders) in a tooltip. Whether the two count lines stay on the card itself is still open and low priority.

The question was how a folder icon can show at a glance whether it is busy, nearly empty or empty, without opening it. Today every folder card has two lines, "n bookmarks" and "n folders", counting the next level down. Miles likes them, but they take two full lines, which is costly in the smaller sizes.

Cost is low for every option below, because Navmark already counts each folder's bookmarks and subfolders when it builds a page. The work is drawing the result, not counting.

| Option | What the user sees | Space | Rough code cost |
| --- | --- | --- | --- |
| Keep both count lines | "12 bookmarks" and "3 folders" | 2 lines | None (today's code) |
| One short line | "12 · 3" with small bookmark and folder symbols | 1 line | Small: a few lines of markup and CSS |
| Remove the counts | Name only | None | Trivial; contents show when the list opens (feature 2) |
| Counts by size | Two lines at Large, one short line at Medium, none at Compact | Varies | Small: CSS per size |
| Empty marker | An empty folder looks faded or outlined; others look normal | None | Trivial: one CSS class |
| Fullness bar | Thin bar along the bottom edge, longer for fuller folders | About 4 px | Small to medium: a bar plus a rule for the scale |
| Stacked-paper look | 0, 1, 2 or 3 "sheets" peeking out of the folder's top edge | None (uses the tab area) | Medium: extra drawing in the folder shape |

**Notes on the fullness bar.** It needs a scale. A straight 0 to 100 scale makes most folders look nearly empty, since few hold 100 items. Simple buckets read better: empty, a few (1 to 5), some (6 to 20), many (21 or more). A bar is also hard to read precisely, so pair it with the exact count in the hover tooltip.

**Cheapest strong signal.** Combine the empty marker with a hover tooltip showing the exact counts. Both are small changes and need no space on the card. A bar or a single count line can be added later if that isn't enough.

## 4. Setting: where folders appear

A Settings choice decides where folders show up. Each option keeps the user's mental model intact.

| Setting | Folders in grid | Alphabetical list below | Who it suits | Notes |
| --- | --- | --- | --- | --- |
| Below grid only | No | Yes | Current users; people who browse folders A to Z | Today's behavior |
| In grid only | Yes, in user order | No | People who arrange folders next to related bookmarks | Cleanest page |
| Both | Yes | Yes | Users moving from the old layout | Folders appear twice; may look busy |

**Suggested default.** For existing users, keep "Below grid only" so nothing changes after an update. New installs could default to "Both" or "In grid only"; to decide.

**Feasibility.** Small once feature 3 works: the setting just turns each section on or off.

**Open questions.**

- In "Both" mode, should the lower list be collapsible?
- In "In grid only" mode, should there be a quick way to sort folders A to Z within the grid?

## 5. Settings as an overlay with live preview

Settings opens as a panel over the current folder view instead of a separate page, so each change shows immediately behind it.

**How it works today.** The menu's Settings item loads `options.html` in the same tab. You change theme, background color, background image, grid columns, the clock or favicons there, then press Back to see the result. Most settings are saved in browser storage that the main page already watches (grid columns, clock, theme), so they would update live. The background color and image are kept in page storage and only read when the main page loads.

**Proposed behavior.**

- Settings opens as a side panel or centered panel, leaving most of the grid visible.
- Each control applies instantly: theme, background color and image, grid columns, clock, icon size (feature 1), folder placement (feature 4).
- Close with an X, Escape or clicking outside. No separate save button needed, since settings already save on change.

**Feasibility.** Medium. Most of the work is moving the settings controls and their code from `options.html` and `options.js` into the main page. A side panel is the better shape for previewing, since a centered panel hides the grid it is previewing.

**Open questions.**

- Keep the standalone Settings page too (Chrome's "Extension options" link points to it)? Simplest is to keep it and have both share the same code.
- Should the panel open from the existing menu item only, or also from a gear icon on the page?

## 6. Animated opening of the folder list

When a left-click on a folder icon opens its list (feature 2), the list opens with a short, stylish animation instead of appearing abruptly. This is very doable: modern CSS handles it smoothly with no extra libraries.

**How it works today.** Navmark already uses small pop-in animations (about 160 to 200 ms) elsewhere and switches them off for users whose system asks for reduced motion. The same pattern applies here.

**Animation options.**

| Style | Effect | Feel |
| --- | --- | --- |
| Grow from the folder | List scales up from the folder icon's corner and fades in | Most "expanding"; ties the list to its folder |
| Unfold downward | List height opens from the top like a drawer | Closest to the bookmarks bar dropdown |
| Staggered items | List appears, then entries slide in one after another | Playful; can feel slow on long folders |
| Fade and lift | Fades in while rising a few pixels | Subtle, matches current Navmark style |

**Decided (Dec 15).** Grow from the folder, about 100 to 200 ms. No stagger on the list items. Closing is quicker than opening. Respect the reduced-motion setting (no animation for those users).

**Feasibility.** Small, once feature 2 exists. Best built as part of feature 2 or right after it. Earlier idea worth keeping alongside: a subtle hover animation on folder icons.

## 7. Settings links: feedback, rating and tip jar

Planned: a short line in Settings with three links. "Enjoying Navmark? Tell me or sign up for updates" goes to a feedback and updates form on appliedinformationdesign.com. "Rate on Chrome Web Store" goes to the store listing. A tip jar lets anyone who wants to send a voluntary tip. The goal is a user base of several hundred, so a few tips over time is realistic.

**Tip jar rules for Navmark.**

- Voluntary and unlocks nothing. Every feature stays free.
- Low key: one link in Settings, and optionally on the GitHub repo and in the store description. No pop-ups, reminders or install-time prompts.
- Store listings must not suggest payment is required. Chrome's [Program Policies](https://developer.chrome.com/docs/webstore/program-policies/policies) don't address donations; Firefox's [add-on policies](https://extensionworkshop.com/documentation/publish/add-on-policies/) only require disclosure when payment is needed for functionality.

**Service options.**

| Service | Platform fee on tips | Notes |
| --- | --- | --- |
| [GitHub Sponsors](https://docs.github.com/en/sponsors/sponsoring-open-source-contributors/about-sponsorships-fees-and-taxes) | 0% from personal accounts | One-time or monthly; on the GitHub profile and repo, fits the open source story; needs an application plus bank and tax setup |
| Ko-fi | 0% on donations; Stripe or PayPal fees apply | Quickest to set up |
| Buy Me a Coffee | 5% plus processor fees | Well known, costs more |

**Feasibility.** Small: a few links and some text in Settings. Most of the effort is outside the code: setting up the tip service and the feedback form (WordPress, with spam protection).

**Open questions.**

- Which tip service: GitHub Sponsors or Buy Me a Coffee (or Ko-fi)?
- All three links together, or a subset?

## 8. One-click Close Unpinned Tabs button

A small round button in the top menu bar closes all unpinned tabs in one click, without opening the Open Tabs dropdown first. Hovering shows a tooltip such as "Close 34 unpinned tabs".

**Why.** In daily use, the Open Tabs dropdown is mostly a route to its "Close (n) Unpinned Tabs" button. The usual pattern: open 30 to 40 tabs, pin the few worth keeping, close the rest. Today that takes two clicks plus the dropdown.

**How it works today.** The Open Tabs dropdown has two bulk buttons: "Bookmark & Close (n) Unpinned Tabs" and "Close (n) Unpinned Tabs". Both act on all windows and never close pinned tabs or the current Navmark tab. A confirmation dialog ("Close n unpinned tab(s) across all windows?") appears before closing. The closing code (`closeUnpinnedTabs()` in `index.js`) is self-contained, so a second button can call it directly.

**Feasibility.** Small. One button, a live count for the tooltip, and the existing function. Fits on all of Miles's screens next to the full set of dropdowns; narrow windows need a check.

**Open questions.**

- Decided: the one-click button keeps some form of the "Close n tabs across all windows?" warning. Its exact form (always, or only above a number of tabs) is still open.
- Show the unpinned count on the button itself as a small badge, or only in the tooltip?
- Add a one-click "Bookmark & Close" too, or keep that in the dropdown?

## 9. Header size adjustments

The header area should take less vertical space, and the breadcrumb bar gets its own size setting. The header has three rows: the top menu bar (clock, Bookmarks, Folders, Open Tabs, Recent Tabs, web search, Help), the breadcrumb bar, and the row of sibling folder buttons with left and right arrows.

**How it works today.** The breadcrumb bar uses 1.2 rem bold text (about 19 px), 2.5 rem minimum height and 18 px of space below it. Chrome's own interface text is around 13 px, so the breadcrumb reads noticeably large.

**Planned changes.**

| Row | Change | User setting? |
| --- | --- | --- |
| Top menu bar | Keep its height; the two-line clock sets it | No |
| Breadcrumb bar | Smaller text (roughly a third to a half smaller), less padding, tighter spacing above and below | Yes: Small, Medium, Large, independent of icon size (feature 1) |
| Sibling folder buttons | Pull up closer to the breadcrumb, slightly smaller text | Possibly follows the breadcrumb setting |

**Decided.** The breadcrumb bar always shows. It is the only way back up from deep in the folder tree, so hiding it is not an option.

**Feasibility.** Small to medium. Mostly CSS: move header sizes into variables and switch them by a class, as with icon sizes. Testing should cover long breadcrumb paths and dark theme.

**Open questions.**

- Default breadcrumb size for existing users: keep Large (today) or move to Medium?
- Should the sibling folder row follow the breadcrumb setting or have its own?

## 10. User-defined web search engines

The web search box lets users add their own search engine, alongside a short built-in list. Nice to have, lower priority.

**How it works today.** The search box offers Google, Bing, DuckDuckGo, Yahoo and Brave, each hard-coded as a link pattern with a placeholder for the search text. The list is defined in three places in `index.js`.

**Planned changes.**

1. Pull the engines into one list.
2. Let users add their own: a name and a link pattern with a placeholder for the search text.
3. Add a "Browser default" choice that sends the search to whatever engine the user set in Chrome or Firefox (both browsers offer this to extensions through a `search` permission).

**Starting list.**

| Engine | Where results come from | Keep? |
| --- | --- | --- |
| Google | Its own index | Yes |
| Bing | Its own index | Yes |
| DuckDuckGo | Mostly Bing, plus its own crawler (DuckDuckBot) and indexes; no tracking ([DuckDuckGo](https://duckduckgo.com/duckduckgo-help-pages/results/sources)) | Yes; popular |
| Brave | Its own index since 2023 ([TechCrunch](https://techcrunch.com/2023/04/28/brave-search-doesnt-use-bings-index-anymore/)) | Yes; a real alternative |
| Yahoo | Bing ([Wikipedia](https://en.wikipedia.org/wiki/OneSearch)) | Candidate to drop |

**Feasibility.** Small to medium: one list, a short form in Settings, and the optional permission.

**Status (Dec 17, 2026).** Steps 1 and 3 built: one shared list in `utils/searchEngines.js`, order Google, DuckDuckGo, Bing, Brave, Browser default. Yahoo dropped (saved Yahoo choices move to DuckDuckGo). New installs default to DuckDuckGo; existing users keep their engine. Step 2 (user-added engines) not planned for now.

## Implementation order

To be decided together. Facts that bear on it:

- Decided: fix the dropdown bug (a second dropdown opening behind the first) early, before feature 2. Also, 4 needs 3 and 6 needs 2.
- 1, 2 and 5 are independent and can go in any order.
- 3 is the largest and riskiest change; doing 1 first means folder cards in the grid can be sized once.
- Each feature becomes its own thread and pull request, tested in the Navmark Test profile before merging.

**Order (agreed Dec 14; all in 3.0 per Miles, Dec 15).** Each feature is its own pull request. 3.0 has not shipped to the stores yet, so all of these go into the 3.0 release.

| Order | Feature | Target release | Notes |
| --- | --- | --- | --- |
| 1 | Dropdown bug (second dropdown opens behind the first) | 3.0 | Can't be reproduced now; review the shared open/close code and add a firm "close any open dropdown first" rule anyway |
| 2 | 5. Settings overlay with live preview | 3.0 | Build first so features 1, 4, 9 and 10 add their settings once, directly in the overlay, and can be tested live |
| 3 | 8. One-click Close Unpinned Tabs | 3.0 | Small, daily value |
| 4 | 1. Icon sizes | 3.0 | Sets up the sizing variables that folder cards in the grid will reuse |
| 5 | 9. Header size adjustments | 3.0 | Same CSS pattern as icon sizes; do right after |
| 6 | 2 and 6. Folder list on left-click, with animation | 3.0 | Builds on the dropdown fix |
| 7 | 3 and 4. Folders in the grid, placement setting, folder design | 3.0 | Largest change; benefits from sizes and the folder list already working |
| Any time | 7. Settings links and tip jar | When the repo goes public | Mostly setup outside the code |
| Any time | 10. Custom search engines | 3.0 | Independent |

## Backlog

New ideas go here until they are ready for a numbered section above.

- **AI-assisted sorting of bookmarks.** An earlier idea, not yet defined. To explore in the future.
- **Evaluate the Discover function.** Discover sends a folder's bookmarks to ChatGPT or Perplexity as a prefilled question in a new tab, with no account or API key, using limits of 1,500 characters (ChatGPT) and 1,900 (Perplexity). Both links were last tested in August 2025. Steps:
  1. Retest both services: do the prefilled links still work, and do the character limits still hold?
  2. Decide whether Discover is worth keeping.
  3. If kept, consider letting users add their own services: a name, a link pattern with a placeholder for the text (like a browser's custom search engines), and a character limit. Today the two services and their limits are hard-coded in several places in the code, so this would first pull them into one list.
- **Desktop app.** Shelved for now.
- **Group drag to reorder bookmarks in the grid** (added Dec 20). Select several bookmarks, drag them to a new spot in the current grid, and drop. All dropped bookmarks land together, in their original order, at the drop point; the rest of the grid closes up around them. Today multi-select drag only moves the selection into a folder: a multi-drag dropped inside the grid is deliberately ignored rather than reordered (`index.js`, the bookmark drop handler).
- **Select folders like bookmarks, and group-drag folders and bookmarks together** (added Dec 20). Folder cards get the same selection behavior as bookmark cards (Ctrl/Cmd-click and the selection checkmark). A mixed selection of folders and bookmarks can be dragged and dropped as one group in the grid, landing together in order. Needs care with the existing "drop onto a folder moves items inside" rule, so dropping a group next to a folder doesn't drop it into that folder.
- **Folder cards as tall as bookmark cards** (added Dec 20). The top of the folder tab lines up with the top of the bookmark cards, and the folder's bottom edge lines up with theirs. The extra room fits three lines of folder name and a selection checkmark like bookmarks have. Today at Large a folder is about 104 px tall (10 px tab plus 94 px body), centered in the 120 px bookmark slot; Medium and Compact are shorter in the same proportion (`css/grid-folders.css`).

## Code quality log

Cleanup items that don't change what Navmark does but make the code cleaner and easier to maintain, especially once the repo is public. Items are logged when found and reviewed periodically, not fixed on discovery. Severity reflects maintenance risk; "How it looks" reflects what an outside reviewer would think on reading the code.

| # | Where | What's inconsistent | Severity | How it looks | Effort | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Dropdowns (`index.js`) | Open Tabs runs on a separate Dropdowns manager; the other dropdowns use their own open/close logic. Behind the Open Tabs close bug diagnosed Dec 13 | Medium | Noticeable: same job done two ways | Medium | Scheduled with feature 2 |
| 2 | Web search engines (`index.js`) | Engine list defined in three places | Low | Minor | Small | Scheduled with feature 10 |
| 3 | Discover (`aiEngines.js`, `aipublic.js`) | ChatGPT and Perplexity character limits repeated in several places instead of read from the engine list | Low | Minor | Small | With Discover review (backlog) |
| 4 | Grid columns (`applyGridColumns()` vs `css/style.css`) | Grid math assumes 120 px cards; the card CSS says 100 px wide | Medium | Noticeable | Small | Scheduled with feature 1 |
| 5 | Leftover Pro and trial code | After licensing was removed, 3.0 still has about 5 references in `index.js` and 29 in `style.css` (is-pro, trial banner, upgrade banner, "Discover is a Pro feature" message) | Medium | Noticeable in an open source repo | Small | Done (PR 68) |
| 6 | CSS layering | `style.css` is about 7,200 lines, with override files on top; about 140 `!important` rules settle conflicts | Medium | Noticeable | Large; do gradually | Open |
| 7 | `index.js` size | About 10,700 lines in one file | Medium | The first thing a reviewer notices | Large; split into modules gradually as features touch each area | Open |

