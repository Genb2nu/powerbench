import assert from "node:assert/strict";
import { test } from "node:test";
import { changedOutside, isDesignerUrlFor } from "../src/shared/flow/designer-sync";

const ENV = "Default-1a2b3c4d-0000-0000-0000-000000000000";
const FLOW = "7c1e2d3f-1111-2222-3333-44445555a90b";
const base = `https://make.powerautomate.com/environments/${ENV}/flows/${FLOW}`;

test("a different modified time means someone else changed the flow", () => {
  assert.equal(changedOutside("2026-01-02T00:00:00Z", "2026-01-01T00:00:00Z"), true);
  assert.equal(changedOutside("2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z"), false);
});

test("an unknown time never raises a warning the user cannot act on", () => {
  // The read failed, or the service gave no time: saying "something changed" would be a guess.
  assert.equal(changedOutside("", "2026-01-01T00:00:00Z"), false);
  assert.equal(changedOutside("2026-01-02T00:00:00Z", ""), false);
  assert.equal(changedOutside("", ""), false);
});

test("the designer page counts, its other pages do not", () => {
  assert.equal(isDesignerUrlFor(base, FLOW), true);
  assert.equal(isDesignerUrlFor(`${base}?v3=true`, FLOW), true);
  assert.equal(isDesignerUrlFor(`${base}/details`, FLOW), false);
  assert.equal(isDesignerUrlFor(`${base}/runs`, FLOW), false);
  assert.equal(isDesignerUrlFor(`${base}/analytics`, FLOW), false);
  assert.equal(isDesignerUrlFor(`${base}/owners`, FLOW), false);
});

test("a flow inside a solution is still the designer", () => {
  const sol = `https://make.powerautomate.com/environments/${ENV}/solutions/abc/flows/${FLOW}`;
  assert.equal(isDesignerUrlFor(sol, FLOW), true);
});

test("the flow id has to match, case aside", () => {
  assert.equal(isDesignerUrlFor(base, FLOW.toUpperCase()), true);
  assert.equal(isDesignerUrlFor(base, "11111111-2222-3333-4444-555555555555"), false);
});

test("other sites are never reloaded, whatever their path says", () => {
  assert.equal(isDesignerUrlFor(`https://evil.example.com/environments/${ENV}/flows/${FLOW}`, FLOW), false);
  assert.equal(isDesignerUrlFor(`https://make.powerapps.com.evil.example/environments/${ENV}/flows/${FLOW}`, FLOW), false);
  assert.equal(isDesignerUrlFor(undefined, FLOW), false);
  assert.equal(isDesignerUrlFor("not a url", FLOW), false);
  assert.equal(isDesignerUrlFor(base, ""), false);
});

test("the preview and US Government portals are the designer too", () => {
  for (const host of ["make.preview.powerautomate.com", "make.gov.powerautomate.us", "make.high.powerautomate.us"])
    assert.equal(isDesignerUrlFor(`https://${host}/environments/${ENV}/flows/${FLOW}`, FLOW), true, host);
});

test("a cloud flow opened from a solution in Power Apps is that flow's designer too", () => {
  assert.equal(isDesignerUrlFor(`https://make.powerapps.com/environments/${ENV}/solutions/abcdef01-2345-6789-abcd-ef0123456789/objects/cloudflows/${FLOW}`, FLOW), true);
});
