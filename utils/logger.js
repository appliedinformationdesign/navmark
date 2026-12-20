// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// utils/logger.js — developer-only logging. dlog, dwarn and derr print only when
// DEV is true (set it to true locally while debugging; it ships as false).
// Use console.error directly for real errors that should always show.
// (index.js has its own DEV switch: localStorage.DEV_LOGS = '1'.)


export const DEV = false; // 🔒 shipping default (set true locally when debugging)

//export const DEV = !('update_url' in chrome.runtime.getManifest());
/*What it does: Checks  extension’s manifest at runtime. Packaged, store-installed Chrome extensions usually include an update_url. Unpacked dev builds don’t.

Result: DEV === true when you’re running the unpacked (developer) version; false when users install from the store.*/

export const dlog = (...a) => DEV && console.debug(...a);
/*What it does: A “debug log” function that only logs in dev.
How it works: JavaScript short-circuit. If DEV is false, the left side fails and console.debug is never called (no output, no overhead).
Use: Replace noisy console.log(...) with dlog(...) anywhere you want messages during development but silence in production.
*/

export const dwarn = (...a) => DEV && console.warn(...a);
/*Same idea as dlog, but for warnings you only want in dev.*/

export const derr  = (...a) => DEV && console.error(...a); // use this rarely
/*Same again for errors you only want in dev.
Note the comment “use this rarely”: real errors you want to see in production should still call console.error(...) directly, not derr(...).

Use console.error(...) for real failures you want users (or you) to see in production logs.

Use derr(...) for “developer-only” error diagnostics you don’t want in user consoles.*/