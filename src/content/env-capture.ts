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

// ---------- asked by the extension: read or save one flow (My flows) ----------

// Only these calls are made for the extension: one flow, read or saved.
const FLOW_PATH_RE = /^\/providers\/Microsoft\.ProcessSimple\/environments\/[A-Za-z0-9._%-]+\/flows\/[0-9a-fA-F-]{36}\?api-version=[0-9-]+$/;

// And, read only: one connection (to say which account a step's connection signs in as, and its status).
const CONNECTION_PATH_RE = /^\/providers\/Microsoft\.PowerApps\/apis\/shared_[a-z0-9]+\/connections\/[A-Za-z0-9-]+\?api-version=[0-9-]+&\$filter=environment%20eq%20'[A-Za-z0-9-]+'$/;

async function flowCall(id: number, method: string, path: string, body: unknown): Promise<void> {
  const reply = (r: Record<string, unknown>) => send({ type: "flow-api-result", id, ...r });
  const allowed = (FLOW_PATH_RE.test(path) && (method === "GET" || method === "PATCH")) || (CONNECTION_PATH_RE.test(path) && method === "GET");
  if (!allowed) return reply({ ok: false, reason: "not-allowed" });
  if (!flowAuth) return reply({ ok: false, reason: "not-signed-in-yet" });
  try {
    const res = await originalFetch.call(window, flowAuth.origin + path, {
      method,
      headers: { Authorization: flowAuth.header, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      credentials: "omit",
    });
    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    reply({ ok: res.ok, status: res.status, json });
  } catch {
    reply({ ok: false, reason: "network" });
  }
}

channel.port1.onmessage = (e: MessageEvent) => {
  const d = e.data;
  if (d?.type === "list-environments") void listEnvironments();
  else if (d?.type === "flow-api" && typeof d.id === "number") void flowCall(d.id, String(d.method), String(d.path), d.body);
};
