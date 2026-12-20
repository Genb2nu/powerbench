// Keeping the editor and the Power Automate designer in step.
//
// Two directions, both deliberately simple:
//
//  - Designer to editor: the editor re-reads the flow's modified time and notices when
//    the flow changed somewhere else. Watching the server beats watching the designer's
//    own requests: the designer validates through POSTs that carry the flow ID too (so
//    sniffing them gives false alarms), it saves through a different host depending on
//    whether the flow is in a solution, and a change made in another tab, by another
//    person, or by Powerbench itself elsewhere is just as worth knowing about.
//
//  - Editor to designer: after Powerbench saves, the designer is showing the old version.
//    It cannot be patched in place from outside, so Powerbench offers to reload its tab.

import { dvGet } from "../dataverse/client";
import { isPowerAutomateHost } from "../page";
import { flowApi, flowPath, type ApiFlow } from "./flowapi";
import type { LoadedFlow } from "./load";

/** How often the editor asks whether the flow changed elsewhere. */
export const WATCH_INTERVAL_MS = 30_000;

/**
 * Whether the flow changed outside this editor. An unknown server time (the read failed,
 * or the service didn't give one) is never treated as a change: a warning the user can't
 * act on is worse than none.
 */
export function changedOutside(serverModifiedOn: string, knownModifiedOn: string): boolean {
  if (!serverModifiedOn || !knownModifiedOn) return false;
  return serverModifiedOn !== knownModifiedOn;
}

/** The flow's modified time as the service has it now, through whichever route loaded it. */
export async function readModifiedOn(flow: LoadedFlow, orgUrl: string | undefined): Promise<string> {
  if (flow.source === "dataverse") {
    if (!orgUrl) return "";
    const row = await dvGet<{ modifiedon: string }>(orgUrl, `workflows(${flow.workflowId})?$select=modifiedon`);
    return row.modifiedon ?? "";
  }
  const f = await flowApi<ApiFlow>(flow.environmentId!, "GET", flowPath(flow.environmentId!, flow.workflowId));
  return f.properties?.lastModifiedTime ?? "";
}

/** A Power Automate tab showing this flow's designer (not its details or run history). */
export function isDesignerUrlFor(url: string | undefined, flowId: string): boolean {
  if (!url || !flowId) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (!isPowerAutomateHost(u.hostname)) return false;
  if (!u.pathname.toLowerCase().includes(flowId.toLowerCase())) return false;
  // The designer is the flow page itself; these other pages don't show the definition.
  return !/\/(details|runs|analytics|owners|connections|associatedApps)(\/|$)/i.test(u.pathname);
}

/** Reloads every designer tab showing this flow. Returns how many were told to. */
export async function reloadDesignerTabs(flowId: string): Promise<number> {
  if (typeof chrome === "undefined" || !chrome.tabs) return 0;
  const tabs = await chrome.tabs.query({});
  let told = 0;
  for (const tab of tabs) {
    if (tab.id === undefined || !isDesignerUrlFor(tab.url, flowId)) continue;
    const ok = await chrome.tabs
      .sendMessage(tab.id, { type: "powerbench:reload-page" })
      .then(() => true, () => false);
    if (ok) told++;
  }
  return told;
}

/** Whether any tab is showing this flow's designer. */
export async function hasDesignerTab(flowId: string): Promise<boolean> {
  if (typeof chrome === "undefined" || !chrome.tabs) return false;
  const tabs = await chrome.tabs.query({});
  return tabs.some((t) => isDesignerUrlFor(t.url, flowId));
}

export type Watcher = { stop(): void };

/**
 * Asks every WATCH_INTERVAL_MS, and whenever the page is shown again, whether the flow
 * changed elsewhere; calls `onChange` once per new modified time. Reads are skipped while
 * the document is hidden, so a panel left open in the background costs nothing.
 */
export function watchForOutsideChanges(
  read: () => Promise<string>,
  known: () => string,
  onChange: (serverModifiedOn: string) => void,
): Watcher {
  let stopped = false;
  let checking = false;
  let told = "";

  const check = async () => {
    if (stopped || checking) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    checking = true;
    try {
      const at = await read();
      if (stopped) return;
      if (changedOutside(at, known()) && at !== told) {
        told = at;
        onChange(at);
      }
    } catch {
      // Offline, signed out, or the flow is gone: the next check can say so instead.
    } finally {
      checking = false;
    }
  };

  const timer = setInterval(() => void check(), WATCH_INTERVAL_MS);
  const onVisible = () => void check();
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
  if (typeof window !== "undefined") window.addEventListener("focus", onVisible);

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
      if (typeof window !== "undefined") window.removeEventListener("focus", onVisible);
    },
  };
}
