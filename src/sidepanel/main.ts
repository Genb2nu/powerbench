// Side panel: a context-aware Home launcher. Each tool opens across the whole
// panel with a "Home" button to come back. Tools that need another page are greyed
// out, and clicking one says which page it needs.

import { entitySetName } from "../shared/dataverse/entity-set";
import { getEnvironmentUrls, setEnvironmentUrl } from "../shared/environments";
import { discoverOrgUrl } from "../shared/discover";
import { environmentIdOf, parsePage, webApiUrlFor, type PageContext } from "../shared/page";
import { h } from "./dom";
import { icon, type IconName } from "./icons";
import { mountApiViewer } from "./views/api-viewer";
import { mountAutonumberSeed } from "./views/autonumber-seed";
import { mountConnectionRefs } from "./views/connection-refs";
import { mountCopyEnv } from "./views/copy-env";
import { mountDataSources } from "./views/data-sources";
import { mountFlowOwners } from "./views/flow-owners";
import { mountSharePointIds } from "./views/sharepoint-ids";
import { statusPill } from "./status-pill";
import { mountFlowEditorView, unmountFlowEditor } from "./views/flow-editor-view";
import {
  GROUP_TITLES,
  TOOLS,
  launcherGroups,
  primaryGroup,
  situationFrom,
  type GroupId,
  type Situation,
  type Tool,
  type ToolActions,
  type ViewId,
} from "./tools";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const envEl = $("env");
// Sign-in indicator, top right of the header.
envEl.parentElement!.append(statusPill(() => situation?.orgUrl));
const pageEl = $("page");
const toolbarEl = $("toolbar");
const backEl = $<HTMLButtonElement>("back");
const toolNameEl = $("tool-name");
const toolGroupEl = $("tool-group");
const bodyEl = $("body");
const toastEl = $("toast");

type Route = { name: "home" } | { name: "view"; view: ViewId };

let situation: Situation = situationFrom({ kind: "other", url: "" }, {});
let pageTitle = "";
let route: Route = { name: "home" };
let query = "";

// ---------- actions shared by every tool ----------

let toastTimer: number | undefined;
function toast(message: string): void {
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toastEl.hidden = true), 2200);
}

const actions: ToolActions = {
  openView: (view) => {
    route = { name: "view", view };
    render();
  },
  openTab: (url) => void chrome.tabs.create({ url }),
  copy: (text, message) => {
    navigator.clipboard.writeText(text).then(
      () => toast(message),
      () => toast("Could not copy. Click inside the panel and try again."),
    );
  },
  toast,
};

async function openInWebApi(s: Situation): Promise<void> {
  if (s.page.kind !== "model-app" || s.tabId === undefined) return;
  const { orgUrl, page } = s.page;
  if (page.type === "other") return;
  try {
    const set = await entitySetName(s.tabId, orgUrl, page.table);
    const url = webApiUrlFor(orgUrl, page, set);
    if (url) actions.openTab(url);
  } catch (err) {
    toast(`Could not open the Web API URL: ${(err as Error).message}`);
  }
}

function runTool(tool: Tool): void {
  const availability = tool.availability(situation);
  if (availability.state === "needs-page") return toast(availability.need);
  if (availability.state === "later") return toast("Planned for a later version.");
  if (tool.id === "open-in-web-api") return void openInWebApi(situation);
  void tool.run(situation, actions);
}

// ---------- header ----------

function describePage(page: PageContext): { icon: IconName; title: string; sub: string } {
  const title = pageTitle || "This tab";
  switch (page.kind) {
    case "flow":
      return { icon: "flow", title, sub: page.solutionId ? "Solution flow" : "Flow" };
    case "power-automate":
      return { icon: "flow", title: "Power Automate", sub: page.solutionId ? "Solution" : "Maker portal" };
    case "power-apps":
      return { icon: "grid", title, sub: page.appId ? "Canvas app · Power Apps Studio" : "Power Apps" };
    case "model-app": {
      const p = page.page;
      const sub =
        p.type === "record"
          ? `Model-driven app · ${p.table} record`
          : p.type === "view"
            ? `Model-driven app · ${p.table} ${p.personal ? "personal" : "system"} view`
            : p.type === "list"
              ? `Model-driven app · ${p.table} list`
              : "Model-driven app";
      return { icon: "page", title, sub };
    }
    default:
      return { icon: "page", title: "Not a Power Platform page", sub: "Open Power Automate, Power Apps or a model-driven app" };
  }
}

