// Copying a solution flow to another environment: map each connection reference to one
// in the target, warn about values tied to the source, then create or update the flow
// there through Dataverse (the documented route). New copies start turned off.

import { dvAction, dvCreate, dvGet, dvUpdate, type ConnectionReference } from "../dataverse/client";
import { readRefs, type FlowRef } from "./connrefs";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** key in connectionReferences -> target connection reference logical name */
export type RefMapping = Record<string, string>;

/**
 * Picks a target reference for each flow key: the same logical name if the target has it,
 * else a service account's reference, else the first one for that connector.
 */
export function autoMap(refs: FlowRef[], targetByApi: Map<string, ConnectionReference[]>): RefMapping {
  const out: RefMapping = {};
  for (const r of refs) {
    const list = targetByApi.get(r.apiName) ?? [];
    const same = list.find((t) => t.logicalName === r.logicalName);
    const svc = list.find((t) => /\bsvc|service/i.test(`${t.logicalName} ${t.displayName} ${t.owner}`) && t.connectionId);
    const pick = same ?? svc ?? list[0];
    if (pick) out[r.key] = pick.logicalName;
  }
  return out;
}

/** The flow JSON with each key pointing at its mapped target reference. */
export function retarget(json: string, mapping: RefMapping): string {
  const cd = JSON.parse(json) as Json;
  const refs = (cd.properties?.connectionReferences ?? {}) as Json;
  for (const [key, ref] of Object.entries(refs)) {
    const target = mapping[key];
    if (!target) throw new Error(`No target connection reference chosen for ${key}.`);
    (ref as Json).connection = { ...((ref as Json).connection ?? {}), connectionReferenceLogicalName: target };
  }
  return JSON.stringify(cd);
}

export type Warning = { text: string; where: string };

const GUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;

/**
 * Values in the definition that usually point at the source environment:
 * its Dataverse address, SharePoint sites, fixed record or flow IDs, and child flows.
 */
export function findSourceValues(json: string, sourceOrgUrl?: string): Warning[] {
  const cd = JSON.parse(json) as Json;
  const host = sourceOrgUrl ? new URL(sourceOrgUrl).hostname.toLowerCase() : null;
  const out: Warning[] = [];
  const seen = new Set<string>();
  const add = (text: string, where: string) => {
    const k = `${text}|${where}`;
    if (!seen.has(k) && out.length < 30) {
      seen.add(k);
      out.push({ text, where });
    }
  };
  const walk = (node: unknown, path: string[]) => {
    if (typeof node === "string") {
      const where = path.join(" › ");
      const lower = node.toLowerCase();
      if (host && lower.includes(host)) add(`Points at this environment's address (${host})`, where);
      else if (/https:\/\/[^/'"\s]+\.sharepoint\.com/i.test(node)) add(`SharePoint address: ${/https:\/\/[^/'"\s]+\.sharepoint\.com[^'"\s]*/i.exec(node)![0]}`, where);
      else if (!node.startsWith("@") && GUID.test(node) && !path.includes("connectionReferences")) add(`Fixed ID ${GUID.exec(node)![0]}`, where);
      return;
    }
    if (!node || typeof node !== "object") return;
    const obj = node as Json;
    if (obj.type === "Workflow") add("Calls a child flow; the copy will still call the source environment's child flow ID", path.join(" › "));
    for (const [k, v] of Object.entries(obj)) walk(v, [...path, k]);
  };
  walk(cd.properties?.definition?.triggers, ["triggers"]);
  walk(cd.properties?.definition?.actions, ["actions"]);
  return out;
}

export type ExistingFlow = { workflowid: string; name: string; statecode: number; modifiedon: string; clientdata?: string | null };

export async function findFlowsByName(orgUrl: string, name: string): Promise<ExistingFlow[]> {
  const n = name.replace(/'/g, "''");
  const res = await dvGet<{ value: ExistingFlow[] }>(
    orgUrl,
    `workflows?$select=workflowid,name,statecode,modifiedon&$filter=category eq 5 and type eq 1 and name eq '${encodeURIComponent(n)}'`,
  );
  return res.value;
}

export type CopyPlan = {
  targetOrgUrl: string;
  name: string;
  json: string; // retargeted clientdata (compact)
  /** Update this flow instead of creating one. */
  updateId?: string;
  /** Unique name of an unmanaged solution to add a new flow to. */
  solutionUniqueName?: string;
};

/** Creates or updates the flow in the target. Returns the target workflowid. */
export async function copyFlow(plan: CopyPlan): Promise<string> {
  let id = plan.updateId;
  if (id) {
    await dvUpdate(plan.targetOrgUrl, `workflows(${id})`, { clientdata: plan.json });
  } else {
    const row = await dvCreate<{ workflowid: string }>(
      plan.targetOrgUrl,
      "workflows",
      { category: 5, type: 1, primaryentity: "none", name: plan.name, clientdata: plan.json },
      "workflowid",
    );
    id = row.workflowid;
  }
  if (plan.solutionUniqueName && !plan.updateId) {
    // Component type 29 = Workflow.
    await dvAction(plan.targetOrgUrl, "AddSolutionComponent", {
      ComponentId: id,
      ComponentType: 29,
      SolutionUniqueName: plan.solutionUniqueName,
      AddRequiredComponents: false,
    });
  }
  return id;
}

export { readRefs };
