// SharePoint IDs: pick a site, a library or list, then a file and an Excel table (or a list
// item) and get the identifiers the Excel Online (Business) and SharePoint connectors
// store, without adding a throwaway action in the designer to read them.

import {
  askSharePointAccess,
  excelParameters,
  hasSharePointAccess,
  listParameters,
  readChildren,
  readItems,
  readLists,
  readSite,
  readTables,
  recentSites,
  rememberSite,
  searchSites,
  SharePointSignIn,
  siteFromUrl,
  driveId,
  type DriveItem,
  type ExcelTable,
  type ListItem,
  type Site,
  type SpList,
} from "../../shared/sharepoint";
import { button, h } from "../dom";
import type { ToolActions } from "../tools";

type State = {
  site?: Site;
  lists?: SpList[];
  list?: SpList;
  path: DriveItem[]; // folders opened, from the library root
  children?: DriveItem[];
  file?: DriveItem;
  tables?: { tables: ExcelTable[]; idsKnown: boolean };
  table?: ExcelTable;
  items?: ListItem[];
  item?: ListItem;
  busy?: string;
  error?: Error;
  found?: { url: string; title: string }[];
};

let st: State = { path: [] };
let root: HTMLElement | undefined;
let act: ToolActions;
/** Set inside the flow editor: puts the block at the cursor. */
let insertAt: ((text: string) => void) | undefined;

export function mountSharePointIds(body: HTMLElement, actions: ToolActions, insert?: (text: string) => void): void {
  act = actions;
  insertAt = insert;
  root = h("div", { class: "view sp" });
  body.replaceChildren(root);
  void draw();
}

const isWorkbook = (name: string) => /\.(xlsx|xlsm|xlsb)$/i.test(name);

async function step(label: string, run: () => Promise<void>): Promise<void> {
  st.busy = label;
  st.error = undefined;
  void draw();
  try {
    await run();
  } catch (err) {
    st.error = err as Error;
  }
  st.busy = undefined;
  void draw();
}

async function openSite(input: string): Promise<void> {
  let url: string;
  try {
    url = siteFromUrl(input);
  } catch (err) {
    return act.toast((err as Error).message);
  }
  try {
    if (!(await hasSharePointAccess()) && !(await askSharePointAccess())) return act.toast("Powerbench needs permission to read SharePoint for this.");
  } catch (err) {
    return act.toast((err as Error).message);
  }
  st = { path: [] };
  await step("Reading the site…", async () => {
    st.site = await readSite(url);
    st.lists = await readLists(st.site.url);
    await rememberSite(st.site.url);
  });
}

async function pickList(id: string): Promise<void> {
  const list = st.lists?.find((l) => l.id === id);
  Object.assign(st, { list, path: [], children: undefined, file: undefined, tables: undefined, table: undefined, items: undefined, item: undefined });
  if (!list || !st.site) return void draw();
  const site = st.site;
  if (list.library) await step("Reading the library…", async () => void (st.children = await readChildren(site.url, driveId(site.siteId, site.webId, list.id))));
  else await step("Reading the list…", async () => void (st.items = await readItems(site.url, list.id)));
}

async function openFolder(folder: DriveItem | undefined, depth: number): Promise<void> {
  const site = st.site!;
  const drive = driveId(site.siteId, site.webId, st.list!.id);
  st.path = folder ? [...st.path.slice(0, depth), folder] : [];
  Object.assign(st, { file: undefined, tables: undefined, table: undefined });
  await step("Opening the folder…", async () => void (st.children = await readChildren(site.url, drive, folder?.id)));
}

async function pickFile(file: DriveItem): Promise<void> {
  Object.assign(st, { file, tables: undefined, table: undefined });
  if (!isWorkbook(file.name)) return void draw();
  const site = st.site!;
  await step("Reading the workbook's tables…", async () => {
    st.tables = await readTables(site.url, driveId(site.siteId, site.webId, st.list!.id), file.id);
    st.table = st.tables.tables[0];
  });
}

// ---------- drawing ----------

