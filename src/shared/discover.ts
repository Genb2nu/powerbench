// Finds an environment's Dataverse address without asking the user.
//
// The maker portals (Power Automate, Power Apps) call the environment's Dataverse
// Web API themselves while a solution or solution flow is open. The browser's
// resource timing list keeps the URLs of those calls (not their content), so the
// org host can be read from it with no sign-in of our own.

/** Hosts that are Dataverse services but not an org. */
const NOT_ORGS = new Set(["globaldisco", "disco", "admin", "port", "home"]);

/**
 * Picks the org address out of a list of request URLs: the *.crmN.dynamics.com
 * host seen most often, with the ".api" Web API alias folded into the org host.
 */
export function orgUrlFromRequests(urls: readonly string[]): string | undefined {
  const counts = new Map<string, number>();
  for (const raw of urls) {
    let host: string;
    try {
      host = new URL(raw).hostname.toLowerCase();
    } catch {
      continue;
    }
    const m = /^([a-z0-9-]+)\.(?:api\.)?(crm\d*\.dynamics\.com)$/.exec(host);
    const [, org, domain] = m ?? [];
    if (!org || !domain || NOT_ORGS.has(org)) continue;
    const origin = `https://${org}.${domain}`;
    counts.set(origin, (counts.get(origin) ?? 0) + 1);
  }
  let best: string | undefined;
  let bestCount = 0;
  for (const [origin, n] of counts) if (n > bestCount) [best, bestCount] = [origin, n];
  return best;
}

/** Reads the request URLs of a maker portal tab and returns its org address, if any. */
export async function discoverOrgUrl(tabId: number): Promise<string | undefined> {
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => performance.getEntriesByType("resource").map((e) => e.name),
    });
    return orgUrlFromRequests((res?.result as string[] | undefined) ?? []);
  } catch {
    return undefined; // tab not scriptable (no host permission, still loading, closed)
  }
}
