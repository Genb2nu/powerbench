// Service worker: opens the side panel, tracks the flow on the active tab,
// and will own every API call (Dataverse and, for My flows, the Flow API).
import { parseFlowUrl, type FlowContext } from "../shared/context";
import type { FlowContextResponse, Message } from "../shared/messages";

// Clicking the toolbar icon opens the side panel.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

const contextByTab = new Map<number, FlowContext | null>();

chrome.runtime.onMessage.addListener((message: Message, sender, sendResponse) => {
  switch (message.type) {
    case "flow-context": {
      if (sender.tab?.id !== undefined) contextByTab.set(sender.tab.id, message.context);
      // Let an open side panel know the flow changed.
      chrome.runtime.sendMessage(message).catch(() => undefined);
      return false;
    }
    case "get-flow-context": {
      void activeTabContext().then((context) => sendResponse({ context } satisfies FlowContextResponse));
      return true; // async response
    }
    case "designer-selection": {
      chrome.runtime.sendMessage(message).catch(() => undefined);
      return false;
    }
  }
});

chrome.tabs.onRemoved.addListener((tabId) => contextByTab.delete(tabId));

async function activeTabContext(): Promise<FlowContext | null> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return null;
  if (contextByTab.has(tab.id)) return contextByTab.get(tab.id) ?? null;
  return tab.url ? parseFlowUrl(tab.url) : null;
}
