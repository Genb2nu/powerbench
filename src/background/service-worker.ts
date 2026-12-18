// Service worker: opens the side panel when the toolbar icon is clicked. Pages and the
// side panel read what they need from the tabs and storage, so no messages pass through here.
// Clicking the toolbar icon opens the side panel.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);
