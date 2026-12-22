import assert from "node:assert/strict";
import { test } from "node:test";
import { isPowerbenchPage, parsePage, webApiUrlFor } from "../src/shared/page";

const ENV = "Default-1a2b3c4d-0000-0000-0000-000000000000";
const FLOW = "7C1E2D3F-1111-2222-3333-44445555A90B";
const SOL = "ABCDEF01-2345-6789-ABCD-EF0123456789";
const ID = "11111111-2222-3333-4444-555555555555";

test("flow page outside a solution", () => {
  const p = parsePage(`https://make.powerautomate.com/environments/${ENV}/flows/${FLOW}`);
  assert.deepEqual(p, { kind: "flow", url: p.url, environmentId: ENV, flowId: FLOW.toLowerCase(), solutionId: undefined });
});

test("flow page inside a solution", () => {
  const p = parsePage(`https://make.powerautomate.com/environments/${ENV}/solutions/${SOL}/flows/${FLOW}/details`);
  assert.equal(p.kind, "flow");
  assert.equal(p.kind === "flow" && p.solutionId, SOL.toLowerCase());
});

test("Power Automate page without a flow", () => {
  const p = parsePage(`https://make.powerautomate.com/environments/${ENV}/flows`);
  assert.equal(p.kind, "power-automate");
  assert.equal(p.kind === "power-automate" && p.environmentId, ENV);
});

test("Power Apps Studio with an app", () => {
  const p = parsePage(
    `https://make.powerapps.com/e/${ENV}/canvas/?action=edit&app-id=%2Fproviders%2FMicrosoft.PowerApps%2Fapps%2F${ID}`,
  );
  assert.equal(p.kind, "power-apps");
  assert.equal(p.kind === "power-apps" && p.appId, ID);
  assert.equal(p.kind === "power-apps" && p.environmentId, ENV);
});

test("model-driven record, with braces in the id", () => {
  const p = parsePage(`https://contoso.crm5.dynamics.com/main.aspx?appid=x&pagetype=entityrecord&etn=account&id=%7B${ID}%7D`);
  assert.equal(p.kind, "model-app");
  if (p.kind !== "model-app") return;
  assert.equal(p.orgUrl, "https://contoso.crm5.dynamics.com");
  assert.deepEqual(p.page, { type: "record", table: "account", recordId: ID });
  assert.equal(webApiUrlFor(p.orgUrl, p.page, "accounts"), `https://contoso.crm5.dynamics.com/api/data/v9.2/accounts(${ID})`);
});

test("new unsaved record has nothing to open", () => {
  const p = parsePage("https://contoso.crm.dynamics.com/main.aspx?pagetype=entityrecord&etn=contact");
  assert.equal(p.kind === "model-app" && p.page.type, "other");
});

test("system view uses savedQuery", () => {
  const p = parsePage(`https://contoso.crm.dynamics.com/main.aspx?pagetype=entitylist&etn=contact&viewid=${ID}&viewType=1039`);
  if (p.kind !== "model-app") return assert.fail("not a model app");
  assert.equal(webApiUrlFor(p.orgUrl, p.page, "contacts"), `https://contoso.crm.dynamics.com/api/data/v9.2/contacts?savedQuery=${ID}`);
});

test("personal view uses userQuery", () => {
  const p = parsePage(`https://contoso.crm.dynamics.com/main.aspx?pagetype=entitylist&etn=contact&viewid=${ID}&viewType=4230`);
  if (p.kind !== "model-app") return assert.fail("not a model app");
  assert.equal(webApiUrlFor(p.orgUrl, p.page, "contacts"), `https://contoso.crm.dynamics.com/api/data/v9.2/contacts?userQuery=${ID}`);
});

test("list without a view id opens the whole table", () => {
  const p = parsePage("https://contoso.crm.dynamics.com/main.aspx?pagetype=entitylist&etn=contact");
  if (p.kind !== "model-app") return assert.fail("not a model app");
  assert.equal(webApiUrlFor(p.orgUrl, p.page, "contacts"), "https://contoso.crm.dynamics.com/api/data/v9.2/contacts");
});

