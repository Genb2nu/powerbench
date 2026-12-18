import assert from "node:assert/strict";
import { test } from "node:test";
import { groupByConnector, readRefs, repoint } from "../src/shared/flow/connrefs";

const DV = "shared_commondataserviceforapps";
const op = (key: string) => ({ type: "OpenApiConnection", inputs: { host: { connectionName: key, operationId: "X", apiId: `/providers/Microsoft.PowerApps/apis/${DV}` } } });
const flow = {
  properties: {
    connectionReferences: {
      [DV]: { runtimeSource: "embedded", connection: { connectionReferenceLogicalName: "cr_dataverse_ana" }, api: { name: DV } },
      [`${DV}_1`]: { runtimeSource: "embedded", connection: { connectionReferenceLogicalName: "cr_dataverse_ben" }, api: { name: DV } },
      shared_office365: { runtimeSource: "embedded", connection: { connectionReferenceLogicalName: "cr_outlook" }, api: { name: "shared_office365" } },
    },
    definition: {
      triggers: { When_added: { type: "OpenApiConnectionWebhook", inputs: { host: { connectionName: DV } } } },
      actions: {
        A: op(DV),
        Scope: { type: "Scope", actions: { B: op(`${DV}_1`), C: op(`${DV}_1`) } },
        Legacy: { type: "ApiConnection", inputs: { host: { connection: { name: `@parameters('$connections')['${DV}_1']['connectionId']` } } } },
        Mail: op("shared_office365"),
      },
    },
  },
  schemaVersion: "1.0.0.0",
};
const json = JSON.stringify(flow);

test("readRefs counts uses, including legacy ApiConnection steps", () => {
  assert.deepEqual(readRefs(json), [
    { key: DV, logicalName: "cr_dataverse_ana", apiName: DV, uses: 2 },
    { key: `${DV}_1`, logicalName: "cr_dataverse_ben", apiName: DV, uses: 3 },
    { key: "shared_office365", logicalName: "cr_outlook", apiName: "shared_office365", uses: 1 },
  ]);
});

test("groups flag the connector with two references as duplicate", () => {
  const g = groupByConnector(readRefs(json));
  assert.deepEqual(g.map((x) => [x.apiName, x.duplicate, x.refs.length]), [[DV, true, 2], ["shared_office365", false, 1]]);
});

test("repoint to a new reference keeps the first key and moves the rest", () => {
  const r = repoint(json, DV, "cr_dataverse_svc");
  assert.equal(r.targetKey, DV);
  assert.equal(r.moved, 3);
  assert.deepEqual(r.removed, [`${DV}_1`]);
  const out = JSON.parse(r.json);
  assert.deepEqual(Object.keys(out.properties.connectionReferences), [DV, "shared_office365"]);
  assert.equal(out.properties.connectionReferences[DV].connection.connectionReferenceLogicalName, "cr_dataverse_svc");
  assert.equal(out.properties.definition.actions.Scope.actions.B.inputs.host.connectionName, DV);
  assert.equal(out.properties.definition.actions.Legacy.inputs.host.connection.name, `@parameters('$connections')['${DV}']['connectionId']`);
  assert.equal(out.properties.definition.actions.Mail.inputs.host.connectionName, "shared_office365");
  assert.deepEqual(readRefs(r.json).find((x) => x.key === DV)!.uses, 5);
});

test("repoint to a reference the flow already uses reuses that key", () => {
  const r = repoint(json, DV, "cr_dataverse_ben");
  assert.equal(r.targetKey, `${DV}_1`);
  assert.equal(r.moved, 2);
  assert.deepEqual(r.removed, [DV]);
  assert.equal(JSON.parse(r.json).properties.definition.triggers.When_added.inputs.host.connectionName, `${DV}_1`);
});

test("repointing a single reference just changes where it points", () => {
  const r = repoint(json, "shared_office365", "cr_outlook_svc");
  assert.equal(r.moved, 0);
  assert.deepEqual(r.removed, []);
  assert.equal(JSON.parse(r.json).properties.connectionReferences.shared_office365.connection.connectionReferenceLogicalName, "cr_outlook_svc");
});

// Eugene's case: one reference listed under two keys ("…" and "…-1"), 8 steps and 1 step.
const XD = "xdigital_Awards_Connector_MicrosoftDataverse";
const sameRef = JSON.stringify({
  properties: {
    connectionReferences: {
      [DV]: { runtimeSource: "embedded", connection: { connectionReferenceLogicalName: XD }, api: { name: DV } },
      [`${DV}-1`]: { runtimeSource: "embedded", connection: { connectionReferenceLogicalName: XD }, api: { name: DV } },
    },
    definition: {
      triggers: { T: { type: "OpenApiConnectionWebhook", inputs: { host: { connectionName: DV } } } },
      actions: { A: op(DV), B: op(DV), C: op(DV), D: op(DV), E: op(DV), F: op(DV), G: op(DV), H: op(`${DV}-1`) },
    },
  },
});

test("one reference under two keys is not a duplicate", () => {
  const [g] = groupByConnector(readRefs(sameRef));
  assert.equal(g!.duplicate, false);
  assert.equal(g!.splitKeys, true);
  assert.deepEqual(g!.references, [{ logicalName: XD, keys: [DV, `${DV}-1`], uses: 9 }]);
});

test("tidying keys of the same reference changes no step's reference", () => {
  const r = repoint(sameRef, DV, XD);
  assert.equal(r.changed, 0);
  assert.equal(r.moved, 1);
  assert.deepEqual(r.removed, [`${DV}-1`]);
});

test("repointing to another reference counts every step that changes", () => {
  const r = repoint(sameRef, DV, "new_sharedcommondataserviceforapps_a4103");
  assert.equal(r.changed, 9);
  assert.deepEqual(r.from, [XD]);
  const d = repoint(json, DV, "cr_dataverse_svc");
  assert.equal(d.changed, 5);
  assert.deepEqual(d.from.sort(), ["cr_dataverse_ana", "cr_dataverse_ben"]);
});
