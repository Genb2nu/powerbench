// Connection references tool: which references this flow uses, which connectors have
// more than one (duplicates), and a one-click way to point every step of a connector
// at one reference, for example a service account's. Saves the flow like the editor does.

import { listConnectionReferences, SignInNeeded, type ConnectionReference } from "../../shared/dataverse/client";
import { addBackup } from "../../shared/flow/backups";
import { connectorLabel, danglingSteps, groupByConnector, mergeAll, mergeOntoKey, readRefs, repoint, type ConnectorGroup, type UsedReference } from "../../shared/flow/connrefs";
import { explainSaveError } from "../../shared/flow/save-errors";
import { saveAllOrNothing, SaveRefused } from "../../shared/flow/safe-save";
import { checkExcelStep, excelSteps } from "../../shared/flow/excel-check";
import { askSharePointAccess } from "../../shared/sharepoint";
import { backupScope, openFlow, saveFlow, saveLoadedFlow, SaveConflict, STATE_LABEL, type LoadedFlow } from "../../shared/flow/load";
import { getDiscoveredEnvironments } from "../../shared/env-list";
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
    if (flow.source === "flowapi") return void (await loadMyFlow(root, flow, orgUrl, flowId, actions));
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
          ? `${dupCount} connector${dupCount > 1 ? "s are" : " is"} used through more than one reference. You can merge each onto one.`
          : "Each connector uses one reference.",
    ),
  );
  root.replaceChildren(...[head, orphanNote(flow.json, groups), ...groups.map((g) => groupCard(root, orgUrl, flowId, data, g, actions))].filter((x): x is HTMLElement => !!x));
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
    const badge = !info && Array.isArray(opts) ? "Not found" : g.duplicate ? "Can merge" : "OK";
    return h(
      "div",
      { class: "cr-row" },
      h("div", { class: "cr-text" }, h("code", {}, r.logicalName ?? "(no reference)"), h("span", { class: "muted" }, meta.join(" · "))),
      h("span", { class: `cr-badge ${badge === "Not found" ? "cr-not-found" : g.duplicate ? "cr-duplicate" : "cr-ok"}` }, badge),
    );
  });

  const card = h(
    "section",
    { class: "card cr-card" },
    h("div", { class: "group-head" }, h("h2", { class: "group-title" }, connectorLabel(g.apiName)), h("span", { class: "group-note" }, g.apiName)),
    ...rows,
  );
  const loose = danglingFor(data.flow.json, g.apiName);
  if (loose.length) card.append(danglingRow(loose));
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
    apply.disabled = !changed || p.unresolved.length > 0;
    if (!changed) return (summary.textContent = "Already uses this reference. Nothing to change.");
    const steps = (n: number) => `${n} step${n === 1 ? "" : "s"}`;
    const parts: string[] = [];
    if (p.changed) parts.push(`${steps(p.changed)} change from ${p.from.join(", ")} to ${select.value}`);
    else parts.push(`The reference stays ${select.value}; only the flow's keys are tidied`);
    if (p.moved) parts.push(`${steps(p.moved)} move to key ${p.targetKey}`);
    if (p.removed.length) parts.push(`removes key ${p.removed.join(", ")}`);
    parts.push(...repairText(p));
    summary.textContent = parts.join(" · ") + ".";
    apply.textContent = p.changed ? "Apply and save" : p.fixed ? "Fix and save" : "Tidy keys and save";
  };
  select.addEventListener("change", describe);
  describe();

  const run = async (force = false) => {
    const p = plan();
    if (p.unresolved.length) return actions.toast("Not saved: some steps still name a connection key the flow doesn't list.");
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
      showSaveError(card, err as Error, p.json, data.flow.environmentId);
    }
  };

  card.append(h("label", { class: "field" }, h("span", { class: "field-label" }, `Use for all ${connectorLabel(g.apiName)} steps`), select), summary, h("div", { class: "actions" }, apply));
  return card;
}

// ---------- My flows (outside a solution), saved through the Power Automate API ----------

