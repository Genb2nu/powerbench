// API viewer: pick a solution, pick a table, get its names and a ready Web API URL,
// then run it and browse the records here or open it in a new tab.

import {
  cellText,
  getRecords,
  listSolutions,
  listSolutionTables,
  listTables,
  recordColumns,
  recordsUrl,
  SignInNeeded,
  type Records,
  type Solution,
  type TableInfo,
} from "../../shared/dataverse/client";
import { setEnvironmentUrl } from "../../shared/environments";
import { button, h } from "../dom";
import type { Situation, ToolActions } from "../tools";

const ALL = "";
const MAX_LISTED = 300;

type State = {
  orgUrl: string;
  solutions: Solution[] | "loading" | Error;
  solutionId: string;
  tables: TableInfo[] | "loading" | Error;
  filter: string;
  table: TableInfo | null;
  url: string;
  records: Records | "loading" | Error | null;
};

let state: State | null = null;
let root: HTMLElement | null = null;

export type ApiViewerHost = {
  situation: Situation;
  actions: ToolActions;
  /** Called after the user saves an org URL, so the panel can re-read it. */
  orgSaved(): void;
};

/**
 * Shows the API viewer in `body`. Calling it again for the same org keeps what the
 * user picked (the panel re-renders whenever the active tab changes).
 */
export function mountApiViewer(body: HTMLElement, host: ApiViewerHost): void {
  const { orgUrl, environmentId } = host.situation;
  if (!orgUrl) {
    root = null;
    body.replaceChildren(orgForm(environmentId, host));
    return;
  }
  if (state?.orgUrl === orgUrl && root && body.contains(root)) return;
  if (state?.orgUrl !== orgUrl) {
    // Start in the solution the user is working in, when the page shows one.
    const page = host.situation.page;
    state = freshState(orgUrl, "solutionId" in page ? (page.solutionId ?? ALL) : ALL);
  }
  root = h("div", { class: "view api" });
  body.replaceChildren(root);
  draw(host);
  if (state.solutions === "loading") void loadSolutions(host);
  if (state.tables === "loading") void loadTables(host);
}

function freshState(orgUrl: string, solutionId: string): State {
  return { orgUrl, solutions: "loading", solutionId, tables: "loading", filter: "", table: null, url: "", records: null };
}

// ---------- loading ----------

async function loadSolutions(host: ApiViewerHost): Promise<void> {
  const s = state!;
  try {
    s.solutions = await listSolutions(s.orgUrl);
  } catch (err) {
    s.solutions = err as Error;
  }
  if (state === s) draw(host);
}

async function loadTables(host: ApiViewerHost): Promise<void> {
  const s = state!;
  const solutionId = s.solutionId;
  s.tables = "loading";
  draw(host);
  try {
    const tables = solutionId ? await listSolutionTables(s.orgUrl, solutionId) : await listTables(s.orgUrl);
    if (s.solutionId === solutionId) s.tables = tables;
  } catch (err) {
    if (s.solutionId === solutionId) s.tables = err as Error;
  }
  if (state === s) draw(host);
}

async function run(host: ApiViewerHost): Promise<void> {
  const s = state!;
  const url = s.url;
  s.records = "loading";
  draw(host);
  try {
    const records = await getRecords(url, s.orgUrl);
    if (s.url === url) s.records = records;
  } catch (err) {
    if (s.url === url) s.records = err as Error;
  }
  if (state === s) draw(host);
}

// ---------- drawing ----------

function draw(host: ApiViewerHost): void {
  if (!root || !state) return;
  const s = state;
  const scroll = root.parentElement?.scrollTop ?? 0;
  const active = document.activeElement as HTMLElement | null;
  const refocus = active?.dataset.focusKey;

  const org = h(
    "div",
    { class: "org-line" },
    h("span", {}, "Dataverse "),
    h("strong", {}, new URL(s.orgUrl).hostname),
  );

  root.replaceChildren(org, solutionPicker(host), tablePicker(host));
  if (s.table) root.append(tableCard(host, s.table), results(s));

  if (root.parentElement) root.parentElement.scrollTop = scroll;
  if (refocus) {
    const el = root.querySelector<HTMLInputElement>(`[data-focus-key="${refocus}"]`);
    if (el) {
      el.focus();
      if (el instanceof HTMLInputElement) el.setSelectionRange(el.value.length, el.value.length);
    }
  }
}

function problem(err: Error): HTMLElement {
  return h("p", { class: err instanceof SignInNeeded ? "note warn" : "note error" }, err.message);
}

function solutionPicker(host: ApiViewerHost): HTMLElement {
  const s = state!;
  const field = h("label", { class: "field" }, h("span", { class: "field-label" }, "Solution"));
  if (s.solutions === "loading") return (field.append(h("span", { class: "muted" }, "Loading solutions…")), field);
  if (s.solutions instanceof Error) return (field.append(problem(s.solutions)), field);

  const select = h("select", { "aria-label": "Solution" });
  select.append(h("option", { value: ALL }, "All tables"));
  for (const sol of s.solutions) {
    const opt = h("option", { value: sol.solutionid }, sol.ismanaged ? `${sol.friendlyname} (managed)` : sol.friendlyname);
    if (sol.solutionid === s.solutionId) opt.selected = true;
    select.append(opt);
  }
  select.addEventListener("change", () => {
    s.solutionId = select.value;
    s.table = null;
    s.records = null;
    void loadTables(host);
  });
  field.append(select);
  return field;
}

