// Service worker: opens the side panel when the toolbar icon is clicked, and keeps the icon
// in step with the tab: enabled on Power Platform pages, disabled (hollow grey) elsewhere.
// Pages and the side panel read what they need from the tabs and storage, so no messages pass through here.
import { isPowerbenchPage } from "../shared/page";

// Clicking the toolbar icon opens the side panel.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

const iconSet = (state: "on" | "off") =>
  Object.fromEntries([16, 32, 48, 128].map((s) => [String(s), `icons/${state}-${s}.png`]));
const ON = iconSet("on");
const OFF = iconSet("off");
const TITLE_ON = "Open Powerbench";
const TITLE_OFF = "Powerbench: open a Power Platform page to use the tools";

function paint(tabId: number, url: string | undefined): void {
  const on = isPowerbenchPage(url);
  // A tab can close between the event and the call; that rejection is harmless.
  chrome.action.setIcon({ tabId, path: on ? ON : OFF }).catch(() => {});
  chrome.action.setTitle({ tabId, title: on ? TITLE_ON : TITLE_OFF }).catch(() => {});
}

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  // Single-page apps such as the maker portals change the URL without a reload, so react to url too.
  if (change.url !== undefined || change.status === "loading") paint(tabId, tab.url);
});

// Chrome resets per-tab icons when a tab navigates, and the worker can sleep, so repaint on wake.
const paintAll = () => chrome.tabs.query({}).then((tabs) => tabs.forEach((t) => t.id !== undefined && paint(t.id, t.url)));
chrome.runtime.onInstalled.addListener(() => void paintAll());
chrome.runtime.onStartup.addListener(() => void paintAll());
void paintAll();
