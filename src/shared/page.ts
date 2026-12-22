// Works out which Power Platform page the active tab shows, from its URL alone.
// The Home launcher uses this to decide which tools are ready and which need another page.

const GUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const GUID_RE = new RegExp(GUID);
const ENV_RE = /\/(?:environments|e)\/([^/?#]+)/;
const FLOW_RE = new RegExp(`/flows/(?:shared/)?(${GUID})`);
const SOLUTION_RE = new RegExp(`/solutions/(${GUID})`);
/** A cloud flow opened from a solution in Power Apps: /solutions/{id}/objects/cloudflows/{flowId}. */
const CLOUDFLOW_RE = new RegExp(`/objects/cloudflows/(${GUID})`);

/** The flow ID in a maker-portal path: Power Automate's /flows/{id} or Power Apps' /objects/cloudflows/{id}. */
export function flowIdInPath(pathname: string): string | undefined {
  return lower(FLOW_RE.exec(pathname)?.[1] ?? CLOUDFLOW_RE.exec(pathname)?.[1]);
}

/** View types a model-driven app puts in its URL: system views and personal views. */
export const VIEW_TYPE_SYSTEM = "1039"; // savedquery
export const VIEW_TYPE_PERSONAL = "4230"; // userquery

export type PageContext =
  | { kind: "flow"; url: string; environmentId: string; flowId: string; solutionId?: string }
  | { kind: "power-automate"; url: string; environmentId?: string; solutionId?: string }
  | { kind: "power-apps"; url: string; environmentId?: string; solutionId?: string; appId?: string }
  | {
      kind: "model-app";
      url: string;
      /** Org URL, for example https://contoso.crm5.dynamics.com */
      orgUrl: string;
      page: ModelAppPage;
    }
  | { kind: "other"; url: string };

export type ModelAppPage =
  | { type: "record"; table: string; recordId: string }
  | { type: "view"; table: string; viewId: string; personal: boolean }
  | { type: "list"; table: string }
  | { type: "other" };

/**
 * Maker portal hosts: commercial, the early-release preview, and US Government (GCC High, GCC).
 * Keep in step with host_permissions, content_scripts and web_accessible_resources in static/manifest.json
 * (test/manifest.test.ts checks that every maker host is in all three).
 */
const POWER_AUTOMATE_HOST_RE = /^make\.(?:preview\.)?powerautomate\.com$|^make\.(?:gov|high)\.powerautomate\.us$/;
const POWER_APPS_HOST_RE = /^make\.(?:preview\.)?powerapps\.com$|^make\.(?:gov|high)\.powerapps\.us$/;

export const isPowerAutomateHost = (host: string) => POWER_AUTOMATE_HOST_RE.test(host.toLowerCase());
export const isPowerAppsHost = (host: string) => POWER_APPS_HOST_RE.test(host.toLowerCase());
/** Either maker portal: both can show a flow's designer, and both load env-capture and the designer script. */
export const isMakerHost = (host: string) => isPowerAutomateHost(host) || isPowerAppsHost(host);

const lower = (s: string | undefined) => s?.toLowerCase();
const stripBraces = (s: string) => s.replace(/[{}]/g, "");

export function parsePage(rawUrl: string | undefined): PageContext {
  if (!rawUrl) return { kind: "other", url: "" };
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return { kind: "other", url: rawUrl };
  }
  const url = u.href;
  const host = u.hostname.toLowerCase();
  const environmentId = ENV_RE.exec(u.pathname)?.[1];
  const solutionId = lower(SOLUTION_RE.exec(u.pathname)?.[1]);

  if (isPowerAutomateHost(host)) {
    const flowId = flowIdInPath(u.pathname);
    if (environmentId && flowId) return { kind: "flow", url, environmentId, flowId, solutionId };
    return { kind: "power-automate", url, environmentId, solutionId };
  }

  if (isPowerAppsHost(host)) {
    // A cloud flow opened from a solution in Power Apps is the same flow, in the same designer.
    const flowId = flowIdInPath(u.pathname);
    if (environmentId && flowId) return { kind: "flow", url, environmentId, flowId, solutionId };
    // Studio links carry the app as app-id=/providers/Microsoft.PowerApps/apps/<guid>.
    const appParam = u.searchParams.get("app-id") ?? "";
    const appId = lower(GUID_RE.exec(appParam)?.[0]);
    return { kind: "power-apps", url, environmentId, solutionId, appId };
  }

  if (/\.crm\d*\.dynamics\.com$/.test(host) && u.pathname.toLowerCase().startsWith("/main.aspx")) {
    return { kind: "model-app", url, orgUrl: u.origin, page: parseModelAppPage(u.searchParams) };
  }

  return { kind: "other", url };
}

function parseModelAppPage(q: URLSearchParams): ModelAppPage {
  const pageType = q.get("pagetype")?.toLowerCase();
  const table = q.get("etn")?.toLowerCase();
  if (!table) return { type: "other" };
  if (pageType === "entityrecord") {
    const id = q.get("id");
    if (id && GUID_RE.test(id)) return { type: "record", table, recordId: stripBraces(id).toLowerCase() };
    return { type: "other" }; // a new, unsaved record has no id yet
  }
  if (pageType === "entitylist") {
    const viewId = q.get("viewid");
    const viewType = q.get("viewType") ?? q.get("viewtype");
    if (viewId && GUID_RE.test(viewId) && (viewType === VIEW_TYPE_SYSTEM || viewType === VIEW_TYPE_PERSONAL)) {
      return { type: "view", table, viewId: stripBraces(viewId).toLowerCase(), personal: viewType === VIEW_TYPE_PERSONAL };
    }
    return { type: "list", table };
  }
  return { type: "other" };
}

/** Environment ID when the page shows one. Model-driven app URLs don't carry it. */
export function environmentIdOf(ctx: PageContext): string | undefined {
  return ctx.kind === "flow" || ctx.kind === "power-automate" || ctx.kind === "power-apps" ? ctx.environmentId : undefined;
}

/**
 * The Web API URL for a model-driven app record or view, once the table's
 * entity set name (for example "accounts") is known.
 */
export function webApiUrlFor(orgUrl: string, page: ModelAppPage, entitySetName: string): string | null {
  const base = `${orgUrl}/api/data/v9.2/${entitySetName}`;
  switch (page.type) {
    case "record":
      return `${base}(${page.recordId})`;
    case "view":
      return `${base}?${page.personal ? "userQuery" : "savedQuery"}=${page.viewId}`;
    case "list":
      return base;
    default:
      return null;
  }
}

/** True when Powerbench has tools for the page, so the toolbar icon shows as enabled. */
export function isPowerbenchPage(rawUrl: string | undefined): boolean {
  return parsePage(rawUrl).kind !== "other";
}
