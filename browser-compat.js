/**
 * browser-compat.js
 * Loaded first on all Firefox extension pages.
 * Normalizes any Chrome/Firefox API differences.
 *
 * Firefox supports the chrome.* namespace as an alias for browser.*,
 * so most Navmark code runs unchanged. Add workarounds here as
 * specific issues are discovered during testing.
 */

// Detect browser environment for conditional patches
// (InstallTrigger is deprecated — use userAgent instead)
const IS_FIREFOX = typeof navigator !== 'undefined' &&
  navigator.userAgent.includes('Firefox');
  

// Export for use in other modules if needed
if (typeof globalThis !== 'undefined') {
  globalThis.NAVMARK_IS_FIREFOX = IS_FIREFOX;
}
