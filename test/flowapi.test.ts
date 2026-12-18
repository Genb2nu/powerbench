import assert from "node:assert/strict";
import { test } from "node:test";
import { editorJson, flowPath, patchBody, toSolutionFormat } from "../src/shared/flow/flowapi";
import { readRefs } from "../src/shared/flow/connrefs";
import { validateFlowJson } from "../src/shared/flow/validate";

const apiFlow = {
  name: "7c1e2d3f-1111-2222-3333-44445555a90b",
  properties: {
    displayName: "Award Data Load",
    state: "Started",
    lastModifiedTime: "2026-12-18T01:00:00Z",
    connectionReferences: {
      shared_commondataserviceforapps: { connectionName: "shared-commondataser-123", source: "Embedded", id: "/providers/Microsoft.PowerApps/apis/shared_commondataserviceforapps", tier: "Premium" },
      shared_excelonlinebusiness: { connectionName: "shared-excelonlinebu-456", source: "Embedded", id: "/providers/Microsoft.PowerApps/apis/shared_excelonlinebusiness" },
    },
    definition: {
      $schema: "https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#",
      contentVersion: "1.0.0.0",
      triggers: { manual: { type: "Request", kind: "Button", inputs: {} } },
      actions: {
        List_rows: { type: "OpenApiConnection", inputs: { host: { connectionName: "shared_commondataserviceforapps", operationId: "ListRecords", apiId: "/providers/Microsoft.PowerApps/apis/shared_commondataserviceforapps" } } },
        Get_a_row: { type: "OpenApiConnection", runAfter: { List_rows: ["Succeeded"] }, inputs: { host: { connectionName: "shared_excelonlinebusiness", operationId: "GetItem", apiId: "/providers/Microsoft.PowerApps/apis/shared_excelonlinebusiness" } } },
      },
    },
  },
};

test("the editor shows a My flows flow like a solution flow, and the checks pass without schemaVersion", () => {
  const json = editorJson(apiFlow);
  assert.deepEqual(Object.keys(JSON.parse(json).properties), ["connectionReferences", "definition"]);
  assert.deepEqual(validateFlowJson(json, { myFlow: true }), []);
});

test("saving sends back the definition and connections only", () => {
  const body = patchBody(editorJson(apiFlow));
  assert.deepEqual(Object.keys(body.properties), ["definition", "connectionReferences"]);
  assert.equal(body.properties.connectionReferences.shared_excelonlinebusiness.connectionName, "shared-excelonlinebu-456");
  assert.throws(() => patchBody("{}"), /definition/);
});

test("copying turns each connection into a connection reference slot for the same connector", () => {
  const sol = toSolutionFormat(editorJson(apiFlow));
  assert.equal(JSON.parse(sol).schemaVersion, "1.0.0.0");
  assert.deepEqual(
    readRefs(sol).map((r) => [r.key, r.apiName, r.uses]),
    [
      ["shared_commondataserviceforapps", "shared_commondataserviceforapps", 1],
      ["shared_excelonlinebusiness", "shared_excelonlinebusiness", 1],
    ],
  );
});

test("flow paths are what the page script allows", () => {
  const p = flowPath("Default-1a2b3c4d-0000-0000-0000-000000000000", "7c1e2d3f-1111-2222-3333-44445555a90b");
  assert.match(p, /^\/providers\/Microsoft\.ProcessSimple\/environments\/[A-Za-z0-9._%-]+\/flows\/[0-9a-fA-F-]{36}\?api-version=[0-9-]+$/);
});
