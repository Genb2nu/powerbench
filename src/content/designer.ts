// Runs on the maker portals from document start. It keeps the page's request list long
// enough to find its Dataverse address, stores the environment list the portal loads,
// and adds the JSON button to the flow designer.
import { parseEnvironmentList, setDiscoveredEnvironments } from "../shared/env-list";
import { getEnvironmentUrls, setEnvironmentUrl } from "../shared/environments";
import { ensureButton } from "./pane";

// The side panel reads the page's Dataverse address from its request list
// (see shared/discover.ts); the default list holds only 250 entries, too few for the designer.
performance.setResourceTimingBufferSize(5000);

/** False once the extension was reloaded or updated: this copy of the script is then orphaned. */
const alive = () => {
  try {
    return !!chrome.runtime?.id;
  } catch {
    return false;
  }
};

// ---------- JSON button ----------

// The designer is a single-page app that redraws its toolbar often, and moving to another
// page changes the DOM too, so a debounced observer covers both. No timer polling.
let pending = 0;
const observer = new MutationObserver(() => {
  if (pending) return;
  pending = window.setTimeout(() => {
    pending = 0;
    if (!alive()) return stop();
    try {
      ensureButton();
    } catch {
      /* never break the portal */
    }
  }, 150);
});

function stop(): void {
  observer.disconnect();
  document.getElementById("powerbench-json-button")?.remove();
  document.getElementById("powerbench-pane")?.remove();
}

const watch = () => observer.observe(document.body, { childList: true, subtree: true });
if (document.body) watch();
else document.addEventListener("DOMContentLoaded", watch, { once: true });
// A quiet page still gets the button (or its floating fallback after 4 s).
for (const ms of [1000, 3000, 5000]) setTimeout(() => alive() && ensureButton(), ms);

// ---------- environment list from content/env-capture.ts (page world) ----------

// The page-world script hands over a private MessagePort in the first message it posts,
// at document start, before any of the portal's own scripts can run. Only that port is
// listened to afterwards, so other scripts in the page can't post environments to us.
// The data is re-parsed here: only *.crm*.dynamics.com addresses are kept.
function onPort(e: MessageEvent): void {
  if (e.source !== window || e.data?.type !== "powerbench:port" || !e.ports[0]) return;
  window.removeEventListener("message", onPort);
  e.ports[0].onmessage = (m: MessageEvent) => {
    if (!alive()) return stop();
    const envs = parseEnvironmentList(m.data);
    if (!envs.length) return;
    void (async () => {
      await setDiscoveredEnvironments(envs);
      const known = await getEnvironmentUrls();
      for (const env of envs) if (env.orgUrl && !known[env.environmentId]) await setEnvironmentUrl(env.environmentId, env.orgUrl);
    })().catch(() => undefined);
  };
}
window.addEventListener("message", onPort);
