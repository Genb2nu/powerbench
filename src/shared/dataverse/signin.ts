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
  return signInAt(`${new URL(orgUrl).origin}/api/data/v9.2/WhoAmI`, timeoutMs);
}

/** Same for any Microsoft 365 address (SharePoint too): done when the tab lands back on its origin. */
export async function signInAt(url: string, timeoutMs = 120_000): Promise<boolean> {
  const origin = new URL(url).origin;
  const tab = await chrome.tabs.create({ url, active: false });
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
