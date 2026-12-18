// Environments the user can reach, learned from the maker portal's own environment list.
//
// Power Automate and Power Apps load the signed-in user's environments (for their
// environment picker) from the Flow / PowerApps / BAP resource providers. A page script
// (content/env-capture.ts) reads those responses as the portal receives them; Powerbench
// never asks for a token of its own.

export type DiscoveredEnvironment = {
  environmentId: string;
  displayName: string;
  /** Dataverse address, when the environment has a database. */
  orgUrl?: string;
  /** Production, Sandbox, Developer, Trial, Default… */
  sku?: string;
  /**
   * False when the list says the user can't create flows here (the portal's "Other
   * environments"); undefined when the list doesn't say.
   */
  canCreateFlows?: boolean;
};

/** URL of an environment *list* call (not a single environment). */
/** Hosts of the Flow service API the portal calls (commercial, regional and US government clouds). */
export const FLOW_API_HOST_RE = /^(?:[a-z0-9-]+\.)?api\.flow\.microsoft\.com$|^(?:[a-z0-9-]+\.)?(?:gov|high)\.api\.flow\.microsoft\.us$/i;

/** The environment list as the portal's picker loads it, with the user's permissions. */
export const ENV_LIST_PATH = "/providers/Microsoft.ProcessSimple/environments?api-version=2016-11-01&$expand=properties.permissions";

export const ENV_LIST_URL_RE = /\/providers\/Microsoft\.(?:ProcessSimple|PowerApps|BusinessAppPlatform)(?:\/scopes\/admin)?\/environments\/?(?:\?|$)/i;

type RawEnv = {
  name?: string;
  properties?: {
    displayName?: string;
    environmentSku?: string;
    linkedEnvironmentMetadata?: { instanceUrl?: string };
    permissions?: Record<string, unknown>;
  };
};

export function parseEnvironmentList(json: unknown): DiscoveredEnvironment[] {
  const value = (json as { value?: unknown })?.value;
  if (!Array.isArray(value)) return [];
  const out: DiscoveredEnvironment[] = [];
  for (const e of value as RawEnv[]) {
    if (!e?.name) continue;
    let orgUrl: string | undefined;
    try {
      const u = new URL(e.properties?.linkedEnvironmentMetadata?.instanceUrl ?? "");
      if (/\.crm\d*\.dynamics\.com$/i.test(u.hostname)) orgUrl = u.origin.toLowerCase();
    } catch {
      /* no Dataverse */
    }
    const perms = e.properties?.permissions;
    const canCreateFlows = perms && typeof perms === "object" ? Object.keys(perms).some((k) => /^createflows?$/i.test(k)) : undefined;
    const env: DiscoveredEnvironment = { environmentId: e.name, displayName: e.properties?.displayName || e.name, orgUrl, sku: e.properties?.environmentSku };
    if (canCreateFlows !== undefined) env.canCreateFlows = canCreateFlows;
    out.push(env);
  }
  return out;
}

const KEY = "discoveredEnvironments";

export async function getDiscoveredEnvironments(): Promise<DiscoveredEnvironment[]> {
  return ((await chrome.storage.local.get(KEY))[KEY] as DiscoveredEnvironment[] | undefined) ?? [];
}

/** Replaces the list with the newest one the portal loaded (a complete list wins over merging stale ones). */
export async function setDiscoveredEnvironments(list: DiscoveredEnvironment[]): Promise<void> {
  if (!list.length) return;
  const previous = await getDiscoveredEnvironments();
  // Keep environments seen before but missing now only if the new list is clearly partial.
  const merged = list.length >= previous.length / 2 ? list : [...list, ...previous.filter((p) => !list.some((l) => l.environmentId === p.environmentId))];
  await chrome.storage.local.set({ [KEY]: merged });
}
