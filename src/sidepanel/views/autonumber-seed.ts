// Autonumber seed: tick autonumber columns across many tables, see each one's seed, type or fill
// new ones, and set them all after one confirmation.
//
// Nothing is written before the confirm step. Columns are then set one by one, because there is
// no way to undo a seed as a group: what succeeded stays, and what failed says why.

import {
  columnsOfTables,
  formatExample,
  inBatches,
  listAutonumberColumns,
  nextFree,
  parseSeed,
  readSeed,
  seedWarning,
  showNumber,
  writeSeed,
  type AutonumberColumn,
  type SeedReading,
} from "../../shared/dataverse/autonumber";
import { listSolutions, listSolutionTables, SignInNeeded, type Solution } from "../../shared/dataverse/client";
import { signInOnce } from "../../shared/dataverse/signin";
import { describeEnvironment, environmentText } from "../../shared/env-list";
import { button, h } from "../dom";
import type { Situation, ToolActions } from "../tools";
import { orgForm } from "./org-form";

const ALL = "";
const READ_AT_ONCE = 4;

type Outcome = "waiting" | "setting" | { set: number; now: number | null } | Error;
type Row = { column: AutonumberColumn; reading: SeedReading | "loading" | Error; text: string; outcome?: Outcome };
type Change = { row: Row; from: SeedReading; to: number };

type State = {
  orgUrl: string;
  envName: string;
  solutions: Solution[] | "loading" | Error;
  solutionId: string;
  /** Every autonumber column in the environment. */
  columns: AutonumberColumn[] | "loading" | Error;
  /** The ones in the chosen solution. */
  shown: AutonumberColumn[] | "loading" | Error;
  filter: string;
  picked: Set<string>;
  step: "pick" | "edit" | "confirm" | "apply";
  rows: Row[];
  /** What the user is confirming, fixed at that moment. */
  changes: Change[];
  busy: boolean;
};

// Kept per environment: the panel follows the active tab, and switching tabs while seeds are
// being set must not lose the results.
const states = new Map<string, State>();
let state: State | null = null;
let root: HTMLElement | null = null;

export type AutonumberSeedHost = { situation: Situation; actions: ToolActions; orgSaved(): void };

export function mountAutonumberSeed(body: HTMLElement, host: AutonumberSeedHost): void {
  const { orgUrl, environmentId, page } = host.situation;
  if (!orgUrl) {
    root = null;
    body.replaceChildren(orgForm(environmentId, host.orgSaved));
    return;
  }
  if (state?.orgUrl === orgUrl && root && body.contains(root)) return;
  const known = states.get(orgUrl);
  state = known ?? {
    orgUrl,
    envName: new URL(orgUrl).hostname,
    solutions: "loading",
    // Start in the solution the user is working in, when the page shows one.
    solutionId: "solutionId" in page ? (page.solutionId ?? ALL) : ALL,
    columns: "loading",
    shown: "loading",
    filter: "",
    picked: new Set(),
    step: "pick",
    rows: [],
    changes: [],
    busy: false,
  };
  states.set(orgUrl, state);
  root = h("div", { class: "view" });
  body.replaceChildren(root);
  draw();
  if (!known) {
    const s = state;
    void describeEnvironment(environmentId, orgUrl).then((l) => {
      s.envName = environmentText(l);
      redraw(s);
    });
    void load(s);
  }
}

// ---------- loading ----------

async function load(s: State): Promise<void> {
  s.solutions = "loading";
  s.columns = "loading";
  s.shown = "loading";
  redraw(s);
  await Promise.all([
    listSolutions(s.orgUrl).then(
      (v) => (s.solutions = v),
      (e: Error) => (s.solutions = e),
    ),
    listAutonumberColumns(s.orgUrl).then(
      (v) => (s.columns = v),
      (e: Error) => (s.columns = e),
    ),
  ]);
  await narrow(s);
}

/** Keeps the columns of the chosen solution's tables. */
async function narrow(s: State): Promise<void> {
  const solutionId = s.solutionId;
  s.shown = s.columns;
  if (solutionId && Array.isArray(s.columns)) {
    const columns = s.columns;
    s.shown = "loading";
    redraw(s);
    const found = await listSolutionTables(s.orgUrl, solutionId).then(
      (tables) => columnsOfTables(columns, tables),
      (e: Error) => e,
    );
    if (s.solutionId !== solutionId) return;
    s.shown = found;
  }
  redraw(s);
}

