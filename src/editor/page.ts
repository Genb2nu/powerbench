// The Flow editor outside the side panel. Two ways in:
// - the Maximize button opens it as its own full-width tab (?org&env&flow), and
// - the JSON button in the designer opens it in a pane on the page (?flow&env&mode=pane[&sol]).
// Both show the JSON editor, the connection references tool and copy to another
// environment, switched with the tabs at the top.

import { mountSharePointIds } from "../sidepanel/views/sharepoint-ids";
import { statusPill } from "../sidepanel/status-pill";
import { describeEnvironment, environmentText } from "../shared/env-list";
import { discoverOrgUrl } from "../shared/discover";
import { getEnvironmentUrls, setEnvironmentUrl } from "../shared/environments";
import { isPowerAutomateHost, parsePage } from "../shared/page";
import { h } from "../sidepanel/dom";
import type { Situation, ToolActions, ViewId } from "../sidepanel/tools";
import { mountConnectionRefs } from "../sidepanel/views/connection-refs";
import { mountCopyEnv } from "../sidepanel/views/copy-env";

// Monaco is loaded by URL so this page and the side panel share one bundle.
type EditorModule = typeof import("./flow-editor");
const editorModule = import(chrome.runtime.getURL("editor/flow-editor.js")) as Promise<EditorModule>;

const q = new URLSearchParams(location.search);
const pane = q.get("mode") === "pane";
const environmentId = q.get("env") ?? "";
const flowId = (q.get("flow") ?? "").toLowerCase();
const solutionId = q.get("sol") ?? undefined;
const body = document.getElementById("body")!;
const toastEl = document.getElementById("toast")!;
const envEl = document.getElementById("env")!;
document.body.classList.toggle("in-pane", pane);

let timer: number | undefined;
const toast = (message: string) => {
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(timer);
  timer = window.setTimeout(() => (toastEl.hidden = true), 2600);
};
const copy = (text: string, message: string) =>
  navigator.clipboard.writeText(text).then(
    () => toast(message),
    () => toast("Could not copy. Click inside the editor and try again."),
  );

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A Dataverse org address, as the editor accepts it: https and a *.dynamics.com host. */
function cleanOrg(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const u = new URL(value);
    return u.protocol === "https:" && u.hostname.endsWith(".dynamics.com") ? u.origin : undefined;
  } catch {
    return undefined;
  }
}

/** The designer tab this flow is open in, if any. */
async function flowTab(): Promise<chrome.tabs.Tab | undefined> {
  const tabs = await chrome.tabs.query({});
  return tabs.find((t) => {
    if (!t.url) return false;
    try {
      return isPowerAutomateHost(new URL(t.url).hostname) && t.url.toLowerCase().includes(flowId);
    } catch {
      return false;
    }
  });
}

/** The org address: from the link, else remembered for the environment, else read from the designer tab. */
async function resolveOrg(): Promise<string | undefined> {
  const given = cleanOrg(q.get("org"));
  if (given) return given;
  const known = cleanOrg((await getEnvironmentUrls())[environmentId]);
  if (known) return known;
  const tab = await flowTab();
  if (tab?.id === undefined) return undefined;
  const found = cleanOrg(await discoverOrgUrl(tab.id));
  if (found && environmentId) await setEnvironmentUrl(environmentId, found);
  return found;
}

// ---------- views ----------

type Tab = "json" | "connection-refs" | "copy-env" | "sharepoint";
const TABS: [Tab, string][] = [
  ["json", "JSON"],
  ["connection-refs", "Connection references"],
  ["copy-env", "Copy to environment"],
  ["sharepoint", "SharePoint IDs"],
];

let situation: Situation;
let current: Tab = "json";
let editor: { dispose(): void; dirty(): boolean; insert(text: string): boolean } | undefined;
const nav = h("nav", { class: "pane-tabs", role: "tablist", "aria-label": "Flow tools" });
const jsonView = h("div", { class: "fe-host" });
const otherView = h("div", { class: "pane-view" });

const actions: ToolActions = {
  openView: (view: ViewId) => {
    if (view === "flow-editor") show("json");
    else if (view === "connection-refs" || view === "copy-env") show(view);
    else toast("Open the Powerbench side panel for this tool.");
  },
  openTab: (url) => void chrome.tabs.create({ url }),
  copy: (text, message) => void copy(text, message),
  toast,
};

function mountEditor(m: EditorModule): void {
  editor?.dispose();
  editor = m.mountFlowEditor(jsonView, {
    orgUrl: situation.orgUrl,
    environmentId,
    flowId,
    maximized: true,
    toast,
    openTab: actions.openTab,
    copy: actions.copy,
    openConnRefs: () => show("connection-refs"),
    openCopy: () => show("copy-env"),
  });
}