function renderHeader(): void {
  const d = describePage(situation.page);
  pageEl.replaceChildren(
    icon(d.icon, 16),
    h("div", { class: "text" }, h("span", { class: "title", title: d.title }, d.title), h("span", { class: "sub" }, d.sub)),
  );
  envEl.textContent = situation.orgUrl
    ? new URL(situation.orgUrl).hostname
    : situation.environmentId
      ? situation.environmentId
      : "";
  envEl.title = envEl.textContent;
}

// ---------- home ----------

function groupNote(id: GroupId, allUnavailable: boolean): string {
  if (allUnavailable) return "needs a different page";
  if (id === primaryGroup(situation.page)) return "this page";
  return "";
}

function renderHome(focusSearch = false): void {
  const input = h("input", { type: "search", placeholder: "Search tools", "aria-label": "Search tools" });
  input.value = query;
  input.addEventListener("input", () => {
    query = input.value;
    renderTiles(list);
  });
  const search = h("label", { class: "search" }, icon("search", 15), input, h("span", { class: "kbd" }, "Ctrl K"));
  const list = h("div", { class: "group-list" });
  list.style.display = "contents";
  bodyEl.replaceChildren(search, list);
  renderTiles(list);
  if (focusSearch) {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
}

function renderTiles(container: HTMLElement): void {
  const groups = launcherGroups(situation, query);
  if (groups.length === 0) {
    container.replaceChildren(h("p", { class: "empty" }, `No tools match "${query}".`));
    return;
  }
  const sections = groups.map((g) => {
    const allUnavailable = g.tools.every((t) => t.availability.state !== "ready");
    const note = groupNote(g.id, allUnavailable);
    const tiles = g.tools.map(({ tool, availability }) => {
      const label =
        availability.state === "ready"
          ? tool.description
          : availability.state === "later"
            ? `${tool.label}: planned for a later version`
            : `${tool.label}: ${availability.need}`;
      const btn = h(
        "button",
        { class: "tile", type: "button", "data-state": availability.state, title: label, "aria-label": label },
        icon(tool.icon, 20),
        h("span", {}, tool.label),
      );
      btn.addEventListener("click", () => runTool(tool));
      return btn;
    });
    return h(
      "section",
      { class: "group", "aria-label": g.title, "data-group": g.id },
      h("div", { class: "group-head" }, h("h2", { class: "group-title" }, g.title), note ? h("span", { class: "group-note" }, note) : null),
      h("div", { class: "tiles" }, ...tiles),
    );
  });
  const hint = h("p", { class: "hint" }, "Dashed tools need a different page. Click one to see which page it needs.");
  container.replaceChildren(...sections, hint);
}

// ---------- tool views ----------

const VIEW_INFO: Record<ViewId, { label: string; group: GroupId; next: string }> = {
  "flow-editor": { label: "Flow editor", group: "power-automate", next: "" },
  "connection-refs": { label: "Connection references", group: "power-automate", next: "" },
  "copy-env": { label: "Copy to another environment", group: "power-automate", next: "" },
  "api-viewer": { label: "API viewer", group: "dataverse", next: "" },
  "autonumber-seed": { label: "Autonumber seed", group: "dataverse", next: "" },
  "sharepoint-ids": { label: "SharePoint IDs", group: "power-automate", next: "" },
  "flow-owners": { label: "Flow owners", group: "environment", next: "" },
  "data-sources": { label: "Data sources", group: "power-apps", next: "" },
};

function renderView(view: ViewId): void {
  const info = VIEW_INFO[view];
  toolNameEl.textContent = info.label;
  toolGroupEl.textContent = GROUP_TITLES[info.group];
  toolGroupEl.dataset.group = info.group;

  if (view === "api-viewer") {
    mountApiViewer(bodyEl, { situation, actions, orgSaved: () => void refresh() });
    return;
  }
  if (view === "autonumber-seed") {
    mountAutonumberSeed(bodyEl, { situation, actions, orgSaved: () => void refresh() });
    return;
  }
  if (view === "sharepoint-ids") {
    mountSharePointIds(bodyEl, actions);
    return;
  }
  if (view === "flow-owners") {
    mountFlowOwners(bodyEl, { situation, actions, orgSaved: () => void refresh() });
    return;
  }
  if (view === "data-sources") {
    mountDataSources(bodyEl, { situation, actions, orgSaved: () => void refresh() });
    return;
  }
  if (view === "copy-env") {
    mountCopyEnv(bodyEl, situation, actions, () => void refresh());
    return;
  }
  if (view === "connection-refs") {
    mountConnectionRefs(bodyEl, situation, actions, () => void refresh());
    return;
  }
  if (view === "flow-editor") {
    mountFlowEditorView(bodyEl, situation, actions, () => void refresh());
    return;
  }

  const tool = TOOLS.find((t) => t.id === view);
  const availability = tool?.availability(situation);
  const rows: [string, string | undefined][] = [
    ["Environment", situation.environmentId],
    ["Dataverse", situation.orgUrl],
    ["Flow", situation.page.kind === "flow" ? situation.page.flowId : undefined],
    ["Solution", "solutionId" in situation.page ? situation.page.solutionId : undefined],
  ];
  const kv = h("dl", { class: "kv" });
  for (const [k, v] of rows) if (v) kv.append(h("dt", {}, k), h("dd", {}, v));

  bodyEl.replaceChildren(
    h(
      "div",
      { class: "view" },
      availability && availability.state === "needs-page" ? h("p", { class: "note" }, availability.need) : null,
      kv.childElementCount ? kv : null,
      h("p", { class: "note" }, info.next),
    ),
  );
}

// ---------- routing ----------

function render(focusSearch = false): void {
  // Re-rendering replaces the search box, so keep the cursor in it if it was there.
  const searching = document.activeElement instanceof HTMLInputElement && document.activeElement.type === "search";
  focusSearch ||= searching;
  renderHeader();
  const inView = route.name === "view";
  toolbarEl.hidden = !inView;
  // Tools that don't depend on the page leave out the "which page" card.
  pageEl.hidden = route.name === "view" && route.view === "sharepoint-ids";
  bodyEl.classList.toggle("body-editor", route.name === "view" && route.view === "flow-editor");
  if (route.name !== "view" || route.view !== "flow-editor") unmountFlowEditor();
  if (route.name === "view") renderView(route.view);
  else renderHome(focusSearch);
}

backEl.append(icon("back", 14), "Home");
backEl.addEventListener("click", () => {
  route = { name: "home" };
  render();
});

document.addEventListener("keydown", (e) => {
  // Keys typed in the code editor belong to it (Ctrl+K starts its fold shortcuts, Esc closes its widgets).
  if (e.target instanceof Element && e.target.closest(".monaco-editor")) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    route = { name: "home" };
    render(true);
  } else if (e.key === "Escape" && route.name === "view") {
    route = { name: "home" };
    render();
  }
});

// ---------- follow the active tab ----------

let windowId: number | undefined;

async function refresh(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, windowId: windowId ?? chrome.windows.WINDOW_ID_CURRENT });
  const page = parsePage(tab?.url);
  pageTitle = tab?.title ?? "";
  let urls = await getEnvironmentUrls();
  // Power Automate and Power Apps URLs carry only the environment ID: read the
  // Dataverse address from the page's own requests and remember it.
  const envId = environmentIdOf(page);
  if (envId && !urls[envId] && tab?.id !== undefined) {
    const found = await discoverOrgUrl(tab.id);
    if (found) {
      await setEnvironmentUrl(envId, found);
      urls = await getEnvironmentUrls();
    }
  }
  situation = situationFrom(page, urls, tab?.id);
  // Keep a tool open while the user stays on the same kind of page; a search in progress stays too.
  render();
}

chrome.windows.getCurrent().then((w) => {
  windowId = w.id;
  void refresh();
});
chrome.tabs.onActivated.addListener((info) => {
  if (info.windowId === windowId) void refresh();
});
chrome.tabs.onUpdated.addListener((_id, change, tab) => {
  if (tab.active && tab.windowId === windowId && (change.url || change.title || change.status === "complete")) void refresh();
});