async function draw(): Promise<void> {
  if (!root) return;
  const parts: (HTMLElement | null)[] = [await sitePicker()];
  if (st.busy) parts.push(h("p", { class: "muted" }, st.busy));
  if (st.error) parts.push(h("p", { class: st.error instanceof SharePointSignIn ? "note warn" : "note error" }, st.error.message));
  if (st.site && st.lists) parts.push(listPicker());
  if (st.list?.library && st.children) parts.push(fileBrowser());
  if (st.file && isWorkbook(st.file.name) && st.tables) parts.push(tablePicker());
  if (st.list && !st.list.library && st.items) parts.push(itemPicker());
  parts.push(results());
  root.replaceChildren(...parts.filter((p): p is HTMLElement => !!p));
}

async function sitePicker(): Promise<HTMLElement> {
  const input = h("input", { type: "url", placeholder: "Paste a SharePoint site or file link", "aria-label": "SharePoint site address" });
  if (st.site) input.value = st.site.url;
  input.addEventListener("keydown", (e) => e.key === "Enter" && void openSite(input.value));
  const recent = await recentSites();
  const chips = recent.length
    ? h(
        "div",
        { class: "sp-recent" },
        ...recent.map((u) => button(u.replace(/^https:\/\//, ""), () => void openSite(u), `chip-btn${st.site?.url === u ? " on" : ""}`)),
      )
    : null;

  // Search sites on the tenant last used.
  let search: HTMLElement | null = null;
  const origin = recent[0] ? new URL(recent[0]).origin : st.site ? new URL(st.site.url).origin : undefined;
  if (origin) {
    const q = h("input", { type: "search", placeholder: `Find a site on ${new URL(origin).hostname}`, "aria-label": "Find a site" });
    const go = () =>
      void step("Searching…", async () => {
        st.found = await searchSites(origin, q.value.trim());
      });
    q.addEventListener("keydown", (e) => e.key === "Enter" && go());
    search = h("div", { class: "inline" }, q, button("Find", go));
  }
  const found = st.found?.length
    ? h("div", { class: "sp-found" }, ...st.found.map((f) => button(`${f.title} · ${f.url.replace(/^https:\/\/[^/]+/, "")}`, () => void openSite(f.url), "sp-row")))
    : st.found
      ? h("p", { class: "muted" }, "No sites found.")
      : null;

  return h(
    "div",
    { class: "field" },
    h("span", { class: "field-label" }, "Site"),
    h("div", { class: "inline" }, input, button("Open", () => void openSite(input.value), "btn primary")),
    chips,
    search,
    found,
  );
}

function listPicker(): HTMLElement {
  const sel = h("select", { "aria-label": "Library or list" });
  sel.append(h("option", { value: "" }, "Choose a library (files) or a list"));
  const libs = st.lists!.filter((l) => l.library);
  const lists = st.lists!.filter((l) => !l.library);
  const opt = (l: SpList) => {
    const o = h("option", { value: l.id }, `${l.title} · ${l.itemCount} item${l.itemCount === 1 ? "" : "s"}`);
    if (st.list?.id === l.id) o.selected = true;
    return o;
  };
  if (libs.length) sel.append(h("optgroup", { label: "Document libraries" }, ...libs.map(opt)));
  if (lists.length) sel.append(h("optgroup", { label: "Lists" }, ...lists.map(opt)));
  sel.addEventListener("change", () => void pickList(sel.value));
  return h("label", { class: "field" }, h("span", { class: "field-label" }, `In ${st.site!.title}`), sel);
}

function fileBrowser(): HTMLElement {
  const crumbs = h(
    "div",
    { class: "sp-crumbs" },
    button(st.list!.title, () => void openFolder(undefined, 0), "sp-crumb"),
    ...st.path.flatMap((f, i) => [h("span", { class: "muted" }, " / "), button(f.name, () => void openFolder(f, i), "sp-crumb")]),
  );
  const rows = st.children!.map((c) =>
    button(
      `${c.folder ? "📁 " : isWorkbook(c.name) ? "📗 " : "📄 "}${c.name}`,
      () => void (c.folder ? openFolder(c, st.path.length) : pickFile(c)),
      `sp-row${st.file?.id === c.id ? " on" : ""}`,
    ),
  );
  return h(
    "div",
    { class: "card sp-files" },
    crumbs,
    rows.length ? h("div", { class: "sp-list" }, ...rows) : h("p", { class: "muted" }, "This folder is empty."),
  );
}

function tablePicker(): HTMLElement {
  const t = st.tables!;
  if (!t.idsKnown) {
    const input = h("input", { type: "text", placeholder: "Table1", "aria-label": "Table name", value: st.table?.name ?? "" });
    input.addEventListener("change", () => {
      st.table = input.value.trim() ? { name: input.value.trim() } : undefined;
      void draw();
    });
    return h(
      "label",
      { class: "field" },
      h("span", { class: "field-label" }, "Table"),
      input,
      h("span", { class: "muted" }, "SharePoint didn't list this workbook's tables, so type the table's name (from Excel's Table Design tab). The Excel connector accepts the name in place of the ID."),
    );
  }
  if (!t.tables.length) return h("p", { class: "note warn" }, "This workbook has no tables. Format the range as a table in Excel first.");
  const sel = h("select", { "aria-label": "Table" });
  for (const x of t.tables) {
    const o = h("option", { value: x.id ?? x.name }, x.name);
    if ((st.table?.id ?? st.table?.name) === (x.id ?? x.name)) o.selected = true;
    sel.append(o);
  }
  sel.addEventListener("change", () => {
    st.table = t.tables.find((x) => (x.id ?? x.name) === sel.value);
    void draw();
  });
  return h("label", { class: "field" }, h("span", { class: "field-label" }, "Table"), sel);
}

function itemPicker(): HTMLElement {
  const sel = h("select", { "aria-label": "Item" });
  sel.append(h("option", { value: "" }, st.items!.length ? "Any item (or pick one for its ID)" : "This list has no items"));
  for (const i of st.items!) {
    const o = h("option", { value: String(i.id) }, `${i.id}${i.title ? ` · ${i.title}` : ""}`);
    if (st.item?.id === i.id) o.selected = true;
    sel.append(o);
  }
  sel.addEventListener("change", () => {
    st.item = st.items!.find((i) => String(i.id) === sel.value);
    void draw();
  });
  return h("label", { class: "field" }, h("span", { class: "field-label" }, "Item (newest 200)"), sel);
}

function results(): HTMLElement | null {
  const site = st.site;
  if (!site) {
    return h(
      "p",
      { class: "muted" },
      "Paste a link to the SharePoint site (or to any file in it). You get the IDs the Excel Online (Business) and SharePoint connectors use, ready to copy into a Compose or an action.",
    );
  }
  let params: Record<string, string> | undefined;
  let connector = "";
  if (st.list && !st.list.library) {
    params = listParameters(site, st.list.id, st.item?.id);
    connector = "SharePoint (lists)";
  } else if (st.list && st.file && !st.file.folder) {
    params = excelParameters(site, st.list.id, st.file.id, isWorkbook(st.file.name) ? st.table : undefined);
    connector = isWorkbook(st.file.name) ? "Excel Online (Business)" : "File IDs (not a workbook, so no table)";
  }
  const rows = params ?? { source: `sites/${site.host},${site.siteId},${site.webId}`, ...(st.list?.library ? { drive: driveId(site.siteId, site.webId, st.list.id) } : {}) };
  const kv = h("div", { class: "sp-kv" });
  for (const [k, v] of Object.entries(rows)) {
    kv.append(h("span", { class: "sp-k" }, k), h("code", { class: "sp-v" }, v), button("Copy", () => act.copy(v, `Copied ${k}`), "btn sp-copy"));
  }
  const block = params ? `"parameters": ${JSON.stringify(params, null, 2)}` : "";
  const card = h("section", { class: "card sp-out" }, h("div", { class: "group-head" }, h("h2", { class: "group-title" }, connector || "Site"), h("span", { class: "group-note" }, site.title)), kv);
  if (params) {
    card.append(h("pre", { class: "sp-json" }, block));
    const actions = h("div", { class: "actions" }, button("Copy parameters block", () => act.copy(block, "Copied the parameters block"), "btn primary"));
    if (insertAt) actions.append(button("Insert at cursor in the JSON", () => insertAt!(block)));
    actions.append(button("Copy as JSON object", () => act.copy(JSON.stringify(params, null, 2), "Copied the values as a JSON object")));
    card.append(actions);
  }
  return card;
}
