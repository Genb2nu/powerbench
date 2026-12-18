// Connection references tool: which references this flow uses, which connectors have
// more than one (duplicates), and a one-click way to point every step of a connector
// at one reference, for example a service account's. Saves the flow like the editor does.

import { listConnectionReferences, SignInNeeded, type ConnectionReference } from "../../shared/dataverse/client";
import { addBackup } from "../../shared/flow/backups";
import { connectorLabel, groupByConnector, readRefs, repoint, type ConnectorGroup } from "../../shared/flow/connrefs";
import { openFlow, saveFlow, SaveConflict, STATE_LABEL, type LoadedFlow } from "../../shared/flow/load";
import { envPill } from "../../shared/env-pill";
import { button, h } from "../dom";
import type { Situation, ToolActions } from "../tools";
import { orgForm } from "./org-form";

type Loaded = { flow: LoadedFlow; groups: ConnectorGroup[]; options: Map<string, ConnectionReference[] | Error> };

let mounted: { key: string; root: HTMLElement } | undefined;

export function mountConnectionRefs(body: HTMLElement, s: Situation, actions: ToolActions, orgSaved: () => void): void {
  if (s.page.kind !== "flow") {
    mounted = undefined;
    body.replaceChildren(h("p", { class: "note" }, "Open a solution flow in Power Automate to use this."));
    return;
  }
  const key = `${s.orgUrl}|${s.page.flowId}`;
  if (mounted?.key === key && body.contains(mounted.root)) return;
  const root = h("div", { class: "view cr" });
  mounted = { key, root };
  body.replaceChildren(root);
  const env = s.environmentId ?? s.page.environmentId;
  void load(root, s.orgUrl, env, s.page.flowId, actions, () => {
    // Asked only when the flow turns out to be a solution flow and the address is missing.
    body.replaceChildren(orgForm(s.environmentId, orgSaved));
  });
}

async function load(root: HTMLElement, orgUrl: string | undefined, environmentId: string, flowId: string, actions: ToolActions, needOrg?: () => void): Promise<void> {
  root.replaceChildren(h("p", { class: "muted" }, "Loading connection references…"));
  try {
    const flow = await openFlow({ orgUrl, environmentId, flowId });
    if (flow.source === "flowapi") {
      root.replaceChildren(
        h("div", { class: "fe-meta" }, h("strong", {}, flow.name), h("span", { class: "fe-pill" }, STATE_LABEL[flow.state] ?? `State ${flow.state}`)),
        h(
          "p",
          { class: "note" },
          "This is a My flows flow (not in a solution), so it uses connections directly rather than connection references. Change a step's connection in the designer. Copy to environment can turn it into a solution flow that uses connection references there.",
        ),
      );
      return;
    }
    if (!orgUrl) return needOrg?.();
    const groups = groupByConnector(readRefs(flow.json));
    const options = new Map<string, ConnectionReference[] | Error>();
    await Promise.all(
      groups.map(async (g) => {
        try {
          options.set(g.apiName, await listConnectionReferences(orgUrl, g.apiName));
        } catch (err) {
          options.set(g.apiName, err as Error);
        }
      }),
    );
    draw(root, orgUrl, flowId, { flow, groups, options }, actions);
  } catch (err) {
    root.replaceChildren(h("p", { class: err instanceof SignInNeeded ? "note warn" : "note error" }, (err as Error).message));
  }
}

/** A service account's reference, by its display name or owner (not the logical name, which often says "commondataservice"). */
const looksLikeServiceAccount = (r: ConnectionReference) => /\bsvc\b|service[ _-]?account|\bsvc[_-]/i.test(`${r.displayName} ${r.owner}`);

function draw(root: HTMLElement, orgUrl: string, flowId: string, data: Loaded, actions: ToolActions): void {
  const { flow, groups } = data;
  const dupCount = groups.filter((g) => g.duplicate).length;
  const head = h(
    "div",
    { class: "fe-meta" },
    h("strong", {}, flow.name),
    envPill(flow.environmentId, orgUrl),
    h("span", { class: "fe-pill" }, STATE_LABEL[flow.state] ?? `State ${flow.state}`),
    h(
      "span",
      { class: "fe-sub" },
      groups.length === 0
        ? "This flow uses no connection references."
        : dupCount
          ? `${dupCount} connector${dupCount > 1 ? "s use" : " uses"} more than one reference.`
          : "Each connector uses one reference.",
    ),
  );
  root.replaceChildren(head, ...groups.map((g) => groupCard(root, orgUrl, flowId, data, g, actions)));
}

