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
