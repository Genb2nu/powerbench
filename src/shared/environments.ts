import { getDiscoveredEnvironments } from "./env-list";
// Remembers the Dataverse URL for each environment, as the proposal describes:
// learned when the user visits the environment, or picked/pasted by the user.

const KEY = "environmentUrls";

export type EnvironmentMap = Record<string, string>; // environmentId -> https://org.crm.dynamics.com

export async function getEnvironmentUrls(): Promise<EnvironmentMap> {
  const stored = await chrome.storage.local.get(KEY);
  return (stored[KEY] as EnvironmentMap | undefined) ?? {};
}

export async function setEnvironmentUrl(environmentId: string, orgUrl: string): Promise<void> {
  const url = new URL(orgUrl);
  if (!url.hostname.endsWith(".dynamics.com")) {
    throw new Error("The environment URL must be a *.dynamics.com address.");
  }
  const map = await getEnvironmentUrls();
  map[environmentId] = url.origin;
  await chrome.storage.local.set({ [KEY]: map });
}

const EXTRA_KEY = "otherOrgUrls";

export type KnownOrg = { orgUrl: string; environmentId?: string; displayName?: string; sku?: string; canCreateFlows?: boolean };

/** Every Dataverse address Powerbench knows: per environment, plus ones typed in for copying. */
export async function getKnownOrgs(): Promise<KnownOrg[]> {
  const map = await getEnvironmentUrls();
  const extra = ((await chrome.storage.local.get(EXTRA_KEY))[EXTRA_KEY] as string[] | undefined) ?? [];
  const out: KnownOrg[] = Object.entries(map).map(([environmentId, orgUrl]) => ({ orgUrl, environmentId }));
  for (const env of await getDiscoveredEnvironments()) {
    if (!env.orgUrl) continue; // no Dataverse database: nothing to copy a solution flow into
    const same = out.find((o) => o.orgUrl === env.orgUrl);
    const info = { environmentId: env.environmentId, displayName: env.displayName, sku: env.sku, canCreateFlows: env.canCreateFlows };
    if (same) Object.assign(same, info);
    else out.push({ orgUrl: env.orgUrl, ...info });
  }
  for (const url of extra) if (!out.some((o) => o.orgUrl === url)) out.push({ orgUrl: url });
  const label = (o: KnownOrg) => (o.displayName ?? new URL(o.orgUrl).hostname).toLowerCase();
  return out.sort((a, b) => label(a).localeCompare(label(b)));
}

/** Remembers a Dataverse address typed in without an environment ID. */
export async function rememberOrgUrl(orgUrl: string): Promise<string> {
  const url = new URL(orgUrl);
  if (!/\.crm\d*\.dynamics\.com$/i.test(url.hostname)) throw new Error("The address must look like https://yourorg.crm.dynamics.com");
  const extra = ((await chrome.storage.local.get(EXTRA_KEY))[EXTRA_KEY] as string[] | undefined) ?? [];
  if (!extra.includes(url.origin)) await chrome.storage.local.set({ [EXTRA_KEY]: [...extra, url.origin] });
  return url.origin;
}
