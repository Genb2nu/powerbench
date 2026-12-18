// Save a copy of the open solution flow to another environment (for example dev -> UAT):
// pick the target, match each connection reference to one there, then create the flow
// (turned off) or update the one with the same name. No switching tabs.

import { dvGet, listConnectionReferences, listSolutions, SignInNeeded, type ConnectionReference, type Solution } from "../../shared/dataverse/client";
import { describeEnvironment, environmentText, getDiscoveredEnvironments, type DiscoveredEnvironment, type EnvironmentLabel } from "../../shared/env-list";
import { getKnownOrgs, rememberOrgUrl, type KnownOrg } from "../../shared/environments";
import { isPowerAutomateHost } from "../../shared/page";
import { addBackup } from "../../shared/flow/backups";
import { connectorLabel, readRefs, type FlowRef } from "../../shared/flow/connrefs";
import { autoMap, copyFlow, findFlowsByName, findSourceValues, retarget, type ExistingFlow, type RefMapping } from "../../shared/flow/copy";
import { openFlow, type LoadedFlow } from "../../shared/flow/load";
import { toSolutionFormat, UNSUPPORTED_NOTE } from "../../shared/flow/flowapi";
import { button, h } from "../dom";
import type { Situation, ToolActions } from "../tools";
import { orgForm } from "./org-form";
import { signInTo } from "../../shared/dataverse/signin";

type Target = {
  org: KnownOrg;
  refs: Map<string, ConnectionReference[]>;
  existing: ExistingFlow[];
  solutions: Solution[];
};

type State = {
  key: string;
  /** Dataverse address of the source, when it has one. */
  sourceOrg?: string;
  environmentId: string;
  /** The flow's own environment, by name. */
  source?: EnvironmentLabel;
  /** A My flows flow, read through the Power Automate API and copied as a solution flow. */
  myFlow?: boolean;
  sourceSolution?: string; // unique name
  flow?: LoadedFlow;
  refs: FlowRef[];
  orgs: KnownOrg[];
  /** Environments without a Dataverse database: listed, but a solution flow can't go there. */
  noDatabase: DiscoveredEnvironment[];
  refreshing?: boolean;
  /** The target the user picked, kept even while it loads or fails. */
  picked?: string;
  target?: Target | Error | "loading" | "signing-in";
  /** Orgs Powerbench already tried to sign in to by itself (once each). */
  signInTried?: Set<string>;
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
  const key = `${s.orgUrl}|${s.page.flowId}`;
  if (state?.key === key && root && body.contains(root)) return;
  root = h("div", { class: "view copy" });
  body.replaceChildren(root);
  if (state?.key !== key) {
    state = { key, sourceOrg: s.orgUrl, environmentId: s.environmentId ?? s.page.environmentId, refs: [], orgs: [], noDatabase: [], mapping: {}, name: "", mode: "create", solution: "", busy: false };
    void start(state, s.page.flowId, s.page.solutionId);
  }
  draw();
}

async function start(st: State, flowId: string, solutionId?: string): Promise<void> {
  try {
    const flow = await openFlow({ orgUrl: st.sourceOrg, environmentId: st.environmentId, flowId });
    st.myFlow = flow.source === "flowapi";
    // A My flows flow uses connections; as a solution flow it needs connection references, mapped below.
    st.flow = st.myFlow ? { ...flow, json: toSolutionFormat(flow.json) } : flow;
    st.refs = readRefs(st.flow.json);
    st.name = st.flow.name;
    await loadOrgs(st);
    if (solutionId && st.sourceOrg) {
      const sol = await dvGet<{ uniquename: string }>(st.sourceOrg, `solutions(${solutionId})?$select=uniquename`).catch(() => null);
      st.sourceSolution = sol?.uniquename;
    }
  } catch (err) {
    st.result = err as Error;
  }
  if (state === st) draw();
  // Nothing known yet: ask Power Automate straight away.
  if (st.flow && !st.orgs.length && !st.noDatabase.length) void refreshFromPortal(st);
}

async function loadOrgs(st: State): Promise<void> {
  st.source = await describeEnvironment(st.environmentId, st.sourceOrg);
  st.orgs = (await getKnownOrgs()).filter(
    (o) => o.orgUrl !== st.sourceOrg && (!o.environmentId || o.environmentId.toLowerCase() !== st.environmentId?.toLowerCase()),
  );
  st.noDatabase = (await getDiscoveredEnvironments()).filter((e) => !e.orgUrl && e.environmentId.toLowerCase() !== st.environmentId?.toLowerCase()).sort((a, b) => a.displayName.localeCompare(b.displayName));
}

const REASONS: Record<string, string> = {
  "not-signed-in-yet": "Power Automate hasn't finished signing in on that tab. Wait a few seconds and refresh again.",
  "not-ready": "Reload the Power Automate tab once (it was open before Powerbench was installed or updated), then refresh again.",
  timeout: "Power Automate didn't answer in time. Try again.",
  network: "Couldn't reach the Power Automate service.",
  empty: "Power Automate returned no environments.",
  "http-401": "Power Automate's sign-in on that tab has expired. Reload the tab, then refresh again.",
  "http-403": "Power Automate refused to list environments for this account.",
};

