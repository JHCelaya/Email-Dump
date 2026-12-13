// Service worker: clicking the toolbar icon opens the EmailDump app in a tab.
// The app runs in a full tab (not a popup) so a long scan isn't cut off
// when the user clicks somewhere else.

chrome.action.onClicked.addListener(async () => {
  const appUrl = chrome.runtime.getURL('app/app.html');

  // Reuse an open EmailDump tab instead of opening a second one.
  const [existing] = await chrome.tabs.query({ url: appUrl });
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: appUrl });
  }
});
