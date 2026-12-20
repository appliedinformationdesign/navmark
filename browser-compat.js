// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

/**
 * browser-compat.js
 * Loaded first on all Firefox extension pages.
 * Normalizes any Chrome/Firefox API differences.
 *
 * Firefox supports the chrome.* namespace as an alias for browser.*,
 * so most Navmark code runs unchanged. Add workarounds here as
 * specific issues are discovered during testing.
 */

// Detect Firefox (InstallTrigger is deprecated, so check the user agent) and
// publish the answer as globalThis.NAVMARK_IS_FIREFOX for other scripts.
// Note: build.js adds this file only to the Firefox build.
const IS_FIREFOX = typeof navigator !== 'undefined' &&
  navigator.userAgent.includes('Firefox');
  

// Export for use in other modules if needed
if (typeof globalThis !== 'undefined') {
  globalThis.NAVMARK_IS_FIREFOX = IS_FIREFOX;
}
