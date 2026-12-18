import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { excelSteps } from "../src/shared/flow/excel-check";

const flow = {
  properties: {
    connectionReferences: {},
    definition: {
      actions: {
        Scope: {
          type: "Scope",
          actions: {
            Get_a_row: {
              metadata: { "01ABC": "/Shared Documents/Plan.xlsx", tableId: "{T}" },
              inputs: {
                parameters: { source: "sites/contoso.sharepoint.com,e4f7aa87-3484-4208-b91e-b126350ef04d,8b6d9e08-cb8b-4778-9d3c-30dd4c8650e3", drive: "b!x", file: "01ABC", table: "{T}" },
                host: { apiId: "/providers/Microsoft.PowerApps/apis/shared_excelonlinebusiness", connectionName: "shared_excelonlinebusiness-1" },
              },
            },
            Mail: { inputs: { host: { apiId: "/providers/Microsoft.PowerApps/apis/shared_office365" } } },
          },
        },
      },
    },
  },
};

test("excelSteps finds nested Excel steps with their file, table, path and connection key", () => {
  const s = excelSteps(JSON.stringify(flow));
  assert.equal(s.length, 1);
  assert.deepEqual(s[0], {
    name: "Get_a_row",
    host: "contoso.sharepoint.com",
    siteId: "e4f7aa87-3484-4208-b91e-b126350ef04d",
    webId: "8b6d9e08-cb8b-4778-9d3c-30dd4c8650e3",
    drive: "b!x",
    file: "01ABC",
    table: "{T}",
    path: "/Shared Documents/Plan.xlsx",
    connectionKey: "shared_excelonlinebusiness-1",
  });
});

test("excelSteps on the real export", { skip: !process.env.REAL_FLOW }, () => {
  const s = excelSteps(readFileSync(process.env.REAL_FLOW!, "utf8"));
  assert.equal(s.length, 1);
  assert.equal(s[0]!.name, "Get_a_row");
});