async function signInAndRetry(s: State): Promise<void> {
  await signInOnce(s.orgUrl, true);
  await load(s);
}

async function readRows(s: State): Promise<void> {
  s.busy = true;
  for (const r of s.rows) r.reading = "loading";
  redraw(s);
  await inBatches(s.rows, READ_AT_ONCE, async (r) => {
    r.reading = await readSeed(s.orgUrl, r.column).catch((e: Error) => e);
    if (s.step === "edit") redraw(s);
  });
  s.busy = false;
  redraw(s);
}

function startEditing(s: State): void {
  const before = new Map(s.rows.map((r) => [r.column.key, r.text]));
  const columns = Array.isArray(s.columns) ? s.columns : [];
  s.rows = columns
    .filter((c) => s.picked.has(c.key))
    .map((column) => ({ column, reading: "loading", text: before.get(column.key) ?? "" }));
  s.step = "edit";
  void readRows(s);
}

/** Reads the seeds again so the confirmation compares against what is there now. */
async function review(s: State): Promise<void> {
  await readRows(s);
  s.changes = changesOf(s.rows);
  if (!s.changes.length) return;
  s.step = "confirm";
  redraw(s, true);
}

function changesOf(rows: Row[]): Change[] {
  return rows.flatMap((row) => {
    const to = parseSeed(row.text);
    return typeof to === "number" && isReading(row.reading) ? [{ row, from: row.reading, to }] : [];
  });
}

const isReading = (r: Row["reading"]): r is SeedReading => r !== "loading" && !(r instanceof Error);

async function apply(s: State): Promise<void> {
  if (s.busy) return;
  s.busy = true;
  s.step = "apply";
  for (const c of s.changes) c.row.outcome = "waiting";
  redraw(s, true);
  for (const { row, to } of s.changes) {
    row.outcome = "setting";
    redraw(s);
    row.outcome = await writeSeed(s.orgUrl, row.column, to).then(
      (now) => ({ set: to, now }),
      (e: Error) => e,
    );
  }
  s.busy = false;
  redraw(s);
}

// ---------- drawing ----------

function redraw(s: State, toTop = false): void {
  if (state === s) draw(toTop);
}

