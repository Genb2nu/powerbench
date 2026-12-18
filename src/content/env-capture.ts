// Runs in the page (main world) on the maker portals, from document start.
// Watches the portal's own environment-list responses and hands them to the
// isolated content script (content/designer.ts), which stores them. It reads
// response bodies only for that one kind of call and never touches tokens.
import { ENV_LIST_URL_RE, parseEnvironmentList } from "../shared/env-list";

const MESSAGE = "powerbench:environments";

function hand(json: unknown): void {
  const envs = parseEnvironmentList(json);
  if (envs.length) window.postMessage({ type: MESSAGE, envs }, location.origin);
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
