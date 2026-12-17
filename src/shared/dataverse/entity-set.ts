// Looks up a table's entity set name (for example "account" -> "accounts").
//
// The request runs inside the model-driven app tab, so it goes to the org's own
// origin with the user's existing sign-in. No separate login is needed.
// This is the first use of the "reuse the browser session" route from the proposal,
// and it still needs checking against a real environment.

const LOGICAL_NAME = /^[a-z0-9_]+$/;
const CACHE_KEY = "entitySetNames";

type Cache = Record<string, string>; // "<orgUrl>|<logicalName>" -> entity set name

export async function entitySetName(tabId: number, orgUrl: string, logicalName: string): Promise<string> {
  if (!LOGICAL_NAME.test(logicalName)) throw new Error(`Not a table logical name: ${logicalName}`);
  const key = `${orgUrl}|${logicalName}`;
  const cache = ((await chrome.storage.session.get(CACHE_KEY))[CACHE_KEY] as Cache | undefined) ?? {};
  const cached = cache[key];
  if (cached) return cached;

  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    args: [logicalName],
    func: async (name: string) => {
      const res = await fetch(`/api/data/v9.2/EntityDefinitions(LogicalName='${name}')?$select=EntitySetName`, {
        credentials: "include",
        headers: { Accept: "application/json", "OData-MaxVersion": "4.0", "OData-Version": "4.0" },
      });
      if (!res.ok) return { error: `Dataverse answered ${res.status} ${res.statusText}` };
      const body = (await res.json()) as { EntitySetName?: string };
      return body.EntitySetName ? { name: body.EntitySetName } : { error: "Dataverse did not return an entity set name" };
    },
  });

  const value = result?.result as { name?: string; error?: string } | undefined;
  if (!value?.name) throw new Error(value?.error ?? "Could not read the table from this tab");
  cache[key] = value.name;
  await chrome.storage.session.set({ [CACHE_KEY]: cache });
  return value.name;
}
