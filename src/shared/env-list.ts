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
};

/** URL of an environment *list* call (not a single environment). */
export const ENV_LIST_URL_RE = /\/providers\/Microsoft\.(?:ProcessSimple|PowerApps|BusinessAppPlatform)(?:\/scopes\/admin)?\/environments\/?(?:\?|$)/i;

type RawEnv = {
  name?: string;
  properties?: {
    displayName?: string;
    environmentSku?: string;
    linkedEnvironmentMetadata?: { instanceUrl?: string };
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
    out.push({ environmentId: e.name, displayName: e.properties?.displayName || e.name, orgUrl, sku: e.properties?.environmentSku });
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