/**
 * A My flows flow can use connection references too (Power Automate lists them in its own
 * Connection references panel) or plain connections. Either way, several developers editing
 * one flow leave several entries for one connector; this merges them onto one the flow has.
 */
async function loadMyFlow(root: HTMLElement, flow: LoadedFlow, orgUrl: string | undefined, flowId: string, actions: ToolActions): Promise<void> {
  const groups = groupByConnector(readRefs(flow.json));
  // Display names and owners, when this environment's Dataverse is known (best effort).
  const org = orgUrl ?? (await getDiscoveredEnvironments()).find((e) => e.environmentId.toLowerCase() === flow.environmentId?.toLowerCase())?.orgUrl;
  const info = new Map<string, ConnectionReference>();
  if (org) {
    await Promise.all(
      groups
        .filter((g) => g.references.some((r) => r.logicalName))
        .map(async (g) => {
          for (const r of await listConnectionReferences(org, g.apiName).catch(() => [] as ConnectionReference[])) info.set(r.logicalName.toLowerCase(), r);
        }),
    );
  }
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
        ? "This flow uses no connectors."
        : dupCount
          ? `${dupCount} connector${dupCount > 1 ? "s are" : " is"} used through more than one reference or connection. You can merge each onto one.`
          : "Each connector uses one reference or connection.",
    ),
  );
  const note = h(
    "p",
    { class: "note" },
    "My flows flow (not in a solution), read and saved through the Power Automate API. You can merge a connector's steps onto one reference or connection the flow already uses. To switch to one it doesn't use yet (a service account's, say), point one step at it in the designer first, then merge here.",
  );
  const picks: Picks = { get: new Map(), changed: () => {} };
  const cards = groups.map((g) => myFlowCard(root, flow, orgUrl, flowId, g, info, actions, picks));
  root.replaceChildren(...[head, note, orphanNote(flow.json, groups), allAtOnceCard(root, flow, orgUrl, flowId, actions, picks), ...cards].filter((x): x is HTMLElement => !!x));
}

/** Each connector card's chosen key, so one button can apply them all. */
type Picks = { get: Map<string, () => string>; changed: () => void };

/** One save for every connector that needs merging or fixing, using each card's choice. */
function allAtOnceCard(root: HTMLElement, flow: LoadedFlow, orgUrl: string | undefined, flowId: string, actions: ToolActions, picks: Picks): HTMLElement | null {
  if (picks.get.size < 2) return null; // one connector: its own card does it
  const plan = () => mergeAll(flow.json, Object.fromEntries([...picks.get].map(([api, get]) => [api, get()])));
  const summary = h("p", { class: "muted cr-summary" });
  const apply = button("Fix all and save", () => void run(), "btn primary");
  const card = h(
    "section",
    { class: "card cr-card" },
    h("div", { class: "group-head" }, h("h2", { class: "group-title" }, "All connectors at once")),
    h("p", { class: "muted" }, "Uses the choice in each connector below, moves every step onto it, fixes steps whose connection was left behind, and saves the whole flow once."),
    summary,
    h("div", { class: "actions" }, apply),
  );
  const describe = () => {
    const p = plan();
    const n = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
    const parts = [`${n(p.connectors, "connector")}: ${n(p.moved, "step")} moved`];
    if (p.fixed) parts.push(`${n(p.fixed, "step")} with a missing connection fixed`);
    if (p.removed.length) parts.push(`removes ${p.removed.join(", ")}`);
    parts.push(...repairText({ fixed: 0, unresolved: p.unresolved }));
    summary.textContent = parts.join(" · ") + ".";
    apply.disabled = p.connectors === 0 || p.unresolved.length > 0;
  };
  picks.changed = describe;
  queueMicrotask(describe);
  const run = async (force = false) => {
    const p = plan();
    if (p.unresolved.length) return;
    const live = flow.state === 1 ? " The flow is turned on." : "";
    if (!force && !confirm(`${summary.textContent}${live}\n\nSave this change to "${flow.name}"? The removed references and connections themselves are not deleted.`)) return;
    apply.disabled = true;
    apply.textContent = "Saving…";
    try {
      const done = await saveMyFlow(flow, orgUrl, p.json, force);
      actions.toast(done.tidied ? "Saved. Each connector now uses one connection." : "Saved the steps. The unused keys are still listed; run it again to drop them.");
      await load(root, orgUrl, flow.environmentId ?? "", flowId, actions);
    } catch (err) {
      apply.textContent = "Fix all and save";
      describe();
      if (err instanceof SaveConflict) {
        if (confirm(`${err.message}\n\nOverwrite their changes?`)) return run(true);
        return;
      }
      showSaveError(card, err as Error, p.json, flow.environmentId);
    }
  };
  return card;
}