function show(tab: Tab): void {
  if (!situation) return; // still starting
  const from = current;
  current = tab;
  for (const b of nav.querySelectorAll("button")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  jsonView.hidden = tab !== "json";
  otherView.hidden = tab === "json";
  if (tab === "json") {
    // Another tool may have saved the flow: reload it, unless there are edits here to keep.
    // Coming back from SharePoint IDs changes nothing in the flow: keep the editor as it is.
    if (from !== "json" && from !== "sharepoint") {
      if (editor?.dirty()) toast("Kept your unsaved edits. Save will warn you if the flow changed meanwhile.");
      else void editorModule.then(mountEditor);
    }
    return;
  }
  // Fresh each time, so the tool reads the flow as it is now.
  otherView.replaceChildren();
  if (tab === "connection-refs") mountConnectionRefs(otherView, situation, actions, start);
  else if (tab === "sharepoint") mountSharePointIds(otherView, actions, insertInJson);
  else mountCopyEnv(otherView, situation, actions, start);
}

/** From SharePoint IDs: back to the JSON tab with the block at the cursor. */
function insertInJson(text: string): void {
  show("json");
  if (editor?.insert(text)) toast("Inserted at the cursor. Save when you're ready.");
  else void copy(text, "The editor isn't ready yet, so the block was copied instead.");
}

// ---------- inside the designer pane: Full width and Close sit in the tab row ----------

const parentOrigin = location.ancestorOrigins?.[0] ?? "";
let fullWidth = false;
const fullBtn = h("button", { type: "button", class: "btn pane-ctl" }, "Full width");

function setFull(full: boolean, tell = true): void {
  fullWidth = full;
  fullBtn.textContent = full ? "Split view" : "Full width";
  if (tell) window.parent.postMessage({ type: "powerbench:pane", action: full ? "full" : "split" }, parentOrigin);
}

function paneControls(): HTMLElement {
  fullBtn.addEventListener("click", () => setFull(!fullWidth));
  const close = h("button", { type: "button", class: "btn pane-ctl", "aria-label": "Close the JSON pane" }, "Close");
  close.addEventListener("click", () => window.parent.postMessage({ type: "powerbench:pane", action: "close" }, parentOrigin));
  return h("div", { class: "pane-ctls" }, fullBtn, close);
}

// The designer page asks to switch tabs (side panel tiles) or reports a resize.
window.addEventListener("message", (e: MessageEvent) => {
  if (!pane || e.source !== window.parent || e.origin !== parentOrigin) return;
  if (e.data?.type === "powerbench:show" && (e.data.tab === "json" || e.data.tab === "connection-refs" || e.data.tab === "copy-env" || e.data.tab === "sharepoint")) show(e.data.tab);
  if (e.data?.type === "powerbench:full") setFull(!!e.data.full, false);
});

async function start(): Promise<void> {
  if (!GUID_RE.test(flowId)) {
    body.replaceChildren(h("p", { class: "note" }, "Open this from a flow: the JSON button in the designer, or the editor's Maximize button."));
    return;
  }
  body.replaceChildren(h("p", { class: "muted" }, "Finding this environment's Dataverse address…"));
  // Without a Dataverse address the flow is read through Power Automate (My flows).
  const orgUrl = await resolveOrg();
  envEl.textContent = orgUrl ? new URL(orgUrl).hostname : "";
  void describeEnvironment(environmentId, orgUrl).then((l) => {
    if (l.name) envEl.textContent = `${environmentText(l)}${l.host ? ` · ${l.host}` : ""}`;
  });
  // A flow page context, as the side panel's tools expect it.
  const url = `https://make.powerautomate.com/environments/${environmentId}${solutionId ? `/solutions/${solutionId}` : ""}/flows/${flowId}`;
  const page = parsePage(url);
  situation = { page, environmentId, orgUrl };

  nav.replaceChildren(
    ...TABS.map(([id, label]) => {
      const b = h("button", { type: "button", role: "tab", class: "pane-tab", "data-tab": id }, label);
      b.addEventListener("click", () => show(id));
      return b;
    }),
  );
  if (pane) nav.append(statusPill(() => situation?.orgUrl), paneControls());
  else envEl.parentElement!.append(statusPill(() => situation?.orgUrl));
  body.replaceChildren(nav, jsonView, otherView);
  current = "json";
  show("json");
  const first = q.get("tab");
  if (first === "connection-refs" || first === "copy-env" || first === "sharepoint") show(first);
  void editorModule.then(mountEditor, (err: Error) =>
    jsonView.replaceChildren(h("p", { class: "note error" }, `Could not load the editor: ${err.message}`)),
  );
}

void start();
