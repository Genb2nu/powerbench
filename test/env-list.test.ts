import assert from "node:assert/strict";
import { test } from "node:test";
import { ENV_LIST_URL_RE, parseEnvironmentList } from "../src/shared/env-list";

test("matches environment list calls, not single environments", () => {
  assert.ok(ENV_LIST_URL_RE.test("https://api.flow.microsoft.com/providers/Microsoft.ProcessSimple/environments?api-version=2016-11-01"));
  assert.ok(ENV_LIST_URL_RE.test("https://api.bap.microsoft.com/providers/Microsoft.BusinessAppPlatform/environments?$expand=x"));
  assert.ok(!ENV_LIST_URL_RE.test("https://api.flow.microsoft.com/providers/Microsoft.ProcessSimple/environments/Default-1/flows?x"));
});

test("reads name, display name, sku and Dataverse address", () => {
  const envs = parseEnvironmentList({
    value: [
      { name: "e1", properties: { displayName: "HTX Dev", environmentSku: "Sandbox", linkedEnvironmentMetadata: { instanceUrl: "https://orgabc.crm5.dynamics.com/" } } },
      { name: "e2", properties: { displayName: "No DB", environmentSku: "Production" } },
      { properties: {} },
    ],
  });
  assert.deepEqual(envs, [
    { environmentId: "e1", displayName: "HTX Dev", orgUrl: "https://orgabc.crm5.dynamics.com", sku: "Sandbox" },
    { environmentId: "e2", displayName: "No DB", orgUrl: undefined, sku: "Production" },
  ]);
  assert.deepEqual(parseEnvironmentList({ nope: 1 }), []);
});