function tablePicker(host: ApiViewerHost): HTMLElement {
  const s = state!;
  const wrap = h("div", { class: "field" }, h("span", { class: "field-label" }, "Table"));
  if (s.tables === "loading") return (wrap.append(h("span", { class: "muted" }, "Loading tables…")), wrap);
  if (s.tables instanceof Error) return (wrap.append(problem(s.tables)), wrap);
  if (s.tables.length === 0) {
    wrap.append(h("p", { class: "muted" }, "This solution has no tables."));
    return wrap;
  }

  const input = h("input", {
    type: "search",
    placeholder: `Filter ${s.tables.length} tables`,
    "aria-label": "Filter tables",
    "data-focus-key": "table-filter",
  });
  input.value = s.filter;
  input.addEventListener("input", () => {
    s.filter = input.value;
    draw(host);
  });

  const q = s.filter.trim().toLowerCase();
  const matches = s.tables.filter(
    (t) => !q || t.displayName.toLowerCase().includes(q) || t.logicalName.includes(q) || t.entitySetName.includes(q),
  );
  const list = h("div", { class: "table-list", role: "listbox", "aria-label": "Tables" });
  for (const t of matches.slice(0, MAX_LISTED)) {
    const item = h(
      "button",
      { type: "button", class: "table-item", role: "option", "aria-selected": String(s.table?.metadataId === t.metadataId) },
      h("span", {}, t.displayName),
      h("code", {}, t.logicalName),
    );
    item.addEventListener("click", () => {
      s.table = t;
      s.url = recordsUrl(s.orgUrl, t);
      s.records = null;
      draw(host);
      void run(host);
    });
    list.append(item);
  }
  if (matches.length === 0) list.append(h("p", { class: "muted pad" }, "No tables match."));
  if (matches.length > MAX_LISTED) list.append(h("p", { class: "muted pad" }, `Showing ${MAX_LISTED} of ${matches.length}. Type to narrow.`));
  wrap.append(input, list);
  return wrap;
}

function tableCard(host: ApiViewerHost, t: TableInfo): HTMLElement {
  const s = state!;
  const copyable = (label: string, value: string | null) =>
    value
      ? [
          h("dt", {}, label),
          h("dd", {}, button(value, () => host.actions.copy(value, `Copied ${value}`), "copy-value")),
        ]
      : [];
  const kv = h(
    "dl",
    { class: "kv" },
    ...copyable("Display name", t.displayName),
    ...copyable("Logical name", t.logicalName),
    ...copyable("Entity set", t.entitySetName),
    ...copyable("Primary ID", t.primaryId),
    ...copyable("Primary name", t.primaryName),
  );

  const url = h("textarea", { class: "url", rows: "3", spellcheck: "false", "aria-label": "Web API URL", "data-focus-key": "url" });
  url.value = s.url;
  url.addEventListener("input", () => (s.url = url.value.trim()));
  url.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void run(host);
    }
  });

  const actions = h(
    "div",
    { class: "actions" },
    button("Run", () => void run(host), "btn primary"),
    button("Copy URL", () => host.actions.copy(s.url, "Copied the Web API URL")),
    button("Open in new tab", () => host.actions.openTab(s.url)),
  );
  return h("section", { class: "card" }, kv, h("span", { class: "field-label" }, "Web API URL"), url, actions);
}

function results(s: State): HTMLElement {
  const wrap = h("section", { class: "results", "aria-live": "polite" });
  if (!s.records) return wrap;
  if (s.records === "loading") return (wrap.append(h("p", { class: "muted" }, "Running…")), wrap);
  if (s.records instanceof Error) return (wrap.append(problem(s.records)), wrap);

  const rows = Array.isArray(s.records.value) ? s.records.value : [s.records as unknown as Record<string, unknown>];
  const cols = recordColumns(rows);
  wrap.append(h("p", { class: "muted" }, rows.length === 1 ? "1 record" : `${rows.length} records`));
  if (rows.length === 0) return wrap;
  const table = h("table", {});
  table.append(h("thead", {}, h("tr", {}, ...cols.map((c) => h("th", { scope: "col" }, c)))));
  const tbody = h("tbody", {});
  for (const row of rows) tbody.append(h("tr", {}, ...cols.map((c) => h("td", {}, cellText(row, c)))));
  table.append(tbody);
  wrap.append(h("div", { class: "table-scroll" }, table));
  return wrap;
}

// ---------- no org URL yet ----------

function orgForm(environmentId: string | undefined, host: ApiViewerHost): HTMLElement {
  const input = h("input", { type: "url", placeholder: "https://yourorg.crm.dynamics.com", "aria-label": "Dataverse URL" });
  const error = h("p", { class: "note error" });
  error.hidden = true;
  const save = async () => {
    if (!environmentId) return;
    try {
      await setEnvironmentUrl(environmentId, input.value.trim());
      host.orgSaved();
    } catch (err) {
      error.textContent = (err as Error).message;
      error.hidden = false;
    }
  };
  input.addEventListener("keydown", (e) => e.key === "Enter" && void save());
  return h(
    "div",
    { class: "view" },
    h(
      "p",
      {},
      "Powerbench needs this environment's Dataverse address once. Find it in the admin center under the environment's Environment URL, or open the API viewer from a model-driven app page, where the address is read from the page.",
    ),
    h("label", { class: "field" }, h("span", { class: "field-label" }, "Dataverse URL"), input),
    error,
    h("div", { class: "actions" }, button("Save", () => void save(), "btn primary")),
  );
}
