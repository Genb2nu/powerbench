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

export type KnownOrg = { orgUrl: string; environmentId?: string };

/** Every Dataverse address Powerbench knows: per environment, plus ones typed in for copying. */
export async function getKnownOrgs(): Promise<KnownOrg[]> {
  const map = await getEnvironmentUrls();
  const extra = ((await chrome.storage.local.get(EXTRA_KEY))[EXTRA_KEY] as string[] | undefined) ?? [];
  const out: KnownOrg[] = Object.entries(map).map(([environmentId, orgUrl]) => ({ orgUrl, environmentId }));
  for (const url of extra) if (!out.some((o) => o.orgUrl === url)) out.push({ orgUrl: url });
  return out.sort((a, b) => a.orgUrl.localeCompare(b.orgUrl));
}

/** Remembers a Dataverse address typed in without an environment ID. */
export async function rememberOrgUrl(orgUrl: string): Promise<string> {
  const url = new URL(orgUrl);
  if (!/\.crm\d*\.dynamics\.com$/i.test(url.hostname)) throw new Error("The address must look like https://yourorg.crm.dynamics.com");
  const extra = ((await chrome.storage.local.get(EXTRA_KEY))[EXTRA_KEY] as string[] | undefined) ?? [];
  if (!extra.includes(url.origin)) await chrome.storage.local.set({ [EXTRA_KEY]: [...extra, url.origin] });
  return url.origin;
}
