import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePage } from "../src/shared/page";
import { launcherGroups, situationFrom, TOOLS } from "../src/sidepanel/tools";

const ENV = "Default-1a2b3c4d-0000-0000-0000-000000000000";
const FLOW = "7c1e2d3f-1111-2222-3333-44445555a90b";
const ID = "11111111-2222-3333-4444-555555555555";

const state = (url: string, id: string, orgUrls = {}) =>
  TOOLS.find((t) => t.id === id)!.availability(situationFrom(parsePage(url), orgUrls)).state;

test("on a flow, Power Automate comes first and flow tools are ready", () => {
  const s = situationFrom(parsePage(`https://make.powerautomate.com/environments/${ENV}/flows/${FLOW}`), {});
  const groups = launcherGroups(s);
  assert.equal(groups[0]!.id, "power-automate");
  assert.equal(state(s.page.url, "flow-editor"), "ready");
  assert.equal(state(s.page.url, "open-in-solution"), "needs-page");
  assert.equal(state(s.page.url, "copy-env-url"), "needs-page");
  assert.equal(state(s.page.url, "open-in-web-api"), "needs-page");
});

test("a remembered org URL makes Copy env URL ready on a flow", () => {
  const url = `https://make.powerautomate.com/environments/${ENV}/flows/${FLOW}`;
  assert.equal(state(url, "copy-env-url", { [ENV]: "https://contoso.crm.dynamics.com" }), "ready");
});

test("on a model-driven record, Dataverse comes first and flow tools are greyed", () => {
  const url = `https://contoso.crm.dynamics.com/main.aspx?pagetype=entityrecord&etn=account&id=${ID}`;
  const groups = launcherGroups(situationFrom(parsePage(url), {}));
  assert.equal(groups[0]!.id, "dataverse");
  // Without an environment ID (model-driven URLs have none), the Environment group has nothing ready and sinks to the end.
  assert.equal(groups.at(-1)!.id, "environment");
  assert.equal(state(url, "open-in-web-api"), "ready");
  assert.equal(state(url, "flow-editor"), "needs-page");
});

test("later tools say so", () => {
  assert.equal(state("https://example.com", "formula-search"), "later");
});

test("search filters tiles and drops empty groups", () => {
  const groups = launcherGroups(situationFrom(parsePage("https://example.com"), {}), "copy");
  const labels = groups.flatMap((g) => g.tools.map((t) => t.tool.label));
  assert.ok(labels.length > 0);
  assert.ok(labels.every((l) => /copy/i.test(l) || /copy/i.test(TOOLS.find((t) => t.label === l)!.description)));
  assert.deepEqual(launcherGroups(situationFrom(parsePage("https://example.com"), {}), "zzz"), []);
});

test("every tool id is unique", () => {
  assert.equal(new Set(TOOLS.map((t) => t.id)).size, TOOLS.length);
});

test("connection references open from the Flow editor, not from a Home tile", () => {
  assert.equal(TOOLS.some((t) => t.id === "connection-refs"), false);
  assert.ok(TOOLS.some((t) => t.id === "flow-editor"));
});

test("Flow owners and Data sources need a known Dataverse address", () => {
  const url = `https://make.powerautomate.com/environments/${ENV}/flows`;
  assert.equal(state(url, "flow-owners"), "needs-page");
  assert.equal(state(url, "data-sources"), "needs-page");
  const known = { [ENV]: "https://contoso.crm.dynamics.com" };
  assert.equal(state(url, "flow-owners", known), "ready");
  assert.equal(state(url, "data-sources", known), "ready");
});

test("Autonumber seed sits under Dataverse and needs a known Dataverse address", () => {
  const url = `https://make.powerapps.com/environments/${ENV}/home`;
  assert.equal(TOOLS.find((t) => t.id === "autonumber-seed")!.group, "dataverse");
  assert.equal(state(url, "autonumber-seed"), "needs-page");
  assert.equal(state(url, "autonumber-seed", { [ENV]: "https://contoso.crm.dynamics.com" }), "ready");
  assert.equal(state(`https://contoso.crm.dynamics.com/main.aspx?pagetype=entitylist&etn=account`, "autonumber-seed"), "ready");
});

test("no tool is left as a dead tile", () => {
  const planned = TOOLS.filter((t) => t.availability({ page: parsePage(""), environmentId: undefined, orgUrl: undefined }).state === "later");
  assert.deepEqual(planned.map((t) => t.id), ["formula-search"]);
});
