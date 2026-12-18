// Runs in the page (main world) on the maker portals, from document start.
//
// Finds the signed-in user's environments for Copy to environment, two ways:
// - it watches the portal's own environment-list responses, and
// - when asked, it calls the same environment-list API itself, with the sign-in the
//   portal already sends to the Flow API. That sign-in (the Authorization header of the
//   portal's own Flow API calls) is only kept in this page's memory, is only sent back to
//   the Flow API host it came from, and is never handed to the extension.
//
// The hand-over uses a private MessagePort, posted once now, at document start, before
// the portal's own scripts run; the isolated script listens only to that port.
import { ENV_LIST_PATH, ENV_LIST_URL_RE, FLOW_API_HOST_RE } from "../shared/env-list";

const channel = new MessageChannel();
window.postMessage({ type: "powerbench:port" }, location.origin, [channel.port2]);

const send = (msg: unknown) => channel.port1.postMessage(msg);

function hand(json: unknown): void {
  // Raw JSON; the isolated script parses and checks it.
  if (json && typeof json === "object") send({ type: "environments", source: "page", json });
}

// ---------- the portal's Flow API sign-in ----------

let flowAuth: { origin: string; header: string } | undefined;

function remember(url: string | URL | undefined, header: string | null | undefined): void {
  if (!url || !header || !/^Bearer\s/i.test(header)) return;
  try {
    const u = new URL(String(url), location.href);
    if (u.protocol === "https:" && FLOW_API_HOST_RE.test(u.hostname)) flowAuth = { origin: u.origin, header };
  } catch {
    /* not a URL */
  }
}

function authOf(input: RequestInfo | URL, init?: RequestInit): string | null {
  const fromInit = init?.headers ? new Headers(init.headers).get("authorization") : null;
  if (fromInit) return fromInit;
  return input instanceof Request ? input.headers.get("authorization") : null;
}

// ---------- watch the portal's calls ----------

const originalFetch = window.fetch;
window.fetch = async function (this: unknown, ...args: Parameters<typeof fetch>) {
  try {
    const [input, init] = args;
    remember(input instanceof Request ? input.url : String(input), authOf(input, init));
  } catch {
    /* never break the portal */
  }
  const res = await originalFetch.apply(this, args);
  try {
    if (ENV_LIST_URL_RE.test(res.url) && res.ok) res.clone().json().then(hand, () => undefined);
  } catch {
    /* never break the portal */
  }
  return res;
};

const urls = new WeakMap<XMLHttpRequest, string>();
const originalOpen = XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
  try {
    urls.set(this, String(url));
    if (ENV_LIST_URL_RE.test(String(url))) {
      this.addEventListener("load", () => {
        try {
          if (this.status >= 200 && this.status < 300) {
            hand(this.responseType === "json" ? this.response : JSON.parse(this.responseText));
          }
        } catch {
          /* not JSON */
        }
      });
    }
  } catch {
    /* never break the portal */
  }
  return (originalOpen as (...a: unknown[]) => void).call(this, method, url, ...rest);
} as typeof XMLHttpRequest.prototype.open;

const originalSetHeader = XMLHttpRequest.prototype.setRequestHeader;
XMLHttpRequest.prototype.setRequestHeader = function (this: XMLHttpRequest, name: string, value: string) {
  try {
    if (name.toLowerCase() === "authorization") remember(urls.get(this), value);
  } catch {
    /* never break the portal */
  }
  return originalSetHeader.call(this, name, value);
};

// ---------- asked by the extension: list the environments now ----------

async function listEnvironments(): Promise<void> {
  if (!flowAuth) {
    send({ type: "environments", source: "api", ok: false, reason: "not-signed-in-yet" });
    return;
  }
  const get = (path: string) => originalFetch.call(window, flowAuth!.origin + path, { headers: { Authorization: flowAuth!.header, Accept: "application/json" }, credentials: "omit" });
  try {
    let res = await get(ENV_LIST_PATH);
    // Older API versions may not take the permissions expansion: ask without it.
    if (res.status === 400) res = await get(ENV_LIST_PATH.replace(/&\$expand=[^&]*/, ""));
    if (!res.ok) {
      send({ type: "environments", source: "api", ok: false, reason: `http-${res.status}` });
      return;
    }
    send({ type: "environments", source: "api", ok: true, json: await res.json() });
  } catch {
    send({ type: "environments", source: "api", ok: false, reason: "network" });
  }
}

channel.port1.onmessage = (e: MessageEvent) => {
  if (e.data?.type === "list-environments") void listEnvironments();
};