/** Asks an open Power Automate tab for the account's environments (it calls the portal's own API). */
async function refreshFromPortal(st: State): Promise<void> {
  st.refreshing = true;
  draw();
  const tabs = (await chrome.tabs.query({})).filter((t) => {
    try {
      return t.id !== undefined && !!t.url && isPowerAutomateHost(new URL(t.url).hostname);
    } catch {
      return false;
    }
  });
  let message = "Open Power Automate in a tab, then refresh again.";
  for (const tab of tabs) {
    const r = (await chrome.tabs.sendMessage(tab.id!, { type: "powerbench:list-environments" }).catch(() => ({ ok: false, reason: "not-ready" }))) as {
      ok: boolean;
      count?: number;
      reason?: string;
    };
    if (r.ok) {
      message = `Found ${r.count} environment${r.count === 1 ? "" : "s"}.`;
      break;
    }
    message = REASONS[r.reason ?? ""] ?? `Couldn't list environments (${r.reason}).`;
  }
  await loadOrgs(st);
  st.refreshing = false;
  act.toast(message);
  if (state === st) draw();
}

async function pickTarget(st: State, org: KnownOrg): Promise<void> {
  await readTarget(st, org);
  // Not signed in to that environment's own address yet: sign in once by ourselves, then read again.
  st.signInTried ??= new Set();
  if (st.target instanceof SignInNeeded && st.picked === org.orgUrl && !st.signInTried.has(org.orgUrl)) {
    st.signInTried.add(org.orgUrl);
    await signInThenRead(st, org);
  }
}

async function signInThenRead(st: State, org: KnownOrg): Promise<void> {
  st.target = "signing-in";
  draw();
  const ok = await signInTo(org.orgUrl);
  if (state !== st || st.picked !== org.orgUrl) return;
  if (ok) await readTarget(st, org);
  else {
    st.target = new SignInNeeded(org.orgUrl);
    draw();
  }
}

/** Why the target needs a sign-in, by name, with a button that signs in and reads it again. */
function signInNote(st: State, err: SignInNeeded): HTMLElement {
  const org = st.orgs.find((o) => o.orgUrl === err.orgUrl) ?? { orgUrl: err.orgUrl };
  const host = new URL(err.orgUrl).hostname;
  const name = org.displayName ?? host;
  return h(
    "div",
    { class: "note warn" },
    h("p", {}, h("strong", {}, `Powerbench isn't signed in to ${name} yet.`)),
    h(
      "p",
      {},
      `It reads each environment through its own Dataverse address (${host}), with the browser's sign-in for that address. Being signed in to Power Automate doesn't cover it, because the portal never opens that address. Environments you've opened a model-driven app in already work, which is why the others are fine.`,
    ),
    h(
      "div",
      { class: "actions" },
      button(`Sign in to ${name}`, () => void signInThenRead(st, org), "btn primary"),
    ),
    h("p", { class: "muted" }, "This opens the address in a tab; it usually signs in by itself and closes. If Microsoft asks for something, the tab comes to the front: finish there and Powerbench carries on."),
  );
}

async function readTarget(st: State, org: KnownOrg): Promise<void> {
  st.picked = org.orgUrl;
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
    h(
      "div",
      { class: "fe-meta" },
      h("strong", {}, st.flow.name),
      h("span", { class: "fe-sub" }, st.myFlow ? "My flows flow (read through the Power Automate API)" : "Solution flow"),
    ),
    routeCard(st),
    st.myFlow
      ? h(
          "p",
          { class: "note" },
          "This is a My flows flow, which uses connections rather than connection references. The copy is created as a solution flow in the target's Dataverse: pick a connection reference there for each connector below, and the copy uses those. Your original flow and its connections are not changed. ",
          h("span", { class: "muted", title: UNSUPPORTED_NOTE }, "(Read through an API Microsoft doesn't support for direct use.)"),
        )
      : null,
    targetPicker(st),
  ];
  const t = st.target;
  if (t === "loading") parts.push(h("p", { class: "muted" }, "Reading the target environment…"));
  else if (t === "signing-in") parts.push(h("p", { class: "muted" }, "Signing in to the target environment in a background tab…"));
  else if (t instanceof SignInNeeded) parts.push(signInNote(st, t));
  else if (t instanceof Error) parts.push(problem(t));
  else if (t) parts.push(mappingCard(st, t), whereCard(st, t), warningsCard(st), runCard(st, t));
  if (st.result && !(st.result instanceof Error && !st.target)) parts.push(resultNote(st));
  root.replaceChildren(...parts.filter((p): p is HTMLElement => !!p));
}

