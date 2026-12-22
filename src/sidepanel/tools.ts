// The tool registry behind the Home launcher.
//
// Each tool says which product group it belongs to and, for the page the user is on,
// whether it is ready, needs a different page, or is planned for a later version.
// Adding a tool means adding one entry here.

import type { PageContext } from "../shared/page";
import { environmentIdOf } from "../shared/page";
import type { IconName } from "./icons";

export type GroupId = "power-automate" | "power-apps" | "dataverse" | "environment";

export const GROUP_TITLES: Record<GroupId, string> = {
  "power-automate": "Power Automate",
  "power-apps": "Power Apps",
  dataverse: "Dataverse",
  environment: "Environment",
};

/** What the launcher knows about the page and environment. */
export type Situation = {
  page: PageContext;
  environmentId?: string;
  /** Dataverse org URL, from the page itself or remembered for this environment. */
  orgUrl?: string;
  tabId?: number;
};

export type Availability =
  | { state: "ready" }
  | { state: "needs-page"; need: string }
  | { state: "later" };

/** What a tool can do when clicked. Implemented by the side panel. */
export type ToolActions = {
  openView(view: ViewId): void;
  openTab(url: string): void;
  copy(text: string, toast: string): void;
  toast(message: string): void;
};

/** Asks the designer tab to open (or switch) its Powerbench pane. False if it can't. */
async function openInPage(s: Situation, tab: string): Promise<boolean> {
  if (s.tabId === undefined || typeof chrome === "undefined" || !chrome.tabs) return false;
  try {
    return (await chrome.tabs.sendMessage(s.tabId, { type: "powerbench:open-pane", tab })) === true;
  } catch {
    return false;
  }
}

export type ViewId = "flow-editor" | "connection-refs" | "copy-env" | "api-viewer" | "sharepoint-ids" | "flow-owners" | "data-sources" | "autonumber-seed";

export type Tool = {
  id: string;
  label: string;
  description: string;
  icon: IconName;
  group: GroupId;
  availability(s: Situation): Availability;
  run(s: Situation, act: ToolActions): void | Promise<void>;
};

const ready: Availability = { state: "ready" };
const later: Availability = { state: "later" };
const needs = (need: string): Availability => ({ state: "needs-page", need });

const NEED_FLOW = "Open a flow in Power Automate to use this.";
const NEED_ENV = "Open Power Automate or Power Apps in an environment to use this.";
const NEED_ORG =
  "Open a model-driven app in this environment first, so Powerbench knows its Dataverse address.";
const NEED_RECORD_OR_VIEW = "Open a record or a view in a model-driven app first.";

const flowOf = (s: Situation) => (s.page.kind === "flow" ? s.page : null);
const shortId = (id: string) => `${id.slice(0, 4)}…${id.slice(-4)}`;

