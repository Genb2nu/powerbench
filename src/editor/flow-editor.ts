// The Flow editor: the whole flow JSON in Monaco, with folding, an action outline,
// Copy whole flow, Copy action and Maximize. Built as its own bundle so the side panel
// only loads Monaco when the editor is opened. The standalone tab (Maximize) uses it too.
//
// Saving writes workflow.clientdata back through Dataverse, after local checks and a
// local backup of the version being replaced.

import * as monaco from "monaco-editor/editor/editor.api";
import "monaco-editor/features/register.all";
import "monaco-editor/language/json/monaco.contribution";
import "./flow-editor.css";
import { buildOutline, flatten, itemAt, itemJson, type OutlineItem } from "../shared/flow/outline";
import { backupScope, openFlow, saveLoadedFlow, SaveConflict, STATE_LABEL, type LoadedFlow } from "../shared/flow/load";
import { UNSUPPORTED_NOTE } from "../shared/flow/flowapi";
import { explainSaveError } from "../shared/flow/save-errors";
import { addBackup, listBackups } from "../shared/flow/backups";
import { validateFlowJson, type Problem } from "../shared/flow/validate";
import { hasDesignerTab, readModifiedOn, reloadDesignerTabs, watchForOutsideChanges, type Watcher } from "../shared/flow/designer-sync";
import { SignInNeeded } from "../shared/dataverse/client";
import { envPill } from "../shared/env-pill";

self.MonacoEnvironment = {
  getWorker(_id: string, label: string) {
    const file = label === "json" ? "editor/json.worker.js" : "editor/editor.worker.js";
    return new Worker(chrome.runtime.getURL(file));
  },
};

export type FlowEditorOptions = {
  /** Dataverse address, when known. Without it the flow is read through the Power Automate API. */
  orgUrl?: string;
  environmentId: string;
  flowId: string;
  /** True in the full-width tab: outline on the left, no Maximize button. */
  maximized?: boolean;
  copy(text: string, toast: string): void;
  toast(message: string): void;
  openTab(url: string): void;
  /** Opens the copy-to-another-environment tool. */
  openCopy?: () => void;
  /** Opens the connection references tool for this flow. */
  openConnRefs?: () => void;
};

/** Whether the outline panel is shown, remembered across flows. */
const OUTLINE_KEY = "editorOutlineShown";

/** dirty: the editor holds changes that are not saved to the flow. */
export type Handle = { dispose(): void; dirty(): boolean; /** Puts text at the cursor; false before the flow has loaded. */ insert(text: string): boolean };

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
};

const btn = (label: string, onClick: () => void, cls = "btn") => {
  const b = h("button", cls, label);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
};

export function mountFlowEditor(container: HTMLElement, opts: FlowEditorOptions): Handle {
  const root = h("div", `fe${opts.maximized ? " fe-max" : ""}`);
  const status = h("p", "fe-status", "Loading the flow…");
  root.append(status);
  container.replaceChildren(root);

  let editor: monaco.editor.IStandaloneCodeEditor | undefined;
  let isDirty = () => false;
  let stopWatching = () => undefined as void;
  let disposed = false;

  openFlow({ orgUrl: opts.orgUrl, environmentId: opts.environmentId, flowId: opts.flowId }).then(
    (flow) => {
      if (disposed) return;
      ({ editor, isDirty, stopWatching } = render(root, flow, opts));
    },
    (err: Error) => {
      if (disposed) return;
      status.className = err instanceof SignInNeeded ? "fe-status note warn" : "fe-status note error";
      status.textContent = err.message;
    },
  );

  return {
    dirty: () => isDirty(),
    insert(text) {
      if (!editor) return false;
      const sel = editor.getSelection();
      if (!sel) return false;
      editor.executeEdits("powerbench-insert", [{ range: sel, text, forceMoveMarkers: true }]);
      editor.pushUndoStop();
      editor.focus();
      return true;
    },
    dispose() {
      disposed = true;
      stopWatching();
      editor?.getModel()?.dispose();
      editor?.dispose();
    },
  };
}

