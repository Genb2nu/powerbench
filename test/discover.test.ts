import assert from "node:assert/strict";
import { test } from "node:test";
import { orgUrlFromRequests } from "../src/shared/discover";

test("finds the org from the portal's Web API calls, folding the .api alias", () => {
  const urls = [
    "https://make.preview.powerautomate.com/assets/app.js",
    "https://contoso.api.crm5.dynamics.com/api/data/v9.2/workflows(1)",
    "https://contoso.crm5.dynamics.com/api/data/v9.2/solutions",
    "https://globaldisco.crm.dynamics.com/api/discovery/v2.0/Instances",
    "not a url",
  ];
  assert.equal(orgUrlFromRequests(urls), "https://contoso.crm5.dynamics.com");
});

test("picks the org seen most often", () => {
  const urls = ["https://a.crm.dynamics.com/x", "https://b.crm.dynamics.com/x", "https://b.crm.dynamics.com/y"];
  assert.equal(orgUrlFromRequests(urls), "https://b.crm.dynamics.com");
});

test("nothing found", () => {
  assert.equal(orgUrlFromRequests(["https://make.powerautomate.com/", "https://evil.example/crm.dynamics.com"]), undefined);
});