export const TOOLS: Tool[] = [
  // Power Automate
  {
    id: "flow-editor",
    label: "Flow editor",
    description: "Edit the whole flow as JSON, with folding and an outline",
    icon: "code",
    group: "power-automate",
    availability: (s) => (flowOf(s) ? ready : needs(NEED_FLOW)),
    // On the designer the editor opens in the page's own pane; elsewhere in the side panel.
    run: (s, act) => openInPage(s, "json").then((ok) => (ok ? act.toast("Opened in the page, next to the designer.") : act.openView("flow-editor"))),
  },
  {
    id: "copy-env",
    label: "Copy to env",
    description: "Save a copy of this flow to another environment, with its connection references matched there",
    icon: "send",
    group: "power-automate",
    availability: (s) => (flowOf(s) ? ready : needs("Open a solution flow in Power Automate to use this.")),
    run: (s, act) => openInPage(s, "copy-env").then((ok) => (ok ? act.toast("Opened in the page, next to the designer.") : act.openView("copy-env"))),
  },
  {
    id: "sharepoint-ids",
    label: "SharePoint IDs",
    description: "Get the site, drive, file and table IDs the Excel and SharePoint connectors use",
    icon: "page",
    group: "power-automate",
    availability: () => ready,
    // On the designer it opens next to the flow, where Insert can put the block in the JSON.
    run: (s, act) => openInPage(s, "sharepoint").then((ok) => (ok ? act.toast("Opened in the page, next to the designer.") : act.openView("sharepoint-ids"))),
  },
  {
    id: "run-history",
    label: "Run history",
    description: "Open this flow's details and recent runs",
    icon: "history",
    group: "power-automate",
    availability: (s) => (flowOf(s) ? ready : needs(NEED_FLOW)),
    run: (s, act) => {
      const f = flowOf(s)!;
      act.openTab(`https://make.powerautomate.com/environments/${f.environmentId}/flows/${f.flowId}/details`);
    },
  },
  {
    id: "copy-flow-id",
    label: "Copy flow ID",
    description: "Copy the flow's ID",
    icon: "copy",
    group: "power-automate",
    availability: (s) => (flowOf(s) ? ready : needs(NEED_FLOW)),
    run: (s, act) => {
      const f = flowOf(s)!;
      act.copy(f.flowId, `Copied flow ID ${shortId(f.flowId)}`);
    },
  },
  {
    id: "open-in-solution",
    label: "Open in solution",
    description: "Open the solution this flow was opened from",
    icon: "folder",
    group: "power-automate",
    availability: (s) =>
      flowOf(s)?.solutionId ? ready : needs("Open the flow from inside its solution to use this."),
    run: (s, act) => {
      const f = flowOf(s)!;
      act.openTab(`https://make.powerautomate.com/environments/${f.environmentId}/solutions/${f.solutionId}`);
    },
  },
  {
    id: "maker-portal",
    label: "Maker portal",
    description: "Open My flows in Power Automate",
    icon: "grid",
    group: "power-automate",
    availability: () => ready,
    run: (s, act) =>
      act.openTab(
        s.environmentId
          ? `https://make.powerautomate.com/environments/${s.environmentId}/flows`
          : "https://make.powerautomate.com/",
      ),
  },

  // Power Apps
  {
    id: "formula-search",
    label: "Formula search",
    description: "Search formulas across an app",
    icon: "fx",
    group: "power-apps",
    availability: () => later,
    run: () => undefined,
  },
  {
    id: "data-sources",
    label: "Data sources",
    description: "What a canvas app connects to: connectors, lists and tables",
    icon: "db",
    group: "power-apps",
    availability: (s) => (s.orgUrl ? ready : needs(NEED_ORG)),
    run: (_s, act) => act.openView("data-sources"),
  },
  {
    id: "copy-app-id",
    label: "Copy app ID",
    description: "Copy the canvas app's ID",
    icon: "copy",
    group: "power-apps",
    availability: (s) =>
      s.page.kind === "power-apps" && s.page.appId ? ready : needs("Open a canvas app in Power Apps Studio to use this."),
    run: (s, act) => {
      if (s.page.kind === "power-apps" && s.page.appId) act.copy(s.page.appId, `Copied app ID ${shortId(s.page.appId)}`);
    },
  },

  // Dataverse
  {
    id: "api-viewer",
    label: "API viewer",
    description: "Pick a solution and table to get its Web API URL and browse records",
    icon: "globe",
    group: "dataverse",
    availability: (s) => (s.orgUrl || s.environmentId ? ready : needs(NEED_ENV)),
    run: (_s, act) => act.openView("api-viewer"),
  },
  {
    id: "autonumber-seed",
    label: "Autonumber seed",
    description: "See and reset the autonumber seed on many tables at once",
    icon: "numbers",
    group: "dataverse",
    availability: (s) => (s.orgUrl ? ready : needs(NEED_ORG)),
    run: (_s, act) => act.openView("autonumber-seed"),
  },
  {
    id: "solutions",
    label: "Solutions",
    description: "Open this environment's solutions",
    icon: "layers",
    group: "dataverse",
    availability: (s) => (s.environmentId ? ready : needs(NEED_ENV)),
    run: (s, act) => act.openTab(`https://make.powerapps.com/environments/${s.environmentId}/solutions`),
  },
  {
    id: "copy-env-url",
    label: "Copy env URL",
    description: "Copy the environment's Dataverse address",
    icon: "link",
    group: "dataverse",
    availability: (s) => (s.orgUrl ? ready : needs(NEED_ORG)),
    run: (s, act) => act.copy(s.orgUrl!, `Copied ${new URL(s.orgUrl!).hostname}`),
  },
  {
    id: "open-in-web-api",
    label: "Open in Web API",
    description: "Open this record or view as Web API JSON in a new tab",
    icon: "external",
    group: "dataverse",
    availability: (s) =>
      s.page.kind === "model-app" && s.page.page.type !== "other" ? ready : needs(NEED_RECORD_OR_VIEW),
    // The side panel resolves the table's entity set name, then opens the URL.
    run: () => undefined,
  },

  // Environment
  {
    id: "admin-center",
    label: "Admin center",
    description: "Open this environment in the Power Platform admin center",
    icon: "shield",
    group: "environment",
    availability: (s) => (s.environmentId ? ready : needs(NEED_ENV)),
    run: (s, act) =>
      act.openTab(`https://admin.powerplatform.microsoft.com/environments/environment/${s.environmentId}/hub`),
  },
  {
    id: "copy-env-id",
    label: "Copy env ID",
    description: "Copy the environment's ID",
    icon: "hash",
    group: "environment",
    availability: (s) => (s.environmentId ? ready : needs(NEED_ENV)),
    run: (s, act) => act.copy(s.environmentId!, "Copied environment ID"),
  },
  {
    id: "flow-owners",
    label: "Flow owners",
    description: "See who owns the flows in this environment",
    icon: "users",
    group: "environment",
    availability: (s) => (s.orgUrl ? ready : needs(NEED_ORG)),
    run: (_s, act) => act.openView("flow-owners"),
  },
];

