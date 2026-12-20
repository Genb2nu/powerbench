import assert from "node:assert/strict";
import { test } from "node:test";
import { byOwner, parseAppConnections, parseAppTables, toCanvasApps, toFlowSummaries } from "../src/shared/dataverse/client";

const OWNER = "_ownerid_value@OData.Community.Display.V1.FormattedValue";
const OWNER_TYPE = "_ownerid_value@Microsoft.Dynamics.CRM.lookuplogicalname";

test("flow rows become summaries sorted by owner then name", () => {
  const rows = [
    { workflowid: "w2", workflowidunique: "u2", name: "Zebra", statecode: 1, modifiedon: "2026-01-02T00:00:00Z", [OWNER]: "Ann", [OWNER_TYPE]: "systemuser" },
    { workflowid: "w1", workflowidunique: "u1", name: "Apple", statecode: 0, modifiedon: "2026-01-01T00:00:00Z", [OWNER]: "Bob", [OWNER_TYPE]: "systemuser" },
    { workflowid: "w3", workflowidunique: "u3", name: "Beta", statecode: 1, modifiedon: "2026-01-03T00:00:00Z", [OWNER]: "Ann", [OWNER_TYPE]: "team" },
  ];
  const s = toFlowSummaries(rows);
  assert.deepEqual(s.map((f) => `${f.owner}/${f.name}`), ["Ann/Beta", "Ann/Zebra", "Bob/Apple"]);
  assert.equal(s[0]!.ownerType, "team");
  assert.equal(s[2]!.ownerType, "user");
});

test("a flow URL uses the unique id, not the row id", () => {
  // The id in a Power Automate URL is workflowidunique; workflows(<that>) 404s.
  const s = toFlowSummaries([{ workflowid: "row-id", workflowidunique: "url-id", name: "F", statecode: 1, modifiedon: "", [OWNER]: "Ann" }]);
  assert.equal(s[0]!.workflowId, "row-id");
  assert.equal(s[0]!.urlId, "url-id");
});

test("a flow with no unique id falls back to the row id", () => {
  const s = toFlowSummaries([{ workflowid: "row-id", workflowidunique: "", name: "F", statecode: 1, modifiedon: "" }]);
  assert.equal(s[0]!.urlId, "row-id");
  assert.equal(s[0]!.owner, "");
  assert.equal(s[0]!.ownerType, "");
});

test("byOwner groups, biggest owner first, and names the ownerless", () => {
  const s = toFlowSummaries([
    { workflowid: "a", workflowidunique: "a", name: "A", statecode: 1, modifiedon: "", [OWNER]: "Ann" },
    { workflowid: "b", workflowidunique: "b", name: "B", statecode: 1, modifiedon: "", [OWNER]: "Ann" },
    { workflowid: "c", workflowidunique: "c", name: "C", statecode: 1, modifiedon: "" },
  ]);
  const g = byOwner(s);
  assert.deepEqual(g.map((x) => [x.owner, x.flows.length]), [["Ann", 2], ["(no owner)", 1]]);
});

// The shape a real canvasapp row carries, taken from a live environment.
const CONNECTION_REFS = JSON.stringify({
  "128bbe9c-c982-4fa2-b74e-0f40a840404d": {
    id: "/providers/microsoft.powerapps/apis/shared_sharepointonline",
    displayName: "SharePoint",
    dataSources: ["Booking List_YD"],
    apiTier: "Standard",
    isCustomApiConnection: false,
    dataSets: {
      "https://simplifynext.sharepoint.com/PowerPlatformPractice": {
        dataSources: { "Booking List_YD": { tableName: "ccc75e4f-87fa-4147-92cf-d2ae2590b2ff" } },
      },
    },
  },
  other: { id: "/providers/microsoft.powerapps/apis/shared_office365", displayName: "Office 365 Outlook", dataSources: [], apiTier: "Standard" },
});

const DATABASE_REFS = JSON.stringify({
  "default.cds": {
    databaseDetails: { referenceType: "Environment" },
    dataSources: {
      "Sol Requests": { entitySetName: "sn_solrequestitemses", logicalName: "sn_solrequestitems" },
      "Sol Request Statuses": { entitySetName: "sn_statuses", logicalName: "sn_status" },
    },
  },
});

test("app connections are read, sorted, with their sites and lists", () => {
  const c = parseAppConnections(CONNECTION_REFS);
  assert.deepEqual(c.map((x) => x.displayName), ["Office 365 Outlook", "SharePoint"]);
  const sp = c.find((x) => x.connector === "shared_sharepointonline")!;
  assert.deepEqual(sp.dataSources, ["Booking List_YD"]);
  assert.deepEqual(sp.sets, [{ set: "https://simplifynext.sharepoint.com/PowerPlatformPractice", dataSources: ["Booking List_YD"] }]);
  assert.equal(sp.tier, "Standard");
  assert.equal(sp.custom, false);
});

test("app Dataverse tables keep both names", () => {
  const t = parseAppTables(DATABASE_REFS);
  assert.deepEqual(t, [
    { name: "Sol Request Statuses", logicalName: "sn_status", entitySetName: "sn_statuses" },
    { name: "Sol Requests", logicalName: "sn_solrequestitems", entitySetName: "sn_solrequestitemses" },
  ]);
});

test("apps with no or broken references are not an error", () => {
  assert.deepEqual(parseAppConnections(null), []);
  assert.deepEqual(parseAppTables(null), []);
  assert.deepEqual(parseAppConnections("{}"), []);
  assert.deepEqual(parseAppConnections("not json"), []);
  assert.deepEqual(parseAppTables("not json"), []);
  // A reference that is not an object must not take the whole app down.
  assert.deepEqual(parseAppConnections(JSON.stringify({ a: null, b: "x" })), []);
});

test("canvas app rows become apps sorted by display name", () => {
  const apps = toCanvasApps([
    { canvasappid: "2", name: "n2", displayname: "Zoo", connectionreferences: CONNECTION_REFS, databasereferences: null, lastmodifiedtime: "2026-01-02T00:00:00Z", appversion: "1.0", [OWNER]: "Ann" },
    { canvasappid: "1", name: "n1", displayname: "Aviary", connectionreferences: null, databasereferences: DATABASE_REFS, lastmodifiedtime: "2026-01-01T00:00:00Z", appversion: null },
  ]);
  assert.deepEqual(apps.map((a) => a.displayName), ["Aviary", "Zoo"]);
  assert.equal(apps[0]!.tables.length, 2);
  assert.equal(apps[0]!.connections.length, 0);
  assert.equal(apps[0]!.version, "");
  assert.equal(apps[1]!.connections.length, 2);
  assert.equal(apps[1]!.owner, "Ann");
});

test("a canvas app falls back to its internal name when it has no display name", () => {
  const apps = toCanvasApps([{ canvasappid: "1", name: "internal", displayname: "", connectionreferences: null, databasereferences: null, lastmodifiedtime: "", appversion: null }]);
  assert.equal(apps[0]!.displayName, "internal");
});
