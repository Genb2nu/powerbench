// Adds a "JSON" button to the Power Automate designer's own toolbar. It opens the
// Flow editor in a wide pane on the right of the page (an extension frame), which
// can be resized by dragging its edge or switched to full width.
//
// The designer's markup isn't ours and changes, so the button is found by the
// undo/redo controls and put back whenever the designer re-renders. If those
// can't be found, the button floats at the top right instead.

import { parseFlowUrl } from "../shared/context";

const BTN_ID = "powerbench-json-button";
const PANE_ID = "powerbench-pane";
const WIDTH_KEY = "paneWidth";
const MIN_PX = 420;
const DEFAULT_FRACTION = 0.64;

const BRAND = "#0e6e78";
/** Power Automate blue, as the designer's toolbar icons and our Power Automate group use. */
const PA_BLUE = "#0f6cbd";
const CODE_ICON =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6l-6 6 6 6M16 6l6 6-6 6"/></svg>';

/** Designer pages: a flow URL that isn't its details, run history or analytics page. */
function designerFlow() {
  const ctx = parseFlowUrl(location.href);
  if (!ctx) return null;
  if (/\/(details|runs|analytics|owners|connections)(\/|$)/i.test(location.pathname)) return null;
  return ctx;
}

function findAnchor(): HTMLElement | null {
  const sel = [
    'button[aria-label*="Redo" i]',
    'button[title*="Redo" i]',
    'button[aria-label*="Undo" i]',
    'button[title*="Undo" i]',
  ];
  for (const s of sel) {
    const el = document.querySelector<HTMLElement>(s);
    if (el?.parentElement && el.offsetParent !== null) return el;
  }
  return null;
}

function makeButton(floating: boolean): HTMLButtonElement {
  const b = document.createElement("button");
  b.id = BTN_ID;
  b.type = "button";
  b.title = "Edit this flow's JSON in Powerbench";
  b.setAttribute("aria-label", "Open the flow JSON in Powerbench");
  // Looks like the designer's own toolbar buttons: no border, blue icon, dark label.
  b.innerHTML = `<span style="display:inline-flex;color:${PA_BLUE}">${CODE_ICON}</span><span>JSON</span>`;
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
  b.addEventListener("pointerleave", () => (b.style.background = floating ? "#ffffff" : "transparent"));
  if (floating) {
    Object.assign(b.style, { position: "fixed", top: "60px", right: "16px", zIndex: "2147483000", background: "#ffffff", border: "1px solid #d1d1d1", boxShadow: "0 2px 8px rgb(0 0 0 / 0.15)" });
  }
  b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    // Fails only if the extension was reloaded since the page opened: drop the stale button.
    togglePane().catch(() => b.remove());
  });
  return b;
}

let floatingSince = 0;

/** Puts the button in the toolbar (or floating) when on a flow designer; removes it elsewhere. */
export function ensureButton(): void {
  const existing = document.getElementById(BTN_ID);
  if (!designerFlow()) {
    existing?.remove();
    closePane();
    return;
  }
  const anchor = findAnchor();
  if (anchor) {
    // Already in the toolbar next to the anchor: nothing to do.
    if (existing && existing.parentElement === anchor.parentElement && existing.style.position !== "fixed") return;
    existing?.remove();
    anchor.insertAdjacentElement("afterend", makeButton(false));
    return;
  }
  if (existing) return;
  // Give the designer a moment to draw its toolbar before falling back to a floating button.
  if (!floatingSince) floatingSince = Date.now();
  if (Date.now() - floatingSince > 4000) document.body.append(makeButton(true));
}

// ---------- the pane ----------

async function savedWidth(): Promise<number> {
  const v = (await chrome.storage.local.get(WIDTH_KEY))[WIDTH_KEY];
  return typeof v === "number" && v > 0.2 && v <= 1 ? v : DEFAULT_FRACTION;
}

export function closePane(): void {
  document.getElementById(PANE_ID)?.remove();
}