function myFlowCard(
  root: HTMLElement,
  flow: LoadedFlow,
  orgUrl: string | undefined,
  flowId: string,
  g: ConnectorGroup,
  info: Map<string, ConnectionReference>,
  actions: ToolActions,
  picks: Picks,
): HTMLElement {
  const label = (r: UsedReference) => {
    const i = r.logicalName ? info.get(r.logicalName.toLowerCase()) : undefined;
    return { name: r.logicalName ?? r.connectionName ?? "(no connection)", kind: r.logicalName ? "reference" : "connection", display: i?.displayName, owner: i?.owner };
  };
  const rows = g.references.map((r) => {
    const l = label(r);
    const meta = [
      l.display && l.display !== l.name ? l.display : null,
      l.owner ? `owner ${l.owner}` : null,
      l.kind === "connection" ? "connection (no reference)" : null,
      `${r.uses} step${r.uses === 1 ? "" : "s"}`,
      r.keys.length > 1 ? `under ${r.keys.length} keys (${r.keys.join(", ")})` : null,
    ].filter(Boolean);
    const badge = g.duplicate ? "Can merge" : "OK";
    return h(
      "div",
      { class: "cr-row" },
      h("div", { class: "cr-text" }, h("code", {}, l.name), h("span", { class: "muted" }, meta.join(" · "))),
      h("span", { class: `cr-badge ${g.duplicate ? "cr-duplicate" : "cr-ok"}` }, badge),
    );
  });
  const card = h(
    "section",
    { class: "card cr-card" },
    h("div", { class: "group-head" }, h("h2", { class: "group-title" }, connectorLabel(g.apiName)), h("span", { class: "group-note" }, g.apiName)),
    ...rows,
  );
  const loose = danglingFor(flow.json, g.apiName);
  if (loose.length) card.append(danglingRow(loose));
  if (!g.duplicate && !g.splitKeys && !loose.length) return card;

  // Start on the one used most, so the button merges the others onto it.
  const ordered = [...g.references].sort((a, b) => b.uses - a.uses);
  const select = h("select", { "aria-label": `Keep for all ${connectorLabel(g.apiName)} steps` });
  for (const r of ordered) {
    const l = label(r);
    select.append(h("option", { value: r.keys[0]! }, `${l.display && l.display !== l.name ? `${l.display} · ` : ""}${l.name}${l.owner ? ` · ${l.owner}` : ""} · ${r.uses} step${r.uses === 1 ? "" : "s"}`));
  }
  const summary = h("p", { class: "muted cr-summary" });
  const apply = button("Merge and save", () => void run(), "btn primary");
  const plan = () => mergeOntoKey(flow.json, g.apiName, select.value);
  const describe = () => {
    const p = plan();
    const steps = (n: number) => `${n} step${n === 1 ? "" : "s"}`;
    const kept = label(ordered.find((r) => r.keys[0] === select.value)!).name;
    const parts = [p.changed ? `${steps(p.changed)} move from ${p.from.join(", ")} to ${kept}` : `Stays on ${kept}; only the flow's keys are tidied`];
    if (p.removed.length) parts.push(`removes ${p.removed.join(", ")} from the flow`);
    parts.push(...repairText(p));
    summary.textContent = parts.join(" · ") + ".";
    apply.disabled = (p.moved === 0 && p.removed.length === 0 && p.fixed === 0) || p.unresolved.length > 0;
    apply.textContent = g.duplicate ? "Merge and save" : "Fix and save";
  };
  select.addEventListener("change", () => {
    describe();
    picks.changed();
  });
  picks.get.set(g.apiName, () => select.value);
  describe();

  const run = async (force = false) => {
    const p = plan();
    if (p.unresolved.length) return actions.toast("Not saved: some steps still name a connection key the flow doesn't list.");
    const live = flow.state === 1 ? " The flow is turned on." : "";
    if (!force && !confirm(`${summary.textContent}${live}\n\nSave this change to "${flow.name}"? The removed references and connections themselves are not deleted.`)) return;
    apply.disabled = true;
    apply.textContent = "Saving…";
    try {
      const done = await saveMyFlow(flow, orgUrl, p.json, force);
      actions.toast(done.tidied ? `Saved. ${connectorLabel(g.apiName)} steps now share one.` : `Saved the steps. The unused keys are still listed; run it again to drop them.`);
      await load(root, orgUrl, flow.environmentId ?? "", flowId, actions);
    } catch (err) {
      apply.disabled = false;
      describe();
      if (err instanceof SaveConflict) {
        if (confirm(`${err.message}\n\nOverwrite their changes?`)) return run(true);
        return;
      }
      showSaveError(card, err as Error, p.json, flow.environmentId);
    }
  };
  card.append(h("label", { class: "field" }, h("span", { class: "field-label" }, `Keep for all ${connectorLabel(g.apiName)} steps`), select), summary, h("div", { class: "actions" }, apply));
  return card;
}

