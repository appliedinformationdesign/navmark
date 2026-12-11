// messageRouter.js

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

