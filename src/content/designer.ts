// Runs on make.powerautomate.com. For now it only reports which flow is open.
// The Editor button and the designer selection hook come after spike 2.
import { parseFlowUrl } from "../shared/context";
import type { Message } from "../shared/messages";

// The side panel reads the page's Dataverse address from its request list
// (see shared/discover.ts); the default list holds only 250 entries, too few for the designer.
performance.setResourceTimingBufferSize(5000);

let lastUrl = "";

function report(): void {
  if (location.href === lastUrl) return;
  lastUrl = location.href;
  const message: Message = { type: "flow-context", context: parseFlowUrl(location.href) };
  chrome.runtime.sendMessage(message).catch(() => undefined);
}

// Power Automate is a single-page app, so watch for URL changes.
report();
setInterval(report, 1000);