test("other sites and bad input", () => {
  assert.equal(parsePage("https://example.com/").kind, "other");
  assert.equal(parsePage("chrome://extensions").kind, "other");
  assert.equal(parsePage("not a url").kind, "other");
  assert.equal(parsePage(undefined).kind, "other");
  assert.equal(parsePage("https://evil.dynamics.com.example.com/main.aspx?pagetype=entitylist&etn=a").kind, "other");
});

test("flow on the preview (early release) host", () => {
  const p = parsePage(
    `https://make.preview.powerautomate.com/environments/${ENV}/solutions/${SOL}/flows/${FLOW}/?utm_source=solution_explorer`,
  );
  assert.equal(p.kind, "flow");
  if (p.kind === "flow") {
    assert.equal(p.flowId, FLOW.toLowerCase());
    assert.equal(p.solutionId, SOL.toLowerCase());
  }
});

test("Power Apps preview host is a Power Apps page", () => {
  assert.equal(parsePage(`https://make.preview.powerapps.com/environments/${ENV}/solutions`).kind, "power-apps");
});

test("look-alike hosts are not Power Platform pages", () => {
  assert.equal(parsePage(`https://make.powerautomate.com.evil.example/environments/${ENV}/flows/${FLOW}`).kind, "other");
});

test("toolbar icon is enabled only on pages Powerbench has tools for", () => {
  assert.equal(isPowerbenchPage("https://make.powerautomate.com/environments/Default-1/flows"), true);
  assert.equal(isPowerbenchPage("https://make.powerapps.com/"), true);
  assert.equal(isPowerbenchPage("https://contoso.crm5.dynamics.com/main.aspx?pagetype=entitylist&etn=account"), true);
  assert.equal(isPowerbenchPage("https://contoso.crm5.dynamics.com/api/data/v9.2/accounts"), false);
  assert.equal(isPowerbenchPage("https://www.google.com/"), false);
  assert.equal(isPowerbenchPage("chrome://extensions/"), false);
  assert.equal(isPowerbenchPage(undefined), false);
});

test("cloud flow opened from a solution in Power Apps is a flow page", () => {
  for (const host of ["make.powerapps.com", "make.preview.powerapps.com", "make.gov.powerapps.us", "make.high.powerapps.us"]) {
    const p = parsePage(`https://${host}/environments/${ENV}/solutions/${SOL}/objects/cloudflows/${FLOW}`);
    assert.equal(p.kind, "flow", host);
    if (p.kind === "flow") {
      assert.equal(p.environmentId, ENV);
      assert.equal(p.flowId, FLOW.toLowerCase());
      assert.equal(p.solutionId, SOL.toLowerCase());
    }
  }
});

test("Power Apps pages without a flow stay Power Apps pages", () => {
  assert.equal(parsePage(`https://make.powerapps.com/environments/${ENV}/solutions/${SOL}/objects/cloudflows`).kind, "power-apps");
  assert.equal(parsePage(`https://make.powerapps.com/environments/${ENV}/solutions/${SOL}/objects/all`).kind, "power-apps");
  assert.equal(parsePage(`https://make.powerapps.com/environments/${ENV}/solutions/${SOL}/objects/tables/${FLOW}`).kind, "power-apps");
});

test("parseFlowUrl reads a Power Apps cloud flow URL (designer button)", async () => {
  const { parseFlowUrl } = await import("../src/shared/context");
  const c = parseFlowUrl(`https://make.powerapps.com/environments/${ENV}/solutions/${SOL}/objects/cloudflows/${FLOW}`);
  assert.equal(c?.flowId, FLOW.toLowerCase());
  assert.equal(c?.solutionId, SOL.toLowerCase());
  assert.equal(parseFlowUrl(`https://make.powerapps.com/environments/${ENV}/solutions/${SOL}/objects/cloudflows`), null);
});
