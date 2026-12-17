// The Flow editor: the whole flow JSON in Monaco, with folding, an action outline,
// Copy whole flow, Copy action and Maximize. Built as its own bundle so the side panel
// only loads Monaco when the editor is opened. The standalone tab (Maximize) uses it too.
//
// Read-only for now: saving back to the flow is the next piece.

import * as monaco from "monaco-editor/editor/editor.api";
import "monaco-editor/features/register.all";
import "monaco-editor/language/json/monaco.contribution";
import "./flow-editor.css";
import { buildOutline, flatten, itemAt, itemJson, type OutlineItem } from "../shared/flow/outline";
import { loadFlow, STATE_LABEL, type LoadedFlow } from "../shared/flow/load";
import { SignInNeeded } from "../shared/dataverse/client";

self.MonacoEnvironment = {
  getWorker(_id: string, label: string) {
    const file = label === "json" ? "editor/json.worker.js" : "editor/editor.worker.js";
    return new Worker(chrome.runtime.getURL(file));
  },
};

export type FlowEditorOptions = {
  orgUrl: string;
  environmentId: string;
  flowId: string;
  /** True in the full-width tab: outline on the left, no Maximize button. */
  maximized?: boolean;
  copy(text: string, toast: string): void;
  toast(message: string): void;
  openTab(url: string): void;
};

type Handle = { dispose(): void };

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
  let disposed = false;

  loadFlow(opts.orgUrl, opts.flowId).then(
    (flow) => {
      if (disposed) return;
      editor = render(root, flow, opts);
    },
    (err: Error) => {
      if (disposed) return;
      status.className = err instanceof SignInNeeded ? "fe-status note warn" : "fe-status note error";
      status.textContent = err.message;
    },
  );

  return {
    dispose() {
      disposed = true;
      editor?.getModel()?.dispose();
      editor?.dispose();
    },
  };
}

function render(root: HTMLElement, flow: LoadedFlow, opts: FlowEditorOptions): monaco.editor.IStandaloneCodeEditor {
  const text = flow.json;
  const outline = buildOutline(text);

  // Header: name, state, and the actions.
  const meta = h("div", "fe-meta");
  meta.append(h("strong", undefined, flow.name), h("span", "fe-pill", STATE_LABEL[flow.state] ?? `State ${flow.state}`));
  meta.append(h("span", "fe-sub", `Solution flow · read-only for now · ${text.length.toLocaleString()} characters`));

  const host = h("div", "fe-code");
  const model = monaco.editor.createModel(text, "json");
  const editor = monaco.editor.create(host, {
    model,
    readOnly: true,
    readOnlyMessage: { value: "Read-only for now. Saving comes in the next update." },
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

  const current = (): OutlineItem | undefined => {
    const pos = editor.getPosition();
    return pos ? itemAt(outline, model.getOffsetAt(pos)) : undefined;
  };

  const copyAction = () => {
    const it = current();
    if (!it) return opts.toast("Put the cursor inside an action first, or pick one in the outline.");
    opts.copy(itemJson(text, it), `Copied ${it.name}`);
  };

  const toolbar = h("div", "actions fe-toolbar");
  toolbar.append(
    btn("Copy whole flow", () => opts.copy(text, "Copied the whole flow: definition and connection references"), "btn primary"),
    btn("Copy action", copyAction),
    btn("Collapse all", () => void editor.getAction("editor.foldAll")?.run()),
    btn("Expand all", () => void editor.getAction("editor.unfoldAll")?.run()),
  );
  if (!opts.maximized) {
    toolbar.append(
      btn("Maximize", () => {
        const q = new URLSearchParams({ org: opts.orgUrl, env: opts.environmentId, flow: opts.flowId });
        opts.openTab(chrome.runtime.getURL(`editor/index.html?${q}`));
      }),
    );
  }

  // Outline: click to jump to and select an action.
  const list = h("div", "fe-outline");
  list.setAttribute("role", "tree");
  list.setAttribute("aria-label", "Flow outline");
  const rows = new Map<OutlineItem, HTMLButtonElement>();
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

  const reveal = (it: OutlineItem) => {
    const start = model.getPositionAt(it.offset);
    const end = model.getPositionAt(it.offset + it.length);
    // Anchor at the end, cursor at the start, so "Copy action" picks this action and not its parent.
    const selection = new monaco.Selection(end.lineNumber, end.column, start.lineNumber, start.column);
    editor.setSelection(selection);
    editor.revealRangeNearTop(selection);
    editor.focus();
  };

  // Keep the outline in step with the cursor.
  let active: HTMLButtonElement | undefined;
  editor.onDidChangeCursorPosition(() => {
    const row = (() => {
      const it = current();
      return it ? rows.get(it) : undefined;
    })();
    if (row === active) return;
    active?.removeAttribute("aria-current");
    active = row;
    if (row) {
      row.setAttribute("aria-current", "true");
      row.scrollIntoView({ block: "nearest" });
    }
  });

  const outlineWrap = h("details", "fe-outline-wrap");
  outlineWrap.open = true;
  const summary = h("summary", undefined, `Outline · ${flatten(outline).filter((r) => r.item.kind !== "branch").length} steps`);
  outlineWrap.append(summary, list);

  const split = h("div", "fe-split");
  split.append(outlineWrap, host);
  root.replaceChildren(meta, toolbar, split);
  return editor;
}