function groupCard(root: HTMLElement, orgUrl: string, flowId: string, data: Loaded, g: ConnectorGroup, actions: ToolActions): HTMLElement {
  const opts = data.options.get(g.apiName);
  const known = new Map((Array.isArray(opts) ? opts : []).map((r) => [r.logicalName, r]));

  const find = (name: string | null) => (name ? (known.get(name) ?? [...known.values()].find((k) => k.logicalName.toLowerCase() === name.toLowerCase())) : undefined);
  const rows = g.references.map((r) => {
    const info = find(r.logicalName);
    const meta = [
      info?.displayName && info.displayName !== r.logicalName ? info.displayName : null,
      info?.owner ? `owner ${info.owner}` : null,
      `${r.uses} step${r.uses === 1 ? "" : "s"}`,
      r.keys.length > 1 ? `under ${r.keys.length} keys in the flow (${r.keys.join(", ")})` : null,
    ].filter(Boolean);
    const badge = !info && Array.isArray(opts) ? "Not found" : g.duplicate ? "Duplicate" : "OK";
    return h(
      "div",
      { class: "cr-row" },
      h("div", { class: "cr-text" }, h("code", {}, r.logicalName ?? "(no reference)"), h("span", { class: "muted" }, meta.join(" · "))),
      h("span", { class: `cr-badge cr-${badge.replace(" ", "-").toLowerCase()}` }, badge),
    );
  });

  const card = h(
    "section",
    { class: "card cr-card" },
    h("div", { class: "group-head" }, h("h2", { class: "group-title" }, connectorLabel(g.apiName)), h("span", { class: "group-note" }, g.apiName)),
    ...rows,
  );
  const split = g.references.find((r) => r.keys.length > 1);
  if (split && !g.duplicate) {
    card.append(
      h(
        "p",
        { class: "note" },
        `This is one connection reference, listed under ${split.keys.length} keys inside the flow's JSON. Power Automate shows it once. Nothing needs merging. If you want, you can tidy it into one key below; the reference stays the same.`,
      ),
    );
  }

  if (opts instanceof Error) {
    card.append(h("p", { class: "note error" }, `Could not list references for this connector: ${opts.message}`));
    return card;
  }
  if (!opts || opts.length === 0) {
    card.append(h("p", { class: "muted" }, "No connection references for this connector in this environment."));
    return card;
  }

  // Start on the reference the flow uses most, so the button changes nothing until a different one is picked.
  const mostUsed = [...g.references].sort((a, b) => b.uses - a.uses).find((r) => r.logicalName && find(r.logicalName));
  const select = h("select", { "aria-label": `Reference for all ${connectorLabel(g.apiName)} steps` });
  const def = mostUsed ? find(mostUsed.logicalName)!.logicalName : opts[0]!.logicalName;
  for (const r of opts) {
    const inUse = g.references.some((u) => u.logicalName?.toLowerCase() === r.logicalName.toLowerCase());
    const label = `${r.displayName}${r.owner ? ` · ${r.owner}` : ""}${inUse ? " · used now" : ""}${looksLikeServiceAccount(r) ? " · service account" : ""}${r.connectionId ? "" : " · no connection yet"}`;
    const o = h("option", { value: r.logicalName }, label);
    if (r.logicalName === def) o.selected = true;
    select.append(o);
  }
  const summary = h("p", { class: "muted cr-summary" });
  const apply = button("Apply and save", () => void run(), "btn primary");

  const plan = () => repoint(data.flow.json, g.apiName, select.value);
  const describe = () => {
    const p = plan();
    const changed = p.json !== JSON.stringify(JSON.parse(data.flow.json), null, 2);
    apply.disabled = !changed;
    if (!changed) return (summary.textContent = "Already uses this reference. Nothing to change.");
    const steps = (n: number) => `${n} step${n === 1 ? "" : "s"}`;
    const parts: string[] = [];
    if (p.changed) parts.push(`${steps(p.changed)} change from ${p.from.join(", ")} to ${select.value}`);
    else parts.push(`The reference stays ${select.value}; only the flow's keys are tidied`);
    if (p.moved) parts.push(`${steps(p.moved)} move to key ${p.targetKey}`);
    if (p.removed.length) parts.push(`removes key ${p.removed.join(", ")}`);
    summary.textContent = parts.join(" · ") + ".";
    apply.textContent = p.changed ? "Apply and save" : "Tidy keys and save";
  };
  select.addEventListener("change", describe);
  describe();

  const run = async (force = false) => {
    const p = plan();
    const live = data.flow.state === 1 ? " The flow is turned on." : "";
    if (!force && !confirm(`${summary.textContent}${live}\n\nSave this change to "${data.flow.name}"?`)) return;
    apply.disabled = true;
    apply.textContent = "Saving…";
    try {
      await addBackup(orgUrl, data.flow.workflowId, { savedAt: new Date().toISOString(), name: data.flow.name, json: data.flow.json });
      await saveFlow(orgUrl, data.flow.workflowId, p.json, data.flow.modifiedOn, force);
      actions.toast(`Saved. ${connectorLabel(g.apiName)} steps now use ${select.value}.`);
      await load(root, orgUrl, data.flow.environmentId ?? "", flowId, actions);
    } catch (err) {
      apply.disabled = false;
      describe();
      if (err instanceof SaveConflict) {
        if (confirm(`${err.message}\n\nOverwrite their changes?`)) return run(true);
        return;
      }
      actions.toast(`Not saved: ${(err as Error).message}`);
    }
  };

  card.append(h("label", { class: "field" }, h("span", { class: "field-label" }, `Use for all ${connectorLabel(g.apiName)} steps`), select), summary, h("div", { class: "actions" }, apply));
  return card;
}
