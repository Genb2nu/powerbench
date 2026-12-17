import assert from "node:assert/strict";
import { test } from "node:test";
import { validateFlowJson } from "../src/shared/flow/validate";

const good = {
  properties: {
    connectionReferences: { shared_office365: { connection: { connectionReferenceLogicalName: "cr_outlook" } } },
    definition: {
      triggers: { manual: { type: "Request", kind: "Button" } },
      actions: {
        Compose: { type: "Compose", inputs: "x" },
        Send: { type: "OpenApiConnection", runAfter: { Compose: ["Succeeded"] }, inputs: { host: { connectionName: "shared_office365", operationId: "SendEmailV2" } } },
      },
    },
  },
  schemaVersion: "1.0.0.0",
};
const msgs = (v: unknown) => validateFlowJson(typeof v === "string" ? v : JSON.stringify(v, null, 2)).map((p) => `${p.severity}: ${p.message}`);
const clone = () => JSON.parse(JSON.stringify(good));

test("a valid flow has no problems", () => assert.deepEqual(msgs(good), []));

test("broken JSON is reported with its position", () => {
  const p = validateFlowJson('{ "properties": { "definition": } }');
  assert.equal(p[0]!.severity, "error");
  assert.match(p[0]!.message, /JSON error/);
  assert.ok(p[0]!.offset > 0);
});

test("a bare definition (not clientdata) is caught", () => {
  assert.match(msgs(good.properties.definition)[0]!, /properties/);
});

test("unknown connection names are caught", () => {
  const f = clone();
  f.properties.definition.actions.Send.inputs.host.connectionName = "shared_sharepointonline";
  assert.deepEqual(msgs(f), ['error: Connection "shared_sharepointonline" is used here but missing from properties.connectionReferences.']);
});

test("runAfter pointing at a missing action is caught", () => {
  const f = clone();
  f.properties.definition.actions.Send.runAfter = { Compose_2: ["Succeeded"] };
  assert.deepEqual(msgs(f), ['error: runAfter points at "Compose_2", which isn\'t an action at this level.']);
});

test("trigger count and schemaVersion", () => {
  const none = clone();
  none.properties.definition.triggers = {};
  assert.ok(msgs(none).some((m) => m.includes("exactly one trigger")));
  const two = clone();
  two.properties.definition.triggers.other = { type: "Recurrence" };
  assert.ok(msgs(two).some((m) => m.includes("only have one trigger")));
  const noSchema = clone();
  delete noSchema.schemaVersion;
  assert.deepEqual(msgs(noSchema), ['warning: "schemaVersion" is missing; Power Automate expects "1.0.0.0".']);
});