function draw(toTop = false): void {
  if (!root || !state) return;
  const s = state;
  const scroller = root.parentElement;
  const scroll = scroller?.scrollTop ?? 0;
  const listScroll = root.querySelector(".an-list")?.scrollTop ?? 0;
  const active = document.activeElement;
  const focusKey = active instanceof HTMLElement && root.contains(active) ? active.dataset.focusKey : undefined;
  const caret = active instanceof HTMLInputElement && active.type !== "checkbox" ? active.selectionStart : null;

  const steps = { pick: drawPick, edit: drawEdit, confirm: drawConfirm, apply: drawApply };
  root.replaceChildren(
    h("div", { class: "org-line", title: s.orgUrl }, h("span", {}, "Environment: "), h("strong", {}, s.envName)),
    ...steps[s.step](s),
  );

  if (scroller) scroller.scrollTop = toTop ? 0 : scroll;
  const list = root.querySelector(".an-list");
  if (list) list.scrollTop = listScroll;
  if (focusKey) {
    const el = root.querySelector<HTMLElement>(`[data-focus-key="${focusKey}"]`);
    el?.focus({ preventScroll: true });
    if (el instanceof HTMLInputElement && caret !== null) el.setSelectionRange(caret, caret);
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function problem(s: State, err: Error): HTMLElement {
  const signIn = err instanceof SignInNeeded;
  return h(
    "div",
    { class: "field" },
    h("p", { class: signIn ? "note warn" : "note error" }, err.message),
    h("div", { class: "actions" }, signIn ? button("Sign in", () => void signInAndRetry(s)) : button("Try again", () => void load(s))),
  );
}

const nameOf = (c: AutonumberColumn) =>
  h("span", { class: "an-text" }, h("strong", {}, `${c.tableName} · ${c.columnName}`), h("code", {}, `${c.table} · ${c.column}`));

// 1. Pick the columns

function drawPick(s: State): Node[] {
  if (s.columns instanceof Error) return [problem(s, s.columns)];
  if (s.columns === "loading") return [h("p", { class: "muted" }, "Looking for autonumber columns in every table. This can take a few seconds…")];

  const out: Node[] = [solutionPicker(s)];
  if (s.shown === "loading") return [...out, h("p", { class: "muted" }, "Loading the solution's tables…")];
  if (s.shown instanceof Error) return [...out, problem(s, s.shown)];

  const shown = s.shown;
  if (!shown.length) out.push(h("p", { class: "note" }, s.solutionId ? "No table in this solution has an autonumber column." : "No table here has an autonumber column."));
  else {
    const filter = h("input", { type: "search", placeholder: `Filter ${plural(shown.length, "column")}`, "aria-label": "Filter columns", "data-focus-key": "filter" });
    filter.value = s.filter;
    filter.addEventListener("input", () => {
      s.filter = filter.value;
      draw();
    });
    const q = s.filter.trim().toLowerCase();
    const matches = shown.filter((c) => !q || `${c.tableName} ${c.columnName} ${c.key}`.toLowerCase().includes(q));
    const allOn = matches.length > 0 && matches.every((c) => s.picked.has(c.key));
    const toggleAll = button(allOn ? "Clear these" : `Select all ${matches.length}`, () => {
      for (const c of matches) allOn ? s.picked.delete(c.key) : s.picked.add(c.key);
      draw();
    });
    toggleAll.disabled = !matches.length;
    const list = h("div", { class: "an-list" });
    for (const c of matches) {
      const box = h("input", { type: "checkbox", "data-focus-key": c.key });
      box.checked = s.picked.has(c.key);
      box.addEventListener("change", () => {
        box.checked ? s.picked.add(c.key) : s.picked.delete(c.key);
        draw();
      });
      const text = nameOf(c);
      text.append(h("code", {}, c.format));
      list.append(h("label", { class: "an-pick" }, box, text));
    }
    if (!matches.length) list.append(h("p", { class: "muted pad" }, "No columns match."));
    out.push(
      h("div", { class: "field" }, h("span", { class: "field-label" }, "Autonumber columns"), filter),
      h("div", { class: "an-bar" }, h("span", { class: "muted" }, `${s.picked.size} selected`), toggleAll),
      list,
    );
  }

  const elsewhere = [...s.picked].filter((k) => !shown.some((c) => c.key === k)).length;
  if (elsewhere) {
    const drop = button("Remove them", () => {
      s.picked = new Set(shown.filter((c) => s.picked.has(c.key)).map((c) => c.key));
      draw();
    });
    out.push(h("div", { class: "an-bar" }, h("span", { class: "muted" }, `${elsewhere} of the selected columns ${elsewhere === 1 ? "is" : "are"} not in this solution.`), drop));
  }
  const read = button(s.picked.size > 1 ? `Read ${s.picked.size} current seeds` : "Read current seed", () => startEditing(s), "btn primary");
  read.disabled = !s.picked.size;
  out.push(h("p", { class: "muted" }, "Only columns whose autonumber format has a sequence number are listed."), h("div", { class: "actions" }, read));
  return out;
}

function solutionPicker(s: State): HTMLElement {
  const field = h("label", { class: "field" }, h("span", { class: "field-label" }, "Solution"));
  if (s.solutions === "loading") return (field.append(h("span", { class: "muted" }, "Loading solutions…")), field);
  if (s.solutions instanceof Error) return (field.append(h("p", { class: "note error" }, s.solutions.message)), field);
  const select = h("select", { "aria-label": "Solution", "data-focus-key": "solution" });
  select.append(h("option", { value: ALL }, "All tables"));
  for (const sol of s.solutions) select.append(h("option", { value: sol.solutionid }, sol.ismanaged ? `${sol.friendlyname} (managed)` : sol.friendlyname));
  // A solution the list leaves out (the page can name a hidden one) falls back to all tables.
  if (!s.solutions.some((x) => x.solutionid === s.solutionId) && s.solutionId) {
    s.solutionId = ALL;
    void Promise.resolve().then(() => narrow(s));
  }
  select.value = s.solutionId;
  select.addEventListener("change", () => {
    s.solutionId = select.value;
    void narrow(s);
  });
  field.append(select);
  return field;
}

// 2. See the seeds and type new ones

function drawEdit(s: State): Node[] {
  const go = button("", () => void review(s), "btn primary");
  const left = h("p", { class: "muted" });
  const update = () => {
    const ready = changesOf(s.rows).length;
    const bad = s.rows.some((r) => parseSeed(r.text) === null);
    go.textContent = s.busy ? "Reading seeds…" : ready ? `Review ${plural(ready, "change")}` : "Review changes";
    go.disabled = s.busy || !ready || bad;
    const blank = s.rows.filter((r) => parseSeed(r.text) === undefined).length;
    left.textContent = bad ? "A seed must be a whole number, 0 or higher." : blank ? `${plural(blank, "column")} left blank will not change.` : "";
  };

  const fill = h("input", { type: "text", inputmode: "numeric", placeholder: "e.g. 1000", "aria-label": "Value for every column", "data-focus-key": "fill" });
  const fillAll = () => {
    if (typeof parseSeed(fill.value) !== "number") return;
    for (const r of s.rows) r.text = fill.value.trim();
    draw();
  };
  fill.addEventListener("keydown", (e) => e.key === "Enter" && fillAll());
  const free = button("Use next free numbers", () => {
    for (const r of s.rows) {
      const n = isReading(r.reading) ? nextFree(r.reading) : null;
      if (n !== null) r.text = String(n);
    }
    draw();
  });
  free.title = "For each column: one after the highest number found on its rows, and never below its current seed";
  free.disabled = s.busy;

  update();
  const back = button("Change columns", () => {
    s.step = "pick";
    draw(true);
  });
  const again = button("Read again", () => void readRows(s));
  back.disabled = again.disabled = s.busy;
  return [
    h("div", { class: "field" }, h("span", { class: "field-label" }, "Fill every row"), h("div", { class: "an-fill" }, fill, button("Fill down", fillAll), free)),
    h("section", { class: "card" }, h("div", {}, ...s.rows.map((r) => editRow(r, update)))),
    left,
    h("div", { class: "actions" }, go, again, back),
  ];
}

function facts(r: SeedReading): HTMLElement {
  const highest = r.highest === "none" ? "none" : r.highest === "unknown" ? "couldn't check" : showNumber(r.highest);
  return h(
    "div",
    { class: "an-facts" },
    h("span", {}, "Current seed ", h("strong", {}, showNumber(r.seed))),
    h("span", {}, "Highest found on rows ", h("strong", {}, highest)),
  );
}

function editRow(r: Row, changed: () => void): HTMLElement {
  const c = r.column;
  const el = h("div", { class: "an-row" }, nameOf(c));
  if (r.reading === "loading") el.append(h("span", { class: "muted" }, "Reading…"));
  else if (r.reading instanceof Error) return (el.append(h("span", { class: "an-bad" }, `Couldn't read this seed, so it will be left as it is. ${r.reading.message}`)), el);
  else el.append(facts(r.reading));

  const input = h("input", { type: "text", inputmode: "numeric", placeholder: "No change", "aria-label": `New seed for ${c.tableName}, ${c.columnName}`, "data-focus-key": `new:${c.key}` });
  input.value = r.text;
  const preview = h("code", {});
  const warn = h("span", { class: "an-warn" });
  const show = () => {
    const n = parseSeed(r.text);
    input.setAttribute("aria-invalid", String(n === null));
    preview.textContent = typeof n === "number" ? `Next: ${formatExample(c.format, n)}` : n === null ? "Not a whole number" : c.format;
    const w = typeof n === "number" && isReading(r.reading) ? seedWarning(r.reading, n) : null;
    warn.textContent = w ?? "";
    warn.hidden = !w;
  };
  input.addEventListener("input", () => {
    r.text = input.value;
    show();
    changed();
  });
  show();
  el.append(h("label", { class: "an-next" }, "New seed", input, preview), warn);
  return el;
}

// 3. Confirm

const changeLine = (c: Change) => h("span", { class: "an-change" }, `${showNumber(c.from.seed)} → ${showNumber(c.to)}`);

function drawConfirm(s: State): Node[] {
  const n = s.changes.length;
  const risky = s.changes.filter((c) => seedWarning(c.from, c.to)).length;
  const skipped = s.rows.filter((r) => r.reading instanceof Error && typeof parseSeed(r.text) === "number").length;
  return [
    risky ? h("p", { class: "note warn" }, `${risky} of ${plural(n, "change")} may repeat numbers that are already used. Check the ones marked below.`) : null,
    skipped ? h("p", { class: "note warn" }, `${plural(skipped, "column")} couldn't be read and will be left as ${skipped === 1 ? "it is" : "they are"}.`) : null,
    h(
      "section",
      { class: "card" },
      h(
        "div",
        {},
        ...s.changes.map((c) => {
          const w = seedWarning(c.from, c.to);
          return h(
            "div",
            { class: "an-row" },
            nameOf(c.row.column),
            changeLine(c),
            h("span", { class: "an-next" }, h("code", {}, `Next: ${formatExample(c.row.column.format, c.to)}`)),
            w ? h("span", { class: "an-warn" }, w) : null,
          );
        }),
      ),
    ),
    h("p", { class: "note" }, "This changes ", h("strong", {}, s.envName), " only. A seed does not travel in a solution, so set it again in each environment. Existing rows keep their numbers; nothing is renumbered."),
    h(
      "div",
      { class: "actions" },
      button(n === 1 ? `Yes, set it to ${showNumber(s.changes[0]!.to)}` : `Yes, set ${n} seeds`, () => void apply(s), "btn primary"),
      button("Cancel", () => {
        s.step = "edit";
        draw(true);
      }),
    ),
  ].filter((x) => x !== null);
}

// 4. Results

function drawApply(s: State): Node[] {
  const failed = s.changes.filter((c) => c.row.outcome instanceof Error);
  const done = s.changes.filter((c) => c.row.outcome && typeof c.row.outcome === "object" && !(c.row.outcome instanceof Error)).length;
  const total = s.changes.length;
  const summary = s.busy
    ? h("p", { class: "note" }, `Setting seeds: ${done + failed.length} of ${total} done. Keep this panel open.`)
    : failed.length
      ? h("p", { class: "note warn" }, `${done} of ${total} seeds set in ${s.envName}. ${failed.length} failed and ${failed.length === 1 ? "keeps its" : "keep their"} old seed; the others stay set.`)
      : h("p", { class: "note ok" }, total === 1 ? `Seed set in ${s.envName}.` : `All ${total} seeds set in ${s.envName}.`);
  summary.setAttribute("aria-live", "polite");

  const out: Node[] = [
    summary,
    h("section", { class: "card" }, h("div", {}, ...s.changes.map((c) => h("div", { class: "an-row" }, nameOf(c.row.column), changeLine(c), outcomeLine(c.row))))),
  ];
  if (s.busy) return out;
  const actions = h("div", { class: "actions" });
  if (failed.length)
    actions.append(
      button(
        `Try ${failed.length} again`,
        () => {
          s.picked = new Set(failed.map((c) => c.row.column.key));
          startEditing(s);
        },
        "btn primary",
      ),
    );
  actions.append(
    button("Set other columns", () => {
      s.picked.clear();
      s.rows = [];
      s.changes = [];
      s.step = "pick";
      draw(true);
    }),
  );
  out.push(h("p", { class: "muted" }, "Existing rows keep their numbers. Nothing was renumbered."), actions);
  return out;
}

function outcomeLine(r: Row): HTMLElement {
  const o = r.outcome;
  if (o instanceof Error) return h("span", { class: "an-bad" }, `Not set. ${o.message}`);
  if (typeof o === "object") {
    const next = formatExample(r.column.format, o.set);
    if (o.now === null) return h("span", { class: "an-good" }, `Set. The next row will be ${next}. Powerbench couldn't read it back to check.`);
    // A row created in the meantime can move it on.
    if (o.now !== o.set) return h("span", { class: "an-warn" }, `Set, but Dataverse now reports ${showNumber(o.now)}.`);
    return h("span", { class: "an-good" }, `Set. The next row will be ${next}.`);
  }
  return h("span", { class: "muted" }, o === "setting" ? "Setting…" : "Waiting");
}
