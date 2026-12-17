// Save a copy of the open solution flow to another environment (for example dev -> UAT):
// pick the target, match each connection reference to one there, then create the flow
// (turned off) or update the one with the same name. No switching tabs.

import { dvGet, listConnectionReferences, listSolutions, SignInNeeded, type ConnectionReference, type Solution } from "../../shared/dataverse/client";
import { getKnownOrgs, rememberOrgUrl, type KnownOrg } from "../../shared/environments";
import { addBackup } from "../../shared/flow/backups";
import { connectorLabel, readRefs, type FlowRef } from "../../shared/flow/connrefs";
import { autoMap, copyFlow, findFlowsByName, findSourceValues, retarget, type ExistingFlow, type RefMapping } from "../../shared/flow/copy";
import { loadFlow, type LoadedFlow } from "../../shared/flow/load";
import { button, h } from "../dom";
import type { Situation, ToolActions } from "../tools";
import { orgForm } from "./org-form";

type Target = {
  org: KnownOrg;
  refs: Map<string, ConnectionReference[]>;
  existing: ExistingFlow[];
  solutions: Solution[];
};

type State = {
  key: string;
  sourceOrg: string;
  sourceSolution?: string; // unique name
  flow?: LoadedFlow;
  refs: FlowRef[];
  orgs: KnownOrg[];
  target?: Target | Error | "loading";
  mapping: RefMapping;
  name: string;
  mode: "create" | "update";
  solution: string;
  result?: { id: string; org: KnownOrg; updated: boolean } | Error;
  busy: boolean;
};

let state: State | undefined;
let root: HTMLElement | undefined;
let act: ToolActions;

export function mountCopyEnv(body: HTMLElement, s: Situation, actions: ToolActions, orgSaved: () => void): void {
  act = actions;
  if (s.page.kind !== "flow") {
    root = undefined;
    body.replaceChildren(h("p", { class: "note" }, "Open a solution flow in Power Automate to copy it."));
    return;
  }
  if (!s.orgUrl) {
    root = undefined;
    body.replaceChildren(orgForm(s.environmentId, orgSaved));
    return;
  }
  const key = `${s.orgUrl}|${s.page.flowId}`;
  if (state?.key === key && root && body.contains(root)) return;
  root = h("div", { class: "view copy" });
  body.replaceChildren(root);
  if (state?.key !== key) {
    state = { key, sourceOrg: s.orgUrl, refs: [], orgs: [], mapping: {}, name: "", mode: "create", solution: "", busy: false };
    void start(state, s.page.flowId, s.page.solutionId);
  }
  draw();
}

async function start(st: State, flowId: string, solutionId?: string): Promise<void> {
  try {
    st.flow = await loadFlow(st.sourceOrg, flowId);
    st.refs = readRefs(st.flow.json);
    st.name = st.flow.name;
    st.orgs = (await getKnownOrgs()).filter((o) => o.orgUrl !== st.sourceOrg);
    if (solutionId) {
      const sol = await dvGet<{ uniquename: string }>(st.sourceOrg, `solutions(${solutionId})?$select=uniquename`).catch(() => null);
      st.sourceSolution = sol?.uniquename;
    }
  } catch (err) {
    st.result = err as Error;
  }
  if (state === st) draw();
}

async function pickTarget(st: State, org: KnownOrg): Promise<void> {
  st.target = "loading";
  st.result = undefined;
  draw();
  try {
    const apis = [...new Set(st.refs.map((r) => r.apiName))];
    const refs = new Map<string, ConnectionReference[]>();
    await Promise.all(apis.map(async (a) => refs.set(a, await listConnectionReferences(org.orgUrl, a))));
    const [existing, solutions] = await Promise.all([
      findFlowsByName(org.orgUrl, st.name),
      listSolutions(org.orgUrl).then((l) => l.filter((x) => !x.ismanaged && x.uniquename !== "Default")),
    ]);
    st.target = { org, refs, existing, solutions };
    st.mapping = autoMap(st.refs, refs);
    st.mode = existing.length ? "update" : "create";
    st.solution = solutions.find((x) => x.uniquename === st.sourceSolution)?.uniquename ?? "";
  } catch (err) {
    st.target = err as Error;
  }
  if (state === st) draw();
}

function problem(err: Error): HTMLElement {
  return h("p", { class: err instanceof SignInNeeded ? "note warn" : "note error" }, err.message);
}

