// "Collapse all" / "Expand all" next to the JSON button, for the classic designer
// (new designer turned off), where each step is a card that opens and shuts.
// The cards are found through fold-logic.ts; nothing here is the designer's own code,
// so every step is wrapped so a failure only leaves the button doing nothing.

import { nextAction, toClick, type FoldCandidate } from "./fold-logic";
import { fitToolbar, matchToolbar } from "./pane";

const FOLD_ID = "powerbench-fold-button";
const EXCLUDE =
  '[role="toolbar"], [role="menu"], [role="menubar"], [role="listbox"], [role="dialog"], [role="combobox"], [contenteditable="true"], header, nav, #powerbench-pane';

const ICON = {
  collapse:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4l5 5 5-5M7 20l5-5 5 5"/></svg>',
  expand:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 9l5-5 5 5M7 15l5 5 5-5"/></svg>',
};

type Found = FoldCandidate & { el: HTMLElement };

function depthOf(el: Element): number {
  let d = 0;
  for (let p = el.parentElement; p; p = p.parentElement) d++;
  return d;
}

function scan(): Found[] {
  const out: Found[] = [];
  for (const el of document.querySelectorAll<HTMLElement>("[aria-expanded]")) {
    if (el.offsetParent === null) continue; // hidden
    const r = el.getBoundingClientRect();
    out.push({
      el,
      expanded: el.getAttribute("aria-expanded") === "true",
      width: r.width,
      height: r.height,
      role: el.getAttribute("role"),
      button: el.tagName === "BUTTON",
      excluded: !!el.closest(EXCLUDE),
      depth: depthOf(el),
    });
  }
  return out;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Clicks cards until none is left in the wrong state (opening a scope can reveal more).
 * All clicks of a round go in one pass; the designer redraws once afterwards.
 */
async function foldAll(open: boolean): Promise<number> {
  let clicked = 0;
  const seen = new Set<HTMLElement>();
  for (let round = 0; round < 6; round++) {
    const todo = toClick(scan(), open).filter((c) => !seen.has(c.el));
    if (!todo.length) break;
    for (const c of todo) {
      seen.add(c.el); // a header that ignores the click isn't clicked again
      if (!c.el.isConnected) continue;
      c.el.click();
      clicked++;
    }
    await wait(150);
  }
  return clicked;
}

function paint(b: HTMLButtonElement, action: "collapse" | "expand"): void {
  b.dataset.action = action;
  const label = action === "collapse" ? "Collapse all" : "Expand all";
  b.innerHTML = `<span style="display:inline-flex;color:#0f6cbd">${ICON[action]}</span><span class="pb-label">${label}</span>`;
  b.title = `${label} steps (Powerbench)`;
  b.setAttribute("aria-label", `${label} steps`);
}

function makeButton(): HTMLButtonElement {
  const b = document.createElement("button");
  b.id = FOLD_ID;
  b.type = "button";
  Object.assign(b.style, {
    display: "inline-flex",
    alignItems: "center",
    gap: "6px",
    height: "32px",
    padding: "0 8px",
    margin: "0 2px",
    border: "1px solid transparent",
    borderRadius: "4px",
    background: "transparent",
    color: "#242424",
    font: '400 14px "Segoe UI", "Segoe UI Web (West European)", system-ui, sans-serif',
    cursor: "pointer",
    flexShrink: "0",
  } satisfies Partial<CSSStyleDeclaration>);
  b.addEventListener("pointerenter", () => (b.style.background = "#f5f5f5"));
  b.addEventListener("pointerleave", () => (b.style.background = "transparent"));
  b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const open = b.dataset.action === "expand";
    b.disabled = true;
    foldAll(open)
      .catch(() => 0)
      .finally(() => {
        b.disabled = false;
        // What the page shows now decides the label; if nothing is left to fold, offer the opposite.
        paint(b, nextAction(scan()) ?? (open ? "collapse" : "expand"));
        fitToolbar();
      });
  });
  return b;
}

/**
 * Puts the button right after the JSON button when the page has step cards that open and
 * shut (the classic designer); removes it otherwise. Called on the same debounced observer.
 */
export function ensureFoldButton(): void {
  const json = document.getElementById("powerbench-json-button");
  const existing = document.getElementById(FOLD_ID) as HTMLButtonElement | null;
  const action = json && json.style.position !== "fixed" ? nextAction(scan()) : null;
  if (!action) {
    existing?.remove();
    return;
  }
  if (existing && existing.previousElementSibling === json) {
    if (!existing.disabled && existing.dataset.action !== action) paint(existing, action);
    return;
  }
  existing?.remove();
  const b = makeButton();
  paint(b, action);
  json!.insertAdjacentElement("afterend", b);
  matchToolbar(b, json!);
}
