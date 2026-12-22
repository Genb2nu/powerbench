// Service worker: opens the side panel when the toolbar icon is clicked, and keeps the icon
// in step with the tab: an amber dot on Power Platform pages, the plain tile elsewhere.
// It also makes Dataverse and SharePoint requests for the extension's pages (see shared/top-fetch).
import { isPowerbenchPage } from "../shared/page";
import { serveTopFetch } from "../shared/top-fetch";

serveTopFetch();

// For the designer script in a frame (Power Apps shows the flow designer inside one): the tab's
// own address, which names the flow, and opening the pane on the top page, where it has room.
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !sender.tab?.id) return false;
  if (msg?.type === "powerbench:tab-url") {
    reply(sender.tab.url ?? null);
    return false;
  }
  if (msg?.type === "powerbench:toggle-pane") {
    chrome.tabs.sendMessage(sender.tab.id, { type: "powerbench:toggle-pane" }, { frameId: 0 }).then(reply, () => reply(false));
    return true;
  }
  return false;
});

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
  // Chrome clears per-tab icons when a navigation commits, so paint again once the page has loaded.
  if (change.url !== undefined || change.status !== undefined) paint(tabId, tab.url);
});

// Chrome resets per-tab icons when a tab navigates, and the worker can sleep, so repaint on wake.
const paintAll = () => chrome.tabs.query({}).then((tabs) => tabs.forEach((t) => t.id !== undefined && paint(t.id, t.url)));
chrome.runtime.onInstalled.addListener(() => void paintAll());
chrome.runtime.onStartup.addListener(() => void paintAll());
chrome.tabs.onActivated.addListener(({ tabId }) => void chrome.tabs.get(tabId).then((t) => paint(tabId, t.url), () => {}));
void paintAll();
