import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { isMakerHost } from "../src/shared/page";

const manifest = JSON.parse(readFileSync("static/manifest.json", "utf8"));
const MAKER_HOSTS = [
  "make.powerautomate.com",
  "make.preview.powerautomate.com",
  "make.gov.powerautomate.us",
  "make.high.powerautomate.us",
  "make.powerapps.com",
  "make.preview.powerapps.com",
  "make.gov.powerapps.us",
  "make.high.powerapps.us",
];

test("every maker host page.ts accepts is a maker host", () => {
  for (const h of MAKER_HOSTS) assert.ok(isMakerHost(h), h);
});

test("every maker host can load our scripts, call out, and frame the editor pane", () => {
  const war: string[] = manifest.web_accessible_resources.flatMap((w: { matches: string[] }) => w.matches);
  const scripts: string[] = manifest.content_scripts.flatMap((c: { matches: string[] }) => c.matches);
  for (const h of MAKER_HOSTS) {
    const pattern = `https://${h}/*`;
    assert.ok(manifest.host_permissions.includes(pattern), `host_permissions: ${h}`);
    assert.ok(scripts.includes(pattern), `content_scripts: ${h}`);
    // Without this, the pane's frame is "blocked by Chrome" on that host.
    assert.ok(war.includes(pattern), `web_accessible_resources: ${h}`);
  }
});