/** Source and target side by side, so it's plain which environment is read and which is written. */
function routeCard(st: State): HTMLElement {
  const src = st.source ?? { environmentId: st.environmentId, host: st.sourceOrg ? new URL(st.sourceOrg).hostname : undefined };
  const picked = st.orgs.find((o) => o.orgUrl === st.picked);
  const side = (label: string, cls: string, name: string, detail: string | undefined, note?: string) =>
    h(
      "div",
      { class: `route-side ${cls}` },
      h("span", { class: "route-label" }, label),
      h("strong", { class: "route-name" }, name),
      detail ? h("span", { class: "route-detail" }, detail) : null,
      note ? h("span", { class: "route-detail" }, note) : null,
    );
  const from = side("From (read only)", "route-from", environmentText(src), src.host, st.myFlow ? "My flows" : undefined);
  const to = picked
    ? side(
        "To (the copy is written here)",
        "route-to",
        picked.displayName ? `${picked.displayName}${picked.sku ? ` (${picked.sku})` : ""}` : new URL(picked.orgUrl).hostname,
        new URL(picked.orgUrl).hostname,
      )
    : side("To", "route-to route-empty", "Not chosen yet", "Pick the target environment below");
  return h("div", { class: "route", role: "group", "aria-label": "Copy from and to" }, from, h("span", { class: "route-arrow", "aria-hidden": "true" }, "→"), to);
}

function targetPicker(st: State): HTMLElement {
  const select = h("select", { "aria-label": "Target environment" });
  const empty = !st.orgs.length && !st.noDatabase.length;
  select.append(h("option", { value: "" }, empty ? "No environments found yet: press Refresh list" : "Choose the target environment"));
  const viewOnly = (o: KnownOrg) => o.canCreateFlows === false;
  const option = (o: KnownOrg) => {
    const host = new URL(o.orgUrl).hostname;
    const name = o.displayName ? `${o.displayName}${o.sku ? ` (${o.sku})` : ""} · ${host}` : host;
    const opt = h("option", { value: o.orgUrl }, viewOnly(o) ? `${name} · view only` : name);
    if (st.picked === o.orgUrl) opt.selected = true;
    return opt;
  };
  // Grouped like Power Automate's own picker: where you can build flows, then the rest.
  const build = st.orgs.filter((o) => !viewOnly(o));
  const other = st.orgs.filter(viewOnly);
  if (other.length) {
    if (build.length) select.append(h("optgroup", { label: "Build flows" }, ...build.map(option)));
    select.append(h("optgroup", { label: "Other environments (you may only view flows here)" }, ...other.map(option)));
  } else {
    select.append(...build.map(option));
  }
  if (st.noDatabase.length) {
    const group = h("optgroup", { label: "No Dataverse database: solution flows can't be copied here" });
    for (const e of st.noDatabase) group.append(h("option", { value: "", disabled: "" }, `${e.displayName}${e.sku ? ` (${e.sku})` : ""}`));
    select.append(group);
  }
  const picked = st.orgs.find((o) => o.orgUrl === st.picked);
  const viewOnlyNote =
    picked && viewOnly(picked)
      ? h("p", { class: "note warn" }, `Power Automate lists ${picked.displayName ?? "this environment"} under "Other environments": you can view flows there but may not be allowed to create them, so the copy may fail.`)
      : null;
  const refresh = button(st.refreshing ? "Refreshing…" : "Refresh list", () => void refreshFromPortal(st));
  refresh.disabled = !!st.refreshing;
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
    h("div", { class: "inline" }, select, refresh),
    viewOnlyNote,
    h("div", { class: "inline" }, input, add),
  );
}

function mappingCard(st: State, t: Target): HTMLElement {
  const card = h("section", { class: "card" }, h("span", { class: "field-label" }, "Connection references in the target"));
  if (st.refs.length === 0) card.append(h("p", { class: "muted" }, "This flow uses no connection references."));
  for (const r of st.refs) {
    const list = t.refs.get(r.apiName) ?? [];
    const label = h("div", { class: "cr-text" }, h("span", {}, connectorLabel(r.apiName)), h("code", { class: "muted" }, `now ${r.logicalName || `connection ${r.key}`}`));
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
  const host = t.org.displayName ?? new URL(t.org.orgUrl).hostname;
  const go = button(st.busy ? "Copying…" : st.mode === "update" ? `Update the flow in ${host}` : `Create the copy in ${host}`, () => void run(st, t), "btn primary");
  go.disabled = st.busy || missing.length > 0;
  const note =
    missing.length > 0
      ? h("p", { class: "note error" }, `Create a ${missing.map((m) => connectorLabel(m.apiName)).join(", ")} connection reference in the target first.`)
      : h("p", { class: "muted" }, st.mode === "update" ? "The flow there keeps its on/off state." : "The new flow starts turned off, so you can check it before turning it on.");
  return h("div", { class: "actions-col" }, note, h("div", { class: "actions" }, go));
}

async function run(st: State, t: Target): Promise<void> {
  const host = t.org.displayName ?? new URL(t.org.orgUrl).hostname;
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
  const host = r.org.displayName ?? new URL(r.org.orgUrl).hostname;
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
