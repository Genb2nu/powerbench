// My flows (flows outside a solution) through the Power Automate service API
// (api.flow.microsoft.com). Microsoft documents that API as not supported for direct
// use, so this can stop working without notice; solution flows keep using Dataverse.
//
// Calls run inside an open Power Automate tab (content/env-capture.ts), with the sign-in
// the portal already uses. Powerbench never holds that sign-in itself.

import { isPowerAutomateHost } from "../page";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const API_VERSION = "2016-11-01";
export const UNSUPPORTED_NOTE =
  "My flows are read and saved through Power Automate's own service API, which Microsoft doesn't support for direct use. It can change or stop working without notice.";

export class FlowApiUnavailable extends Error {}

export class FlowApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const REASONS: Record<string, string> = {
  "no-tab": "Open this flow in Power Automate in a tab: Powerbench reads My flows through that tab.",
  "not-signed-in-yet": "Power Automate is still signing in on its tab. Wait a few seconds and try again.",
  "not-ready": "Reload the Power Automate tab once (it was opened before Powerbench was installed or updated), then try again.",
  timeout: "Power Automate didn't answer in time. Try again.",
  network: "Couldn't reach the Power Automate service.",
  "not-allowed": "That Power Automate call isn't allowed.",
};

export const flowPath = (environmentId: string, flowId: string) =>
  `/providers/Microsoft.ProcessSimple/environments/${encodeURIComponent(environmentId)}/flows/${flowId}?api-version=${API_VERSION}`;

type Reply = { ok: boolean; status?: number; json?: unknown; reason?: string };

/** Sends one Flow API call through an open Power Automate tab, preferring one on the same environment. */
export async function flowApi<T>(environmentId: string, method: "GET" | "PATCH", path: string, body?: unknown): Promise<T> {
  const tabs = (await chrome.tabs.query({})).filter((t) => {
    try {
      return t.id !== undefined && !!t.url && isPowerAutomateHost(new URL(t.url).hostname);
    } catch {
      return false;
    }
  });
  tabs.sort((a, b) => Number(b.url!.includes(environmentId)) - Number(a.url!.includes(environmentId)));
  let reason = "no-tab";
  for (const tab of tabs) {
    const r = (await chrome.tabs
      .sendMessage(tab.id!, { type: "powerbench:flow-api", method, path, body })
      .catch(() => ({ ok: false, reason: "not-ready" }))) as Reply | undefined;
    if (!r) continue;
    if (r.status !== undefined) {
      if (r.status >= 200 && r.status < 300) return r.json as T;
      const msg = (r.json as Json | undefined)?.error?.message as string | undefined;
      throw new FlowApiError(
        r.status === 404
          ? "Power Automate can't find this flow for your account."
          : r.status === 403
            ? "Power Automate says your account can't do this on this flow."
            : `Power Automate returned ${r.status}${msg ? `: ${msg}` : "."}`,
        r.status,
      );
    }
    reason = r.reason ?? reason;
  }
  throw new FlowApiUnavailable(REASONS[reason] ?? `Couldn't reach Power Automate (${reason}).`);
}

// ---------- the flow as the API returns it ----------

export type ApiFlow = {
  name: string;
  properties: {
    displayName: string;
    state?: string; // Started, Stopped, Suspended
    lastModifiedTime?: string;
    definition?: Json;
    connectionReferences?: Json;
  };
};

export const API_STATE: Record<string, number> = { stopped: 0, started: 1, suspended: 2 };

/** What the editor shows for a My flows flow: the same shape as a solution flow, minus schemaVersion. */
export function editorJson(flow: ApiFlow): string {
  return JSON.stringify({ properties: { connectionReferences: flow.properties.connectionReferences ?? {}, definition: flow.properties.definition ?? {} } }, null, 2);
}

/** The PATCH body that writes the editor's JSON back. */
export function patchBody(json: string): Json {
  const cd = JSON.parse(json) as Json;
  if (!cd.properties?.definition) throw new Error('The JSON needs "properties.definition".');
  return { properties: { definition: cd.properties.definition, connectionReferences: cd.properties.connectionReferences ?? {} } };
}

/** "/providers/Microsoft.PowerApps/apis/shared_office365" -> "shared_office365". */
function apiNameOf(key: string, ref: Json): string {
  const id = typeof ref?.id === "string" ? ref.id : typeof ref?.apiId === "string" ? ref.apiId : "";
  const fromId = /\/apis\/([^/]+)$/i.exec(id)?.[1];
  return fromId ?? (typeof ref?.apiName === "string" ? ref.apiName : key.replace(/[_-]\d+$/, ""));
}

/**
 * A My flows flow in solution-flow form, for copying into a Dataverse environment:
 * each connection becomes a connection reference slot (filled in by the copy's mapping).
 */
export function toSolutionFormat(json: string): string {
  const cd = JSON.parse(json) as Json;
  const refs = (cd.properties?.connectionReferences ?? {}) as Json;
  const out: Json = {};
  for (const [key, ref] of Object.entries(refs)) {
    out[key] = { runtimeSource: "embedded", connection: { connectionReferenceLogicalName: "" }, api: { name: apiNameOf(key, ref) } };
  }
  return JSON.stringify({ properties: { connectionReferences: out, definition: cd.properties?.definition ?? {} }, schemaVersion: "1.0.0.0" }, null, 2);
}