/** Steps naming a missing key for a connector the flow lists nothing for: nothing to point them at. */
function orphanNote(json: string, groups: ConnectorGroup[]): HTMLElement | null {
  const listed = new Set(groups.map((g) => g.apiName.toLowerCase()));
  const orphans = danglingSteps(json).filter((d) => !listed.has((d.apiName ?? d.key.replace(/[_-]\d+$/, "")).toLowerCase()));
  if (!orphans.length) return null;
  const what = [...new Set(orphans.map((o) => `${o.key}${o.apiName ? ` (${connectorLabel(o.apiName)})` : ""}`))].join(", ");
  return h("p", { class: "note error" }, `Some steps name ${what}, but the flow's connection list has nothing for that connector, so Powerbench won't save changes to this flow. Re-pick the connection on those steps in the designer first.`);
}

/** Steps of this connector that name a key the flow's connectionReferences doesn't list. */
function danglingFor(json: string, apiName: string): string[] {
  return danglingSteps(json)
    .filter((d) => (d.apiName ?? d.key.replace(/[_-]\d+$/, "")).toLowerCase() === apiName.toLowerCase())
    .map((d) => d.key);
}

function danglingRow(keys: string[]): HTMLElement {
  const unique = [...new Set(keys)];
  return h(
    "div",
    { class: "cr-row" },
    h(
      "div",
      { class: "cr-text" },
      h("code", {}, unique.join(", ")),
      h("span", { class: "muted" }, `${keys.length} step${keys.length === 1 ? " names a connection key" : "s name connection keys"} the flow's connection list doesn't have (left behind by edits). Saving as is can make Power Automate check the step with the wrong connection.`),
    ),
    h("span", { class: "cr-badge cr-duplicate" }, "Needs fixing"),
  );
}

/** The extra lines of a plan's summary: steps repaired, and steps that block the save. */
function repairText(p: { fixed: number; unresolved: { key: string; apiName: string | null }[] }): string[] {
  const out: string[] = [];
  if (p.fixed) out.push(`${p.fixed} step${p.fixed === 1 ? "" : "s"} with a missing connection key ${p.fixed === 1 ? "is" : "are"} pointed at a listed one`);
  if (p.unresolved.length) {
    const what = [...new Set(p.unresolved.map((u) => `${u.key}${u.apiName ? ` (${connectorLabel(u.apiName)})` : ""}`))].join(", ");
    out.push(`can't save yet: ${what} isn't in the flow's connection list and Powerbench can't tell which one ${p.unresolved.length === 1 ? "it" : "they"} should use. Merge that connector first`);
  }
  return out;
}