function draw(): void {
  const st = state;
  if (!root || !st) return;
  if (!st.flow) {
    root.replaceChildren(st.result instanceof Error ? problem(st.result) : h("p", { class: "muted" }, "Loading the flow…"));
    return;
  }
  const parts: (HTMLElement | null)[] = [
    h("div", { class: "fe-meta" }, h("strong", {}, st.flow.name), h("span", { class: "fe-sub" }, `From ${new URL(st.sourceOrg).hostname}`)),
    targetPicker(st),
  ];
  const t = st.target;
  if (t === "loading") parts.push(h("p", { class: "muted" }, "Reading the target environment…"));
  else if (t instanceof Error) parts.push(problem(t));
  else if (t) parts.push(mappingCard(st, t), whereCard(st, t), warningsCard(st), runCard(st, t));
  if (st.result && !(st.result instanceof Error && !st.target)) parts.push(resultNote(st));
  root.replaceChildren(...parts.filter((p): p is HTMLElement => !!p));
}

function targetPicker(st: State): HTMLElement {
  const select = h("select", { "aria-label": "Target environment" });
  select.append(h("option", { value: "" }, st.orgs.length ? "Choose the target environment" : "No other environments known yet: reload the Power Automate tab"));
  for (const o of st.orgs) {
    const host = new URL(o.orgUrl).hostname;
    const text = o.displayName ? `${o.displayName}${o.sku ? ` (${o.sku})` : ""} · ${host}` : host;
    const opt = h("option", { value: o.orgUrl }, text);
    if (st.target && !(st.target instanceof Error) && st.target !== "loading" && st.target.org.orgUrl === o.orgUrl) opt.selected = true;
    select.append(opt);
  }
  select.addEventListener("change", () => {
    const org = st.orgs.find((o) => o.orgUrl === select.value);
    if (org) void pickTarget(st, org);
  });

  const input = h("input", { type: "url", placeholder: "or paste https://yourorg-uat.crm.dynamics.com", "aria-label": "Other environment address" });
  const add = button("Use", async () => {
    try {
      const url = await rememberOrgUrl(input.value.trim());
      if (url === st.sourceOrg) return act.toast("That's the environment the flow is already in.");
      const org = { orgUrl: url };
      if (!st.orgs.some((o) => o.orgUrl === url)) st.orgs.push(org);
      void pickTarget(st, org);
    } catch (err) {
      act.toast((err as Error).message);
    }
  });
  return h(
    "div",
    { class: "field" },
    h("span", { class: "field-label" }, "Copy to"),
    select,
    h("div", { class: "inline" }, input, add),
  );
}

function mappingCard(st: State, t: Target): HTMLElement {
  const card = h("section", { class: "card" }, h("span", { class: "field-label" }, "Connection references in the target"));
  if (st.refs.length === 0) card.append(h("p", { class: "muted" }, "This flow uses no connection references."));
  for (const r of st.refs) {
    const list = t.refs.get(r.apiName) ?? [];
    const label = h("div", { class: "cr-text" }, h("span", {}, connectorLabel(r.apiName)), h("code", { class: "muted" }, `now ${r.logicalName ?? r.key}`));
    if (list.length === 0) {
      card.append(h("div", { class: "cr-row" }, label, h("span", { class: "cr-badge cr-not-found" }, "None there")));
      continue;
    }
    const select = h("select", { "aria-label": `Target reference for ${r.key}` });
    for (const ref of list) {
      const o = h("option", { value: ref.logicalName }, `${ref.displayName}${ref.owner ? ` · ${ref.owner}` : ""}${ref.connectionId ? "" : " · no connection yet"}`);
      if (st.mapping[r.key] === ref.logicalName) o.selected = true;
      select.append(o);
    }
    select.addEventListener("change", () => (st.mapping[r.key] = select.value));
    card.append(h("div", { class: "map-row" }, label, select));
  }
  return card;
}

