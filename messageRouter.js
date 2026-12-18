// messageRouter.js — one listener for the messages Navmark's pages and the
// background script send each other (chrome.runtime.sendMessage). Each page
// passes in handlers for the message types it cares about; unknown types go to
// onOther. Used by index.js and options.js.
// Note: the Pro / license message types are left over from the paid version.

// Installs the listener and calls the matching handler for each message type:
// bookmark changes, settings and grid columns, theme, background color, and the
// old Pro/license messages.
export function setupMessageRouter({
  onBookmarkChange,
  onSettingsChange,
  onProStatusChange,
  onThemeChange,
  onBgColorUpdate,
  onBgColorReset,
  onOther
}) {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {

    //console.log('📩 Received message in tab:', msg);

    switch (msg.type) {
      case 'bookmarkChanged':
        onBookmarkChange?.(msg.action, msg.data);
        break;

      case 'settingsChanged':
        onSettingsChange?.(msg.data);
        break;

      case 'proStatusChanged':
        onProStatusChange?.(msg.isProUser);
        break;

      case 'gridColumnsChanged':
        onSettingsChange?.({ gridColumns: msg.value });
        break;

      case 'themeChanged':
        onThemeChange?.(msg.theme);
        break;

      case 'licenseActivated':
      case 'licenseDeactivated':
        onProStatusChange?.(msg.isProUser);
        break;

      case 'updateBgColor':
        onBgColorUpdate?.(msg.color);
        break;

      case 'resetBgColor':
        onBgColorReset?.();
        break;

      default:
        onOther?.(msg);
    }
  });
}

