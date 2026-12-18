// Runs in the page (main world) on the maker portals, from document start.
// Watches the portal's own environment-list responses and hands them to the
// isolated content script (content/designer.ts), which stores them. It reads
// response bodies only for that one kind of call and never touches tokens.
//
// The hand-over uses a private MessagePort, posted once now, at document start, before
// the portal's own scripts run; the isolated script listens only to that port.
import { ENV_LIST_URL_RE } from "../shared/env-list";

const channel = new MessageChannel();
window.postMessage({ type: "powerbench:port" }, location.origin, [channel.port2]);

function hand(json: unknown): void {
  // Raw JSON; the isolated script parses and checks it.
  if (json && typeof json === "object") channel.port1.postMessage(json);
}

const originalFetch = window.fetch;
window.fetch = async function (this: unknown, ...args: Parameters<typeof fetch>) {
  const res = await originalFetch.apply(this, args);
  try {
    if (ENV_LIST_URL_RE.test(res.url) && res.ok) res.clone().json().then(hand, () => undefined);
  } catch {
    /* never break the portal */
  }
  return res;
};

const originalOpen = XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
  try {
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
