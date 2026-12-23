# Navmark Start Page

A smarter start page for your browser. Navmark replaces the new tab page with a
dashboard for organizing, searching, and navigating your bookmarks and open tabs.

Navmark is free and open source. Every feature is included, with no license,
account, or trial.

## Features

- Browse bookmarks and folders as a grid, with breadcrumb and neighbor-folder navigation
- Drag and drop to reorder bookmarks and folders, or move them into other folders,
  one at a time or several together
- Show folders below your bookmarks, mixed into the grid, or both
- Search dropdowns for Bookmarks, Folders, open Tabs, and Recent (your browser's own
  history, by site or by page)
- Bookmark, pin, or close open tabs from the Tabs dropdown, including closing all
  unpinned tabs at once, with or without saving them to a folder first
- Bookmark Manager and Folder Manager to rename, move, delete, and export
- Web search with a choice of engines: DuckDuckGo (the default), Google, Bing, Brave,
  or your browser's default
- Discover: send a folder's links to ChatGPT, Perplexity, or Claude for suggestions of
  related sites, only when you choose to, or copy the prompt into any other AI assistant.
  Claude needs a sign-in, and Perplexity may ask for one.
- My Bookmark Use: an optional record, kept only on your computer, of how often you
  open each bookmark from Navmark. Off unless you turn it on.
- Right-click any web page to save the page or a link, or to search for selected text
- Light, dark, or system theme, three bookmark sizes, adjustable grid columns, custom
  background color or image, optional clock

Navmark opens with every new tab, or from its toolbar icon.

## Browser support

- **Chrome and other Chromium browsers (Edge, Brave, and so on):** primary target.
- **Firefox:** desktop version 140 or later, supported on a best-effort basis. Contributions welcome.

## Install from source

1. Clone this repository.
2. Chrome: open `chrome://extensions`, turn on **Developer mode**, click
   **Load unpacked**, and choose the repository folder.
3. Firefox: run `node build.js --firefox` (see below), then open
   `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and
   choose `manifest.json` in the build folder, which is created next to the
   repository folder.

## Building store packages

`build.js` copies the extension files into a clean folder and zips them for
store upload. It needs Node.js. The zip step currently uses PowerShell, so it
runs on Windows.

```
node build.js            # Chrome build
node build.js --firefox  # Firefox build (uses manifest.firefox.json)
```

The version number comes from `manifest.json`. The Firefox build uses the same
version automatically.

## Privacy

Navmark keeps its data in your browser. It has no server, analytics, ads, or
tracking, and never sends your bookmarks, tabs, or history to the developer.

Three features contact other services:

- **Site icons** come from Google's favicon service, which sees each website's
  name and your IP address. This is on by default. Turn it off in Settings to use
  locally generated letter icons instead.
- **Web searches** go to the search engine you picked.
- **Discover** sends the text you review to the AI service you pick, only when you
  click Send.

For every network request Navmark can make, and where it is in the code, see
[PRIVACY.md](PRIVACY.md).

## License

Copyright (C) 2025-2027 Miles Hochstein

Navmark is free software: you can redistribute it and/or modify it under the
terms of the GNU General Public License as published by the Free Software
Foundation, either version 3 of the License, or (at your option) any later
version. See [LICENSE](LICENSE).

Third-party material:

- Inter font by The Inter Project Authors, under the SIL Open Font License 1.1
  ([fonts/Inter-LICENSE.txt](fonts/Inter-LICENSE.txt)).
- Some icons are from Google Material Symbols, under the Apache License 2.0.
