// Loads a flow's full JSON. Solution flows come from Dataverse (workflow.clientdata),
// the documented route. "My flows" that aren't in Dataverse need the Flow API, which
// is not built yet.

import { DataverseError, dvGet } from "../dataverse/client";

export type LoadedFlow = {
  source: "dataverse";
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

export function prettyJson(raw: string): string {
  return JSON.stringify(JSON.parse(raw), null, 2);
}

export const STATE_LABEL: Record<number, string> = { 0: "Off", 1: "On", 2: "Suspended" };