function render(
  root: HTMLElement,
  flow: LoadedFlow,
  opts: FlowEditorOptions,
): { editor: monaco.editor.IStandaloneCodeEditor; isDirty(): boolean; stopWatching(): void } {
  const myFlow = flow.source === "flowapi";
  const scope = backupScope(flow, opts.orgUrl);
  let saved = flow.json; // what the flow holds now
  let modifiedOn = flow.modifiedOn;
  let outline = buildOutline(saved);
  let problems: Problem[] = [];

  // Header: name, state, unsaved marker.
  const meta = h("div", "fe-meta");
  const dirtyPill = h("span", "fe-pill fe-dirty", "Unsaved changes");
  const sub = h("span", "fe-sub");
  meta.append(h("strong", undefined, flow.name), envPill(opts.environmentId, opts.orgUrl), h("span", "fe-pill", STATE_LABEL[flow.state] ?? `State ${flow.state}`), dirtyPill);
  if (myFlow) {
    // Said plainly, every time: this route can break without notice.
    const warn = btn("Unsupported API", () => opts.toast(UNSUPPORTED_NOTE), "fe-pill fe-unsupported");
    warn.title = UNSUPPORTED_NOTE;
    meta.append(warn);
  }
  meta.append(sub);
  const updateSub = () => {
    const kind = myFlow ? "My flows (Power Automate API)" : "Solution flow";
    const when = modifiedOn ? ` · last saved ${new Date(modifiedOn).toLocaleString()}` : "";
    sub.textContent = `${kind}${when} · ${model.getValueLength().toLocaleString()} characters`;
  };

  const host = h("div", "fe-code");
  const model = monaco.editor.createModel(saved, "json");
  const editor = monaco.editor.create(host, {
    model,
    automaticLayout: true,
    minimap: { enabled: !!opts.maximized },
    folding: true,
    showFoldingControls: "always",
    scrollBeyondLastLine: false,
    fontSize: 12,
    lineNumbersMinChars: 3,
    wordWrap: "off",
    tabSize: 2,
    stickyScroll: { enabled: true },
  });

  const text = () => model.getValue();
  const current = (): OutlineItem | undefined => {
    const pos = editor.getPosition();
    return pos ? itemAt(outline, model.getOffsetAt(pos)) : undefined;
  };

  const copyAction = () => {
    const it = current();
    if (!it) return opts.toast("Put the cursor inside an action first, or pick one in the outline.");
    try {
      opts.copy(itemJson(text(), it), `Copied ${it.name}`);
    } catch {
      opts.toast("Fix the JSON errors first, then copy.");
    }
  };

  // ----- save, revert, backups -----
  const saveBtn = btn("Save", () => void save(false), "btn primary");
  const revertBtn = btn("Revert", () => {
    model.setValue(saved);
    opts.toast("Back to the saved version.");
  });
  const backupsSel = h("select", "fe-backups");
  backupsSel.setAttribute("aria-label", "Earlier versions");

  const refreshBackups = async () => {
    const list = await listBackups(scope, flow.workflowId);
    backupsSel.replaceChildren(h("option", undefined, list.length ? `Earlier versions (${list.length})` : "No earlier versions yet"));
    backupsSel.disabled = list.length === 0;
    list.forEach((b, i) => {
      const o = h("option", undefined, `Before save on ${new Date(b.savedAt).toLocaleString()}`);
      o.value = String(i);
      backupsSel.append(o);
    });
    backupsSel.onchange = () => {
      const b = list[Number(backupsSel.value)];
      backupsSel.selectedIndex = 0;
      if (!b) return;
      model.setValue(b.json);
      opts.toast("Loaded an earlier version into the editor. Save to put it back on the flow.");
    };
  };

  // Set once the sync banner exists, below; save() runs long after that.
  let outsideChanged: () => void = () => undefined;
  let offerDesignerReload: () => void = () => undefined;

  let saving = false;
  const save = async (force: boolean) => {
    if (saving) return;
    const json = text();
    problems = validateFlowJson(json, { myFlow });
    showProblems();
    if (problems.some((p) => p.severity === "error")) return opts.toast("Fix the errors listed above before saving.");
    if (flow.state === 1 && !force && !confirm(`"${flow.name}" is turned on. Save your changes to the live flow?`)) return;
    saving = true;
    saveBtn.textContent = "Saving…";
    try {
      await addBackup(scope, flow.workflowId, { savedAt: new Date().toISOString(), name: flow.name, json: saved });
      modifiedOn = await saveLoadedFlow(flow, opts.orgUrl, json, modifiedOn, force);
      saved = json;
      opts.toast("Saved.");
      offerDesignerReload();
      void refreshBackups();
    } catch (err) {
      if (err instanceof SaveConflict) {
        if (confirm(`${err.message}\n\nOverwrite their changes with yours?`)) {
          saving = false;
          saveBtn.textContent = "Save";
          return save(true);
        }
      } else {
        const why = explainSaveError(err as Error, json);
        opts.toast(`Not saved. ${why.summary}${why.steps.length ? ` Step: ${why.steps.join(", ")}.` : ""}${why.todo ? ` ${why.todo}` : ""}`);
      }
    } finally {
      saving = false;
      saveBtn.textContent = "Save";
      syncDirty();
    }
  };

  const syncDirty = () => {
    const dirty = text() !== saved;
    dirtyPill.hidden = !dirty;
    saveBtn.disabled = !dirty || saving;
    revertBtn.disabled = !dirty;
    updateSub();
  };

  // Checks the JSON here, without saving: the same checks Save runs.
  const validate = () => {
    problems = validateFlowJson(text(), { myFlow });
    showProblems();
    const errors = problems.filter((p) => p.severity === "error").length;
    const warnings = problems.length - errors;
    if (!problems.length) opts.toast("No problems found.");
    else opts.toast(`${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}. See the list above the code.`);
  };

  // Downloads the whole flow (definition and connection references) as a .json file.
  const exportJson = () => {
    const blob = new Blob([text()], { type: "application/json" });
    const a = h("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${flow.name.replace(/[\\/:*?"<>|]+/g, "_").trim() || "flow"}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    opts.toast(`Downloaded ${a.download}`);
  };

  // Main actions first, then the everyday editing helpers.
  // One row: outline toggle, the main actions, then everything else under More.
  const outlineBtn = btn("Outline", () => setOutline(!outlineShown), "btn fe-toggle");
  outlineBtn.title = "Show or hide the list of triggers and actions";
  const toolbar = h("div", "actions fe-toolbar");
  toolbar.append(outlineBtn, saveBtn, btn("Validate", validate), btn("Export JSON", exportJson));
  if (opts.openConnRefs) toolbar.append(btn("Connection references", opts.openConnRefs));
  if (opts.openCopy) toolbar.append(btn("Copy to environment…", opts.openCopy));

  const more = h("details", "fe-more");
  const moreList = h("div", "fe-more-list");
  const item = (label: string, run: () => void) => btn(label, () => {
    more.open = false;
    run();
  }, "fe-more-item");
  moreList.append(
    revertBtn,
    item("Copy whole flow", () => opts.copy(text(), "Copied the whole flow: definition and connection references")),
    item("Copy action", copyAction),
    item("Collapse all", () => void editor.getAction("editor.foldAll")?.run()),
    item("Expand all", () => void editor.getAction("editor.unfoldAll")?.run()),
  );
  revertBtn.className = "fe-more-item";
  revertBtn.addEventListener("click", () => (more.open = false));
  if (!opts.maximized) {
    moreList.append(
      item("Maximize", () => {
        const q = new URLSearchParams({ env: opts.environmentId, flow: opts.flowId });
        if (opts.orgUrl) q.set("org", opts.orgUrl);
        opts.openTab(chrome.runtime.getURL(`editor/index.html?${q}`));
      }),
    );
  }
  moreList.append(backupsSel);
  more.append(h("summary", "btn", "More"), moreList);
  toolbar.append(more);
  // Close the menu when clicking elsewhere.
  document.addEventListener("click", (e) => {
    if (more.open && !more.contains(e.target as Node)) more.open = false;
  });

  // ----- problems: listed under the toolbar and marked in the editor -----
  const problemsEl = h("div", "fe-problems");
  const showProblems = () => {
    monaco.editor.setModelMarkers(
      model,
      "powerbench",
      problems.map((p) => {
        const a = model.getPositionAt(p.offset);
        const b = model.getPositionAt(p.offset + p.length);
        return {
          message: p.message,
          severity: p.severity === "error" ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
          startLineNumber: a.lineNumber,
          startColumn: a.column,
          endLineNumber: b.lineNumber,
          endColumn: b.column,
        };
      }),
    );
    problemsEl.replaceChildren(
      ...problems.slice(0, 6).map((p) => {
        const row = btn("", () => {
          const pos = model.getPositionAt(p.offset);
          editor.setPosition(pos);
          editor.revealPositionInCenter(pos);
          editor.focus();
        }, `fe-problem fe-${p.severity}`);
        row.textContent = `Line ${model.getPositionAt(p.offset).lineNumber}: ${p.message}`;
        return row;
      }),
    );
    if (problems.length > 6) problemsEl.append(h("p", "muted", `…and ${problems.length - 6} more`));
  };

  // ----- outline: click to jump to and select an action -----
  const list = h("div", "fe-outline");
  list.setAttribute("role", "tree");
  list.setAttribute("aria-label", "Flow outline");
  const summary = h("div", "fe-outline-head");
  let rows = new Map<OutlineItem, HTMLButtonElement>();
  let active: HTMLButtonElement | undefined;

  const reveal = (it: OutlineItem) => {
    const start = model.getPositionAt(it.offset);
    const end = model.getPositionAt(it.offset + it.length);
    // Anchor at the end, cursor at the start, so "Copy action" picks this action and not its parent.
    const selection = new monaco.Selection(end.lineNumber, end.column, start.lineNumber, start.column);
    editor.setSelection(selection);
    editor.revealRangeNearTop(selection);
    editor.focus();
  };

  const drawOutline = () => {
    rows = new Map();
    active = undefined;
    list.replaceChildren();
    for (const { item, depth } of flatten(outline)) {
      const row = btn("", () => reveal(item), `fe-node fe-${item.kind}`);
      row.style.paddingLeft = `${8 + depth * 12}px`;
      row.setAttribute("role", "treeitem");
      row.append(h("span", "fe-name", item.name));
      if (item.type) row.append(h("span", "fe-type", item.type));
      rows.set(item, row);
      list.append(row);
    }
    if (outline.length === 0) list.append(h("p", "muted pad", "No actions found."));
    summary.textContent = `Outline · ${flatten(outline).filter((r) => r.item.kind !== "branch").length} steps`;
  };

  const syncActive = () => {
    const it = current();
    const row = it ? rows.get(it) : undefined;
    if (row === active) return;
    active?.removeAttribute("aria-current");
    active = row;
    if (row) {
      row.setAttribute("aria-current", "true");
      row.scrollIntoView({ block: "nearest" });
    }
  };
  editor.onDidChangeCursorPosition(syncActive);

  // Re-check and re-outline shortly after typing stops.
  let timer: number | undefined;
  model.onDidChangeContent(() => {
    syncDirty();
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      problems = validateFlowJson(text(), { myFlow });
      showProblems();
      const next = buildOutline(text());
      if (next.length || !problems.some((p) => p.message.startsWith("JSON error"))) {
        outline = next;
        drawOutline();
        syncActive();
      }
    }, 400);
  });

  // Ctrl+S saves.
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => void save(false));

  const outlineWrap = h("div", "fe-outline-wrap");
  outlineWrap.append(summary, list);
  // Hidden by default so the JSON gets the whole width; the choice is remembered.
  let outlineShown = false;
  function setOutline(show: boolean, save = true) {
    outlineShown = show;
    outlineWrap.hidden = !show;
    outlineBtn.setAttribute("aria-pressed", String(show));
    if (show) syncActive();
    if (save) void chrome.storage.local.set({ [OUTLINE_KEY]: show });
  }
  setOutline(false, false);
  void chrome.storage.local.get(OUTLINE_KEY).then((v) => setOutline(v[OUTLINE_KEY] === true, false));
  drawOutline();

  // ----- staying in step with the designer -----
  // The designer cannot be patched from outside, so the two sides meet in the middle:
  // the editor notices when the flow changed elsewhere, and offers to reload the designer
  // after Powerbench writes.
  const syncEl = h("div", "fe-sync");
  syncEl.hidden = true;
  const clearSync = () => {
    syncEl.hidden = true;
    syncEl.replaceChildren();
  };
  const say = (message: string, ...actions: HTMLElement[]) => {
    syncEl.replaceChildren(h("span", undefined, message), ...actions, btn("Dismiss", clearSync, "btn"));
    syncEl.hidden = false;
  };

  const reload = async () => {
    try {
      const fresh = await openFlow({ orgUrl: opts.orgUrl, environmentId: opts.environmentId, flowId: opts.flowId });
      model.setValue(fresh.json);
      saved = fresh.json;
      modifiedOn = fresh.modifiedOn;
      outline = buildOutline(saved);
      drawOutline();
      syncDirty();
      clearSync();
      opts.toast("Reloaded the flow as it is now.");
    } catch (err) {
      opts.toast(`Couldn't reload: ${(err as Error).message}`);
    }
  };

  outsideChanged = () => {
    // Someone else's version is on the server. Never overwrite the user's unsaved work
    // without asking: offer, and say what reloading would cost.
    const dirty = text() !== saved;
    say(
      dirty
        ? "This flow changed somewhere else, and you have unsaved changes. Reloading replaces what you have here."
        : "This flow changed somewhere else (the designer, or another person).",
      btn(dirty ? "Reload and lose my changes" : "Reload", () => void reload(), "btn"),
    );
  };

  offerDesignerReload = () => {
    void hasDesignerTab(opts.flowId).then((open) => {
      if (!open) return;
      // In the in-page pane this editor is a frame inside the designer, so reloading it
      // closes the pane. The save is already done, but say so rather than surprise anyone.
      const inPane = typeof document !== "undefined" && document.body.classList.contains("in-pane");
      say(
        `Saved. The designer is still showing the old version.${inPane ? " Reloading it closes this pane." : ""}`,
        btn(inPane ? "Reload the designer and close this" : "Reload the designer", () => {
          void reloadDesignerTabs(opts.flowId).then((n) => {
            clearSync();
            opts.toast(n ? "Reloading the designer." : "Couldn't reach the designer tab; reload it yourself.");
          });
        }, "btn"),
      );
    });
  };

  const watcher = watchForOutsideChanges(
    () => readModifiedOn(flow, opts.orgUrl),
    () => modifiedOn,
    () => outsideChanged(),
  );

  const split = h("div", "fe-split");
  split.append(outlineWrap, host);
  root.replaceChildren(meta, syncEl, toolbar, problemsEl, split);
  syncDirty();
  void refreshBackups();
  return { editor, isDirty: () => text() !== saved, stopWatching: () => watcher.stop() };
}
