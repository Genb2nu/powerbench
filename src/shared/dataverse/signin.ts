// Signing in to one Dataverse environment's own address.
//
// Powerbench reads Dataverse with the browser's sign-in for that address (its cookies),
// which exists only once that address has been opened. Being signed in to Power Automate
// isn't enough: the maker portal uses its own tokens and never opens the org's address.
// Opening the address once signs in silently (single sign-on) in almost every case.

const LOGIN_HOST_RE = /(^|\.)login\.(microsoftonline\.com|microsoftonline\.us|live\.com|windows\.net)$/i;

/**
 * Opens the org's address in a background tab and waits until it has signed in.
 * The tab comes to the front if Microsoft asks for something (MFA, account picker),
 * and closes itself when done. False if the user closes it or it takes too long.
 */
export async function signInTo(orgUrl: string, timeoutMs = 120_000): Promise<boolean> {
  return signInAt(orgUrl, timeoutMs);
}

const attempts = new Map<string, Promise<boolean>>();

/**
 * signInAt, at most once at a time per address, and not again after it failed this session
 * unless `force` (a click on Sign in): tools that open at the same moment share one tab.
 */
export function signInOnce(url: string, force = false): Promise<boolean> {
  const origin = new URL(url).origin;
  const last = attempts.get(origin);
  if (last && !force) return last;
  const p = signInAt(url).then((ok) => {
    if (ok) attempts.delete(origin); // a later expiry may sign in again
    return ok;
  });
  attempts.set(origin, p);
  return p;
}

/**
 * The page to open to sign in to an address: its root (e.g. https://org.crm5.dynamics.com/),
 * which sends a browser to Microsoft's sign-in. An API address such as /api/data/v9.2/WhoAmI
 * doesn't: it just answers 401 on the same origin, which also looked like "signed in".
 * API addresses stay for checking whether the sign-in works, never as the page to open.
 */
export function signInPage(url: string): string {
  return `${new URL(url).origin}/`;
}

/** Same for any Microsoft 365 address (SharePoint too): done when the tab lands back on its origin. */
export async function signInAt(url: string, timeoutMs = 120_000): Promise<boolean> {
  const origin = new URL(url).origin;
  const tab = await chrome.tabs.create({ url: signInPage(url), active: false });
  const tabId = tab.id!;
  return new Promise<boolean>((resolve) => {
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      clearTimeout(showTimer);
      clearTimeout(giveUp);
      if (ok) void chrome.tabs.remove(tabId).catch(() => undefined);
      resolve(ok);
    };
    const onUpdated = (id: number, info: chrome.tabs.TabChangeInfo, t: chrome.tabs.Tab) => {
      if (id !== tabId || info.status !== "complete" || !t.url) return;
      try {
        if (new URL(t.url).origin === origin) finish(true);
      } catch {
        /* not a URL yet */
      }
    };
    const onRemoved = (id: number) => id === tabId && finish(false);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    // Still on Microsoft's sign-in page after a few seconds: it needs the user.
    const showTimer = setTimeout(async () => {
      const t = await chrome.tabs.get(tabId).catch(() => undefined);
      if (!t || done) return;
      let host = "";
      try {
        host = new URL(t.url ?? t.pendingUrl ?? "").hostname;
      } catch {
        /* unknown */
      }
      if (!host || LOGIN_HOST_RE.test(host)) void chrome.tabs.update(tabId, { active: true });
    }, 6000);
    const giveUp = setTimeout(() => finish(false), timeoutMs);
  });
}