export async function togglePane(): Promise<void> {
  if (document.getElementById(PANE_ID)) return closePane();
  const ctx = designerFlow();
  if (!ctx) return;

  let fraction = await savedWidth();
  let full = false;

  const host = document.createElement("div");
  host.id = PANE_ID;
  Object.assign(host.style, {
    position: "fixed",
    top: "0",
    right: "0",
    bottom: "0",
    zIndex: "2147483001",
    display: "flex",
    background: "#ffffff",
    boxShadow: "-6px 0 24px rgb(0 0 0 / 0.18)",
  } satisfies Partial<CSSStyleDeclaration>);
  // The bar's buttons live in a shadow root so the page's styles can't reach them. The
  // frame does not: in testing, a frame drawn from inside a shadow root took no clicks.
  const grip = document.createElement("div");
  grip.title = "Drag to resize";
  Object.assign(grip.style, { width: "6px", cursor: "col-resize", background: "#e3e6ea", flexShrink: "0" } satisfies Partial<CSSStyleDeclaration>);
  grip.addEventListener("pointerenter", () => (grip.style.background = BRAND));
  grip.addEventListener("pointerleave", () => !grip.hasPointerCapture?.(0) && (grip.style.background = "#e3e6ea"));
  const main = document.createElement("div");
  Object.assign(main.style, { flex: "1", display: "flex", flexDirection: "column", minWidth: "0" } satisfies Partial<CSSStyleDeclaration>);
  const barHost = document.createElement("div");
  const shadow = barHost.attachShadow({ mode: "open" });
  shadow.innerHTML = `
    <style>
      :host { all: initial; display: block; }
      .bar { display: flex; align-items: center; gap: 8px; height: 40px; padding: 0 10px; border-bottom: 1px solid #e3e6ea; font: 13px "Segoe UI", system-ui, sans-serif; color: #1b1f24; background: #fff; }
      .title { font-weight: 700; display: flex; align-items: center; gap: 6px; color: ${BRAND}; }
      .sp { flex: 1; }
      button { font: inherit; border: 1px solid #d0d5db; background: #fff; border-radius: 6px; padding: 4px 10px; cursor: pointer; color: #3d444d; }
      button:hover { border-color: ${BRAND}; color: #1b1f24; }
    </style>
    <div class="bar">
      <span class="title">${CODE_ICON}Powerbench</span>
      <span class="sp"></span>
      <button class="full" type="button">Full width</button>
      <button class="close" type="button" aria-label="Close the JSON pane">Close</button>
    </div>`;
  const frame = document.createElement("iframe");
  const q = new URLSearchParams({ flow: ctx.flowId, env: ctx.environmentId, mode: "pane" });
  if (ctx.solutionId) q.set("sol", ctx.solutionId);
  frame.src = chrome.runtime.getURL(`editor/index.html?${q}`);
  frame.allow = "clipboard-read; clipboard-write";
  frame.title = "Powerbench flow editor";
  Object.assign(frame.style, { flex: "1", border: "0", width: "100%", minHeight: "0", display: "block" } satisfies Partial<CSSStyleDeclaration>);
  main.append(barHost, frame);
  host.append(grip, main);

  const apply = () => {
    host.style.width = full ? "100vw" : `${Math.max(MIN_PX, Math.round(window.innerWidth * fraction))}px`;
    (shadow.querySelector(".full") as HTMLButtonElement).textContent = full ? "Split view" : "Full width";
  };
  apply();
  window.addEventListener("resize", apply);

  shadow.querySelector(".close")!.addEventListener("click", closePane);
  shadow.querySelector(".full")!.addEventListener("click", () => {
    full = !full;
    apply();
  });

  // Drag the left edge to resize; remembered for next time.
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    full = false;
    grip.style.background = BRAND;
    grip.setPointerCapture(e.pointerId);
    frame.style.pointerEvents = "none";
    const move = (ev: PointerEvent) => {
      fraction = Math.min(1, Math.max(MIN_PX / window.innerWidth, (window.innerWidth - ev.clientX) / window.innerWidth));
      apply();
    };
    const up = () => {
      grip.style.background = "#e3e6ea";
      frame.style.pointerEvents = "";
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      void chrome.storage.local.set({ [WIDTH_KEY]: fraction });
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
  });

  document.body.append(host);
}