/** Saves a My flows connection change all or nothing (see saveAllOrNothing), after a local backup. */
async function saveMyFlow(flow: LoadedFlow, orgUrl: string | undefined, json: string, force: boolean): Promise<{ tidied: boolean }> {
  await addBackup(backupScope(flow, orgUrl), flow.workflowId, { savedAt: new Date().toISOString(), name: flow.name, json: flow.json });
  return saveAllOrNothing(
    {
      save: (j, at, f) => saveLoadedFlow(flow, orgUrl, j, at, f),
      read: async () => (await openFlow({ environmentId: flow.environmentId ?? "", flowId: flow.workflowId })).json,
    },
    flow.json,
    json,
    flow.modifiedOn,
    force,
  );
}

const OUTCOME: Record<SaveRefused["outcome"], string> = {
  unchanged: "Checked again just now: your flow is exactly as it was. Nothing was changed.",
  restored: "Power Automate kept part of the change anyway, so Powerbench put your flow back as it was. Nothing is left half changed.",
  changed: "Power Automate kept part of the change and refused to put it back. Reload this tab to see the flow as it is; the version from before is under More ▾ → Earlier versions in the JSON tab.",
  unknown: "Powerbench couldn't read the flow again to check it. Reload this tab before trying again.",
};

/** "Check the Excel step": looks the file, table and connection up and says which one is missing. */
function excelCheck(json: string, environmentId: string | undefined): HTMLElement {
  const out = h("div", { class: "cr-excel-check" });
  const go = button("Check the Excel step", () => void run(), "btn");
  const run = async () => {
    // Asked inside the click (Chrome needs that); reading the file needs SharePoint access.
    if (!(await askSharePointAccess().catch(() => false))) {
      out.replaceChildren(h("p", {}, "Powerbench needs access to SharePoint to look the file up. Allow it when Chrome asks, then check again."));
      return;
    }
    go.disabled = true;
    go.textContent = "Checking…";
    out.replaceChildren();
    for (const step of excelSteps(json)) {
      const r = await checkExcelStep(step, json, environmentId);
      const mark = (ok: boolean | null) => (ok === true ? "✓" : ok === false ? "✗" : "?");
      out.append(
        h("p", {}, h("strong", {}, r.step)),
        h("p", {}, `${mark(r.file.ok)} File: ${r.file.text}`),
        h("p", {}, `${mark(r.table.ok)} Table: ${r.table.text}`),
        h("p", {}, `${mark(r.connection.ok)} Connection: ${r.connection.text}`),
        h("p", {}, h("strong", {}, r.verdict)),
      );
    }
    go.disabled = false;
    go.textContent = "Check again";
  };
  return h("div", {}, h("div", { class: "actions" }, go), out);
}

/** A save Power Automate refused, said plainly in the card (not a raw API dump in a toast). */
function showSaveError(card: HTMLElement, err: Error, json: string, environmentId?: string): void {
  card.querySelector(".cr-save-error")?.remove();
  const why = explainSaveError(err instanceof SaveRefused ? err.original : err, json);
  const box = h("div", { class: "note error cr-save-error" }, h("p", {}, h("strong", {}, "Not saved. "), why.summary));
  if (err instanceof SaveRefused) box.append(h("p", {}, h("strong", {}, OUTCOME[err.outcome])));
  if (why.steps.length) box.append(h("p", {}, `Step${why.steps.length > 1 ? "s" : ""} to check: `, h("strong", {}, why.steps.join(", "))));
  if (why.todo) box.append(h("p", {}, why.todo));
  if (/excelonlinebusiness/i.test(err.message) && excelSteps(json).length) box.append(excelCheck(json, environmentId));
  const details = h("details", {}, h("summary", {}, "Power Automate's message"), h("pre", { class: "cr-raw" }, err.message));
  box.append(details);
  card.append(box);
}
