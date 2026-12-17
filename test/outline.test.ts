import assert from "node:assert/strict";
import { test } from "node:test";
import { buildOutline, flatten, itemAt, itemJson } from "../src/shared/flow/outline";
import { prettyJson } from "../src/shared/flow/load";

const clientdata = {
  properties: {
    connectionReferences: { shared_commondataserviceforapps: { connection: { connectionReferenceLogicalName: "cr_dataverse_svc" } } },
    definition: {
      $schema: "https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#",
      triggers: { When_a_row_is_added: { type: "OpenApiConnectionWebhook", inputs: {} } },
      actions: {
        Scope_Try: {
          type: "Scope",
          actions: {
            List_rows: { type: "OpenApiConnection", inputs: {} },
            Condition: {
              type: "If",
              expression: { equals: [1, 1] },
              actions: { Update_a_row: { type: "OpenApiConnection", inputs: { host: { operationId: "UpdateRecord" } } } },
              else: { actions: { Send_an_email: { type: "OpenApiConnection" } } },
            },
            Switch: {
              type: "Switch",
              cases: { Case_1: { case: "a", actions: { Compose_A: { type: "Compose" } } } },
              default: { actions: { Compose_D: { type: "Compose" } } },
            },
          },
        },
        Scope_Catch: { type: "Scope", actions: { Notify_admin: { type: "OpenApiConnection" } }, runAfter: { Scope_Try: ["Failed"] } },
      },
    },
  },
  schemaVersion: "1.0.0.0",
};
const text = prettyJson(JSON.stringify(clientdata));

test("outline lists triggers and nested actions, including If branches and Switch cases", () => {
  const rows = flatten(buildOutline(text)).map((r) => `${"  ".repeat(r.depth)}${r.item.name}`);
  assert.deepEqual(rows, [
    "When_a_row_is_added",
    "Scope_Try",
    "  List_rows",
    "  Condition",
    "    True",
    "      Update_a_row",
    "    False",
    "      Send_an_email",
    "  Switch",
    "    Case Case_1",
    "      Compose_A",
    "    Default",
    "      Compose_D",
    "Scope_Catch",
    "  Notify_admin",
  ]);
});

test("itemAt finds the innermost action at a cursor offset, skipping branch labels", () => {
  const outline = buildOutline(text);
  const at = text.indexOf("UpdateRecord");
  assert.equal(itemAt(outline, at)?.name, "Update_a_row");
  assert.equal(itemAt(outline, text.indexOf('"else"'))?.name, "Condition");
  assert.equal(itemAt(outline, text.indexOf("schemaVersion")), undefined);
});

test("itemJson copies one action as a pasteable object", () => {
  const outline = buildOutline(text);
  const update = flatten(outline).find((r) => r.item.name === "Update_a_row")!.item;
  assert.deepEqual(JSON.parse(itemJson(text, update)), {
    Update_a_row: { type: "OpenApiConnection", inputs: { host: { operationId: "UpdateRecord" } } },
  });
});

test("types are read from each action", () => {
  const outline = buildOutline(text);
  assert.equal(outline[0]!.type, "OpenApiConnectionWebhook");
  assert.equal(outline[1]!.type, "Scope");
});

test("a bare definition works too, and junk gives an empty outline", () => {
  assert.equal(buildOutline(JSON.stringify({ actions: { A: { type: "Compose" } } }))[0]!.name, "A");
  assert.deepEqual(buildOutline("not json"), []);
  assert.deepEqual(buildOutline("{}"), []);
});
