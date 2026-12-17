import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConnectionReference } from "../src/shared/dataverse/client";
import { readRefs } from "../src/shared/flow/connrefs";
import { autoMap, findSourceValues, retarget } from "../src/shared/flow/copy";

const DV = "shared_commondataserviceforapps";
const flow = {
  properties: {
    connectionReferences: {
      [DV]: { connection: { connectionReferenceLogicalName: "cr_dataverse_dev" }, api: { name: DV } },
      shared_office365: { connection: { connectionReferenceLogicalName: "cr_outlook" }, api: { name: "shared_office365" } },
      shared_sharepointonline: { connection: { connectionReferenceLogicalName: "cr_sp" }, api: { name: "shared_sharepointonline" } },
    },
    definition: {
      triggers: { manual: { type: "Request" } },
      actions: {
        Get: { type: "OpenApiConnection", inputs: { host: { connectionName: "shared_sharepointonline" }, parameters: { dataset: "https://contoso.sharepoint.com/sites/Finance-Dev", id: "3fa85f64-5717-4562-b3fc-2c963f66afa6" } } },
        Http: { type: "Http", inputs: { uri: "https://contosodev.crm5.dynamics.com/api/data/v9.2/accounts" } },
        Child: { type: "Workflow", inputs: { host: { workflowReferenceName: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" } } },
        Expr: { type: "Compose", inputs: "@triggerBody()?['3fa85f64-5717-4562-b3fc-2c963f66afa6']" },
      },
    },
  },
  schemaVersion: "1.0.0.0",
};
const json = JSON.stringify(flow);
const ref = (logicalName: string, owner = "", connectionId: string | null = "c"): ConnectionReference => ({ id: logicalName, logicalName, displayName: logicalName, connectorId: "", connectionId, owner });

test("autoMap prefers the same name, then a service account, then the first", () => {
  const target = new Map([
    [DV, [ref("cr_dataverse_ana"), ref("cr_dataverse_svc", "svc-automation")]],
    ["shared_office365", [ref("cr_outlook"), ref("cr_outlook_svc")]],
    ["shared_sharepointonline", [ref("cr_sp_uat", "", null)]],
  ]);
  assert.deepEqual(autoMap(readRefs(json), target), {
    [DV]: "cr_dataverse_svc",
    shared_office365: "cr_outlook",
    shared_sharepointonline: "cr_sp_uat",
  });
});

test("autoMap leaves a key out when the target has nothing for that connector", () => {
  assert.deepEqual(autoMap(readRefs(json), new Map([[DV, [ref("x")]]])), { [DV]: "x" });
});

test("retarget changes only the logical names", () => {
  const out = JSON.parse(retarget(json, { [DV]: "a", shared_office365: "b", shared_sharepointonline: "c" }));
  assert.equal(out.properties.connectionReferences[DV].connection.connectionReferenceLogicalName, "a");
  assert.deepEqual(out.properties.definition, flow.properties.definition);
  assert.throws(() => retarget(json, { [DV]: "a" }), /No target connection reference/);
});

test("findSourceValues flags the org address, SharePoint sites, fixed IDs and child flows", () => {
  const w = findSourceValues(json, "https://contosodev.crm5.dynamics.com").map((x) => x.text);
  assert.ok(w.some((t) => t.startsWith("SharePoint address: https://contoso.sharepoint.com/sites/Finance-Dev")));
  assert.ok(w.some((t) => t.startsWith("Fixed ID 3fa85f64")));
  assert.ok(w.some((t) => t.includes("contosodev.crm5.dynamics.com")));
  assert.ok(w.some((t) => t.startsWith("Calls a child flow")));
  // Expressions are left alone.
  assert.equal(w.filter((t) => t.startsWith("Fixed ID")).length, 2); // id param + child flow reference, not the expression
});
