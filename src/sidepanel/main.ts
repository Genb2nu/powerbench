// Side panel: three tabs, plus a line showing which flow is open.
import type { FlowContext } from "../shared/context";
import type { FlowContextResponse, Message } from "../shared/messages";

const contextEl = document.getElementById("context")!;

function showContext(ctx: FlowContext | null): void {
  if (!ctx) {
    contextEl.textContent = "Open a flow in Power Automate to start.";
    return;
  }
  const kind = ctx.solutionId ? "solution flow" : "flow (solution or My flows, not yet known)";
  contextEl.textContent = `Open ${kind} ${ctx.flowId.slice(0, 8)}... in environment ${ctx.environmentId}`;
}

for (const tab of document.querySelectorAll<HTMLButtonElement>("[role=tab]")) {
  tab.addEventListener("click", () => {
    for (const t of document.querySelectorAll<HTMLButtonElement>("[role=tab]")) {
      t.setAttribute("aria-selected", String(t === tab));
    }
    for (const panel of document.querySelectorAll<HTMLElement>("[data-panel]")) {
      panel.hidden = panel.dataset.panel !== tab.dataset.tab;
    }
  });
}

chrome.runtime.onMessage.addListener((message: Message) => {
  if (message.type === "flow-context") showContext(message.context);
});

chrome.runtime
  .sendMessage({ type: "get-flow-context" } satisfies Message)
  .then((res: FlowContextResponse) => showContext(res.context))
  .catch(() => showContext(null));
