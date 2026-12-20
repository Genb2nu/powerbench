import assert from "node:assert/strict";
import { test } from "node:test";
import { cellText, recordColumns, recordsUrl, tablesInSolution, toTables } from "../src/shared/dataverse/client";

const defs = [
  { MetadataId: "AAAA0000-0000-0000-0000-000000000001", LogicalName: "fin_invoice", EntitySetName: "fin_invoices", PrimaryIdAttribute: "fin_invoiceid", PrimaryNameAttribute: "fin_name", DisplayName: { UserLocalizedLabel: { Label: "Invoice" } } },
  { MetadataId: "aaaa0000-0000-0000-0000-000000000002", LogicalName: "account", EntitySetName: "accounts", PrimaryIdAttribute: "accountid", PrimaryNameAttribute: "name", DisplayName: { UserLocalizedLabel: { Label: "Account" } } },
  { MetadataId: "aaaa0000-0000-0000-0000-000000000003", LogicalName: "nosetintersect", EntitySetName: null, PrimaryIdAttribute: "x", PrimaryNameAttribute: null },
  { MetadataId: "aaaa0000-0000-0000-0000-000000000004", LogicalName: "fin_log", EntitySetName: "fin_logs", PrimaryIdAttribute: "fin_logid", PrimaryNameAttribute: null, DisplayName: { UserLocalizedLabel: null } },
];

test("toTables drops tables without an entity set and sorts by display name", () => {
  const t = toTables(defs);
  assert.deepEqual(t.map((x) => x.displayName), ["Account", "fin_log", "Invoice"]);
  assert.equal(t[2]!.metadataId, "aaaa0000-0000-0000-0000-000000000001");
});

test("tablesInSolution matches solution component object ids, ignoring case", () => {
  const t = tablesInSolution(toTables(defs), ["AAAA0000-0000-0000-0000-000000000001"]);
  assert.deepEqual(t.map((x) => x.logicalName), ["fin_invoice"]);
});

test("recordsUrl selects the primary name and modifiedon", () => {
  const [account, log] = toTables(defs);
  assert.equal(recordsUrl("https://o.crm.dynamics.com", account!), "https://o.crm.dynamics.com/api/data/v9.2/accounts?$select=name,modifiedon&$top=50");
  assert.equal(recordsUrl("https://o.crm.dynamics.com", log!, 10), "https://o.crm.dynamics.com/api/data/v9.2/fin_logs?$select=modifiedon&$top=10");
});

test("record columns skip annotations; cells prefer formatted values", () => {
  const rows = [{ "@odata.etag": "x", name: "A", statuscode: 1, "statuscode@OData.Community.Display.V1.FormattedValue": "Active", obj: { a: 1 }, empty: null }];
  assert.deepEqual(recordColumns(rows), ["name", "statuscode", "obj", "empty"]);
  assert.equal(cellText(rows[0]!, "statuscode"), "Active");
  assert.equal(cellText(rows[0]!, "obj"), '{"a":1}');
  assert.equal(cellText(rows[0]!, "empty"), "");
});

import { signInPage } from "../src/shared/dataverse/signin";
test("sign-in opens the environment's root, never an API address", () => {
  assert.equal(signInPage("https://org2676c13f.crm5.dynamics.com/api/data/v9.2/WhoAmI"), "https://org2676c13f.crm5.dynamics.com/");
  assert.equal(signInPage("https://contoso.sharepoint.com/_api/web?$select=Title"), "https://contoso.sharepoint.com/");
});
