// Data sources: what a canvas app connects to. Read from Dataverse, where each canvas app
// row keeps the connections it uses (connectionreferences) and the Dataverse tables it
// binds to (databasereferences), so nothing has to be unpacked from the app itself.

import { listCanvasApps, SignInNeeded, type CanvasApp } from "../../shared/dataverse/client";
import { connectorLabel } from "../../shared/flow/connrefs";
import { button, h } from "../dom";
import type { Situation, ToolActions } from "../tools";
import { orgForm } from "./org-form";

type State = {
  orgUrl: string;
  apps: CanvasApp[] | "loading" | Error;
  appId: string;
  filter: string;
};

let state: State | null = null;
let root: HTMLElement | null = null;

export type DataSourcesHost = { situation: Situation; actions: ToolActions; orgSaved(): void };

export function mountDataSources(body: HTMLElement, host: DataSourcesHost): void {
  const { orgUrl, environmentId, page } = host.situation;
  if (!orgUrl) {
    root = null;
    body.replaceChildren(orgForm(environmentId, host.orgSaved));
    return;
  }
  if (state?.orgUrl === orgUrl && root && body.contains(root)) return;
  // Start on the app the user has open, when the page shows one.
  if (state?.orgUrl !== orgUrl)
    state = { orgUrl, apps: "loading", appId: page.kind === "power-apps" ? (page.appId ?? "") : "", filter: "" };
  root = h("div", { class: "view" });
  body.replaceChildren(root);
  draw(host);
  if (state.apps === "loading") void load(host);
}

async function load(host: DataSourcesHost): Promise<void> {
  const s = state!;
  try {
    s.apps = await listCanvasApps(s.orgUrl);
  } catch (err) {
    s.apps = err as Error;
  }
  if (state === s) draw(host);
}

function draw(host: DataSourcesHost): void {
  if (!root || !state) return;
  const s = state;
  const scroll = root.parentElement?.scrollTop ?? 0;
  const hadFocus = document.activeElement === root.querySelector("#ds-filter");

  root.replaceChildren(
    h("div", { class: "org-line" }, h("span", {}, "Dataverse "), h("strong", {}, new URL(s.orgUrl).hostname)),
  );

  if (s.apps === "loading") return void root.append(h("p", { class: "muted" }, "Reading the environment's canvas apps…"));
  if (s.apps instanceof Error)
    return void root.append(h("p", { class: s.apps instanceof SignInNeeded ? "note warn" : "note error" }, s.apps.message));

  const apps = s.apps;
  if (!apps.length) return void root.append(h("p", { class: "note" }, "No canvas apps in this environment."));

  const q = s.filter.trim().toLowerCase();
  const listed = apps.filter((a) => !q || a.displayName.toLowerCase().includes(q));
  const chosen = apps.find((a) => a.id.toLowerCase() === s.appId.toLowerCase()) ?? listed[0] ?? apps[0]!;

  const filter = h("input", { type: "search", id: "ds-filter", placeholder: "Filter apps", "aria-label": "Filter apps", value: s.filter });
  filter.addEventListener("input", () => {
    s.filter = (filter as HTMLInputElement).value;
    draw(host);
  });

  const select = h("select", { "aria-label": "Canvas app" });
  for (const a of listed) {
    const o = h("option", { value: a.id }, `${a.displayName}${a.owner ? ` · ${a.owner}` : ""}`);
    if (a.id === chosen.id) o.selected = true;
    select.append(o);
  }
  select.addEventListener("change", () => {
    s.appId = (select as HTMLSelectElement).value;
    draw(host);
  });

  root.append(
    h("p", { class: "muted" }, `${apps.length} canvas app${apps.length === 1 ? "" : "s"}${q ? ` · ${listed.length} shown` : ""}`),
    h("div", { class: "actions" }, filter),
    h("label", { class: "field" }, h("span", { class: "field-label" }, "App"), select),
  );
  if (chosen) root.append(appCard(chosen, host));

  if (root.parentElement) root.parentElement.scrollTop = scroll;
  if (hadFocus) {
    const el = root.querySelector<HTMLInputElement>("#ds-filter");
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }
}

function appCard(a: CanvasApp, host: DataSourcesHost): HTMLElement {
  const card = h(
    "section",
    { class: "card cr-card" },
    h(
      "div",
      { class: "group-head" },
      h("h2", { class: "group-title" }, a.displayName),
      h("span", { class: "muted" }, `${a.version ? `version ${a.version.slice(0, 10)} · ` : ""}${a.modifiedOn ? `changed ${a.modifiedOn.slice(0, 10)}` : ""}`),
    ),
  );

  if (!a.connections.length && !a.tables.length)
    card.append(h("p", { class: "note" }, "This app records no connections or tables. Apps that only use static data, or that have never been saved since connections were added, look like this."));

  for (const c of a.connections) {
    const names = c.dataSources.length ? c.dataSources.join(", ") : "no named data source";
    card.append(
      h(
        "div",
        { class: "cr-ref" },
        h(
          "div",
          {},
          h("strong", {}, c.displayName || connectorLabel(c.connector)),
          h("div", { class: "muted" }, `${c.connector}${c.tier ? ` · ${c.tier}` : ""}${c.custom ? " · custom connector" : ""}`),
          h("div", { class: "muted" }, names),
          ...c.sets.map((set) => h("div", { class: "muted" }, `${set.set} → ${set.dataSources.join(", ") || "—"}`)),
        ),
        h("div", { class: "actions" }, button("Copy", () => host.actions.copy(c.connector, `Copied ${c.connector}`), "btn")),
      ),
    );
  }

  if (a.tables.length) {
    card.append(h("div", { class: "group-head" }, h("h2", { class: "group-title" }, `Dataverse tables (${a.tables.length})`)));
    for (const t of a.tables)
      card.append(
        h(
          "div",
          { class: "cr-ref" },
          h("div", {}, h("strong", {}, t.name), h("div", { class: "muted" }, `${t.logicalName}${t.entitySetName ? ` · ${t.entitySetName}` : ""}`)),
          h(
            "div",
            { class: "actions" },
            button("Logical name", () => host.actions.copy(t.logicalName, `Copied ${t.logicalName}`), "btn"),
            button("Entity set", () => host.actions.copy(t.entitySetName, `Copied ${t.entitySetName}`), "btn"),
          ),
        ),
      );
  }
  return card;
}
