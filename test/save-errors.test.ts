import assert from "node:assert/strict";
import { test } from "node:test";
import { explainSaveError, stepsUsing } from "../src/shared/flow/save-errors";

const flow = JSON.stringify({
  properties: {
    connectionReferences: {
      shared_excelonlinebusiness: { id: "/providers/Microsoft.PowerApps/apis/shared_excelonlinebusiness", connectionReferenceLogicalName: "new_excel" },
      shared_commondataserviceforapps: { id: "/providers/Microsoft.PowerApps/apis/shared_commondataserviceforapps" },
    },
    definition: {
      triggers: { manual: { type: "Request" } },
      actions: {
        List_rows: { type: "OpenApiConnection", inputs: { host: { connectionName: "shared_commondataserviceforapps" } } },
        Scope: { type: "Scope", actions: { Get_a_row: { type: "OpenApiConnection", inputs: { host: { connectionName: "shared_excelonlinebusiness", operationId: "GetItem" } } } } },
      },
    },
  },
});

// As Eugene saw it (escaped JSON inside the message).
const raw =
  'Power Automate returned 400: Request to XRM API failed with error: \'Message: Flow client error returned with status code "BadRequest" and details "{\\"error\\":{\\"code\\":\\"InvalidOpenApiFlow\\",\\"message\\":\\"Flow save failed with code \'DynamicOperationRequestClientFailure\' and message \'The dynamic operation request to API \'excelonlinebusiness\' operation \'GetTable\' failed with status code \'NotFound\'. Graph API request failed. Error code is \'itemNotFound\'.';

test("finds the steps that use a connector, nested ones included", () => {
  assert.deepEqual(stepsUsing(flow, "excelonlinebusiness"), ["Get a row"]);
});

test("explains Excel's dynamic schema 404 on save, with the step", () => {
  const w = explainSaveError(new Error(raw), flow);
  assert.match(w.summary, /Excel Online \(Business\)/);
  assert.match(w.summary, /can't find the file or table/);
  assert.deepEqual(w.steps, ["Get a row"]);
  assert.match(w.todo!, /pick the file and table again/);
});
