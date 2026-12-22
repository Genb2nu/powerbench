// Runs on the maker portals from document start. It keeps the page's request list long
// enough to find its Dataverse address, stores the environment list the portal loads,
// and adds the JSON button to the flow designer.
import { parseEnvironmentList, setDiscoveredEnvironments } from "../shared/env-list";
import { getEnvironmentUrls, setEnvironmentUrl } from "../shared/environments";
import { ensureFoldButton } from "./fold";
import { ensureButton, fitToolbar, IN_FRAME, openPane, setTabUrl, togglePane } from "./pane";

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
      ensureFoldButton();
      fitToolbar();
    } catch {
      /* never break the portal */
    }
  }, 150);
});

function stop(): void {
  observer.disconnect();
  document.getElementById("powerbench-json-button")?.remove();
  document.getElementById("powerbench-fold-button")?.remove();
  document.getElementById("powerbench-pane")?.remove();
}

const watch = () => observer.observe(document.body, { childList: true, subtree: true });
if (document.body) watch();
else document.addEventListener("DOMContentLoaded", watch, { once: true });
// A quiet page still gets the button (or its floating fallback after 4 s).
for (const ms of [1000, 3000, 5000])
  setTimeout(() => {
    if (!alive()) return;
    ensureButton();
    ensureFoldButton();
  }, ms);

// ---------- environment list from content/env-capture.ts (page world) ----------

// The page-world script hands over a private MessagePort in the first message it posts,
// at document start, before any of the portal's own scripts can run. Only that port is
// listened to afterwards, so other scripts in the page can't post environments to us.
// The data is re-parsed here: only *.crm*.dynamics.com addresses are kept.

export type ListReply = { ok: boolean; count?: number; reason?: string };

let port: MessagePort | undefined;
let waiting: ((r: ListReply) => void) | undefined;

async function store(json: unknown): Promise<number> {
  const envs = parseEnvironmentList(json);
  if (!envs.length) return 0;
  await setDiscoveredEnvironments(envs);
  const known = await getEnvironmentUrls();
  for (const env of envs) if (env.orgUrl && !known[env.environmentId]) await setEnvironmentUrl(env.environmentId, env.orgUrl);
  return envs.length;
}

function onPort(e: MessageEvent): void {
  if (e.source !== window || e.data?.type !== "powerbench:port" || !e.ports[0]) return;
  window.removeEventListener("message", onPort);
  port = e.ports[0];
  port.onmessage = (m: MessageEvent) => {
    if (!alive()) return stop();
    const d = m.data as { type?: string; source?: string; ok?: boolean; reason?: string; json?: unknown; id?: number; status?: number };
    if (d?.type === "flow-api-result" && typeof d.id === "number") {
      calls.get(d.id)?.({ ok: !!d.ok, status: d.status, json: d.json, reason: d.reason });
      calls.delete(d.id);
      return;
    }
    if (d?.type !== "environments") return;
    void (async () => {
      const count = d.ok === false ? 0 : await store(d.json).catch(() => 0);
      if (d.source === "api" && waiting) {
        const done = waiting;
        waiting = undefined;
        done(d.ok === false ? { ok: false, reason: d.reason } : count ? { ok: true, count } : { ok: false, reason: "empty" });
      }
    })();
  };
}
window.addEventListener("message", onPort);

/** Asks the page script to call the environment list API now. */
function listNow(): Promise<ListReply> {
  if (!port) return Promise.resolve({ ok: false, reason: "not-ready" });
  return new Promise((resolve) => {
    waiting?.({ ok: false, reason: "superseded" });
    waiting = resolve;
    port!.postMessage({ type: "list-environments" });
    setTimeout(() => {
      if (waiting === resolve) {
        waiting = undefined;
        resolve({ ok: false, reason: "timeout" });
      }
    }, 10000);
  });
}

// ---------- My flows: Flow API calls made by the page script for the editor ----------

type CallReply = { ok: boolean; status?: number; json?: unknown; reason?: string };
const calls = new Map<number, (r: CallReply) => void>();
let nextId = 1;

function flowCall(method: string, path: string, body: unknown): Promise<CallReply> {
  if (!port) return Promise.resolve({ ok: false, reason: "not-ready" });
  const id = nextId++;
  return new Promise((resolve) => {
    calls.set(id, resolve);
    port!.postMessage({ type: "flow-api", id, method, path, body });
    setTimeout(() => {
      if (calls.delete(id)) resolve({ ok: false, reason: "timeout" });
    }, 30000);
  });
}

// Messages from Powerbench's own pages (other extensions and web pages can't send these).
chrome.runtime.onMessage.addListener((msg: { type?: string; method?: string; path?: string; body?: unknown; tab?: string }, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return false;
  // Frames (the designer inside Power Apps) answer nothing here: messages sent to the whole tab
  // reach every frame, and a frame's quick "not ready" would beat the top page's real answer.
  if (IN_FRAME) return false;
  if (msg?.type === "powerbench:list-environments") {
    void listNow().then(reply);
    return true;
  }
  if (msg?.type === "powerbench:flow-api") {
    void flowCall(String(msg.method), String(msg.path), msg.body).then(reply);
    return true;
  }
  if (msg?.type === "powerbench:reload-page") {
    // Powerbench saved this flow, so the designer is showing the old version. It cannot be
    // patched from outside; reloading is the only way to make it show what was saved.
    reply(true);
    setTimeout(() => location.reload(), 0);
    return false;
  }
  if (msg?.type === "powerbench:toggle-pane") {
    void togglePane().then(() => reply(true), () => reply(false));
    return true;
  }
  if (msg?.type === "powerbench:open-pane") {
    void openPane(msg.tab).then(reply, () => reply(false));
    return true;
  }
  return false;
});

// In a frame (the designer inside Power Apps), learn the tab's address once: it names the flow.
if (IN_FRAME)
  void chrome.runtime
    .sendMessage({ type: "powerbench:tab-url" })
    .then((url: unknown) => {
      setTabUrl(typeof url === "string" ? url : undefined);
      ensureButton();
      ensureFoldButton();
    })
    .catch(() => undefined);

// Refresh the list on every Power Automate visit, once the portal has signed in to its API.
if (!IN_FRAME) void (async () => {
  for (const wait of [4000, 8000, 15000]) {
    await new Promise((r) => setTimeout(r, wait));
    if (!alive()) return;
    const r = await listNow();
    if (r.ok || (r.reason !== "not-signed-in-yet" && r.reason !== "not-ready")) return;
  }
})();

// A narrower window can push the designer's own commands out of view: fit again on resize.
window.addEventListener("resize", () => {
  try {
    if (alive()) fitToolbar();
  } catch {
    /* never break the portal */
  }
});