function whereCard(st: State, t: Target): HTMLElement {
  const card = h("section", { class: "card" });
  const name = h("input", { type: "text", "aria-label": "Flow name in the target" });
  name.value = st.name;
  name.addEventListener("change", async () => {
    st.name = name.value.trim() || st.flow!.name;
    t.existing = await findFlowsByName(t.org.orgUrl, st.name).catch(() => []);
    st.mode = t.existing.length ? "update" : "create";
    draw();
  });
  card.append(h("label", { class: "field" }, h("span", { class: "field-label" }, "Name in the target"), name));

  if (t.existing.length) {
    const radio = (mode: State["mode"], text: string) => {
      const r = h("input", { type: "radio", name: "copy-mode", value: mode });
      r.checked = st.mode === mode;
      r.addEventListener("change", () => {
        st.mode = mode;
        draw();
      });
      return h("label", { class: "radio" }, r, text);
    };
    card.append(
      h("p", { class: "note warn" }, `A flow called "${st.name}" already exists there.`),
      radio("update", "Update that flow (its current version is backed up first)"),
      radio("create", "Create another copy next to it"),
    );
  }

  if (st.mode === "create") {
    const sel = h("select", { "aria-label": "Solution in the target" });
    sel.append(h("option", { value: "" }, "Don't add to a solution"));
    for (const s of t.solutions) {
      const o = h("option", { value: s.uniquename }, s.friendlyname);
      if (s.uniquename === st.solution) o.selected = true;
      sel.append(o);
    }
    sel.addEventListener("change", () => (st.solution = sel.value));
    card.append(h("label", { class: "field" }, h("span", { class: "field-label" }, "Add to solution"), sel));
  }
  return card;
}

function warningsCard(st: State): HTMLElement | null {
  const warnings = findSourceValues(st.flow!.json, st.sourceOrg);
  if (!warnings.length) return null;
  const list = h("ul", { class: "warn-list" });
  for (const w of warnings) list.append(h("li", {}, h("span", {}, w.text), h("code", { class: "muted" }, w.where)));
  return h(
    "details",
    { class: "card warn-card" },
    h("summary", {}, `Check ${warnings.length} value${warnings.length === 1 ? "" : "s"} that may still point at the source`),
    list,
  );
}

function runCard(st: State, t: Target): HTMLElement {
  const missing = st.refs.filter((r) => !st.mapping[r.key]);
  const host = new URL(t.org.orgUrl).hostname;
  const go = button(st.busy ? "Copying…" : st.mode === "update" ? `Update the flow in ${host}` : `Create the copy in ${host}`, () => void run(st, t), "btn primary");
  go.disabled = st.busy || missing.length > 0;
  const note =
    missing.length > 0
      ? h("p", { class: "note error" }, `Create a ${missing.map((m) => connectorLabel(m.apiName)).join(", ")} connection reference in the target first.`)
      : h("p", { class: "muted" }, st.mode === "update" ? "The flow there keeps its on/off state." : "The new flow starts turned off, so you can check it before turning it on.");
  return h("div", { class: "actions-col" }, note, h("div", { class: "actions" }, go));
}

async function run(st: State, t: Target): Promise<void> {
  const host = new URL(t.org.orgUrl).hostname;
  const updating = st.mode === "update" ? t.existing[0] : undefined;
  if (!confirm(updating ? `Replace "${updating.name}" in ${host} with this version?` : `Create "${st.name}" in ${host}?`)) return;
  st.busy = true;
  st.result = undefined;
  draw();
  try {
    const json = retarget(st.flow!.json, st.mapping);
    if (updating) {
      const cur = await dvGet<{ clientdata: string | null }>(t.org.orgUrl, `workflows(${updating.workflowid})?$select=clientdata`);
      if (cur.clientdata) {
        await addBackup(t.org.orgUrl, updating.workflowid, { savedAt: new Date().toISOString(), name: updating.name, json: JSON.stringify(JSON.parse(cur.clientdata), null, 2) });
      }
    }
    const id = await copyFlow({
      targetOrgUrl: t.org.orgUrl,
      name: st.name,
      json,
      updateId: updating?.workflowid,
      solutionUniqueName: updating ? undefined : st.solution || undefined,
    });
    st.result = { id, org: t.org, updated: !!updating };
  } catch (err) {
    st.result = err as Error;
  }
  st.busy = false;
  draw();
}

function resultNote(st: State): HTMLElement {
  const r = st.result!;
  if (r instanceof Error) return problem(r);
  const host = new URL(r.org.orgUrl).hostname;
  const box = h("div", { class: "note ok" }, h("p", {}, r.updated ? `Updated the flow in ${host}.` : `Created the copy in ${host}. It is turned off.`));
  if (r.org.environmentId) {
    box.append(
      button("Open it in Power Automate", () => act.openTab(`https://make.powerautomate.com/environments/${r.org.environmentId}/flows/${r.id}/details`)),
    );
  } else {
    box.append(h("p", { class: "muted" }, "Open Power Automate in that environment to check it and turn it on."));
  }
  return box;
}
