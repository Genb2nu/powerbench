// The Flow editor in its own full-width tab (the Maximize button opens this).

// Monaco is loaded by URL so this page and the side panel share one bundle.
type EditorModule = typeof import("./flow-editor");
const { mountFlowEditor } = (await import(chrome.runtime.getURL("editor/flow-editor.js"))) as EditorModule;

const q = new URLSearchParams(location.search);
const orgUrl = q.get("org") ?? "";
const environmentId = q.get("env") ?? "";
const flowId = q.get("flow") ?? "";
const body = document.getElementById("body")!;
const toastEl = document.getElementById("toast")!;
document.getElementById("env")!.textContent = orgUrl ? new URL(orgUrl).hostname : "";

let timer: number | undefined;
const toast = (message: string) => {
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(timer);
  timer = window.setTimeout(() => (toastEl.hidden = true), 2200);
};

const validOrg = /^https:\/\/[a-z0-9-]+\.crm\d*\.dynamics\.com$/i.test(orgUrl);
if (!validOrg || !/^[0-9a-f-]{36}$/i.test(flowId)) {
  body.textContent = "Open this from the Flow editor's Maximize button.";
} else {
  mountFlowEditor(body, {
    orgUrl,
    environmentId,
    flowId,
    maximized: true,
    toast,
    openTab: (url) => void chrome.tabs.create({ url }),
    copy: (text, message) =>
      navigator.clipboard.writeText(text).then(
        () => toast(message),
        () => toast("Could not copy. Click inside the page and try again."),
      ),
  });
}
export {};
