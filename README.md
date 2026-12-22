# Navmark

A smarter start page for your browser. Navmark replaces the new tab page with a
dashboard for organizing, searching, and navigating your bookmarks and open tabs.

Navmark is free and open source. Every feature is included, with no license,
account, or trial.

## Features

- Browse bookmarks and folders as a grid, with breadcrumb and sibling-folder navigation
- Drag and drop to reorder bookmarks and move them between folders
- Search dropdowns for bookmarks, folders, open tabs, and recently closed tabs
- Web search with a choice of engines (Google, DuckDuckGo, Bing, Brave, or your browser's default)
- Discovery: send a folder's titles and URLs to ChatGPT or Perplexity, only when you choose to
- Light and dark themes, custom background color or image, optional clock
- Keyboard shortcut (Ctrl+Shift+Y) to open or focus the dashboard

## Browser support

- **Chrome and other Chromium browsers (Edge, Brave, and so on):** primary target.
- **Firefox:** supported on a best-effort basis. Contributions welcome.

## Install from source

1. Clone this repository.
2. Chrome: open `chrome://extensions`, turn on **Developer mode**, click
   **Load unpacked**, and choose the repository folder.
3. Firefox: run `node build.js --firefox` (see below), then open
   `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and
   choose `manifest.json` in the build folder.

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

Navmark keeps your data in your browser. It does not collect bookmark content,
usage information, or personal data. Site icons can be loaded from the sites
themselves or from Google's favicon service; you can turn that off in Settings
to use locally generated letter icons instead.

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
