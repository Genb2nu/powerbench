// A small "which environment am I in" pill, filled in once the name is looked up.

import { describeEnvironment, environmentText, type EnvironmentLabel } from "./env-list";
import { isPowerAutomateHost } from "./page";

export function envPill(environmentId?: string, orgUrl?: string): HTMLElement {
  const pill = document.createElement("span");
  pill.className = "fe-pill fe-env";
  pill.textContent = "Environment…";
  const show = (l: EnvironmentLabel) => {
    pill.textContent = environmentText(l);
    pill.title = [l.name ? `Environment: ${l.name}` : "", l.host ?? "", l.environmentId ? `ID ${l.environmentId}` : ""].filter(Boolean).join("\n");
  };
  void describeEnvironment(environmentId, orgUrl).then(async (l) => {
    show(l);
    if (l.name || !(await askPortalForEnvironments())) return;
    show(await describeEnvironment(environmentId, orgUrl));
  });
  return pill;
}

let asked: Promise<boolean> | undefined;

/** Name not known yet: ask an open Power Automate tab to list the account's environments (once). */
function askPortalForEnvironments(): Promise<boolean> {
  asked ??= (async () => {
    if (typeof chrome === "undefined" || !chrome.tabs) return false;
    const tabs = (await chrome.tabs.query({})).filter((t) => {
      try {
        return t.id !== undefined && !!t.url && isPowerAutomateHost(new URL(t.url).hostname);
      } catch {
        return false;
      }
    });
    for (const tab of tabs) {
      const r = (await chrome.tabs.sendMessage(tab.id!, { type: "powerbench:list-environments" }).catch(() => null)) as { ok?: boolean } | null;
      if (r?.ok) return true;
    }
    return false;
  })();
  return asked;
}