/** The product group that matches the page, shown first. */
export function primaryGroup(page: PageContext): GroupId | null {
  switch (page.kind) {
    case "flow":
    case "power-automate":
      return "power-automate";
    case "power-apps":
      return "power-apps";
    case "model-app":
      return "dataverse";
    default:
      return null;
  }
}

export type LauncherGroup = {
  id: GroupId;
  title: string;
  tools: { tool: Tool; availability: Availability }[];
};

/**
 * Groups the tools for the launcher: the page's own product first, then groups with
 * something ready, then groups where nothing works on this page yet.
 * A search filters by label and description.
 */
export function launcherGroups(s: Situation, query = ""): LauncherGroup[] {
  const q = query.trim().toLowerCase();
  const order: GroupId[] = ["power-automate", "power-apps", "dataverse", "environment"];
  const primary = primaryGroup(s.page);

  const groups = order.map((id) => ({
    id,
    title: GROUP_TITLES[id],
    tools: TOOLS.filter((t) => t.group === id)
      .filter((t) => !q || t.label.toLowerCase().includes(q) || t.description.toLowerCase().includes(q))
      .map((tool) => ({ tool, availability: tool.availability(s) })),
  }));

  const rank = (g: LauncherGroup) => {
    if (g.id === primary) return 0;
    return g.tools.some((t) => t.availability.state === "ready") ? 1 : 2;
  };
  return groups
    .filter((g) => g.tools.length > 0)
    .sort((a, b) => rank(a) - rank(b) || order.indexOf(a.id) - order.indexOf(b.id));
}

export function situationFrom(page: PageContext, orgUrls: Record<string, string>, tabId?: number): Situation {
  const environmentId = environmentIdOf(page);
  const orgUrl = page.kind === "model-app" ? page.orgUrl : environmentId ? orgUrls[environmentId] : undefined;
  return { page, environmentId, orgUrl, tabId };
}
