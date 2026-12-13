# Navmark roadmap

_Snapshot of the next-stage feature plan as of December 13, 2026. The working copy is kept elsewhere and this file is refreshed when plans change._

Navmark 3.0 is the free, open source (GPL) release. This plan lists the features for the stage after it: six so far, with more to be added as ideas come up. Each feature has a short description, how Navmark behaves today (checked against the 3.0 code), feasibility, and open questions. Order of work is deliberately left open; see the ordering section near the end.

| # | Feature | Effort (rough) | Depends on |
| --- | --- | --- | --- |
| 1 | Adjustable bookmark icon sizes | Small to medium | None |
| 2 | Right-click folder quick list | Medium | None |
| 3 | Folder icons inside the bookmark grid | Large | None |
| 4 | Setting: where folders appear | Small, once 3 exists | 3 |
| 5 | Settings as an overlay with live preview | Medium | None |
| 6 | Animated opening of the quick list | Small | 2 |

## 1. Adjustable bookmark icon sizes

Recommendation: offer three discrete sizes, Large (today's size, the default), Medium and Small, as a dropdown in Settings next to Grid Columns. No size larger than today's is planned.

**What it means.** Users can shrink bookmark cards so more fit on screen. At smaller sizes the favicon shrinks, the title gets smaller or shorter, and padding tightens, so each size is designed rather than just scaled down.

**How it works today.** Every bookmark card is a fixed 100 x 120 px with a 48 px favicon and 6 px padding (`css/style.css`). The grid math in `applyGridColumns()` (`index.js`) hard-codes a 120 px column. Favicons are fetched from Google's service at 48 px, so they stay sharp at any smaller size.

**Options compared.**

| Option | User experience | Build and test cost | Visual quality |
| --- | --- | --- | --- |
| Continuous slider | Most flexible; fiddly, and the grid reflows on every drag | Every size must look right: titles, letter icons, hover card, selection outline | Some in-between sizes will look awkward (cut-off titles, blurry letters) |
| 2 to 3 discrete sizes (recommended) | One clear choice, easy to explain | Design and test 3 fixed layouts | Each size hand-tuned |
| One extra smaller size | Simplest; a "compact" toggle | Design and test 2 layouts | Good, but may leave people wanting a middle step |

**Why discrete.** The cards carry more than an icon: a title, a selection checkmark, edit controls and a hover preview. A slider means every pixel value has to look acceptable, while three presets let each size be tuned. Discrete sizes also map cleanly onto the existing grid column math. If three proves too many, dropping Medium later is trivial.

**Rough sizes to try.**

| Size | Card (px) | Favicon (px) | Title |
| --- | --- | --- | --- |
| Large (today) | 100 x 120 | 48 | Current font, 2 lines |
| Medium | 84 x 100 | 36 | Slightly smaller, 2 lines |
| Small | 68 x 80 | 24 to 28 | Smaller, 1 line |

**Feasibility.** Straightforward. Move card and favicon sizes into CSS variables, switch them with a class on the page, and make the grid math read the current card width instead of the fixed 120 px.

**Open questions.**

- Should folder cards shrink too, especially once folders sit in the grid (feature 3)?
- At Small, show titles at all, or only on hover?

## 2. Right-click folder quick list

Right-clicking a folder card opens a small popup listing the bookmarks directly inside that folder; left-clicking one opens it. You stay on the current page and skip the step of opening the folder first. It works like left-clicking a folder on the browser's bookmarks bar.

**How it works today.** Right-clicking a bookmark card already opens Navmark's own menu instead of the browser's (`bindContextMenu()` in `index.js`), so replacing the browser menu on a Navmark page is proven to work. Folder cards have no right-click handler, so they show the browser's standard menu. Navmark also already has dropdown panels (bookmark search, tabs, history) with a close button, scroll lock and Escape handling that the quick list can reuse.

**Proposed behavior.**

1. Right-click a folder card: the list appears next to the card, kept inside the window.
2. The list shows the folder's top-level bookmarks in Navmark's saved order, each with favicon and title.
3. Left-click opens the bookmark in the current tab; Ctrl/Cmd-click or middle-click opens a new tab.
4. Escape, clicking outside, or right-clicking another folder closes it.
5. Long folders scroll inside the popup.

**Feasibility.** Medium. The data and dropdown plumbing exist; the work is the popup, positioning and keyboard handling.

**Open questions.**

- Show subfolders in the list too (as entries that open the folder, or as nested fly-outs like the bookmarks bar)? Starting with bookmarks only keeps it simple.
- Keep a way to reach the old folder actions (rename, delete) from this popup?
- Related known bug: a second dropdown can open behind the first one without the first closing. The quick list should share one "only one popup open" rule, and fixing that bug first would help.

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

## 6. Animated opening of the quick list

The folder quick list (feature 2) opens with a short, stylish animation instead of appearing abruptly. This is very doable: modern CSS handles it smoothly with no extra libraries.

**How it works today.** Navmark already uses small pop-in animations (about 160 to 200 ms) elsewhere and switches them off for users whose system asks for reduced motion. The same pattern applies here.

**Animation options.**

| Style | Effect | Feel |
| --- | --- | --- |
| Grow from the folder | Popup scales up from the folder card's corner and fades in | Most "expanding"; ties the list to its folder |
| Unfold downward | Popup height opens from the top like a drawer | Like a menu dropping |
| Staggered items | Popup appears, then entries slide in one after another | Playful; can feel slow on long folders |
| Fade and lift | Fades in while rising a few pixels | Subtle, matches current Navmark style |

**Suggestion.** Grow from the folder, around 150 to 200 ms, optionally with a light stagger on the first several items. Closing should be quicker than opening. Respect the reduced-motion setting.

**Feasibility.** Small, once feature 2 exists. Best built as part of feature 2 or right after it. Earlier idea worth keeping alongside: a subtle hover animation on folder cards.

## Implementation order

To be decided together. Facts that bear on it:

- 4 needs 3; 6 needs 2.
- 1, 2 and 5 are independent and can go in any order.
- 3 is the largest and riskiest change; doing 1 first means folder cards in the grid can be sized once.
- Each feature becomes its own thread and pull request, tested in the Navmark Test profile before merging.

| Order | Feature | Target release | Notes |
| --- | --- | --- | --- |
|  |  |  |  |

## Backlog

New ideas go here until they are ready for a numbered section above.

- Earlier ideas not yet planned: AI-assisted sorting of bookmarks; a desktop app (shelved for now).
- Settings link: "Enjoying Navmark? Tell me / sign up for updates" and "Rate on Chrome Web Store".
