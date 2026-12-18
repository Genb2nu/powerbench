// Runs on the maker portals. Reports which flow is open, keeps the page's request list
// long enough to find its Dataverse address, and adds the JSON button to the designer.
import { parseFlowUrl } from "../shared/context";
import type { Message } from "../shared/messages";
import { setDiscoveredEnvironments, type DiscoveredEnvironment } from "../shared/env-list";
import { getEnvironmentUrls, setEnvironmentUrl } from "../shared/environments";
import { ensureButton } from "./pane";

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
setInterval(() => {
  report();
  ensureButton();
}, 1000);

// The designer redraws its toolbar often: put the JSON button back soon after it does.
let pending = 0;
const observer = new MutationObserver(() => {
  if (pending) return;
  pending = window.setTimeout(() => {
    pending = 0;
    ensureButton();
  }, 150);
});
const watch = () => observer.observe(document.body, { childList: true, subtree: true });
if (document.body) watch();
else document.addEventListener("DOMContentLoaded", watch, { once: true });

// Environment list captured by content/env-capture.ts (page world).
window.addEventListener("message", (e: MessageEvent) => {
  if (e.source !== window || e.data?.type !== "powerbench:environments") return;
  const envs = e.data.envs as DiscoveredEnvironment[];
  void (async () => {
    await setDiscoveredEnvironments(envs);
    const known = await getEnvironmentUrls();
    for (const env of envs) if (env.orgUrl && !known[env.environmentId]) await setEnvironmentUrl(env.environmentId, env.orgUrl);
  })();
});
