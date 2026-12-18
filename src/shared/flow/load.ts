// Loads a flow's full JSON. Solution flows come from Dataverse (workflow.clientdata),
// the documented route. "My flows" that aren't in Dataverse come from the Power Automate
// service API (see flowapi.ts), which Microsoft doesn't support for direct use.

import { DataverseError, dvGet, dvUpdate, SignInNeeded } from "../dataverse/client";
import { signInOnce } from "../dataverse/signin";
import { API_STATE, editorJson, flowApi, flowPath, patchBody, type ApiFlow } from "./flowapi";

export type LoadedFlow = {
  /** dataverse: a solution flow; flowapi: a My flows flow through the Power Automate API. */
  source: "dataverse" | "flowapi";
  environmentId?: string;
  workflowId: string;
  name: string;
  /** 0 Off (draft), 1 On, 2 Suspended. */
  state: number;
  modifiedOn: string;
  /** clientdata, pretty-printed: properties.connectionReferences, properties.definition, schemaVersion. */
  json: string;
};

type WorkflowRow = { workflowid: string; name: string; clientdata: string | null; statecode: number; modifiedon: string };

const SELECT = "$select=workflowid,name,clientdata,statecode,modifiedon";

export class FlowNotInDataverse extends Error {
  constructor() {
    super(
      "This flow isn't in Dataverse, so it is probably a My flows flow outside a solution. Support for those comes with the Flow API piece.",
    );
  }
}

export async function loadFlow(orgUrl: string, flowId: string): Promise<LoadedFlow> {
  let row: WorkflowRow | undefined;
  try {
    row = await dvGet<WorkflowRow>(orgUrl, `workflows(${flowId})?${SELECT}`);
  } catch (err) {
    if (!(err instanceof DataverseError && err.status === 404)) throw err;
    // The ID in the URL may be this installation's ID rather than the flow's.
    const res = await dvGet<{ value: WorkflowRow[] }>(orgUrl, `workflows?${SELECT}&$filter=workflowidunique eq ${flowId}`);
    row = res.value[0];
  }
  if (!row) throw new FlowNotInDataverse();
  if (!row.clientdata) throw new Error("Dataverse returned this flow without its definition (clientdata).");
  return {
    source: "dataverse",
    workflowId: row.workflowid,
    name: row.name,
    state: row.statecode,
    modifiedOn: row.modifiedon,
    json: prettyJson(row.clientdata),
  };
}

/** Where a flow is: its environment, and the Dataverse address when the environment has one. */
export type FlowPlace = { orgUrl?: string; environmentId: string; flowId: string };

/** Solution flows from Dataverse first; anything not there (My flows) from the Power Automate API. */
export async function openFlow(place: FlowPlace): Promise<LoadedFlow> {
  if (place.orgUrl) {
    const fromDataverse = async () => ({ ...(await loadFlow(place.orgUrl!, place.flowId)), environmentId: place.environmentId });
    try {
      return await fromDataverse();
    } catch (err) {
      if (err instanceof SignInNeeded) {
        // Not signed in to this environment's Dataverse address yet (Power Automate's own sign-in
        // doesn't cover it): sign in quietly once, else read the flow through Power Automate instead.
        if (typeof chrome !== "undefined" && chrome.tabs && (await signInOnce(`${new URL(place.orgUrl).origin}/api/data/v9.2/WhoAmI`).catch(() => false))) {
          try {
            return await fromDataverse();
          } catch (again) {
            if (!(again instanceof SignInNeeded || again instanceof FlowNotInDataverse)) throw again;
          }
        }
      } else if (!(err instanceof FlowNotInDataverse)) throw err;
    }
  }
  return loadMyFlow(place.environmentId, place.flowId);
}

export async function loadMyFlow(environmentId: string, flowId: string): Promise<LoadedFlow> {
  const f = await flowApi<ApiFlow>(environmentId, "GET", flowPath(environmentId, flowId));
  if (!f.properties?.definition) throw new Error("Power Automate returned this flow without its definition.");
  return {
    source: "flowapi",
    environmentId,
    workflowId: f.name ?? flowId,
    name: f.properties.displayName,
    state: API_STATE[(f.properties.state ?? "").toLowerCase()] ?? 0,
    modifiedOn: f.properties.lastModifiedTime ?? "",
    json: editorJson(f),
  };
}

/** Where earlier versions of this flow are kept on this computer. */
export const backupScope = (flow: LoadedFlow, orgUrl?: string) => (flow.source === "flowapi" ? `flowapi:${flow.environmentId}` : orgUrl!);

/** Saves through the route the flow was loaded from. Returns the new modified time. */
export async function saveLoadedFlow(flow: LoadedFlow, orgUrl: string | undefined, json: string, expectedModifiedOn: string, force = false): Promise<string> {
  if (flow.source === "dataverse") return saveFlow(orgUrl!, flow.workflowId, json, expectedModifiedOn, force);
  const env = flow.environmentId!;
  const path = flowPath(env, flow.workflowId);
  const body = patchBody(json);
  if (!force) {
    const now = await flowApi<ApiFlow>(env, "GET", path);
    const at = now.properties?.lastModifiedTime ?? "";
    if (at && expectedModifiedOn && at !== expectedModifiedOn) throw new SaveConflict(at);
  }
  const after = await flowApi<ApiFlow>(env, "PATCH", path, body);
  return after?.properties?.lastModifiedTime ?? new Date().toISOString();
}

export function prettyJson(raw: string): string {
  return JSON.stringify(JSON.parse(raw), null, 2);
}

export const STATE_LABEL: Record<number, string> = { 0: "Off", 1: "On", 2: "Suspended" };

export class SaveConflict extends Error {
  constructor(readonly modifiedOn: string) {
    super(
      "Someone changed this flow since you opened it (maybe in the designer). Reload to get their version, or save anyway to overwrite it.",
    );
  }
}

/**
 * Saves edited JSON back to the flow (PATCH workflow.clientdata, the documented route).
 * Refuses if the flow changed since `expectedModifiedOn`, unless `force` is set.
 * Returns the new modifiedon.
 */
export async function saveFlow(
  orgUrl: string,
  workflowId: string,
  json: string,
  expectedModifiedOn: string,
  force = false,
): Promise<string> {
  const clientdata = JSON.stringify(JSON.parse(json)); // compact, as Power Automate stores it
  if (!force) {
    const now = await dvGet<{ modifiedon: string }>(orgUrl, `workflows(${workflowId})?$select=modifiedon`);
    if (now.modifiedon !== expectedModifiedOn) throw new SaveConflict(now.modifiedon);
  }
  await dvUpdate(orgUrl, `workflows(${workflowId})`, { clientdata });
  const after = await dvGet<{ modifiedon: string }>(orgUrl, `workflows(${workflowId})?$select=modifiedon`);
  return after.modifiedon;
}
