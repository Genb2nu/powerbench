import assert from "node:assert/strict";
import { test } from "node:test";
import { driveId, excelParameters, excelSource, siteFromUrl } from "../src/shared/sharepoint";

// From a real Excel Online (Business) step.
const SITE = "e4f7aa87-3484-4208-b91e-b126350ef04d";
const WEB = "8b6d9e08-cb8b-4778-9d3c-30dd4c8650e3";
const LIBRARY = "bd09d2cb-f16a-4458-ac2e-a09c7c275daa";

test("drive ID is built from site, web and library IDs exactly as the connector stores it", () => {
  assert.equal(driveId(SITE, WEB, LIBRARY), "b!h6r35IQ0CEK5HrEmNQ7wTQiebYuLy3hHnTww3UyGUOPL0gm9avFYRKwuoJx8J12q");
  assert.equal(driveId(`{${SITE.toUpperCase()}}`, WEB, LIBRARY), "b!h6r35IQ0CEK5HrEmNQ7wTQiebYuLy3hHnTww3UyGUOPL0gm9avFYRKwuoJx8J12q");
});

test("source is the Graph site ID with the sites/ prefix", () => {
  assert.equal(excelSource("SimplifyNext.sharepoint.com", SITE, WEB), `sites/simplifynext.sharepoint.com,${SITE},${WEB}`);
});

test("parameters block matches the flow's shape", () => {
  const p = excelParameters({ url: "https://simplifynext.sharepoint.com/sites/Awards", host: "simplifynext.sharepoint.com", title: "Awards", siteId: SITE, webId: WEB }, LIBRARY, "013WMCMKIYA35BHR7HD5AJMVTRVGROMYXU", { id: "{00000000-000C-0000-FFFF-FFFF06000000}", name: "Table1" });
  assert.deepEqual(p, {
    source: `sites/simplifynext.sharepoint.com,${SITE},${WEB}`,
    drive: "b!h6r35IQ0CEK5HrEmNQ7wTQiebYuLy3hHnTww3UyGUOPL0gm9avFYRKwuoJx8J12q",
    file: "013WMCMKIYA35BHR7HD5AJMVTRVGROMYXU",
    table: "{00000000-000C-0000-FFFF-FFFF06000000}",
  });
});

test("a pasted SharePoint link gives its site address", () => {
  assert.equal(siteFromUrl("https://contoso.sharepoint.com/sites/Finance/Shared%20Documents/Forms/AllItems.aspx"), "https://contoso.sharepoint.com/sites/Finance");
  assert.equal(siteFromUrl("https://contoso.sharepoint.com/teams/HR"), "https://contoso.sharepoint.com/teams/HR");
  assert.equal(siteFromUrl("https://contoso.sharepoint.com/:x:/r/sites/Finance/Shared%20Documents/Award.xlsx?d=w123"), "https://contoso.sharepoint.com/sites/Finance");
  assert.equal(siteFromUrl("https://contoso.sharepoint.com/:x:/s/Finance/EabcDEF?e=1"), "https://contoso.sharepoint.com/sites/Finance");
  assert.equal(siteFromUrl("https://contoso.sharepoint.com/Shared%20Documents"), "https://contoso.sharepoint.com");
  assert.throws(() => siteFromUrl("https://example.com/sites/x"));
});
