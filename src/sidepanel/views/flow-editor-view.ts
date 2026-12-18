// Mounts the Flow editor in the side panel. Monaco lives in its own bundle
// (editor/flow-editor.js) and is only loaded the first time the editor opens.

import type { FlowEditorOptions } from "../../editor/flow-editor";
import { h } from "../dom";
import type { Situation, ToolActions } from "../tools";
import { orgForm } from "./org-form";

type EditorModule = typeof import("../../editor/flow-editor");

let loading: Promise<EditorModule> | undefined;
let mounted: { key: string; root: HTMLElement; dispose(): void } | undefined;

function loadEditor(): Promise<EditorModule> {
  if (!loading) {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = chrome.runtime.getURL("editor/flow-editor.css");
    document.head.append(css);
    loading = import(chrome.runtime.getURL("editor/flow-editor.js")) as Promise<EditorModule>;
  }
  return loading;
}

export function unmountFlowEditor(): void {
  mounted?.dispose();
  mounted = undefined;
}

export function mountFlowEditorView(
  body: HTMLElement,
  s: Situation,
  actions: ToolActions,
  orgSaved: () => void,
): void {
  if (s.page.kind !== "flow") {
    unmountFlowEditor();
    body.replaceChildren(h("p", { class: "note" }, "Open a flow in Power Automate to use the Flow editor."));
    return;
  }
  if (!s.orgUrl) {
    unmountFlowEditor();
    body.replaceChildren(orgForm(s.environmentId, orgSaved));
    return;
  }
  const key = `${s.orgUrl}|${s.page.flowId}`;
  // The panel re-renders on every tab change; keep the same editor if the flow is the same.
  if (mounted?.key === key && body.contains(mounted.root)) return;
  unmountFlowEditor();

  const root = h("div", { class: "fe-host" });
  body.replaceChildren(root);
  const opts: FlowEditorOptions = {
    orgUrl: s.orgUrl,
    environmentId: s.environmentId ?? s.page.environmentId,
    flowId: s.page.flowId,
    copy: actions.copy,
    toast: actions.toast,
    openTab: actions.openTab,
    openCopy: () => actions.openView("copy-env"),
    openConnRefs: () => actions.openView("connection-refs"),
  };
  let handle: { dispose(): void } | undefined;
  let gone = false;
  mounted = {
    key,
    root,
    dispose: () => {
      gone = true;
      handle?.dispose();
    },
  };
  root.append(h("p", { class: "muted" }, "Loading the editor…"));
  loadEditor().then(
    (m) => {
      if (!gone) handle = m.mountFlowEditor(root, opts);
    },
    (err: Error) => root.replaceChildren(h("p", { class: "note error" }, `Could not load the editor: ${err.message}`)),
  );
}
