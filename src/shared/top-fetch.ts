// Cookie-signed requests to Dataverse and SharePoint, made from the extension's service worker.
//
// The editor pane runs as a frame inside the Power Automate page, so a request it makes itself
// is a third-party request (page: make.powerautomate.com, target: org.crm.dynamics.com), and
// the browser can leave the Dataverse sign-in cookie off it (third-party cookie blocking,
// Edge's tracking prevention). The service worker isn't inside any page, so its requests carry
// the sign-in like a normal tab does. The side panel and full tab go the same way, for one route.

export type RawReq = { method: string; headers: Record<string, string>; body?: string | null };
export type RawRes = { ok: boolean; status: number; text: string; redirected: boolean };

const ALLOWED = /^https:\/\/[a-z0-9.-]+\.(dynamics\.com|dynamics\.cn|microsoftdynamics\.us|appsplatform\.us|sharepoint\.com|sharepoint\.us)(\/|$)/i;

export function allowedForWorker(url: string): boolean {
  return ALLOWED.test(url);
}

/** The request itself, from wherever this runs. A redirect (to sign-in) is reported, not followed. */
export async function rawFetch(url: string, req: RawReq): Promise<RawRes> {
  const r = await fetch(url, { method: req.method, credentials: "include", headers: req.headers, body: req.body ?? undefined, redirect: "manual" });
  return { ok: r.ok, status: r.status, text: r.type === "opaqueredirect" ? "" : await r.text(), redirected: r.type === "opaqueredirect" };
}

const isWorker = () => typeof (globalThis as { ServiceWorkerGlobalScope?: unknown }).ServiceWorkerGlobalScope !== "undefined" && typeof window === "undefined";

/** The request, made by the service worker (falls back to here if the worker can't be reached). */
export async function topFetch(url: string, req: RawReq): Promise<RawRes> {
  if (isWorker() || typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return rawFetch(url, req);
  const r = (await chrome.runtime.sendMessage({ type: "powerbench:top-fetch", url, req }).catch(() => undefined)) as { res?: RawRes; error?: string } | undefined;
  if (r?.res) return r.res;
  if (r?.error) throw new Error(r.error);
  return rawFetch(url, req);
}

/** In the service worker: answers topFetch for the extension's own pages only. */
export function serveTopFetch(): void {
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg?.type !== "powerbench:top-fetch") return false;
    if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(""))) return false;
    if (typeof msg.url !== "string" || !allowedForWorker(msg.url)) {
      reply({ error: "Only Dataverse and SharePoint addresses are fetched." });
      return false;
    }
    rawFetch(msg.url, msg.req as RawReq).then(
      (res) => reply({ res }),
      (err) => reply({ error: (err as Error).message }),
    );
    return true;
  });
}
